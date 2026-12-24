"""Check the delivered MP4s against the Reels spec and write output/media-probe.json."""
import json
import subprocess as sp
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
plans = json.loads((ROOT / 'build/timeline.json').read_text())
report, problems = [], []
for plan in plans:
    path = ROOT / f"output/AXON-{plan['id']}.mp4"
    data = json.loads(sp.check_output(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)]))
    video, audio = sorted(data['streams'], key=lambda s: s['codec_type'] != 'video')
    # Decoding the whole file catches truncated or corrupt output.
    sp.run(['ffmpeg', '-v', 'error', '-xerror', '-i', str(path), '-f', 'null', '-'], check=True)
    row = {'id': plan['id'], 'width': video['width'], 'height': video['height'], 'fps': video['r_frame_rate'],
           'frames': int(video['nb_frames']), 'video': video['codec_name'], 'audio': audio['codec_name'],
           'videoSeconds': float(video['duration']), 'audioSeconds': float(audio['duration']),
           'megabytes': round(int(data['format']['size']) / 1e6, 1)}
    report.append(row)
    ok = ((row['width'], row['height'], row['fps'], row['video'], row['audio']) == (1080, 1920, '30/1', 'h264', 'aac')
          and row['frames'] == plan['frames'] and 45 <= row['videoSeconds'] <= 60
          and abs(row['videoSeconds'] - row['audioSeconds']) < .1)
    if not ok:
        problems.append(row)
    print(row)
(ROOT / 'output/media-probe.json').write_text(json.dumps(report, indent=2) + '\n')
assert not problems, problems
print('PASS')
