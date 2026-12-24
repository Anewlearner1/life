// Batch 4 poses: curl-ups, reverse crunch, bridges and the side-plank knee drive.
// rig.mjs calls these only for episodes that carry a `kit`, so other episodes are untouched.
import {Vector3, Matrix4, Quaternion, MathUtils} from 'three';
import {pivots as P, matrix, solveIK, limits} from '../axon/src/pose.mjs';

const {lerp, clamp, degToRad} = MathUtils;
const vec = (x, y, z) => new Vector3(x, y, z);
const turn = (x, y, z) => d => new Quaternion().setFromAxisAngle(vec(x, y, z), degToRad(d));
const qx = turn(1, 0, 0), qy = turn(0, 1, 0), qz = turn(0, 0, 1);
const about = (point, q) => matrix(point, point, q);
const THIGH = P.thighl.distanceTo(P.shinl), SHIN = P.shinl.distanceTo(P.footl);
const ARM = P.upperl.distanceTo(P.forel) + P.forel.distanceTo(P.handl);
const SACRUM = vec(0, .90, -.10), HIP = vec(0, P.thighl.y, P.thighl.z), SHOULDER = vec(0, P.upperl.y, P.upperl.z);

export const b4Defaults = {b4Curl: 0, b4Turn: 0, b4Tail: 0, b4Chin: 0, b4Pull: 0, b4Fling: 0, tuckR: 0, tuckL: 0,
  b4Lift: 0, b4Cave: 0, b4Dip: 0, b4StagR: 0, b4StagL: 0, b4Drive: 0, b4Single: 0, b4Turnout: 0, b4Prone: 0};

// Bridge: heels sit under the knees at the top; a staggered foot moves further away.
const FOOT_Z = .52, FOOT_Y = .078, WIDTH = .10;
const footGoal = (s, side, sign) => vec(sign * WIDTH, FOOT_Y, FOOT_Z + .13 * s['b4Stag' + side.toUpperCase()]);
const kneePole = (s, sign) => vec(-sign * .15 * s.b4Cave, 1, 0);

// `rest` is the chest matrix of the plain supine posture.
export function trunkB4(episode, s, rest, tilt) {
  if (episode.kit === 'curl') {
    const chest = rest.clone().multiply(about(vec(0, 1.11, -.10), qx(29 * s.b4Curl)))
      .multiply(about(vec(0, 1.2, -.09), qy(24 * s.b4Turn)));
    const pelvis = rest.clone().multiply(about(vec(0, 1.05, -.10), qx(-27 * s.b4Tail))).multiply(about(SACRUM, qx(-11 * tilt)));
    return {chest, pelvis, head: headB4(s, chest)};
  }
  if (episode.kit === 'prone') { // pelvis and legs stay down; the ribs float up from the waist
    const chest = rest.clone().multiply(about(vec(0, 1.08, -.04), qx(-13 * s.b4Prone)));
    return {chest, pelvis: rest.clone(), head: chest.clone().multiply(about(vec(0, 1.47, -.04), qx(-9 - 38 * s.neck)))};
  }
  if (episode.kit !== 'bridge') return null;
  const build = angle => {
    // The upper back takes a little less of the angle than the pelvis; contact stays at the shoulder blades.
    const lift = new Matrix4().makeTranslation(0, .02 * clamp(angle / 20, 0, 1), 0);
    const chest = lift.multiply(rest).multiply(about(vec(0, 1.37, -.10), qx(-.84 * angle)));
    const pelvis = chest.clone().multiply(about(SACRUM, qx(-.24 * angle - 11 * tilt)));
    return {chest, pelvis};
  };
  // Top of the bridge = the angle where shoulder, hip and knee fall on one line.
  const bend = angle => {
    const {chest, pelvis} = build(angle);
    const a = SHOULDER.clone().applyMatrix4(chest), h = HIP.clone().applyMatrix4(pelvis);
    const k = solveIK(h, vec(h.x, FOOT_Y, FOOT_Z), vec(0, 1, 0), THIGH, SHIN, limits.knee).middle;
    return (h.y - a.y) * (k.z - a.z) - (k.y - a.y) * (h.z - a.z);
  };
  let low = 0, high = 45;
  for (let i = 0; i < 24; i++) { const mid = (low + high) / 2; if (bend(mid) < 0) low = mid; else high = mid; }
  const now = build(low * s.b4Lift);
  now.pelvis.multiply(about(vec(0, 1.0, -.03), qy(19 * s.b4Dip)));
  // The head stays on the mat while the neck flexes.
  const flat = rest.clone().multiply(new Matrix4().makeTranslation(0, 0, 0));
  now.head = flat;
  return now;
}

function headB4(s, chest) {
  const neck = vec(0, 1.45, -.04);
  // Chin poke: the lower neck flexes while the skull tips back. Pull: the whole neck folds forward.
  return chest.clone()
    .multiply(about(neck, qx(9 * s.b4Curl + 27 * s.b4Chin + 24 * s.b4Pull)))
    .multiply(about(P.head, qx(5 * s.b4Curl - 34 * s.b4Chin + 20 * s.b4Pull)));
}

