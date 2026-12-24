// Pure pose solver for the floor postures (no rendering, so Node can validate every frame).
// Rest space = anatomical standing: +Y up, +Z front, +X the body's left.
import {Vector3, Matrix4, Quaternion, MathUtils} from 'three';
import {pivots as P, matrix, solveIK, limits} from '../axon/src/pose.mjs';

const {clamp, lerp, smoothstep, degToRad} = MathUtils;
export const vec = (x, y, z) => new Vector3(x, y, z);
const X = vec(1, 0, 0), Y = vec(0, 1, 0), Z = vec(0, 0, 1);
const qx = d => new Quaternion().setFromAxisAngle(X, degToRad(d));
const qy = d => new Quaternion().setFromAxisAngle(Y, degToRad(d));
const qz = d => new Quaternion().setFromAxisAngle(Z, degToRad(d));
const about = (point, q) => matrix(point, point, q);
export const SIDES = {l: 1, r: -1};
export const LENGTHS = {
  thigh: P.thighl.distanceTo(P.shinl), shin: P.shinl.distanceTo(P.footl),
  upper: P.upperl.distanceTo(P.forel), fore: P.forel.distanceTo(P.handl),
};
export const gauss = (y, mid, width) => Math.exp(-(((y - mid) / width) ** 2));
const SPINE_Z = -.04;

// Soft-tissue deformation in rest space. kind: 'skin' | 'muscle' | 'diaphragm' | 'bone'.
export function deformRest(v, kind, p) {
  const {x, y, z} = v;
  const trunk = Math.abs(x) < .23 && y > .9 && y < 1.5;
  if (trunk) {
    const rib = gauss(y, 1.19, .085) * p.inhale * (p.strain > 0 ? .5 : 1);
    v.x *= 1 + .16 * rib;
    v.z = SPINE_Z + (v.z - SPINE_Z) * (1 + .12 * rib);
    const waist = gauss(y, 1.02, .085) * p.brace * (kind === 'bone' ? 0 : 1);
    v.x *= 1 - .10 * waist;
    v.z = SPINE_Z + (v.z - SPINE_Z) * (1 - .12 * waist);
    if (kind === 'skin' && z > 0) v.z += .022 * p.inhale * gauss(y, 1.04, .09) * (1 - p.brace);
    if (z > 0) v.z += .035 * p.strain * gauss(y, 1.19, .07);
    // Prone breathing lifts the back and flanks, since the front rests on the mat.
    if (p.prone && z < SPINE_Z) v.z -= .02 * p.inhale * gauss(y, 1.08, .12);
  }
  if (kind === 'diaphragm') v.y -= .032 * p.inhale * smoothstep(y, 1.08, 1.21);
  if (y > 1.30 && y < 1.47) v.y += .055 * p.shrug * smoothstep(y, 1.30, 1.41);
  // arch: + moves the lumbar curve forward; round: moves the whole back backward (kyphosis).
  if (y > .9 && y < 1.4) v.z += p.arch * gauss(y, 1.045, .085) - p.round * .085 * gauss(y, 1.13, .16);
  return v;
}

const SPINE = [[.93, 'pelvis'], [.977, 'lumbar5'], [1.012, 'lumbar4'], [1.04, 'lumbar3'],
  [1.069, 'lumbar2'], [1.099, 'lumbar1'], [1.165, 'chest']];
// Blend the two neighbouring spine transforms for a soft-tissue point at rest height y.
export function spineBlend(rest, y) {
  if (y <= SPINE[0][0]) return [SPINE[0][1], SPINE[0][1], 0];
  for (let i = 1; i < SPINE.length; i++) {
    if (y <= SPINE[i][0]) return [SPINE[i - 1][1], SPINE[i][1], (y - SPINE[i - 1][0]) / (SPINE[i][0] - SPINE[i - 1][0])];
  }
  return ['chest', 'chest', 0];
}

