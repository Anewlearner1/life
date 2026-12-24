"""Synthesize one clip per shot with Microsoft's online voice service and record clip lengths.

The spoken English lines are sent to speech.platform.bing.com.
Usage: python voice.py lines.json voice_dir   (lines.json: [{"key": "EP01-00", "en": "..."}])
"""
import asyncio
import json
import os
import ssl
import subprocess
import sys
from pathlib import Path

import edge_tts
import edge_tts.communicate
import edge_tts.voices

VOICE, RATE = 'en-US-AriaNeural', '+4%'

# Trust the system bundle (needed behind a TLS-inspecting proxy); verification stays on.
bundle = os.environ.get('SSL_CERT_FILE')
if bundle:
    edge_tts.communicate._SSL_CTX = edge_tts.voices._SSL_CTX = ssl.create_default_context(cafile=bundle)


def duration(path):
    return float(subprocess.check_output(
        ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)]))


async def main(lines_file, out_dir):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    limit = asyncio.Semaphore(4)
    durations = {}

    async def one(line):
        path = out / f"{line['key']}.mp3"
        stamp = out / f"{line['key']}.txt"
        wanted = f"{VOICE} {RATE} {line['en']}"
        if not path.exists() or not stamp.exists() or stamp.read_text() != wanted:
            async with limit:
                for attempt in range(4):
                    try:
                        await edge_tts.Communicate(line['en'], VOICE, rate=RATE,
                                                   proxy=os.environ.get('HTTPS_PROXY')).save(str(path))
                        break
                    except Exception:
                        if attempt == 3:
                            raise
                        await asyncio.sleep(2 ** attempt)
            stamp.write_text(wanted)
        durations[line['key']] = duration(path)

    await asyncio.gather(*[one(line) for line in json.loads(Path(lines_file).read_text())])
    (out / 'durations.json').write_text(json.dumps(durations, indent=1, sort_keys=True))
    print(f'{len(durations)} clips')


asyncio.run(main(*sys.argv[1:]))
