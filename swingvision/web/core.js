// Pure analysis code (no DOM): turns per-frame body points + ball candidates into serve key frames and metrics.
// Points use the 17-point COCO order: [x, y, confidence] in source-video pixels; null = nobody found.
export const NOSE = 0, LSH = 5, RSH = 6, LEL = 7, REL = 8, LWR = 9, RWR = 10, LHI = 11, RHI = 12, LKN = 13, RKN = 14, LAN = 15, RAN = 16;
export const BONES = [[5, 6], [11, 12], [5, 11], [6, 12], [5, 7], [7, 9], [6, 8], [8, 10], [11, 13], [13, 15], [12, 14], [14, 16]];

// Ranges are working rules of thumb, not published norms. lo/hi = reference range, min/max = scale of the drawn bar.
export const SPEC = [
  { k: 'knee', cueLow: 'Bend less', cueHigh: 'Bend deeper', name: 'Knee bend', at: 'trophy', unit: '°', lo: 105, hi: 150, min: 80, max: 180,
    low: 'Your knees bend too far, which can make you late off the ground.', high: 'Your knees barely bend, so your legs add no power.',
    drill: 'Without a ball, get into the trophy position and bend until your thighs are working. Hold for 2 seconds, then push up and swing. 3 sets of 10.' },
  { k: 'elbow', cueLow: 'Reach up straight', cueHigh: '', name: 'Elbow extension', at: 'contact', unit: '°', lo: 155, hi: 180, min: 110, max: 180,
    low: 'Your arm is still bent at contact. That lowers the contact point and costs racket speed.', high: '',
    drill: 'Stand by a fence and touch the highest spot your racket can reach, so you know how a straight arm feels. Then hit 20 serves with one aim: meet the ball at that height.' },
  { k: 'contact', cueLow: 'Hit it higher', cueHigh: '', name: 'Contact height', at: 'contact', unit: ' m', d: 2, lo: 1.3, hi: 1.75, min: 1.1, max: 1.8, rel: true,
    low: 'Your contact point is low. That leaves less room over the net, so it is harder to swing freely.', high: '',
    drill: 'Toss, then catch the ball as high as you can with a straight arm and no jump. Once you catch 10 in a row, pick up the racket.' },
  { k: 'toss', cueLow: 'Toss higher', cueHigh: 'Toss lower', name: 'Toss height', at: 'toss', unit: ' cm', lo: 10, hi: 70, min: 0, max: 150,
    low: 'The toss is too low, so you have to rush the swing.', high: 'The toss is too high. The ball is dropping fast by the time you hit it, so timing is hard.',
    drill: 'Reach up with your racket by a fence and pick a mark two racket heads above it. Toss only that high. Do 20 tosses without hitting, then 20 serves.' },
  { k: 'tossarm', cueLow: 'Straighten your toss arm', cueHigh: '', name: 'Toss arm', at: 'toss', unit: '°', lo: 150, hi: 180, min: 90, max: 180,
    low: 'Your toss arm bends on the way up, so the ball drifts.', high: '',
    drill: 'Lift a straight arm from beside your thigh, let go at eye level and keep pointing at the ball. Toss 30 a day and see if they land on the same spot.' },
  { k: 'tilt', cueLow: '', cueHigh: 'Stay balanced', name: 'Body lean', at: 'contact', unit: '°', lo: 0, hi: 35, min: 0, max: 60,
    low: '', high: 'You lean so far that you lose balance, and the ball tends to go into the net.',
    drill: 'Land on one foot after the serve and hold still for 2 seconds. If you can’t, bring the toss back towards your body.' },
  { k: 'jump', cueLow: 'Push off harder', cueHigh: 'Jump less', name: 'Jump height', at: 'contact', unit: ' cm', lo: 5, hi: 60, min: 0, max: 70,
    low: 'You barely leave the ground, so your leg drive doesn’t reach the ball.', high: 'You jump very high. Make sure you land in balance.',
    drill: 'Start from the trophy position and push up to the ball with your legs, not your arm. Do 10 jumps without a ball, then 10 serves.' },
  { k: 'rhythm', cueLow: 'Slow down', cueHigh: 'Speed up', name: 'Toss to contact', at: 'rhythm', unit: ' s', d: 2, lo: .9, hi: 1.8, min: .5, max: 2.4,
    low: 'You rush, and swing before your body has turned.', high: 'You wait too long after the toss, and the momentum is lost.',
    drill: 'Say the same words on every serve: lift, bend, hit. Get ten serves with the same rhythm before you add speed.' },
];

