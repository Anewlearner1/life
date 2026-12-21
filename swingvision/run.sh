#!/usr/bin/env bash
# Usage: ./run.sh input.mov output.mp4
# Needs: ffmpeg, python3, pip install ultralytics opencv-python-headless pillow numpy
set -euo pipefail
IN="$1"; OUT="${2:-output_analysis.mp4}"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
mkdir -p "$WORK/frames"
# iPhone landscape clip stored as portrait -> rotate 90° clockwise to 1920x1080
ffmpeg -v error -i "$IN" -vf "transpose=1" "$WORK/frames/all_%04d.png"
(cd "$WORK" && python3 "$HERE/detect.py" frames dets.json)
python3 "$HERE/ball_candidates.py" "$WORK/frames" "$WORK/cands.json"
python3 "$HERE/analyze.py" "$WORK/cands.json" "$WORK/dets.json" "$WORK/analysis.json"
(cd "$WORK" && python3 "$HERE/pose.py" frames analysis.json pose.json)
python3 "$HERE/serve_form.py" "$WORK/analysis.json" "$WORK/pose.json" "$WORK/form.json"
python3 "$HERE/render.py" "$WORK/frames" "$WORK/analysis.json" "$IN" "$OUT" "$WORK/pose.json" "$WORK/form.json"
echo "analysis json: $WORK/analysis.json"