const swing = (base, restA, restB, a, b) => {
  const from = restB.clone().sub(restA).normalize().applyQuaternion(base);
  return new Quaternion().setFromUnitVectors(from, b.clone().sub(a).normalize()).multiply(base);
};
// Orientation from finger direction and palm normal. Rest hand: fingers down, palm forward.
function handQ(fingers, palm) {
  const basis = (f, n) => {
    const a = f.clone().normalize();
    const b = n.clone().addScaledVector(a, -n.dot(a)).normalize();
    return new Matrix4().makeBasis(a, b, a.clone().cross(b));
  };
  return new Quaternion().setFromRotationMatrix(
    basis(fingers, palm).multiply(basis(vec(0, -1, 0), Z).transpose()));
}

// Base transform per posture: where the rib cage (or whole body) sits on the floor.
export const BASE = {
  supine: {q: qx(-90), at: vec(0, .128 + P.chest.z, 1.0 - P.chest.y)},
  prone: {q: qx(90), at: vec(0, .130 - P.chest.z, P.chest.y - 1.0)},
  side: {q: qz(90).multiply(qx(-90)), at: vec(.02, .20, 1.0 - P.chest.y)},
  quad: {q: qx(77), at: vec(0, .545, P.chest.y - 1.12)},
};

export const defaults = {inhale: 0, shrug: 0, brace: 0, strain: 0, neck: 0, tilt: 0, lift: 0, round: 0,
  roll: 0, fallR: 0, fallL: 0, slideR: 0, slideL: 0, marchR: 0, marchL: 0, wave: 0,
  clockX: 0, clockY: 0, circle: 0, clockShow: 0,
  // Batch 2: dead-bug limbs, plank, quadruped reaches.
  up: 0, overR: 0, overL: 0, pull: 0, table: 0, tapR: 0, tapL: 0, extR: 0, extL: 0,
  sit: 0, sag: 0, lever: 0, rock: 0, armR: 0, armL: 0, legR: 0, legL: 0, twist: 0};

// Points in the body's side plane, as world (y, z). Plank: trunk hangs between elbow and knee/foot.
const HIP = vec(0, P.thighl.y, P.thighl.z), SHOULDER = vec(0, P.upperl.y, P.upperl.z);
const TRUNK = HIP.distanceTo(SHOULDER);
const ELBOW_Y = .045;
export function plankFrame(episode, s) {
  const onKnees = episode.support === 'knee';
  const root = onKnees ? vec(0, .055, -.62) : vec(0, .172, -.95);
  const leg = onKnees ? LENGTHS.thigh : LENGTHS.thigh + LENGTHS.shin - .002;
  const rise = onKnees ? lerp(15.5, 52, s.sit) : lerp(6.3, 5.2, s.lever) - 4.6 * s.sag;
  const point = (from, length, deg) => from.clone().add(vec(0, length * Math.sin(degToRad(deg)), length * Math.cos(degToRad(deg))));
  // Elbow position comes from the ideal straight line, so it never moves with the error.
  const line = onKnees ? 15.5 : 6.3;
  const ideal = point(root, leg + TRUNK, line);
  const elbow = vec(0, ELBOW_Y, ideal.z + .15 * s.lever);
  const hip = point(root, leg, rise);
  // Shoulder = intersection of trunk length from the hip and upper-arm length from the elbow.
  const gap = elbow.clone().sub(hip), d = Math.min(gap.length(), TRUNK + LENGTHS.upper - .001);
  const along = (TRUNK ** 2 - LENGTHS.upper ** 2 + d * d) / (2 * d);
  const off = Math.sqrt(Math.max(0, TRUNK ** 2 - along ** 2));
  const u = gap.normalize();
  const shoulder = hip.clone().addScaledVector(u, along).add(vec(0, u.z * off, -u.y * off));
  return {root, hip, shoulder, elbow};
}
const pitchOf = (a, b) => Math.atan2(b.z - a.z, b.y - a.y);
const legDir = deg => vec(0, Math.cos(degToRad(deg)), Math.sin(degToRad(deg)));

