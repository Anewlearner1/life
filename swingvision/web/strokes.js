// Forehands and backhands: find the swing, tell the two apart and measure six traits. Pure functions, no DOM.
// poses: 17 COCO points in picture pixels, y down. q3: the same points in metres (3D), hips at the origin, y down.
import { angle, NOSE, LSH, RSH, LWR, RWR, LHI, RHI, LAN, RAN, heightOf, hipOf } from './core.js';
import { angle3 } from './style.js';

const H = Math.hypot, deg = 180 / Math.PI, SW = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15], LIMB = [5, 6, 7, 8, 9, 10, 13, 14, 15, 16];
const med = a => { a = [...a].sort((x, y) => x - y); const n = a.length; return n ? n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2 : null; };
export const mirror = p => p && SW.map(i => p[i]);

// Follow each limb through left/right mix-ups, then trust the majority of the frames for which side is which.
export function sides(poses) {
  let ref = null, n = 0, k = 0;
  const flip = poses.map(p => { if (!p) return false; const s = mirror(p), d = q => LIMB.reduce((a, i) => a + H(q[i][0] - ref[i][0], q[i][1] - ref[i][1]), 0), f = !!ref && d(s) < .8 * d(p); ref = f ? s : p; n++; if (f) k++; return f; });
  return flip.map(f => k > n / 2 ? !f : f);
}
const rel = (p, w, body) => { const h = hipOf(p); return [(p[w][0] - h[0]) / body, (p[w][1] - h[1]) / body]; };
export const speeds = (poses, w, fps, body) => poses.map((_, f) => { const a = poses[f - 1], b = poses[f + 1]; if (!a || !b) return 0; const p = rel(a, w, body), q = rel(b, w, body); return H(q[0] - p[0], q[1] - p[1]) * fps / 2; });

// Coarse pass (about 6 pictures a second): moments when a hand moves far against the hips. Returns seconds.
export function findSwings(samples) {
  const S = samples.filter(s => s.p), hs = S.map(s => heightOf(s.p)).filter(h => h > 0).sort((a, b) => a - b); if (!hs.length) return [];
  const body = hs[Math.floor(.85 * (hs.length - 1))], out = [];
  for (let i = 1; i < S.length; i++) {
    const dt = S[i].t - S[i - 1].t; if (dt > .4) continue;
    const v = Math.max(...[LWR, RWR].map(w => { const a = rel(S[i - 1].p, w, body), b = rel(S[i].p, w, body); return H(a[0] - b[0], a[1] - b[1]); })), t = (S[i].t + S[i - 1].t) / 2;
    if (v < .26) continue; const o = out[out.length - 1]; if (o && t - o.t < .6) { if (v > o.v) { o.t = t; o.v = v; } } else out.push({ t, v });
  }
  return out;
}

// Contact is taken as the frame where the hitting hand is fastest. hit: 9 left, 10 right (asked, because a two-handed backhand doesn’t show it).
export function strokeKeys(poses, fps, hit, contact = null) {
  const hs = poses.filter(Boolean).map(heightOf).sort((a, b) => a - b); if (!hs.length) return null; const body = hs[Math.floor(.85 * (hs.length - 1))];
  const sum = speeds(poses, hit, fps, body), n = poses.length; let c = contact;
  const k = fps / 30, span = f => { let d = 0; const P = []; for (let g = Math.max(0, f - Math.round(8 * k)); g <= Math.min(n - 1, f + Math.round(6 * k)); g++) if (poses[g]) P.push(rel(poses[g], hit, body)); for (const a of P) for (const b of P) d = Math.max(d, H(a[0] - b[0], a[1] - b[1])); return d; };
  // fast and far: a quick twitch or the wrap-up after the hit scores lower than the hit itself
  if (c == null) { let best = 0; for (let f = 4; f < n - 5; f++) { if (!poses[f] || sum[f] < 1.5) continue; const v = (sum[f - 1] + sum[f] + sum[f + 1]) / 3 * span(f); if (v > best) { best = v; c = f; } } if (c == null) return null; }
  if (!poses[c]) return null; const near = (a, b) => { const o = []; for (let f = Math.max(0, c + a); f <= Math.min(n - 1, c + b); f++) if (poses[f]) o.push(poses[f]); return o; };
  const before = near(Math.round(-10 * k), Math.round(-1 * k)); if (before.length < 5) return null;
  const over = near(Math.round(-24 * k), 0).filter(p => (p[NOSE][1] - Math.min(p[LWR][1], p[RWR][1])) / body > .15).length;
  // share of the frames around the hit where the player was really found; with too many gaps the numbers mean nothing
  const all = Math.min(n - 1, c + Math.round(8 * k)) - Math.max(0, c - Math.round(18 * k)) + 1, seen = near(Math.round(-18 * k), Math.round(8 * k)).length / all, travel = span(c);
  return { contact: c, hit, body, peak: sum[c], travel, solid: seen >= .75 && travel < 1.4, serve: over >= 4 * k * Math.min(1, seen), start: Math.max(0, c - Math.round(20 * k)) };
}

