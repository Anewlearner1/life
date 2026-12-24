// Batch 5 pose helpers: bear, mountain climber, standing march, band chop and lift. World units: metres, degrees.
// A `kit` with the rig's shared lengths and helpers is passed in, so this file does not import rig.mjs.
import {Vector3, Quaternion, MathUtils} from 'three';

const {clamp, lerp, smoothstep, degToRad} = MathUtils;
const vec = (x, y, z) => new Vector3(x, y, z);
const turn = (axis, d) => new Quaternion().setFromAxisAngle(axis, degToRad(d));
const qx = d => turn(vec(1, 0, 0), d), qy = d => turn(vec(0, 1, 0), d), qz = d => turn(vec(0, 0, 1), d);

export const defaultsB5 = {bearDown: 0, bearHigh: 0, bearTwist: 0, crawl: 0,
  climbR: 0, climbL: 0, climbBounce: 0, shoulderSink: 0, leanBack: 0, diag: 0, jerk: 0};

const WRIST_Y = .085, TOE_ANKLE_Y = .172, ELBOW_SLACK = .012;

// Shoulder position from the hip, `trunk` away from it and `arm` away from the wrist (upper solution).
function shoulderFrom(hip, wrist, trunk, arm) {
  const gap = vec(0, wrist.y - hip.y, wrist.z - hip.z), d = Math.min(gap.length(), trunk + arm - .001);
  const along = (trunk ** 2 - arm ** 2 + d * d) / (2 * d), off = Math.sqrt(Math.max(0, trunk ** 2 - along ** 2));
  const u = gap.normalize();
  return hip.clone().addScaledVector(u, along).add(vec(0, u.z * off, -u.y * off));
}

// Crawl: one unit = right hand + left foot, then left hand + right foot, one small step each.
const CRAWL = .13;
function crawlAt(walk) {
  const n = Math.floor(clamp(walk, 0, 3.999)), f = walk - n;
  const part = from => { const u = clamp((f - from) * 2, 0, 1); return {z: CRAWL * (n + smoothstep(u, 0, 1)), y: Math.sin(Math.PI * u)}; };
  const first = part(0), second = part(.5);
  return {first, second, body: (first.z + second.z) / 2};
}

// Returns the plank-style frame for support 'bear' or 'climb', otherwise null.
export function frameB5(episode, s, {LENGTHS, TRUNK}) {
  const arm = LENGTHS.upper + LENGTHS.fore - ELBOW_SLACK;
  if (episode.support === 'bear') {
    const step = crawlAt(s.crawl);
    const kneeY = lerp(.105, .055, s.bearDown), start = -.42;
    const restHipZ = start, wristZ = start + .508;
    const ankleZ = restHipZ - Math.sqrt(LENGTHS.shin ** 2 - (TOE_ANKLE_Y - .105) ** 2);
    const hip = vec(0, kneeY + LENGTHS.thigh - .001 + .235 * s.bearHigh, restHipZ + step.body + .02 * s.bearHigh);
    // A rolling trunk sits a little lower so the straight arm still reaches.
    const wrist = vec(0, WRIST_Y, wristZ + step.body);
    const shoulder = shoulderFrom(hip, wrist, TRUNK, arm - .035 * Math.abs(s.bearTwist));
    const hands = {r: step.first, l: step.second}, feet = {l: step.first, r: step.second};
    return {root: vec(0, TOE_ANKLE_Y, ankleZ), hip, shoulder, elbow: vec(0, WRIST_Y, wristZ), roll: 15 * s.bearTwist, pelvisRoll: -26 * s.bearTwist,
      hand: side => vec(0, .04 * hands[side].y, hands[side].z), foot: side => vec(0, .03 * feet[side].y, feet[side].z)};
  }
  if (episode.support === 'climb') {
    const leg = LENGTHS.thigh + LENGTHS.shin - .02;
    const rise = Math.asin((WRIST_Y + arm - TOE_ANKLE_Y) / (leg + TRUNK));
    const root = vec(0, TOE_ANKLE_Y, -.95);
    const wrist = vec(0, WRIST_Y, root.z + Math.cos(rise) * (leg + TRUNK) - .004);
    // The hips rise a few centimetres so the passing knee clears the mat; bouncing is several times that.
    const drive = Math.max(s.climbR, s.climbL);
    const up = degToRad((episode.climbCross ? 4.6 : 2.8) * smoothstep(drive, 0, .4) + 11 * s.climbBounce);
    const hip = root.clone().add(vec(0, leg * Math.sin(rise + up), leg * Math.cos(rise + up)));
    const shoulder = shoulderFrom(hip, wrist, TRUNK, arm - .085 * s.shoulderSink);
    const cross = episode.climbCross ? s.climbR - s.climbL : 0;
    return {root, hip, shoulder, elbow: wrist, roll: 3 * cross, pelvisRoll: 13 * cross, hand: () => vec(0, 0, 0), foot: () => vec(0, 0, 0)};
  }
  return null;
}

