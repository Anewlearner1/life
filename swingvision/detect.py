"""Pass 1: run YOLO on every frame, store person/racket/ball detections as JSON."""
import json, sys, glob
from ultralytics import YOLO

frames_dir, out = sys.argv[1], sys.argv[2]
model = YOLO('yolov8s.pt')
files = sorted(glob.glob(f'{frames_dir}/all_*.png'))
res = []
for i, f in enumerate(files):
    r = model(f, imgsz=1920, conf=0.08, classes=[0, 32, 38], verbose=False)[0]
    res.append([[model.names[int(b.cls)], round(float(b.conf), 3), [round(float(x), 1) for x in b.xyxy[0]]] for b in r.boxes])
    if i % 50 == 0:
        print(i, len(files), flush=True)
json.dump(res, open(out, 'w'))