export const angle = (a, b, c) => {
  const x = a[0] - b[0], y = a[1] - b[1], u = c[0] - b[0], v = c[1] - b[1], n = Math.hypot(x, y) * Math.hypot(u, v);
  return n ? Math.acos(Math.max(-1, Math.min(1, (x * u + y * v) / n))) * 180 / Math.PI : 180;
};
const mid = (p, i, j) => [(p[i][0] + p[j][0]) / 2, (p[i][1] + p[j][1]) / 2];
const quant = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
export const hipOf = p => mid(p, LHI, RHI);
export const heightOf = p => ((p[LAN][1] + p[RAN][1]) / 2 - p[NOSE][1]) / .92;

// Light smoothing so one bad frame does not move a key frame. Keeps gaps as gaps.
export function smooth(poses) {
  return poses.map((p, f) => p && p.map((q, i) => {
    const a = poses[f - 1]?.[i], b = poses[f + 1]?.[i];
    if (!a || !b) return q;
    const med = (r, s, t) => Math.max(Math.min(r, s), Math.min(Math.max(r, s), t));
    // only pull in points that jump away from both neighbours
    const far = Math.min(Math.hypot(q[0] - a[0], q[1] - a[1]), Math.hypot(q[0] - b[0], q[1] - b[1])), gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
    return far > gap + 12 ? [med(a[0], q[0], b[0]), med(a[1], q[1], b[1]), q[2]] : q;
  }));
}

// Coarse scan: one arm held above the head for a while = ball toss. Returns [{from,to}] in seconds.
export function findTosses(samples) {
  const out = []; let cur = null;
  for (const { t, p } of samples) {
    if (!p) continue;
    const h = heightOf(p), up = p[NOSE][1] - Math.min(p[LWR][1], p[RWR][1]);
    if (h > 0 && up > .06 * h) { if (cur && t - cur.to < .7) { cur.to = t; cur.n++; } else out.push(cur = { from: t, to: t, n: 1 }); }
  }
  return out.filter(c => c.n >= 2 && c.to - c.from < 3);
}

// Key frames from body points only. hand: 'auto' | 'R' | 'L' (hitting hand).
export function findKeys(poses, fps, hand = 'auto') {
  const hs = poses.filter(Boolean).map(heightOf).filter(h => h > 0);
  if (hs.length < fps * .6) return null;
  const body = quant(hs, .85);
  const above = (i, f) => poses[f] ? poses[f][NOSE][1] - poses[f][i][1] : -1e9;
  const best = [];
  for (const [hit, toss] of hand === 'R' ? [[RWR, LWR]] : hand === 'L' ? [[LWR, RWR]] : [[RWR, LWR], [LWR, RWR]]) {
    // every local peak of the hitting wrist that has the other arm up shortly before it
    for (let c = 3; c < poses.length - 1; c++) {
      const v = above(hit, c);
      if (v < .1 * body) continue;
      let peak = true;
      for (let g = c - 6; g <= c + 6; g++) if (g !== c && above(hit, g) > v) peak = false;
      if (!peak) continue;
      let up = 0, first = -1;
      for (let g = Math.max(0, c - Math.round(2 * fps)); g < c; g++) if (above(toss, g) > .05 * body && above(hit, g) < above(toss, g)) { up++; if (first < 0) first = g; }
      if (up < fps * .2) continue;
      // speed of the hand just before the peak separates a swing from a wave
      const rise = v - above(hit, Math.max(0, c - Math.round(fps * .2)));
      best.push({ c, hit, toss, first, body, s: v / body + Math.min(1, rise / body) + Math.min(.5, up / fps) });
    }
  }
  if (!best.length) return null;
  const b = best.sort((x, y) => y.s - x.s)[0];
  return completeKeys(poses, fps, b.c, b.hit, b.body);
}