export function legB5(episode, s, side, sign, hip, frame, {LENGTHS, solveIK, limits}) {
  const wide = episode.support === 'bear' ? .10 : .085;
  const goal = vec(sign * wide, frame.root.y, frame.root.z).add(frame.foot(side));
  const ik = solveIK(hip, goal, vec(0, -1, .1), LENGTHS.thigh, LENGTHS.shin, limits.knee);
  let knee = ik.middle, ankle = ik.end, footQ = qx(60);
  const k = s['climb' + side.toUpperCase()] ?? 0;
  if (episode.support === 'climb' && k > 0) {
    // Swing thigh and shin by angle (0 = straight down, + = toward the head), starting at the planted pose.
    const angle = (a, b) => Math.atan2(b.z - a.z, a.y - b.y);
    const mid = Math.sin(Math.PI * k), thigh = lerp(angle(hip, knee), degToRad(52), k);
    const shin = lerp(angle(knee, ankle), degToRad(-94), k) - degToRad(34) * mid;
    const x = sign * .30 * mid + (episode.climbCross ? -sign * .55 * smoothstep(k, .35, 1) : 0);
    // Keep the planted pose's sideways lean at the start so lift-off is continuous.
    const leanThigh = (1 - k) * (knee.x - hip.x) / Math.hypot(knee.y - hip.y, knee.z - hip.z);
    const leanShin = (1 - k) * (ankle.x - knee.x) / Math.hypot(ankle.y - knee.y, ankle.z - knee.z);
    const thighDir = vec(x + leanThigh, -Math.cos(thigh), Math.sin(thigh)).normalize();
    knee = hip.clone().addScaledVector(thighDir, LENGTHS.thigh);
    ankle = knee.clone().addScaledVector(vec(leanShin - x * .35, -Math.cos(shin), Math.sin(shin)).normalize(), LENGTHS.shin);
    footQ = qx(lerp(60, 78, k));
  }
  return {knee, ankle, footQ};
}

// Extra trunk motion for the standing family. Chest and pelvis are world rotations.
export function standB5(episode, s) {
  const mode = episode.b5;
  if (!mode) return null;
  const swing = mode === 'march' ? 0 : lerp(20, -20, s.diag) - 30 * s.jerk;
  const hips = mode === 'march' ? 0 : lerp(4, -4, s.diag) + 9 * s.jerk;
  const shift = mode === 'march' ? .035 * (s.marchR - s.marchL) : 0;
  return {
    chest: qy(swing).multiply(qx(-20 * s.leanBack)).multiply(qz(7 * s.jerk)),
    pelvis: qy(hips).multiply(qx(-3 * s.leanBack)),
    hip: vec(shift, 0, .055 * s.leanBack),
  };
}

export function marchLeg(k, hip, knee, ankle, footQ, {LENGTHS}) {
  if (!(k > 0)) return {knee, ankle, footQ};
  const angle = (a, b) => Math.atan2(b.z - a.z, a.y - b.y);
  const thigh = lerp(angle(hip, knee), degToRad(86), k), shin = lerp(angle(knee, ankle), degToRad(-4), k) - degToRad(22) * Math.sin(Math.PI * k);
  const out = (knee.x - hip.x) / LENGTHS.thigh;
  const nextKnee = hip.clone().addScaledVector(vec(out, -Math.cos(thigh), Math.sin(thigh)).normalize(), LENGTHS.thigh);
  const nextAnkle = nextKnee.clone().addScaledVector(vec((ankle.x - knee.x) / LENGTHS.shin, -Math.cos(shin), Math.sin(shin)).normalize(), LENGTHS.shin);
  return {knee: nextKnee, ankle: nextAnkle, footQ: footQ.clone().multiply(qx(14 * Math.sin(Math.PI * k)))};
}

// Both hands travel on one diagonal in front of the body; measured from the middle of the hips.
export function diagonalHands(episode, s, sign, hip, shoulders, reach) {
  const chop = episode.b5 === 'chop';
  const from = chop ? vec(.22, .60, .33) : vec(.17, .16, .34);
  const to = chop ? vec(-.15, .17, .31) : vec(-.20, .66, .32);
  const k = s.diag, at = from.lerp(to, k);
  at.z += .08 * Math.sin(Math.PI * k);
  // Both hands hold the same band, so pull the grip in until each arm can reach it.
  const grip = hip.clone().add(at), offset = sg => vec(sg * .04, 0, 0);
  for (let i = 0; i < 30; i++) for (const [sg, shoulder] of shoulders) {
    const arm = grip.clone().add(offset(sg)).sub(shoulder), over = arm.length() - reach;
    if (over > 0) grip.addScaledVector(arm.normalize(), -over);
  }
  const target = grip.add(offset(sign));
  return {target, fingers: vec(-.15 * at.x, (at.y - .42) * 1.1 + .25, .6), palm: vec(-sign, 0, -.1), pole: vec(sign, -.8, -.2)};
}
