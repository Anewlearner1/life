"""Mix voice + synthesized music for each episode and mux it onto the silent render.

The music is generated here from sine tones and noise; no recordings are sampled.
Usage: python audio.py            (reads build/timeline.json, build/voice, build/video; writes output/)
"""
import json
import subprocess as sp
import sys
import wave
from pathlib import Path

import numpy as np

RATE = 48000
ROOT = Path(__file__).resolve().parent.parent
CHORDS = [[50, 57, 60, 65, 69], [46, 53, 57, 62, 65], [48, 55, 59, 62, 67], [45, 52, 55, 60, 64]]


def tone(note, seconds):
    t = np.arange(int(seconds * RATE)) / RATE
    return t, 2 * np.pi * 440 * 2 ** ((note - 69) / 12) * t


def add(track, at, signal):
    start = int(at * RATE)
    if start < len(track):
        track[start:start + len(signal)] += signal[:len(track) - start]


def music(seconds, seed):
    track = np.zeros(int(seconds * RATE))
    rng = np.random.default_rng(seed)
    for bar in range(int(seconds / 3) + 1):
        for j, note in enumerate(CHORDS[bar % 4]):
            t, x = tone(note, 3.4)
            envelope = (1 - np.exp(-9 * t)) * np.exp(-.9 * t) * np.clip((3.4 - t) / .3, 0, 1)
            add(track, bar * 3 + .03 * j, .016 * (np.sin(x) + .22 * np.sin(2 * x)) * envelope)
        for beat in range(8):
            u = np.arange(12000) / RATE
            at = bar * 3 + .375 * beat
            if beat in (0, 4):
                add(track, at, .034 * np.sin(2 * np.pi * (50 * u + 2 * (1 - np.exp(-40 * u)))) * np.exp(-20 * u))
            if beat % 2:
                add(track, at, .0032 * np.diff(rng.normal(size=len(u)), prepend=0) * np.exp(-55 * u))
    return track


def clip(path):
    raw = sp.check_output(['ffmpeg', '-v', 'error', '-i', str(path), '-af', 'highpass=f=90,acompressor=threshold=0.1:ratio=2.5:attack=8:release=90',
                           '-ar', str(RATE), '-ac', '1', '-f', 'f32le', '-'])
    signal = np.frombuffer(raw, dtype='<f4').astype(float)
    return signal * (.7 / max(np.abs(signal).max(), 1e-6))


def main(wanted):
    plans = json.loads((ROOT / 'build/timeline.json').read_text())
    (ROOT / 'build/audio').mkdir(parents=True, exist_ok=True)
    (ROOT / 'output').mkdir(exist_ok=True)
    for index, plan in enumerate(plans):
        if wanted and plan['id'] not in wanted:
            continue
        seconds = plan['frames'] / 30
        bed = music(seconds, index + 1)
        voice = np.zeros_like(bed)
        duck = np.ones_like(bed)
        for shot in plan['shots']:
            at = shot['start'] / 30 + plan['lead']
            signal = clip(ROOT / f"build/voice/{shot['key']}.mp3")
            add(voice, at, signal)
            duck[int(max(0, at - .15) * RATE):int((at + len(signal) / RATE + .15) * RATE)] = .42
            if shot['s'] in ('error', 'fix', 'dose'):
                note = {'error': 64, 'fix': 76, 'dose': 81}[shot['s']]
                t, x = tone(note, .5)
                add(bed, shot['start'] / 30, .04 * np.sin(x) * np.exp(-8 * t))
        window = np.ones(int(.2 * RATE)) / int(.2 * RATE)
        duck = np.convolve(duck, window, mode='same')
        mix = bed * duck + voice
        mix[:RATE // 10] *= np.linspace(0, 1, RATE // 10)
        mix[-RATE * 2:] *= np.linspace(1, 0, RATE * 2)
        wav = ROOT / f"build/audio/{plan['id']}.wav"
        with wave.open(str(wav), 'wb') as out:
            out.setparams((1, 2, RATE, 0, 'NONE', 'NONE'))
            out.writeframes((np.clip(mix, -1, 1) * 32700).astype('<i2').tobytes())
        sp.run(['ffmpeg', '-v', 'error', '-xerror', '-y', '-i', str(ROOT / f"build/video/{plan['id']}.mp4"), '-i', str(wav),
                '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', 'loudnorm=I=-15:TP=-1.5:LRA=11', '-ar', str(RATE), '-ac', '2',
                '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart',
                '-metadata', 'comment=Anatomy adapted from Z-Anatomy (Gauthier Kervyn and contributors), CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0/',
                str(ROOT / f"output/AXON-{plan['id']}.mp4")], check=True)
        print(plan['id'], 'mixed')


main(sys.argv[1:])