// Fill in toss start and trophy frame for a known contact frame.
export function completeKeys(poses, fps, c, hit, body) {
  if (!body) { const hs = poses.filter(Boolean).map(heightOf).filter(h => h > 0); body = quant(hs, .85); }
  if (!hit) hit = poses[c] && poses[c][LWR][1] < poses[c][RWR][1] ? LWR : RWR;
  const toss = hit === RWR ? LWR : RWR, tsh = toss - 4, lim = Math.max(0, c - Math.round(2.2 * fps));
  // toss arm: highest point before contact, then walk back to where the hand was still low
  let top = null;
  for (let f = lim; f < c - 2; f++) if (poses[f] && (top === null || poses[f][toss][1] < poses[top][toss][1])) top = f;
  let r = top ?? lim;
  while (r > lim && (!poses[r] || poses[r][toss][1] < poses[r][tsh][1] + .25 * body)) r--;
  let k = null, kb = 1e9;
  for (let f = r; f < c - 1; f++) {
    const p = poses[f]; if (!p) continue;
    const a = (angle(p[LHI], p[LKN], p[LAN]) + angle(p[RHI], p[RKN], p[RAN])) / 2;
    if (a < kb) { kb = a; k = f; }
  }
  return { start: r, trophy: k ?? Math.max(0, c - Math.round(.35 * fps)), contact: c, hit, body };
}

// Toss flight: search candidates for a path that falls with real gravity. cands[f] = [{x,y,w}].
export function fitToss(cands, poses, keys, fps, heightM) {
  const { start, contact: c, hit, body } = keys, mpp = heightM / body, G = 9.81 / mpp / fps / fps, tol = .035 * body;
  const pts = [];
  for (let f = start; f <= c; f++) for (const q of cands[f] || []) pts.push([f - c, q.x, q.y, q.w]);
  const wr = poses[c]?.[hit]; if (!wr || pts.length < 5) return null;
  const by = new Map(); for (const p of pts) (by.get(p[0]) || by.set(p[0], []).get(p[0])).push(p);
  let best = null;
  const score = (x0, vx, y0, vy, g) => {
    let s = 0, inl = [];
    for (const [t, ps] of by) {
      const X = x0 + vx * t, Y = y0 + vy * t + g * t * t / 2; let b = null, bd = tol;
      for (const p of ps) { const d = Math.hypot(p[1] - X, p[2] - Y); if (d < bd) { bd = d; b = p; } }
      if (b) { s += b[3] * (1 - .5 * bd / tol); inl.push(b); }
    }
    return { s, inl };
  };
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const a = pts[i], b = pts[j], dt = b[0] - a[0]; if (dt < 5) continue;
    const vx = (b[1] - a[1]) / dt; if (Math.abs(vx) > .012 * body) continue;
    const vy = (b[2] - a[2] - G * (b[0] ** 2 - a[0] ** 2) / 2) / dt, x0 = a[1] - vx * a[0], y0 = a[2] - vy * a[0] - G * a[0] ** 2 / 2;
    // at contact the ball must be within a racket’s reach above the hand, and be falling or near the top
    const up = wr[1] - y0; if (up < .08 * body || up > .55 * body || Math.abs(x0 - wr[0]) > .4 * body || vy < -.01 * body) continue;
    const r = score(x0, vx, y0, vy, G);
    if (!best || r.s > best.s) best = { ...r, x0, vx, y0, vy };
  }
  if (!best || best.inl.length < 6) return null;
  // refine position and speed by least squares with gravity fixed
  const n = best.inl.length, m = best.inl.reduce((s, p) => s + p[0], 0) / n;
  const lin = v => { const a = best.inl.reduce((s, p) => s + v(p), 0) / n; const k = best.inl.reduce((s, p) => s + (p[0] - m) * (v(p) - a), 0) / best.inl.reduce((s, p) => s + (p[0] - m) ** 2, 0); return [a - k * m, k]; };
  const [x0, vx] = lin(p => p[1]), [y0, vy] = lin(p => p[2] - G * p[0] ** 2 / 2);
  // how strongly the ball itself curves, compared with real gravity (1 = as expected): shows when timing or scale is off
  const T = best.inl.map(p => p[0] - m), S2 = T.reduce((s, t) => s + t * t, 0) / n, S3 = T.reduce((s, t) => s + t ** 3, 0) / n, S4 = T.reduce((s, t) => s + t ** 4, 0) / n;
  const Y = best.inl.map(p => p[2]), ym = Y.reduce((a, b) => a + b, 0) / n, C1 = T.reduce((s, t, i) => s + t * (Y[i] - ym), 0) / n, C2 = T.reduce((s, t, i) => s + (t * t - S2) * (Y[i] - ym), 0) / n;
  const curve = 2 * (C2 - S3 / S2 * C1) / (S4 - S2 * S2 - S3 * S3 / S2) / G;
  const apexT = Math.max(start - c, Math.min(0, -vy / G)), at = t => [x0 + vx * t, y0 + vy * t + G * t * t / 2];
  const path = []; const t0 = Math.min(...best.inl.map(p => p[0]));
  for (let t = t0; t <= 0; t++) path.push([c + t, ...at(t).map(v => Math.round(v * 10) / 10)]);
  return { path, apex: Math.round(c + apexT), apexY: at(apexT)[1], n, curve, contactBall: at(0) };
}

