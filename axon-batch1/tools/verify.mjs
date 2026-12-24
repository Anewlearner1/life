// Numerical acceptance checks on every frame of every episode.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {NodeIO} from '@gltf-transform/core';
import {Vector3, Matrix4} from 'three';
import {episodes} from '../src/episodes.mjs';
import {timeline, FPS, LEAD} from '../src/timeline.mjs';
import {solve, stateAt, LENGTHS, deformRest} from '../src/rig.mjs';

const root = new URL('..', import.meta.url).pathname;
const durations = JSON.parse(await readFile(root + 'build/voice/durations.json', 'utf8'));
const meta = JSON.parse(await readFile(root + 'axon/public/assets/anatomy.json', 'utf8'));
const doc = await new NodeIO().read(root + 'axon/public/assets/anatomy.glb');
const byBone = {};
for (const node of doc.getRoot().listNodes()) {
  const bone = meta.parts[node.getName()]?.bone;
  if (!bone) continue;
  const array = node.getMesh().listPrimitives()[0].getAttribute('POSITION').getArray();
  const world = new Matrix4().fromArray(node.getWorldMatrix());
  for (let i = 0; i < array.length; i += 3) (byBone[bone] ??= []).push(new Vector3().fromArray(array, i).applyMatrix4(world));
}
const TRUNK = new Set(['pelvis', 'chest', 'lumbar1', 'lumbar2', 'lumbar3', 'lumbar4', 'lumbar5']);

// Optional argument: comma-separated ids, so parts can run side by side.
const wanted = process.argv[2]?.split(',');
const report = [];
for (const episode of episodes.filter(e => !wanted || wanted.includes(e.id))) {
  const plan = timeline(episode, durations);
  const m = {id: episode.id, seconds: +plan.seconds.toFixed(2), frames: plan.frames, maxSegmentErrorM: 0,
    maxReachGapM: 0, maxJointStepM: 0, lowestBoneM: Infinity, lowestBone: '', minVoiceMarginS: Infinity};
  assert.ok(plan.seconds >= 45 && plan.seconds <= 60, episode.id + ' must run 45–60 s, got ' + plan.seconds);
  for (const s of plan.shots) m.minVoiceMarginS = Math.min(m.minVoiceMarginS, +(s.frames / FPS - LEAD - s.voice).toFixed(3));
  assert.ok(m.minVoiceMarginS > 0, episode.id + ' voice overruns its shot');
  let previous;
  for (let f = 0; f < plan.frames; f++) {
    const {state} = stateAt(plan, f);
    assert.ok(Object.values(state).every(Number.isFinite), 'bad state');
    const solved = solve(episode, state, f / FPS);
    const j = solved.joints;
    for (const side of ['l', 'r']) {
      for (const [a, b, length] of [['hip', 'knee', 'thigh'], ['knee', 'ankle', 'shin'], ['shoulder', 'elbow', 'upper'], ['elbow', 'wrist', 'fore']]) {
        m.maxSegmentErrorM = Math.max(m.maxSegmentErrorM, Math.abs(j[a + side].distanceTo(j[b + side]) - LENGTHS[length]));
      }
      m.maxReachGapM = Math.max(m.maxReachGapM, j['reach' + side]);
    }
    if (previous) for (const key of Object.keys(j)) {
      if (j[key].isVector3) m.maxJointStepM = Math.max(m.maxJointStepM, j[key].distanceTo(previous[key]));
    }
    previous = j;
    if (f % 15 === 0 || f === plan.frames - 1) {
      for (const [bone, points] of Object.entries(byBone)) {
        const v = new Vector3();
        for (let i = 0; i < points.length; i += 3) {
          v.copy(points[i]);
          if (TRUNK.has(bone)) deformRest(v, 'bone', solved.soft);
          v.applyMatrix4(solved.T[bone]);
          if (v.y < m.lowestBoneM) { m.lowestBoneM = v.y; m.lowestBone = bone; }
        }
      }
    }
  }
  for (const k of ['maxSegmentErrorM', 'maxReachGapM', 'maxJointStepM', 'lowestBoneM']) m[k] = +m[k].toFixed(4);
  report.push(m);
}
await mkdir(root + 'output', {recursive: true});
if (!wanted) await writeFile(root + 'output/verify-report.json', JSON.stringify(report, null, 2) + '\n');
for (const m of report) console.log(JSON.stringify(m));
const failed = report.filter(m => m.maxSegmentErrorM > .001 || m.maxReachGapM > .03 || m.maxJointStepM > .05 || m.lowestBoneM < -.02);
assert.deepEqual(failed.map(m => m.id), [], 'episodes outside tolerance');
console.log('PASS');
