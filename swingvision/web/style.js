// How close is a serve to a style? Pure functions: the same code measured the reference serves and measures yours.
import { angle, NOSE, LSH, RSH, LWR, RWR, LHI, RHI, LKN, RKN, LAN, RAN } from './core.js';

const deg = 180 / Math.PI, median = a => { a = [...a].sort((x, y) => x - y); const n = a.length; return n ? n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2 : null; };
export function angle3(a, b, c) {
  const u = a.map((v, i) => v - b[i]), v = c.map((w, i) => w - b[i]), d = (p, q) => p.reduce((s, x, i) => s + x * q[i], 0), n = Math.sqrt(d(u, u) * d(v, v));
  return n ? Math.acos(Math.max(-1, Math.min(1, d(u, v) / n))) * deg : 180;
}

// The pose model sometimes mixes up left and right for a frame or two when seen from the side. Follow each limb instead.
const SWAP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15];
export function untangle(poses, fps) {
  let ref = null, at = 0; const flips = [];
  const first = poses.findIndex(Boolean), out = poses.map((p, f) => {
    if (!p) return null; let q = p, flip = false;
    if (f > first && ref && f - at < fps / 4) { const s = SWAP.map(i => p[i]), d = r => [5, 6, 7, 8, 9, 10, 13, 14, 15, 16].reduce((a, i) => a + Math.hypot(r[i][0] - ref[i][0], r[i][1] - ref[i][1]), 0); if (d(s) < .8 * d(p)) { q = s; flip = true; } }
    ref = q; at = f; if (flip) flips.push(f); return q;
  });
  return { poses: out, flips };
}

// Moments that can be read from any camera angle: when the toss hand passes the head on the way up and on the way down.
export function moments(poses, keys, fps) {
  const { contact: c, hit, body } = keys, toss = hit === RWR ? LWR : RWR, up = f => poses[f] ? (poses[f][NOSE][1] - poses[f][toss][1]) / body : null;
  let top = null; for (let f = Math.max(0, c - Math.round(1.6 * fps)); f < c; f++) { const v = up(f); if (v != null && (top == null || v > up(top))) top = f; }
  if (top == null || up(top) < .08) return null;
  const cross = dir => { let f = top; while (f + dir >= 0 && f + dir <= c && (up(f + dir) == null || up(f + dir) > 0)) f += dir; const a = up(f), b = up(f + dir); return a != null && b != null && b <= 0 ? f + dir * a / (a - b) : f; };
  const rise = cross(-1), drop = cross(1);
  // deepest knee bend between the hand going up and contact, middle of the stretch within 8 degrees of the deepest (a single lowest frame jumps about too much)
  const kn = []; for (let f = Math.ceil(rise); f < c - Math.round(.06 * fps); f++) { const p = poses[f]; if (p) kn.push([(angle(p[LHI], p[LKN], p[LAN]) + angle(p[RHI], p[RKN], p[RAN])) / 2, f]); }
  if (!kn.length) return null; const low = Math.min(...kn.map(k => k[0]));
  return { rise, drop, coil: median(kn.filter(k => k[0] <= low + 8).map(k => k[1])), contact: c };
}

// at3(name) gives a few 3D poses (metres, y down) around a moment; sideways = seen from the hitting side
export function features({ poses, keys, fps, heightM, tossCm, at3 }) {
  const t = moments(poses, keys, fps); if (!t) return null;
  const R = keys.hit === RWR, sh = R ? RSH : LSH, f = {};
  f.tempo = (t.contact - t.rise) / fps; f.launch = (t.contact - t.coil) / fps; f.hold = (t.contact - t.drop) / fps;
  if (tossCm != null) f.toss = tossCm / heightM / 100;
  const coil = at3('coil') || [], med = (L, g) => L.length ? median(L.map(g)) : null;
  f.knee = med(coil, q => (angle3(q[LHI], q[LKN], q[LAN]) + angle3(q[RHI], q[RKN], q[RAN])) / 2);
  // shoulder line against the ground: the toss shoulder high, the hitting shoulder low
  f.tilt = med(coil, q => { const a = q[R ? LSH : RSH], b = q[sh]; return Math.atan2(b[1] - a[1], Math.hypot(a[0] - b[0], a[2] - b[2])) * deg; });
  for (const k in f) if (f[k] == null || !isFinite(f[k])) delete f[k];
  return { f, t };
}