// All metrics for one serve. ball: {contactBall:[x,y], apexY} from fitToss or from the user’s tap.
export function measure(poses, keys, fps, heightM, ball) {
  const { start: r, trophy, contact: c, hit, body } = keys, mpp = heightM / body, pr = nearest(poses, r), pc = nearest(poses, c);
  if (!pr || !pc) return null;
  const ground = quant(poses.slice(Math.max(0, r - 8), r + 8).filter(Boolean).map(p => (p[LAN][1] + p[RAN][1]) / 2), .5);
  const toss = hit === RWR ? LWR : RWR, m = {}, armAt = (p, w) => angle(p[w - 4], p[w - 2], p[w]);
  const pt = nearest(poses, trophy);
  m.knee = (angle(pt[LHI], pt[LKN], pt[LAN]) + angle(pt[RHI], pt[RKN], pt[RAN])) / 2;
  m.elbow = Math.max(...[c - 1, c, c + 1].map(f => poses[f] ? armAt(poses[f], hit) : 0));
  let top = r; for (let f = r; f < c - 2; f++) if (poses[f] && poses[top] && poses[f][toss][1] < poses[top][toss][1]) top = f;
  const arms = []; for (let f = r; f <= top; f++) if (poses[f]) arms.push(armAt(poses[f], toss));
  if (arms.length) m.tossarm = Math.max(...arms);
  const s = mid(pc, LSH, RSH), a = mid(pc, LAN, RAN);
  m.tilt = Math.abs(Math.atan2(s[0] - a[0], a[1] - s[1])) * 180 / Math.PI;
  const lift = []; for (let f = c - 3; f <= c + 2; f++) if (poses[f]) lift.push(ground - Math.max(poses[f][LAN][1], poses[f][RAN][1]));
  m.jump = Math.max(0, Math.max(...lift) * mpp * 100);
  m.rhythm = (c - r) / fps;
  if (ball?.contactBall) m.contact = (ground - ball.contactBall[1]) * mpp;
  if (ball?.apexY != null && ball.contactBall) m.toss = Math.max(0, (ball.contactBall[1] - ball.apexY) * mpp * 100);
  return m;
}
const nearest = (poses, f) => { for (let d = 0; d < 6; d++) { if (poses[f - d]) return poses[f - d]; if (poses[f + d]) return poses[f + d]; } return null; };

// Compare with the reference ranges. Contact height scales with the player’s height.
export function grade(m, heightM) {
  const rows = SPEC.map(s => {
    const f = s.rel ? heightM : 1, lo = s.lo * f, hi = s.hi * f, v = m[s.k];
    if (v == null || !isFinite(v)) return { ...s, lo, hi, min: s.min * f, max: s.max * f, v: null, ok: null };
    const r = s.d ? Math.round(v * 100) / 100 : Math.round(v), ok = r >= Math.round(lo * 100) / 100 && r <= Math.round(hi * 100) / 100;
    return { ...s, lo, hi, min: s.min * f, max: s.max * f, v: r, ok, off: ok ? 0 : (r < lo ? lo - r : r - hi) / (hi - lo), tip: ok ? '' : r < lo ? s.low : s.high };
  });
  const seen = rows.filter(r => r.ok !== null);
  return { rows, good: seen.filter(r => r.ok).length, seen: seen.length };
}

// Ball speed from contact-to-bounce time over a horizontal distance (m). Drag slows the ball on the way (Cd about 0.55),
// so the speed off the racket is higher than the average.
const DRAG = .5 * 1.2 * .55 * .00343 / .0575;
export function serveSpeed(dt, dist, drop) {
  const d = Math.hypot(dist, drop);
  return { avg: d / dt * 3.6, first: (Math.exp(DRAG * d) - 1) / DRAG / dt * 3.6 };
}
export const bounceTime = (kmh, dist, drop) => { const d = Math.hypot(dist, drop); return (Math.exp(DRAG * d) - 1) / DRAG / (kmh / 3.6); };
