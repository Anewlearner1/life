// plan.mjs lines            -> writes build/lines.json for voice.py
// plan.mjs docs             -> writes STORYBOARD.md and srt/*.srt from measured voice lengths
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {episodes, STAGES} from '../src/episodes.mjs';
import {timeline, FPS, LEAD} from '../src/timeline.mjs';

const root = new URL('..', import.meta.url).pathname;
if (process.argv[2] === 'lines') {
  await mkdir(root + 'build', {recursive: true});
  await writeFile(root + 'build/lines.json', JSON.stringify(episodes.flatMap(e =>
    e.shots.map((s, i) => ({key: `${e.id}-${String(i).padStart(2, '0')}`, en: s.en}))), null, 1));
} else {
  const durations = JSON.parse(await readFile(root + 'build/voice/durations.json', 'utf8'));
  const clock = f => `${String(Math.floor(f / FPS / 60)).padStart(2, '0')}:${(f / FPS % 60).toFixed(1).padStart(4, '0')}`;
  const stamp = f => `00:${String(Math.floor(f / FPS / 60)).padStart(2, '0')}:${(f / FPS % 60).toFixed(3).padStart(6, '0').replace('.', ',')}`;
  await mkdir(root + 'srt', {recursive: true});
  const timelines = episodes.map(e => ({e, t: timeline(e, durations)}));
  for (const [batch, file] of [[1, 'STORYBOARD.md'], [2, 'STORYBOARD-batch2.md'], [3, 'STORYBOARD-batch3.md'], [4, 'STORYBOARD-batch4.md'], [5, 'STORYBOARD-batch5.md']]) {
  const lines = timelines.filter(({e}) => Math.ceil(+e.id.slice(2) / 10) === batch);
  let md = `# AXON Batch ${batch}（${lines[0].e.id}–${lines.at(-1).e.id}）腳本與分鏡

規格：1080 × 1920、30 fps、英文女聲、英文與繁中雙語字幕。鈷藍半透明人體，只點亮目標肌群（亮色為示意，不代表肌電或用力程度）。
每支結構：提問開場 → 目標肌群環繞 → 準備姿勢 → 正確示範 → 錯誤慢動作 → 修正 → 正確重播 → 份量 → 下一步。

此文件由 \`src/${batch === 1 ? 'episodes' : 'batch' + batch}.mjs\` 產生；要改台詞或鏡頭請改該檔。

## 總表

| 集數 | 動作 | 目標肌群 | 正確提示 | 錯誤示範 | 長度 |
|---|---|---|---|---|---|
`;
  for (const {e, t} of lines) md += `| ${e.id} | ${e.zh} | ${e.muscleName[1]} | ${e.cue} | ${e.error} | ${t.seconds.toFixed(1)} 秒 |\n`;
  for (const {e, t} of lines) {
    md += `\n## ${e.id} ${e.zh}（${e.title}）\n\n${e.level}｜${e.gear}｜目標：${e.muscleName[1]}｜${t.seconds.toFixed(1)} 秒\n\n| 時間 | 段落 | 英文旁白與字幕 | 繁中字幕 | 鏡頭與動作 |\n|---|---|---|---|---|\n`;
    let srt = '';
    for (const s of t.shots) {
      md += `| ${clock(s.start)}–${clock(s.start + s.frames)} | ${STAGES[s.s][1]} | ${s.en} | ${s.zh} | ${s.note} |\n`;
      srt += `${s.index + 1}\n${stamp(s.start + Math.round(LEAD * FPS))} --> ${stamp(s.start + s.frames)}\n${s.en}\n${s.zh}\n\n`;
    }
    await writeFile(`${root}srt/${e.id}.srt`, '﻿' + srt);
  }
  await writeFile(root + file, md);
  }
  await writeFile(root + 'build/timeline.json', JSON.stringify(timelines.map(({e, t}) => ({id: e.id, lead: LEAD, frames: t.frames,
    shots: t.shots.map(({key, s, start, frames}) => ({key, s, start, frames}))}))));
  console.log(timelines.map(({e, t}) => `${e.id} ${t.seconds.toFixed(1)}s`).join(' | '));
}