// Half of the points are lost when a trait is this far from the style. Our own working values, not a standard.
export const TRAITS = [
  { k: 'tempo', low: 'Give the toss more time. Slow the lift, not the swing.', high: 'Shorten the pause between toss and hit.', drill: 'Say “lift, bend, hit” at the same pace on every serve. Do 10 without a ball, then 10 with one.',
    name: 'Toss hand up to hit', unit: ' s', d: 2, tol: .25 },
  { k: 'launch', low: 'Start pushing up sooner, before the ball drops.', high: 'Stay down a little longer, then push up fast.', drill: 'From the deepest bend, count “one” and jump. Do 10 without a ball, then 10 serves.',
    name: 'Deepest bend to hit', unit: ' s', d: 2, tol: .15 },
  { k: 'hold', low: 'Bring the toss hand down a little earlier to start the swing.', high: 'Keep the toss hand up longer before you swing.', drill: 'Point at the ball until your legs start to push. Do 10 shadow serves, then 10 real ones.',
    name: 'Toss arm drops before hit', unit: ' s', d: 2, tol: .15 },
  { k: 'toss', low: 'Toss a little higher.', high: 'Toss lower. This style peaks about two racket heads above contact.', drill: 'By a fence, reach up with your racket and mark a spot two racket heads above it. Toss 20 times to that mark without hitting.',
    name: 'Toss above contact', unit: ' cm', len: true, tol: .14 },
  { k: 'knee', low: 'Bend a little less, so you can still push up on time.', high: 'Bend deeper before you push up.', drill: 'Hold the deep position for 2 seconds without a ball, then jump. 3 sets of 8. Skip this if your knees hurt.',
    name: 'Knee bend', unit: '°', tol: 25 },
  { k: 'tilt', low: 'Drop your hitting shoulder and lift the toss shoulder more.', high: 'Level your shoulders slightly.', drill: 'Stand sideways, toss hand up, and slide your front hip towards the net until the hitting shoulder drops. 3 sets of 8.',
    name: 'Shoulder tilt', unit: '°', tol: 20 },
];
const cm = { unit: ' cm', len: true };
// Forehand and backhand traits; lengths are fractions of standing height. Same scoring rule, own working values.
export const FH_TRAITS = [
  { k: 'turn', name: 'Shoulder turn into the hit', unit: '°', tol: 40, low: 'Turn your shoulders further before you swing.', high: 'Take a slightly shorter turn, so you’re not late.', drill: 'As the ball leaves the other racket, turn until your front shoulder points at the net. 20 shadow swings, then 20 balls.', drill2: 'Finish your turn before the ball bounces, then swing. Say “bounce, hit” out loud for 20 easy balls.' },
  { k: 'knee', name: 'Knee bend', unit: '°', tol: 25, flip: true, low: 'Bend a little less, so you can still push up.', high: 'Bend your knees more before you swing.', drill: 'Touch the ground with your free hand between shots, then hit from that height. 3 sets of 10. Skip this if your knees hurt.', drill2: 'Bend only until you can still hop straight away. Do 10 small hops from there, then 20 balls.' },
  { k: 'stance', name: 'Feet apart', tol: .2, ...cm, low: 'Set your feet wider.', high: 'Keep your feet a little closer, so your hips can turn.', drill: 'Split step, then land with your feet wider than your shoulders before every swing. 20 balls fed by hand.', drill2: 'Take small steps so you arrive with your feet about shoulder width apart. 20 balls fed by hand.' },
  { k: 'off', name: 'Free arm stretched', unit: '°', tol: 30, low: 'Stretch your free arm across your body as you turn.', high: 'Relax your free arm a little.', drill: 'Point your free hand at the side fence until the racket starts forward. 20 shadow swings, then 20 balls.', drill2: 'Shake the arm loose before each ball and let the elbow bend slightly as you turn. 20 easy balls.' },
  { k: 'lift', name: 'Hand travels up', tol: .3, ...cm, low: 'Drop your hand lower, then swing up more.', high: 'Swing through the ball more and up a bit less.', drill: 'Start with the racket head below the ball and finish above your shoulder. 20 balls dropped by hand, slowly.', drill2: 'Aim 20 easy balls about one racket length over the net, pushing the racket towards the target before it goes up.' },
  { k: 'fin', name: 'Finish above shoulder', tol: .15, ...cm, low: 'Finish higher, with your hand above your shoulder.', high: 'Finish a little lower and further around.', drill: 'Freeze every finish for 2 seconds and check where your hand is. 20 balls dropped by hand.', drill2: 'Freeze every finish for 2 seconds with your hand level with your shoulder. 20 balls dropped by hand.' },
];
const own = { off: { name: 'Top-hand arm stretched', low: 'Reach further back with the arm of your top hand.', high: 'Relax the arm of your top hand a little.', drill: 'Hit 20 easy balls with only your top hand on the racket, then 20 with both.' }, lift: { tol: .18 },
  stance: { low: 'Step in and set your feet wider.', drill: 'Step towards the ball with your front foot and hold the landing for a second after the hit. 20 balls fed by hand.' }, turn: { tol: 30, high: 'Turn a little less, so you’re not late.' }, fin: { low: 'Finish higher, with both hands near your shoulder.', high: 'Finish a little lower.' } };
export const BH_TRAITS = FH_TRAITS.map(t => ({ ...t, ...own[t.k] }));
export function compare(f, ref, traits = TRAITS) {
  const rows = traits.map(t => ({ ...t, v: f[t.k] ?? null, want: ref[t.k], p: f[t.k] == null || ref[t.k] == null ? null : 100 * 2 ** -(((f[t.k] - ref[t.k]) / t.tol) ** 2) }));
  const seen = rows.filter(r => r.p != null); return { rows, seen: seen.length, score: seen.length ? Math.round(seen.reduce((s, r) => s + r.p, 0) / seen.length) : null };
}
export async function readStyle(S, joints) {
  const U = untangle(S.poses, S.fps), t = moments(U.poses, S.keys, S.fps); if (!t) return null;
  const c = Math.round(t.coil), coil = joints ? await joints(S, [c - 1, c, c + 1]) : [];
  return features({ poses: U.poses, keys: S.keys, fps: S.fps, heightM: S.heightM, tossCm: S.m.toss, at3: () => coil });
}
