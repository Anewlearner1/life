"""Serve form (posture) analysis from pose keypoints + ball toss track.

Angles are measured in the 2D image, so they are approximate when the camera is
not side-on; lengths use the player's own body height (default 1.75 m) as scale.
"""
import json, math, sys
import numpy as np

NOSE, LSH, RSH, LEL, REL, LWR, RWR, LHIP, RHIP, LKN, RKN, LAN, RAN = 0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
BODY_H = 1.75
FPS = 30000 / 1001

# (key, 中文名, unit, good range (lo, hi), tip when low, tip when high)
SPEC = {
    'knee':     ('獎盃姿勢膝蓋角度', '°', (105, 150), '膝蓋蹲太深，起跳時機容易慢', '膝蓋幾乎沒彎，少了腿部蹬地的力量'),
    'elbow':    ('擊球時手肘角度', '°', (155, 181), '擊球時手臂沒伸直，擊球點偏低', ''),
    'contact':  ('擊球點高度', 'm', (2.3, 3.2), '擊球點偏低，試著在最高點、手臂伸直時擊球', ''),
    'toss':     ('拋球高出擊球點', 'cm', (10, 70), '拋球太低，揮拍會趕', '拋球太高，球落下太快不好抓時機'),
    'tossarm':  ('拋球手臂伸直', '°', (150, 181), '拋球手臂彎曲，拋球容易不穩', ''),
    'tilt':     ('擊球時身體前傾', '°', (0, 35), '', '身體倒太多，容易失去平衡、球往下掛網'),
    'jump':     ('起跳高度', 'cm', (5, 60), '幾乎沒有離地，可以加強腿部蹬地', '跳太高，注意落地平衡'),
    'rhythm':   ('拋球到擊球時間', 's', (0.9, 1.8), '節奏太趕', '拋球後等太久'),
}


def ang(a, b, c):
    """angle ABC in degrees"""
    v1, v2 = np.subtract(a[:2], b[:2]), np.subtract(c[:2], b[:2])
    n = np.linalg.norm(v1) * np.linalg.norm(v2)
    return float(math.degrees(math.acos(np.clip(v1 @ v2 / n, -1, 1)))) if n > 0 else 180.0


def ok(p, *idx, th=0.4):
    return all(p[i][2] > th for i in idx)


def nearest(poses, f, span=3):
    for d in range(span + 1):
        for g in (f - d, f + d):
            if str(g) in poses:
                return g, poses[str(g)]
    return None, None


OVERHEAD_KEYS = ('knee', 'elbow', 'contact', 'tilt', 'jump')     # smash: no toss metrics


