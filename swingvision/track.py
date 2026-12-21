"""Pass 3: link ball candidates into trajectories, then find hits & bounces."""
import json, sys, math
import numpy as np


def link_tracks(cands, max_gap=4):
    tracks = []          # each: list of (frame, x, y, area)
    for f, cs in enumerate(cands):
        used = set()
        active = [t for t in tracks if f - t[-1][0] <= max_gap]
        # greedy: best (track, cand) pairs by distance to prediction
        pairs = []
        for ti, t in enumerate(active):
            lf, lx, ly, _ = t[-1]
            dt = f - lf
            if len(t) >= 2:
                pf, px, py, _ = t[-2]
                vx, vy = (lx - px) / (lf - pf), (ly - py) / (lf - pf)
            else:
                vx = vy = 0
            ex, ey = lx + vx * dt, ly + vy * dt
            gate = (35 if len(t) >= 2 else 60) + 12 * dt
            for ci, c in enumerate(cs):
                d = math.hypot(c[0] - ex, c[1] - ey)
                if d < gate:
                    pairs.append((d, ti, ci))
        took_t = set()
        for d, ti, ci in sorted(pairs):
            if ti in took_t or ci in used:
                continue
            active[ti].append((f, cs[ci][0], cs[ci][1], cs[ci][2]))
            took_t.add(ti); used.add(ci)
        for ci, c in enumerate(cs):
            if ci not in used:
                tracks.append([(f, c[0], c[1], c[2])])
    good = []
    for t in tracks:
        if len(t) < 4:
            continue
        steps = [math.hypot(b[1] - a[1], b[2] - a[2]) / (b[0] - a[0]) for a, b in zip(t, t[1:])]
        if np.median(steps) < 3.0:        # static / rolling / held balls
            continue
        good.append(t)
    return good


def merge(tracks, n):
    """One ball position per frame (keep the longest track when overlapping), interpolate small gaps."""
    pos = [None] * n
    owner = [None] * n
    for ti, t in sorted(enumerate(tracks), key=lambda x: -len(x[1])):
        if any(pos[p[0]] is not None for p in t):
            continue
        for p in t:
            pos[p[0]] = (p[1], p[2], p[3]); owner[p[0]] = ti
        for a, b in zip(t, t[1:]):
            for f in range(a[0] + 1, b[0]):
                r = (f - a[0]) / (b[0] - a[0])
                pos[f] = (a[1] + r * (b[1] - a[1]), a[2] + r * (b[2] - a[2]), 0)
                owner[f] = ti
    return pos, owner


def kinks(t, min_angle=40):
    """Frames inside a track where the direction changes sharply."""
    ev = []
    for i in range(2, len(t) - 2):
        a, b, c = np.array(t[i - 2][1:3]), np.array(t[i][1:3]), np.array(t[i + 2][1:3])
        v1 = (b - a) / (t[i][0] - t[i - 2][0])          # px / frame (tracks can skip frames)
        v2 = (c - b) / (t[i + 2][0] - t[i][0])
        n1, n2 = np.linalg.norm(v1), np.linalg.norm(v2)
        if n1 < 4 or n2 < 4:                 # ball held in hand / near apex: ignore jitter
            continue
        if v1[1] < 0 and v2[1] < 0 and n2 > n1:   # still rising but faster: hand releasing a toss, not a hit
            continue
        ang = math.degrees(math.acos(np.clip(v1 @ v2 / n1 / n2, -1, 1)))
        ratio = max(n1, n2) / min(n1, n2)
        # a racket hit either turns the ball sharply or (serve) bends it less but adds a lot of speed
        if ang > min_angle or (ang > 20 and ratio > 1.7):
            ev.append((t[i][0], ang, t[i][1], t[i][2], float(v1[1]), float(v2[1])))
    # keep the strongest kink inside each cluster
    out = []
    for e in ev:
        if out and e[0] - out[-1][0] <= 3:
            if e[1] > out[-1][1]:
                out[-1] = e
        else:
            out.append(e)
    return out


if __name__ == '__main__':
    cands = json.load(open(sys.argv[1]))
    tracks = link_tracks(cands)
    for t in tracks:
        print('track', t[0][0], '->', t[-1][0], 'n', len(t), 'kinks', [(k[0], round(k[1])) for k in kinks(t)])
    pos, owner = merge(tracks, len(cands))
    json.dump({'tracks': tracks, 'pos': pos}, open(sys.argv[2], 'w'))
