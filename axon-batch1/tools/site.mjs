// Writes site/data.js for the website and prints the cover-frame time of every episode.
import {readFileSync, writeFileSync} from 'node:fs';
import {episodes} from '../src/episodes.mjs';
const lines = new Map(JSON.parse(readFileSync('build/timeline.json')).map(t => [t.id, t]));
const out = episodes.map(e => {
  const t = lines.get(e.id);
  let last = '';
  const steps = [];
  for (const [i, s] of e.shots.entries()) {
    const at = t.shots.find(x => x.key === `${e.id}-${String(i).padStart(2, '0')}`);
    if (!at) throw new Error(`${e.id} shot ${i}`);
    if (s.s !== 'cta') steps.push([s.s, Math.round(at.start / 30 * 10) / 10, s.zh, s.en]);
    last = s.s;
  }
  const cover = t.shots.find(s => s.s === 'move');
  console.log(e.id.toLowerCase(), ((cover.start + cover.frames * .85) / 30).toFixed(2));
  return {id: e.id.toLowerCase(), zh: e.zh, en: e.title, level: e.level, gear: e.gear, muscle: e.muscleName[1],
    dose: e.dose, cue: e.cue, error: e.error, sec: Math.round(t.frames / 30), steps};
});
writeFileSync('site/data.js', 'const EPISODES = [\n' + out.map(e => '  ' + JSON.stringify(e)).join(',\n') + '\n];\n');