export function legB4(episode, s, side, sign, hip) {
  if (episode.kit !== 'bridge') return null;
  const march = s['march' + side.toUpperCase()];
  const goal = footGoal(s, side, sign).add(vec(0, .11 * march, -.02 * march));
  const ik = solveIK(hip, goal, kneePole(s, sign), THIGH, SHIN, limits.knee);
  if (side === 'r' && s.b4Single > 0) { // free leg: straight, thigh parallel to the other thigh
    const k = s.b4Single, thigh = ik.middle.clone().sub(hip).normalize();
    thigh.x -= .28 * s.b4Turnout; thigh.normalize();
    const shin = ik.end.clone().sub(ik.middle).normalize().lerp(thigh, k).normalize();
    const knee = hip.clone().addScaledVector(thigh, THIGH);
    const pitch = new Quaternion().setFromUnitVectors(vec(0, -1, 0), thigh).multiply(qy(-38 * s.b4Turnout)).multiply(qx(18));
    return {knee, ankle: knee.clone().addScaledVector(shin, SHIN), footQ: new Quaternion().slerp(pitch, k)};
  }
  return {knee: ik.middle, ankle: ik.end, footQ: new Quaternion()};
}

// Top leg of the side plank: the thigh swings forward while the shin stays parallel to the body.
export function driveLeg(s, hip, knee, ankle) {
  const along = ankle.clone().sub(hip).normalize(), front = vec(-1, 0, 0);
  front.addScaledVector(along, -front.dot(along)).normalize();
  const a = degToRad(92 * s.b4Drive);
  const k = hip.clone().addScaledVector(along, THIGH * Math.cos(a)).addScaledVector(front, THIGH * Math.sin(a));
  k.y += .02 * s.b4Drive;
  k.sub(hip).setLength(THIGH).add(hip);
  return {knee: k, ankle: k.clone().addScaledVector(along, SHIN)};
}

export function armB4(episode, s, side, sign, shoulder, joints, T, restShoulder) {
  const headDir = (x, y, z) => vec(x, y, z).applyQuaternion(new Quaternion().setFromRotationMatrix(T.head));
  const chestDir = (x, y, z) => vec(x, y, z).applyQuaternion(new Quaternion().setFromRotationMatrix(T.chest));
  if (episode.kit === 'prone') { // forehead rests on the hands, so the hands travel with the ribs
    const move = T.chest.clone().multiply(T.pelvis.clone().invert());
    const q = new Quaternion().setFromRotationMatrix(move);
    return {target: vec(sign * .075, side === 'l' ? .085 : .07, .585).applyMatrix4(move),
      pole: vec(sign, .25, -.15), fingers: vec(-sign, .2, .12).applyQuaternion(q), palm: vec(-sign * .2, -1, 0).applyQuaternion(q)};
  }
  if (episode.arms === 'b4down') return {
    target: vec(sign * .275, .082, restShoulder.z + .485), pole: vec(sign, .15, 0),
    fingers: vec(sign * .1, .24, 1), palm: vec(0, -1, .24)};
  if (episode.arms === 'b4temple') {
    const p = s.b4Pull;
    return {
      target: vec(sign * lerp(.155, .125, p), lerp(1.565, 1.60, p), lerp(.0, -.035, p)).applyMatrix4(T.head),
      pole: chestDir(sign * lerp(1, .45, p), lerp(.25, -.3, p), lerp(-.18, 1, p)),
      fingers: headDir(-sign * .12, .85, -.5), palm: headDir(-sign, 0, .1)};
  }
  if (episode.arms === 'b4thigh') {
    // Slide along the top of the thigh: the point where a nearly straight arm meets it.
    const hip = joints['hip' + side], knee = joints['knee' + side];
    const thigh = knee.clone().sub(hip), up = vec(0, 1, 0).addScaledVector(thigh, -thigh.y / thigh.lengthSq()).normalize();
    const at = u => hip.clone().addScaledVector(thigh, u).addScaledVector(up, .088).add(vec(sign * .02, 0, 0));
    let low = 0, high = 1;
    for (let i = 0; i < 24; i++) { const mid = (low + high) / 2; if (at(mid).distanceTo(shoulder) < ARM - .022) low = mid; else high = mid; }
    const target = at(low), fingers = thigh.clone().normalize(), palm = up.clone().negate();
    if (s.b4Fling > 0) { // swing the straight arm up and back over the head
      const from = target.clone().sub(shoulder), length = from.length();
      const angle = lerp(Math.atan2(from.z, from.y), degToRad(-62), s.b4Fling);
      target.copy(shoulder).add(vec(from.x * .6, Math.cos(angle) * length, Math.sin(angle) * length)
        .setLength(length));
      const along = target.clone().sub(shoulder).normalize();
      fingers.lerp(along, clamp(s.b4Fling * 3, 0, 1)); palm.lerp(vec(-sign, 0, 0), clamp(s.b4Fling * 3, 0, 1));
    }
    return {target, pole: vec(sign, .1, -.2), fingers, palm};
  }
  return null;
}

// Closed path of a loop band around both thighs just above the knees.
export function loopBand(solved) {
  const ring = {};
  for (const side of ['l', 'r']) {
    const hip = solved.joints['hip' + side], knee = solved.joints['knee' + side];
    ring[side] = {c: hip.clone().lerp(knee, .80), d: knee.clone().sub(hip).normalize()};
  }
  const across = ring.l.c.clone().sub(ring.r.c).normalize();
  const points = [];
  for (const [side, from] of [['l', -90], ['r', 90]]) {
    const {c, d} = ring[side], n = d.clone().cross(across).normalize();
    for (let i = 0; i <= 8; i++) {
      const a = degToRad(from + i * 22.5);
      points.push(c.clone().addScaledVector(across, .075 * Math.cos(a)).addScaledVector(n, .078 * Math.sin(a)));
    }
  }
  return points;
}
