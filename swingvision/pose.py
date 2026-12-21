"""Pass 4b: YOLOv8-pose on the near player around every serve (crop + upscale for accuracy).

Usage: python pose.py <frames_dir> <analysis.json> <pose.json>
Keypoints (COCO-17) are stored in full-frame pixel coords: [[x, y, conf], ...].
"""
import json, sys, glob
import cv2
from ultralytics import YOLO

frames_dir, ana_path, out = sys.argv[1:4]
A = json.load(open(ana_path))
files = sorted(glob.glob(f'{frames_dir}/all_*.png'))
model = YOLO('yolov8m-pose.pt')

want = set()
for e in A['events']:
    if e['type'] == 'hit':
        start = e.get('toss_start', e['frame'] - 20) - 25
        for f in range(max(0, start), min(A['n'], e['frame'] + 35)):
            want.add(f)

poses = {}
for f in sorted(want):
    b = A['near'][f]
    if b is None:
        continue
    img = cv2.imread(files[f])
    h = b[3] - b[1]
    cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2 - 0.15 * h
    s = int(h * 1.9)
    x0, y0 = int(max(0, cx - s / 2)), int(max(0, cy - s / 2))
    crop = img[y0:y0 + s, x0:x0 + s]
    r = model(crop, imgsz=640, verbose=False)[0]
    if r.keypoints is None or len(r.keypoints) == 0:
        continue
    # person whose box centre is closest to the crop centre
    best, bd = 0, 1e9
    for i, bb in enumerate(r.boxes.xyxy.tolist()):
        d = abs((bb[0] + bb[2]) / 2 - (cx - x0)) + abs((bb[1] + bb[3]) / 2 - (cy - y0))
        if d < bd:
            best, bd = i, d
    kp = r.keypoints.data[best].tolist()
    poses[f] = [[round(x + x0, 1), round(y + y0, 1), round(c, 3)] for x, y, c in kp]
json.dump(poses, open(out, 'w'))
print('pose frames', len(poses))