def analyse_serve(e, A, poses, cands):
    serve = e['kind'] == 'serve'
    C = e['frame']
    R = e['toss_start'] if serve else C - 30
    ball = A['ball']
    # toss apex = highest ball point between release and contact
    seg = [(f, ball[f]) for f in range(R, C + 1) if ball[f] is not None] or [(C, ball[C])]
    apex_f, apex = min(seg, key=lambda s: s[1][1])
    fr, pr = nearest(poses, R, 8)
    fc, pc = nearest(poses, C, 2)
    if pr is None or pc is None:
        return None
    # hitting arm = wrist higher at contact
    hit_r = pc[RWR][1] < pc[LWR][1]
    SH, EL, WR = (RSH, REL, RWR) if hit_r else (LSH, LEL, LWR)
    TSH, TEL, TWR = (LSH, LEL, LWR) if hit_r else (RSH, REL, RWR)
    ank_y = (pr[LAN][1] + pr[RAN][1]) / 2
    # standing height in px: tallest (most upright) pose before the swing; nose sits ~92 % up the body
    hs = []
    for g in range(R - 25, C - 8):
        p = poses.get(str(g))
        if p and ok(p, NOSE, LAN, RAN, th=0.3):
            hs.append(((p[LAN][1] + p[RAN][1]) / 2 - p[NOSE][1]) / 0.92)
    body_px = max(hs) if hs else (ank_y - pr[NOSE][1]) / 0.92
    mpp = BODY_H / body_px                                  # metres per pixel at the player's depth
    m = {}
    # trophy = deepest knee bend between release and contact
    best = None
    for f in range(R, C - 1):
        p = poses.get(str(f))
        if p and ok(p, LHIP, LKN, LAN, RHIP, RKN, RAN):
            k = (ang(p[LHIP], p[LKN], p[LAN]) + ang(p[RHIP], p[RKN], p[RAN])) / 2
            if best is None or k < best[1]:
                best = (f, k)
    if best:
        m['trophy_frame'], m['knee'] = best[0], round(best[1])
    if ok(pc, SH, EL, WR):
        m['elbow'] = round(max(ang(poses[str(g)][SH], poses[str(g)][EL], poses[str(g)][WR])
                               for g in range(C - 1, C + 2) if str(g) in poses))
    m['contact'] = round((ank_y - ball[C][1]) * mpp, 2)
    m['toss'] = round((ball[C][1] - apex[1]) * mpp * 100)
    arms = [ang(poses[str(g)][TSH], poses[str(g)][TEL], poses[str(g)][TWR]) for g in range(R, min(apex_f, C))
            if str(g) in poses and ok(poses[str(g)], TSH, TEL, TWR)]
    if arms:
        m['tossarm'] = round(max(arms))
    shm = np.mean([pc[LSH][:2], pc[RSH][:2]], axis=0)
    # whole-body line ankles -> shoulders (more robust than the short, foreshortened torso)
    anm = np.mean([pc[LAN][:2], pc[RAN][:2]], axis=0)
    m['tilt'] = round(abs(math.degrees(math.atan2(shm[0] - anm[0], anm[1] - shm[1]))))
    # both feet must be off the ground -> use the LOWER ankle (ignores the back-leg kick after landing)
    lift = [ank_y - max(poses[str(g)][LAN][1], poses[str(g)][RAN][1]) for g in range(C - 3, C + 3) if str(g) in poses]
    m['jump'] = max(0, round(max(lift) * mpp * 100)) if lift else 0
    m['rhythm'] = round((C - R) / FPS, 2)
    feet_x = (pr[LAN][0] + pr[RAN][0]) / 2
    m['toss_lateral_cm'] = round((apex[0] - feet_x) * mpp * 100)
    if not serve:
        for k in ('toss', 'tossarm', 'rhythm', 'toss_lateral_cm'):
            m.pop(k, None)
    m.update(kind=e['kind'], release_frame=R, apex_frame=apex_f, contact_frame=C, hit_arm='右手' if hit_r else '左手',
             mpp=mpp, speed=e.get('speed'))
    # grade each metric
    grades = {}
    for k, (name, unit, (lo, hi), tlo, thi) in SPEC.items():
        if k not in m:
            continue
        v = m[k]
        if lo <= v <= hi:
            grades[k] = ('good', '')
        else:
            grades[k] = ('warn', tlo if v < lo else thi)
    m['grades'] = grades
    m['score'] = round(100 * sum(g[0] == 'good' for g in grades.values()) / max(1, len(grades)))
    return m


def main(ana_path, pose_path, out_path):
    A = json.load(open(ana_path))
    poses = json.load(open(pose_path))
    serves = []
    for e in A['events']:
        if e['type'] == 'hit' and e.get('kind') in ('serve', 'smash'):
            r = analyse_serve(e, A, poses, None)
            if r:
                serves.append(r)
    json.dump({'serves': serves, 'spec': SPEC}, open(out_path, 'w'), ensure_ascii=False, indent=1)
    for s in serves:
        print({k: v for k, v in s.items() if k not in ('grades', 'mpp')})
        for k, g in s['grades'].items():
            print('   ', SPEC[k][0], s[k], SPEC[k][1], g)


if __name__ == '__main__':
    main(*sys.argv[1:4])
