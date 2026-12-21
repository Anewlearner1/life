"""Pass 4: combine ball tracks + YOLO players into SwingVision-style events & stats.

Camera model (ground-level phone behind the baseline, calibrated from the player's
height / foot position and the 12.8 m net):  depth Z = FH / (y_foot - YH),
lateral X = (x - CX) * Z / F.  Ball depth comes from its apparent size (6.7 cm).
"""
import json, math, sys
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from track import link_tracks, kinks

F, FH, YH, CX, BD, FPS = 1330.0, 581.0, 842.0, 950.0, 0.067, 30000 / 1001
Z_NET = 20.75            # camera -> net distance (m)
HALF = 11.885            # net -> baseline (m)


def ground(x, yf):
    Z = FH / max(yf - YH, 4.0)
    return (x - CX) * Z / F, Z


def court_xy(x, yf):
    """Image foot point -> court coords (lateral m from centre, m from net; + = camera side)."""
    X, Z = ground(x, yf)
    return X, Z_NET - Z


def players(dets, n):
    near, far = [None] * n, [None] * n
    pn = pf = None
    for f in range(n):
        ps = [b for name, c, b in dets[f] if name == 'person' and c > 0.35]
        big = [b for b in ps if b[3] - b[1] > 110]
        if big:
            b = max(big, key=lambda b: b[3] - b[1])
            pn = b if pn is None else [0.5 * u + 0.5 * v for u, v in zip(b, pn)]
        near[f] = pn
        sm = [b for b in ps if b[3] - b[1] <= 100 and 540 < (b[0] + b[2]) / 2 < 1360 and 850 < b[3] < 875
              and (pn is None or not (pn[0] - 90 < (b[0] + b[2]) / 2 < pn[2] + 90))]
        if sm:
            ref = pf or [950, 800, 950, 862]
            b = min(sm, key=lambda b: abs((b[0] + b[2]) / 2 - (ref[0] + ref[2]) / 2))
            if pf is None or abs((b[0] + b[2]) / 2 - (pf[0] + pf[2]) / 2) < 80:
                pf = b if pf is None else [0.6 * u + 0.4 * v for u, v in zip(b, pf)]
        hidden = pf and pn and pn[0] - 90 < (pf[0] + pf[2]) / 2 < pn[2] + 90   # occluded by / behind us
        far[f] = None if hidden else pf
    return near, far


def near_box(box, x, y, k=0.6):
    if box is None:
        return False
    h = box[3] - box[1]
    return box[0] - k * h < x < box[2] + k * h and box[1] - k * h < y < box[3] + 0.2 * h


def shot_speed(track_pts, player_z):
    """3D speed (km/h) from the first ~12 tracked frames after contact."""
    seg = [p for p in track_pts[:12] if p[3] > 0]
    if len(seg) < 5:
        return None
    ts = np.array([p[0] for p in seg]) / FPS
    d = np.array([max(2.0, math.sqrt(4 * p[3] / math.pi) - 1) for p in seg])
    Z = F * BD / d
    if player_z:                                  # anchor ball depth to the hitter's depth
        Z *= player_z / np.median(Z[:3])
    vz = np.median([(Z[j] - Z[i]) / (ts[j] - ts[i]) for i in range(len(ts)) for j in range(i + 1, len(ts))])
    zm = np.median(Z)
    vx = np.polyfit(ts, [p[1] for p in seg], 1)[0] * zm / F
    vy = -np.polyfit(ts, [p[2] for p in seg], 1)[0] * zm / F
    return round(3.6 * math.sqrt(vz * vz + vx * vx + vy * vy))


