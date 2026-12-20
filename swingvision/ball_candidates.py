"""Pass 2: find tennis-ball candidates per frame using colour (yellow-green) + motion vs. static background."""
import cv2, numpy as np, glob, json, sys

frames_dir, out = sys.argv[1], sys.argv[2]
files = sorted(glob.glob(f'{frames_dir}/all_*.png'))
sample = [cv2.imread(f, cv2.IMREAD_GRAYSCALE) for f in files[::12]]
bg = np.median(np.stack(sample), axis=0).astype(np.int16)

res, prev = [], None
for i, f in enumerate(files):
    img = cv2.imread(f)
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.int16)
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    color = cv2.inRange(hsv, (26, 35, 130), (52, 255, 255))
    motion = (np.abs(g - bg) > 18).astype(np.uint8) * 255
    if prev is not None:
        motion &= (np.abs(g - prev) > 8).astype(np.uint8) * 255
    m = cv2.bitwise_and(color, motion)
    m = cv2.dilate(m, np.ones((3, 3), np.uint8))
    n, _, st, cen = cv2.connectedComponentsWithStats(m)
    cands = []
    for j in range(1, n):
        x, y, w, h, a = st[j]
        if 4 <= a <= 220 and max(w, h) <= 4 * max(1, min(w, h)) and max(w, h) < 30:
            cands.append([round(float(cen[j][0]), 1), round(float(cen[j][1]), 1), int(a)])
    res.append(cands)
    prev = g
json.dump(res, open(out, 'w'))
print('frames', len(res), 'avg cands', sum(map(len, res)) / len(res))