export function solve(episode, state, time = 0) {
  const s = {...defaults, ...state};
  const posture = episode.posture;
  const T = {}, joints = {};
  const tilt = clamp(s.tilt + s.clockY * .9, -1.3, 1.3);
  const soft = {inhale: s.inhale, shrug: s.shrug, brace: s.brace, strain: s.strain, round: s.round,
    arch: posture === 'supine' ? .010 - (tilt > 0 ? tilt * .020 : tilt * .055)
      : posture === 'plank' ? .055 * s.sag : posture === 'quad' && tilt < 0 ? -.05 * tilt : 0, prone: posture === 'prone'};

  // ---- trunk -------------------------------------------------------------
  const plank = posture === 'plank' ? plankFrame(episode, s) : null;
  const base = BASE[posture] ?? {q: qx(MathUtils.radToDeg(pitchOf(plank.hip, plank.shoulder) - pitchOf(HIP, SHOULDER)))};
  let anchor = plank ? matrix(HIP, plank.hip, base.q) : matrix(P.chest, base.at, base.q);
  const restingShoulder = SHOULDER.clone().applyMatrix4(anchor);
  // Planted quadruped: knees stay put and the hips swing back over them.
  let hipGoal, kneeZ;
  if (episode.planted) {
    const hip = HIP.clone().applyMatrix4(anchor);
    const start = Math.acos(clamp((hip.y - .055) / LENGTHS.thigh, -1, 1));
    kneeZ = hip.z - LENGTHS.thigh * Math.sin(start);
    const swingBack = lerp(-start, degToRad(42), s.rock);
    hipGoal = vec(0, .055 + LENGTHS.thigh * Math.cos(swingBack), kneeZ - LENGTHS.thigh * Math.sin(swingBack));
    anchor.multiply(about(vec(0, 1.2, -.03), qy(-24 * s.twist)));
  }
  if (posture === 'supine') anchor.multiply(about(vec(0, 1.2, -.12), qy(-s.roll * 11 + s.clockX * 2)));
  if (posture === 'side') anchor.multiply(about(vec(0, 1.2, -.03), qy(40 * s.roll)));
  const pelvisQ = posture === 'supine'
    ? qy(-16 * s.roll + 9 * s.clockX).multiply(qx(-11 * tilt))
    : posture === 'quad' ? qy(15 * s.twist).multiply(qx(-20 * s.round - (tilt < 0 ? 9 * tilt : 0))) : posture === 'side' ? qy(8 * s.roll) : new Quaternion();
  const sacrum = vec(0, .90, -.10);
  const pelvisLocal = about(sacrum, pelvisQ);
  if (hipGoal) {
    const hip = HIP.clone().applyMatrix4(anchor.clone().multiply(pelvisLocal));
    anchor.premultiply(new Matrix4().makeTranslation(0, hipGoal.y - hip.y, hipGoal.z - hip.z));
    // Hands stay planted: if the arms run out of length, the chest lowers around the hips.
    const wrist = vec(0, .085, restingShoulder.z + .015), reach = LENGTHS.upper + LENGTHS.fore - .012;
    const lowered = deg => about(hipGoal, qx(deg)).multiply(anchor);
    const over = deg => SHOULDER.clone().applyMatrix4(lowered(deg)).distanceTo(wrist) > reach;
    if (over(0)) {
      let low = 0, high = 30;
      for (let i = 0; i < 24; i++) { const mid = (low + high) / 2; if (over(mid)) low = mid; else high = mid; }
      anchor.copy(lowered(high));
    }
  }
  const bridge = about(vec(0, 1.25, -.10), qx(-15 * s.lift));
  T.chest = anchor;
  T.pelvis = anchor.clone().multiply(bridge).multiply(pelvisLocal);
  for (let i = 1; i <= 5; i++) {
    const key = 'lumbar' + i, w = i / 6, rest = P[key];
    const q = new Quaternion().slerp(pelvisQ, w);
    const at = rest.clone().lerp(rest.clone().applyMatrix4(pelvisLocal), w);
    T[key] = anchor.clone().multiply(bridge).multiply(matrix(rest, at, q));
  }
  let headQ = new Quaternion();
  if (posture === 'prone') headQ = qx(-9 - 38 * s.neck);
  if (posture === 'supine') headQ = qx(-10 * s.shrug - 8 * s.strain);
  if (posture === 'quad') headQ = qx(-6 + 26 * s.round);
  if (posture === 'side') headQ = qz(7);
  T.head = T.chest.clone().multiply(about(P.head, headQ));
  if (posture === 'prone') T.head = T.chest.clone().multiply(about(vec(0, 1.47, -.04), headQ));
  const baseQ = new Quaternion().setFromRotationMatrix(anchor);
  const pelvisWorldQ = new Quaternion().setFromRotationMatrix(T.pelvis);

  // ---- legs --------------------------------------------------------------
  for (const [side, sign] of Object.entries(SIDES)) {
    const S = side.toUpperCase();
    const hipRest = P['thigh' + side], kneeRest = P['shin' + side], ankleRest = P['foot' + side];
    const hip = hipRest.clone().applyMatrix4(T.pelvis);
    let knee, ankle, footQ;
    if (posture === 'supine') {
      const slide = s['slide' + S], march = s['march' + S], fall = s['fall' + S];
      const hipZ = hipRest.clone().applyMatrix4(anchor).z;
      const target = vec(sign * .095, .078 + .016 * slide + .13 * march, hipZ + .535 + .245 * slide - .07 * march);
      const open = degToRad(58 * fall);
      const wave = s.wave * Math.sin(time * Math.PI * 1.3);
      const pole = vec(sign * Math.sin(open) + .65 * wave, Math.cos(open), 0).normalize();
      const ik = solveIK(hip, target, pole, LENGTHS.thigh, LENGTHS.shin, limits.knee);
      knee = ik.middle; ankle = ik.end;
      footQ = qz(-sign * 26 * fall - 16 * wave).multiply(qx(-34 * slide - 6 * march));
      if (s.table > 0) {
        const tap = s['tap' + S], ext = s['ext' + S];
        const a = 55 * tap + 64 * ext, b = 90 + 55 * tap - 22 * ext;
        const thighDir = knee.clone().sub(hip).normalize().lerp(legDir(a), s.table).normalize();
        const shinDir = ankle.clone().sub(knee).normalize().lerp(legDir(b), s.table).normalize();
        knee = hip.clone().addScaledVector(thighDir, LENGTHS.thigh);
        ankle = knee.clone().addScaledVector(shinDir, LENGTHS.shin);
        footQ.slerp(qx(b - 180 + 18 * (1 - tap)), s.table);
      }
    } else if (posture === 'quad') {
      const drop = hip.y - .055, side_ = sign * .09 - hip.x;
      knee = vec(sign * .09, .055, hip.z - Math.sqrt(Math.max(0, LENGTHS.thigh ** 2 - drop ** 2 - side_ ** 2)));
      knee = hip.clone().addScaledVector(knee.sub(hip).normalize(), LENGTHS.thigh);
      ankle = knee.clone().addScaledVector(vec(0, .02, -1).normalize(), LENGTHS.shin);
      footQ = qx(163);
      if (episode.planted) {
        const reach = s['leg' + S];
        knee = vec(hip.x + sign * .034, .055, kneeZ);
        const down = knee.sub(hip).normalize();
        const angle = lerp(Math.atan2(-down.z, -down.y), degToRad(90), reach);
        const thighDir = vec(down.x * (1 - Math.min(1, reach)), -Math.cos(angle), -Math.sin(angle)).normalize();
        const shinDir = vec(0, .02 + .32 * Math.max(0, reach - 1), -1).normalize();
        knee = hip.clone().addScaledVector(thighDir, LENGTHS.thigh);
        ankle = knee.clone().addScaledVector(shinDir, LENGTHS.shin);
        footQ = qx(lerp(163, 98, clamp(reach, 0, 1)));
      }
    } else if (posture === 'plank') {
      const goal = vec(sign * (P.shinl.x), plank.root.y, plank.root.z);
      if (episode.support === 'knee') {
        knee = hip.clone().addScaledVector(goal.sub(hip).normalize(), LENGTHS.thigh);
        ankle = knee.clone().addScaledVector(vec(0, .02, -1).normalize(), LENGTHS.shin);
        footQ = qx(163);
      } else {
        const ik = solveIK(hip, goal, vec(0, -1, 0), LENGTHS.thigh, LENGTHS.shin, limits.knee);
        knee = ik.middle; ankle = ik.end;
        footQ = qx(60);
      }
    } else if (posture === 'prone') {
      knee = hip.clone().addScaledVector(vec(sign * .05, -.11, -1).normalize(), LENGTHS.thigh);
      ankle = knee.clone().addScaledVector(vec(sign * .03, -.05, -1).normalize(), LENGTHS.shin);
      footQ = base.q.clone().multiply(qx(68));
    } else {
      const top = side === 'l';
      const toward = (from, y, along, length) => {
        const dy = y - from.y;
        const rest = Math.sqrt(Math.max(0, length * length - dy * dy));
        const flat = vec(along.x, 0, along.z).normalize().multiplyScalar(rest);
        return from.clone().add(flat.setY(dy));
      };
      knee = toward(hip, top ? .21 : .085, vec(-.71, 0, .71), LENGTHS.thigh);
      ankle = toward(knee, top ? .155 : .075, vec(.66, 0, .75), LENGTHS.shin);
      footQ = base.q.clone().multiply(qx(10));
    }
    const thighBase = posture === 'quad' || posture === 'plank' || posture === 'side' ? baseQ : pelvisWorldQ;
    const thighQ = swing(thighBase, hipRest, kneeRest, hip, knee);
    const shinQ = swing(thighQ, kneeRest, ankleRest, knee, ankle);
    T['thigh' + side] = matrix(hipRest, hip, thighQ);
    T['shin' + side] = matrix(kneeRest, knee, shinQ);
    T['foot' + side] = matrix(ankleRest, ankle, footQ);
    const patella = P['patella' + side], patellaQ = thighQ.clone().slerp(shinQ, .48);
    T['patella' + side] = matrix(patella, knee.clone().add(patella.clone().sub(kneeRest).applyQuaternion(patellaQ)), patellaQ);
    Object.assign(joints, {['hip' + side]: hip, ['knee' + side]: knee, ['ankle' + side]: ankle});
  }

  // ---- arms --------------------------------------------------------------
  for (const [side, sign] of Object.entries(SIDES)) {
    const S = side.toUpperCase();
    const a = P['upper' + side], b = P['fore' + side], c = P['hand' + side];
    const shoulder = a.clone().add(vec(0, .05 * s.shrug, 0)).applyMatrix4(T.chest);
    const chestPoint = (x, y, z) => deformRest(vec(x, y, z), 'bone', soft).applyMatrix4(T.chest);
    const dir = (x, y, z) => vec(x, y, z).applyQuaternion(new Quaternion().setFromRotationMatrix(T.chest));
    let target, pole, fingers, palm;
    switch (episode.arms) {
      case 'ribs':
        target = chestPoint(sign * .175, 1.185, .075);
        pole = vec(sign, -.7, -.1); fingers = dir(-sign * .9, -.15, .42); palm = dir(-sign * .5, 0, -.85);
        break;
      case 'hips':
        target = vec(sign * .17, .93, .115).applyMatrix4(T.pelvis);
        pole = vec(sign, .1, -.3); fingers = dir(-sign * .65, -.75, .1); palm = dir(0, 0, -1);
        break;
      case 'forehead':
        target = vec(sign * .075, side === 'l' ? .085 : .07, .585);
        pole = vec(sign, .25, -.15); fingers = vec(-sign, .2, .12); palm = vec(-sign * .2, -1, 0);
        break;
      case 'support':
        target = vec(sign * .17, .085, (episode.planted ? restingShoulder.z : shoulder.z) + .015);
        pole = vec(sign * .25, 0, -1); fingers = vec(0, .22, 1); palm = vec(0, -1, .22);
        if (s['arm' + S] > 0) {
          // Sweep the arm forward around the shoulder rather than straight through it.
          const k = s['arm' + S], from = target.clone().sub(shoulder);
          const angle = lerp(Math.atan2(from.z, -from.y), degToRad(92), k);
          const length = lerp(Math.hypot(from.y, from.z), .52, Math.min(1, k * 2.5));
          target = shoulder.clone().add(vec(lerp(from.x, 0, k), -Math.cos(angle) * length, Math.sin(angle) * length));
          palm.lerp(vec(-sign, -.4, 0), k); fingers.lerp(vec(0, .02, 1), k);
        }
        break;
      case 'bug': {
        const angle = degToRad(-90 + 90 * s.up + 76 * s['over' + S] + (episode.band ? 24 * s.up - 68 * s.pull : 0));
        const along = vec(sign * .06 * (1 - s.up), Math.cos(angle), -Math.sin(angle)).normalize();
        target = shoulder.clone().addScaledVector(along, .528);
        target.y = Math.max(target.y, .085);
        pole = vec(sign, -.2, 0); fingers = along; palm = vec(-sign, 0, 0);
        if (s.up < 1) palm.lerp(vec(0, -1, 0), 1 - s.up);
        break;
      }
      case 'forearm': {
        const elbow = shoulder.clone().add(vec(sign * .008, plank.elbow.y - shoulder.y, plank.elbow.z - shoulder.z)
          .normalize().multiplyScalar(LENGTHS.upper));
        target = elbow.clone().add(vec(-sign * .10, .035, 1).normalize().multiplyScalar(LENGTHS.fore));
        pole = elbow.clone().sub(shoulder); fingers = vec(-sign * .1, .22, 1); palm = vec(0, -1, .22);
      }
        break;
      case 'side':
        if (side === 'r') {
          target = vec(-.09, .075, -.71);
          pole = vec(-1, .3, 0); fingers = vec(-.3, .2, -1); palm = vec(0, 1, 0);
        } else {
          target = chestPoint(.205, 1.19, .065);
          pole = dir(.6, .1, -.8); fingers = dir(-.25, -.35, .9); palm = dir(-1, 0, 0);
        }
        break;
      default:
        target = vec(sign * .275, .082, shoulder.z + .50);
        pole = vec(sign, .15, 0); fingers = vec(sign * .1, .24, 1); palm = vec(0, -1, .24);
    }
    const ik = solveIK(shoulder, target, pole, LENGTHS.upper, LENGTHS.fore, [2, 150]);
    const upperQ = swing(baseQ, a, b, shoulder, ik.middle);
    T['upper' + side] = matrix(a, shoulder, upperQ);
    T['fore' + side] = matrix(b, ik.middle, swing(upperQ, b, c, ik.middle, ik.end));
    T['hand' + side] = matrix(c, ik.end, handQ(fingers, palm));
    Object.assign(joints, {['shoulder' + side]: shoulder, ['elbow' + side]: ik.middle,
      ['wrist' + side]: ik.end, ['reach' + side]: ik.end.distanceTo(target)});
  }
  return {T, joints, soft, state: s};
}