def main(cands_path, dets_path, out_path):
    cands = json.load(open(cands_path))
    dets = json.load(open(dets_path))
    n = len(cands)
    near, far = players(dets, n)

    def leg_zone(t):
        # every point inside the lower half of the player's box -> shoes / legs, not the ball
        for f, x, y, _ in t:
            b = near[f]
            if b is None or not (b[0] - 20 < x < b[2] + 20 and (b[1] + b[3]) / 2 < y < b[3] + 15):
                return False
        return True

    def in_hand(t):
        # short, tiny blobs that never leave the player's box: wristband / hand / racket glints
        return np.median([p[3] for p in t]) < 20 and all(
            near[f] and near[f][0] < x < near[f][2] and near[f][1] < y < near[f][3] for f, x, y, _ in t)

    def dribble(t):
        # pre-serve ball bouncing: stays in front of the player, never above the head, touches the ground
        touched = False
        for f, x, y, _ in t:
            b = near[f]
            if b is None:
                return False
            h = b[3] - b[1]
            if not (b[0] - 0.3 * h < x < b[2] + 0.3 * h and y > b[1] + 0.1 * h):
                return False
            touched |= y > b[3] - 0.1 * h
        return touched

    tracks = [t for t in link_tracks(cands)
              if math.hypot(t[-1][1] - t[0][1], t[-1][2] - t[0][2]) > 25 and not leg_zone(t) and not in_hand(t)
              and not dribble(t)]
    tracks.sort(key=lambda t: t[0][0])

    # per-frame ball position (tracked frames + linear fill inside tracks)
    ball = [None] * n
    for t in tracks:
        for a, b in zip(t, t[1:]):
            for f in range(a[0], b[0] + 1):
                r = (f - a[0]) / (b[0] - a[0]) if b[0] > a[0] else 0
                ball[f] = [a[1] + r * (b[1] - a[1]), a[2] + r * (b[2] - a[2])]

    events = []
    # 1) kinks inside tracks: bounce or hit
    for ti, t in enumerate(tracks):
        for (f, ang, x, y, vy1, vy2) in kinks(t):
            if vy1 > 0 and vy2 < 0 and y > 840 and not near_box(near[f], x, y, 0.0):
                events.append({'type': 'bounce', 'frame': f, 'x': x, 'y': y})
            elif near_box(near[f], x, y):
                events.append({'type': 'hit', 'frame': f, 'x': x, 'y': y, 'track': ti, 'split': f})
    # 2) hits between two tracks (ball lost for a few frames at contact)
    for ti in range(len(tracks) - 1):
        A, B = tracks[ti], tracks[ti + 1]
        gap = B[0][0] - A[-1][0]
        va = np.subtract(A[-1][1:3], A[-3][1:3]) if len(A) >= 3 else np.zeros(2)
        vb = np.subtract(B[2][1:3], B[0][1:3]) if len(B) >= 3 else np.zeros(2)
        cosang = va @ vb / (np.linalg.norm(va) * np.linalg.norm(vb) + 1e-6)
        nb = near[B[0][0]]
        c = ((nb[0] + nb[2]) / 2, (nb[1] + nb[3]) / 2) if nb else (0, 0)
        dist = lambda p: math.hypot(p[1] - c[0], p[2] - c[1])
        approaching = len(A) >= 3 and (dist(A[-3]) > dist(A[-1]) or near_box(nb, A[-1][1], A[-1][2], 0.25))
        leaving = len(B) >= 3 and dist(B[2]) > dist(B[0])
        if 0 < gap <= 10 and cosang < 0.5 and approaching and leaving and near_box(near[B[0][0]], *A[-1][1:3]) and near_box(near[B[0][0]], *B[0][1:3]):
            # last raw candidate just before B starts = contact point
            cf, cx, cy = A[-1][0], A[-1][1], A[-1][2]
            for f in range(B[0][0] - 1, A[-1][0], -1):
                pts = [c for c in cands[f] if near_box(near[f], c[0], c[1], 0.3)]
                if pts:
                    cf, cx, cy = f, pts[0][0], pts[0][1]
                    break
            events.append({'type': 'hit', 'frame': cf, 'x': cx, 'y': cy, 'track': ti + 1, 'split': B[0][0]})
            for f in range(A[-1][0], B[0][0] + 1):
                r = (f - A[-1][0]) / gap
                if f <= cf:
                    rr = (f - A[-1][0]) / max(1, cf - A[-1][0])
                    ball[f] = [A[-1][1] + rr * (cx - A[-1][1]), A[-1][2] + rr * (cy - A[-1][2])]
                else:
                    rr = (f - cf) / max(1, B[0][0] - cf)
                    ball[f] = [cx + rr * (B[0][1] - cx), cy + rr * (B[0][2] - cy)]
    events.sort(key=lambda e: e['frame'])

    # classify hits
    shots = []
    for e in events:
        if e['type'] != 'hit':
            continue
        f = e['frame']
        t = tracks[e['track']]
        box = near[f]
        overhead = e['y'] < box[1] - 0.05 * (box[3] - box[1])   # ball clearly above the head
        foot = near[max(0, f - 20)] if overhead else box          # feet before any jump
        px, Zp = ground((foot[0] + foot[2]) / 2, foot[3])
        before = [p for p in t if p[0] < e['split']]
        after = [p for p in t if p[0] >= e['split']]
        xs = [p[1] for p in before[-20:]]
        dist_net = Z_NET - Zp
        # a serve is tossed by the player himself from behind the baseline area;
        # an overhead hit closer to the net (ball fed / lobbed by someone else) is a smash
        is_serve = overhead and dist_net > 8.0 and len(before) >= 15 and max(xs) - min(xs) < 60
        if is_serve:
            kind = 'serve'
        elif overhead and dist_net <= 8.0:
            kind = 'smash'
        elif dist_net < 5.0:
            kind = 'volley'
        else:
            kind = 'forehand' if e['x'] > (box[0] + box[2]) / 2 else 'backhand'
        fb = near[t[0][0]] if is_serve else foot
        e.update(kind=kind, speed=shot_speed(after, Zp), player_court=court_xy((fb[0] + fb[2]) / 2, fb[3]))
        if is_serve:
            # toss release = walk back from the apex while the ball keeps rising (stop at the hand)
            ap = min(range(len(before)), key=lambda i: before[i][2])
            i = ap
            while i > 0 and (before[i - 1][2] - before[i][2] > 2 or before[i][2] - before[ap][2] < 60):
                i -= 1
            e['toss_start'] = before[i][0]
        shots.append(e)

    # bounces -> court position (blend ground-plane & ball-size depth; clamp to near half)
    for e in events:
        if e['type'] == 'bounce':
            _, Zg = ground(e['x'], e['y'] + 4)
            a = [c[2] for c in cands[e['frame']] if abs(c[0] - e['x']) < 3 and abs(c[1] - e['y']) < 3]
            Zs = F * BD / max(2.0, math.sqrt(4 * (a[0] if a else 40) / math.pi) - 1)
            Z = math.sqrt(Zg * Zs)
            d = min(max(Z_NET - Z, 1.0), HALF + 1)
            e['court'] = [(e['x'] - CX) * Z / F, d]
            if abs(e['court'][0]) > 8:          # a ball on the neighbouring court
                e['type'] = 'ignored'
                continue
            e['in'] = abs(e['court'][0]) <= 4.115 and d <= HALF

    # rallies: opponent shot precedes every non-serve hit of ours (the incoming ball)
    rallies, cur = [], None
    for e in events:
        if e['type'] != 'hit':
            continue
        if e['kind'] == 'serve' or cur is None or e['frame'] - cur['last'] > 130:
            cur = {'start': e.get('toss_start', e['frame']), 'shots': [], 'last': e['frame']}
            rallies.append(cur)
        if e['kind'] != 'serve':
            inc = tracks[e['track'] - 1] if e['split'] == tracks[e['track']][0][0] else tracks[e['track']]
            if not any(s['who'] == 'opp' and s['frame'] == inc[0][0] for s in cur['shots']):
                cur['shots'].append({'who': 'opp', 'frame': inc[0][0]})
        cur['shots'].append({'who': 'me', 'frame': e['frame'], 'kind': e['kind'], 'speed': e['speed']})
        cur['last'] = e['frame']
    for r in rallies:
        r['shots'].sort(key=lambda s: s['frame'])
        r['end'] = r['last'] + 40

    json.dump({'n': n, 'fps': FPS, 'ball': ball, 'near': near, 'far': far, 'events': events,
               'rallies': rallies, 'tracks': tracks}, open(out_path, 'w'))
    for e in events:
        print({k: (round(v, 1) if isinstance(v, float) else v) for k, v in e.items() if k not in ('track',)})
    for r in rallies:
        print('rally', r['start'], r['end'], [(s['who'], s['frame'], s.get('kind'), s.get('speed')) for s in r['shots']])


if __name__ == '__main__':
    main(*sys.argv[1:4])