const yaw = (q, a, b) => Math.atan2(q[b][2] - q[a][2], q[b][0] - q[a][0]) * deg, wrap = a => ((a + 540) % 360 + 360) % 360 - 180;
export function strokeFeatures(poses, q3, keys, fps) {
  const { contact: c, hit, body } = keys, R = hit === RWR, off = R ? LWR : RWR, k = fps / 30, n = poses.length;
  const run = (a, b, src) => { const o = []; for (let f = Math.max(0, c + Math.round(a * k)); f <= Math.min(n - 1, c + Math.round(b * k)); f++) if (src[f]) o.push([f, src[f]]); return o; };
  const Q = run(-20, 0, q3), f = {}; if (Q.length < 8 || !poses[c]) return null;
  // shoulder line seen from above, from the furthest turn to just after contact: the shoulders spin so fast at contact
  // that stopping there would make one frame worth 30 degrees
  let ys = run(-20, 4, q3).map(([g, q]) => [g, yaw(q, LSH, RSH)]); for (let i = 1; i < ys.length; i++) ys[i][1] = ys[i - 1][1] + wrap(ys[i][1] - ys[i - 1][1]);
  ys = ys.map((y, i) => [y[0], med(ys.slice(Math.max(0, i - 2), i + 3).map(z => z[1]))]);
  const end = med(ys.filter(y => y[0] >= c + 2 * k).map(y => y[1])) ?? ys[ys.length - 1][1], away = y => Math.abs(y[1] - end), pre0 = ys.filter(y => y[0] <= c - 3 * k); if (pre0.length < 5) return null;
  f.turn = pre0.map(away).sort((a, b) => b - a)[2];
  const kn = Q.map(([g, q]) => (angle3(q[11], q[13], q[15]) + angle3(q[12], q[14], q[16])) / 2), low = Math.min(...kn); f.knee = med(kn.filter(v => v <= low + 8));
  const size = 1.6, near = run(-8, 0, q3).map(x => x[1]); if (near.length > 2) f.stance = med(near.map(q => H(...q[LAN].map((v, i) => v - q[RAN][i])))) / size;
  const back = run(-14, -2, q3).map(x => angle3(x[1][off - 4], x[1][off - 2], x[1][off])); if (back.length > 3) f.off = [...back].sort((a, b) => b - a)[1];
  const up = p => (hipOf(p)[1] - p[hit][1]) / body, sh = p => ((p[LSH][1] + p[RSH][1]) / 2 - p[hit][1]) / body, post = run(0, 12, poses).map(x => x[1]);
  if (post.length > 5) { f.lift = Math.max(...post.map(up)) - Math.min(...run(-10, 0, poses).map(x => up(x[1]))); f.fin = Math.max(...post.map(sh)); }
  // which side the racket hand starts on: across the body means backhand
  const pre = run(-9, -2, q3).map(x => x[1]), w = med(pre.map(q => H(...q[LWR].map((v, i) => v - q[RWR][i])))) / size;
  const side = med(pre.map(q => { const a = q[R ? RSH : LSH], b = q[R ? LSH : RSH], L = H(...b.map((v, i) => v - a[i])) || 1; return b.reduce((s, v, i) => s + (v - a[i]) * (q[hit][i] - (v + a[i]) / 2), 0) / L; }));
  const kind = side > -.19 ? 'backhand' : 'forehand', at = run(-2, 1, q3).map(x => H(...x[1][LWR].map((v, i) => v - x[1][RWR][i]))), two = kind === 'backhand' && med(at) / size < .33;
  if (kind === 'backhand' && !two) { delete f.off; delete f.lift; delete f.fin; }   // one hand: the two-handed arm traits do not apply
  // the two frames shown with the style on top: furthest turn within half a second of contact, and the hand highest afterwards
  const late = pre0.filter(y => y[0] >= c - 14 * k), turnAt = (late.length ? late : pre0).reduce((a, b) => away(b) > away(a) ? b : a)[0], fin = run(4, 10, poses).reduce((a, b) => !a || b[1][hit][1] < a[1][hit][1] ? b : a, null);
  return { f, kind, two, turnAt, finish: fin ? fin[0] : c, side, w, at: med(at) / size };
}