const ease = x => .5 - .5 * Math.cos(Math.PI * clamp(x, 0, 1));

// Pose state at a frame: ease from where the previous shot ended to this shot's targets.
export function stateAt(plan, frame) {
  let state = {...defaults};
  for (const shot of plan.shots) {
    const end = shot.start + shot.frames;
    const seconds = shot.frames / 30;
    const slow = shot.s === 'error';
    const move = shot.move ?? (slow ? seconds * .82 : Math.min(2.4, seconds * .8));
    const last = frame < end || shot === plan.shots.at(-1);
    const u = last ? (frame - shot.start) / 30 : seconds;
    const next = {...state};
    let circling = 0;
    for (const [key, value] of Object.entries(shot.set)) {
      if (Array.isArray(value)) {
        const keys = [state[key], ...value];
        const span = seconds * .92;
        const pos = clamp(u / span, 0, 1) * value.length;
        const i = Math.min(value.length - 1, Math.floor(pos));
        next[key] = lerp(keys[i], keys[i + 1], ease(pos - i));
      } else if (key === 'circle') {
        const progress = clamp(u / (seconds * .92), 0, 1);
        next[key] = lerp(state[key], value, progress);
        if (value !== state[key]) circling = Math.min(1, progress * 6, (1 - progress) * 6);
      } else next[key] = lerp(state[key], value, ease(u / move));
    }
    if (circling > 0) {
      next.clockX = Math.sin(next.circle * Math.PI * 2) * circling * .85;
      next.clockY = Math.cos(next.circle * Math.PI * 2) * circling * .85;
    }
    state = next;
    if (last) return {state, shot};
  }
}
