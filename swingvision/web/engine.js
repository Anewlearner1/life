// Reads frames out of a local video and runs pose + ball detection on them. Everything stays on the device.
import { sides, mirror, strokeKeys, strokeFeatures } from './strokes.js';
import { NOSE, LAN, RAN, LHI, hipOf, heightOf, smooth, findTosses, findKeys, completeKeys, fitToss, measure } from './core.js';

// MediaPipe Tasks Vision 0.10.14 (Apache 2.0), kept beside the page so nothing outside is needed
const here = p => new URL(p, document.baseURI).href;
export const COCO = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
export const FPS = 30, OUT_W = 540, OUT_H = 720;
export class Cancelled extends Error { }

let landmarker = null, loading = null;
async function bytes(url, onBytes) {
  const r = await fetch(url); if (!r.ok) throw new Error('model download failed (' + r.status + ')');
  if (!r.body) { const b = new Uint8Array(await r.arrayBuffer()); onBytes(b.length); return b; }
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (; ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(value.length); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
// The page host only serves known file types, so the model file is stored as base64 text.
function unbase64(t) {
  const n = t.length, out = new Uint8Array(n / 4 * 3 - (t[n - 1] === 61) - (t[n - 2] === 61)), dec = new TextDecoder(); let o = 0;
  for (let i = 0; i < n; i += 262144) { const s = atob(dec.decode(t.subarray(i, i + 262144))); for (let j = 0; j < s.length; j++) out[o++] = s.charCodeAt(j); }
  return out;
}
// ~21 MB the first time; onMB receives megabytes so far
let modelData = null;
export function fetchModel(onMB = () => { }) {   // shared by this page and the camera worker
  let n = 0; const add = k => onMB((n += k) / 1048576);
  return modelData ??= Promise.all([bytes('models/pose_full.txt', add).then(unbase64), bytes('models/vision_wasm_internal.wasm', add)]).then(r => r[0]).catch(e => { modelData = null; throw e; });
}
export const PATHS = { lib: here('vendor/tasks-vision.js'), loader: here('vendor/vision_wasm_internal.js'), wasm: here('models/vision_wasm_internal.wasm') };
export function loadModel(onMB) {
  if (landmarker) return Promise.resolve(landmarker);
  return loading ??= (async () => {
    const [lib, model] = await Promise.all([import('./vendor/tasks-vision.js'), fetchModel(onMB)]);
    return landmarker = await lib.PoseLandmarker.createFromOptions({ wasmLoaderPath: PATHS.loader, wasmBinaryPath: PATHS.wasm },
      { baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1, minPoseDetectionConfidence: .35, minPosePresenceConfidence: .35 });
  })().catch(e => { loading = null; throw e; });
}

const wait = ms => new Promise(r => setTimeout(r, ms));
// A video plus the user’s rotation. Coordinates everywhere else are in the upright (rotated) picture.
export class Source {
  static async open(file, rot = 0) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(file);
    const s = new Source(); s.v = v; s.rot = rot; s.name = file.name;
    await new Promise((ok, no) => {
      v.onloadeddata = ok; v.onerror = () => no(new Error('decode'));
      setTimeout(() => no(new Error(v.readyState >= 1 && !v.videoWidth ? 'decode' : 'slow')), 25000); v.load();
    });
    if (!v.videoWidth) throw new Error('decode');
    // recorded WebM files can report an endless duration until sought to the end
    if (!isFinite(v.duration)) { v.currentTime = 1e7; await new Promise(r => { v.ondurationchange = r; setTimeout(r, 3000); }); }
    s.dur = v.duration; return s;
  }
  get w() { return this.rot % 180 ? this.v.videoHeight : this.v.videoWidth; }
  get h() { return this.rot % 180 ? this.v.videoWidth : this.v.videoHeight; }
  async seek(t) {
    const v = this.v; t = Math.max(0, Math.min(this.dur - .01, t));
    if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2) return;
    await new Promise((ok, no) => {
      const done = () => { clearTimeout(k); v.removeEventListener('seeked', done); ok(); };
      const k = setTimeout(() => { v.removeEventListener('seeked', done); no(new Error('seek')); }, 8000);
      v.addEventListener('seeked', done); v.currentTime = t;
    });
    if (v.readyState < 2) await wait(30);
  }
  // draw the region [x,y,w,h] of the upright picture onto a dw×dh canvas
  draw(ctx, [x, y, w, h], dw, dh) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#10243f'; ctx.fillRect(0, 0, dw, dh);
    ctx.scale(dw / w, dh / h); ctx.translate(-x, -y);
    if (this.rot === 90) { ctx.translate(this.w, 0); ctx.rotate(Math.PI / 2); }
    if (this.rot === 180) { ctx.translate(this.w, this.h); ctx.rotate(Math.PI); }
    if (this.rot === 270) { ctx.translate(0, this.h); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(this.v, 0, 0); ctx.restore();
  }
  close() { URL.revokeObjectURL(this.v.src); this.v.removeAttribute('src'); this.v.load(); }
}

const cv = (w, h, o) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', o)]; };
let pc, px;
function poseIn(src, x, y, s) {
  if (!pc) [pc, px] = cv(512, 512);
  src.draw(px, [x, y, s, s], 512, 512);
  const L = landmarker.detect(pc).landmarks[0]; if (!L) return null;
  return COCO.map(i => [x + L[i].x * s, y + L[i].y * s, L[i].visibility ?? 1]);
}
export const boxOf = p => { const a = p.map(q => q[0]), b = p.map(q => q[1]); return [Math.min(...a), Math.min(...b), Math.max(...a), Math.max(...b)]; };
export const conf = p => p.reduce((s, q) => s + q[2], 0) / p.length;

// People visible in the current frame, tallest first: whole picture, then overlapping tiles for small figures.
export async function findPeople(src) {
  await loadModel(); const { w, h } = src, S = Math.min(w, h), out = [];
  const add = p => {
    if (!p || conf(p) < .5 || heightOf(p) < .06 * S) return;
    const c = hipOf(p); if (!out.some(q => Math.hypot(hipOf(q)[0] - c[0], hipOf(q)[1] - c[1]) < .4 * heightOf(q))) out.push(p);
  };
  for (const s of [S, S * .5]) {
    const nx = Math.max(1, Math.ceil(1.5 * (w - s) / s) + 1), ny = Math.max(1, Math.ceil(1.5 * (h - s) / s) + 1);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      add(poseIn(src, nx > 1 ? i * (w - s) / (nx - 1) : (w - s) / 2, ny > 1 ? j * (h - s) / (ny - 1) : (h - s) / 2, s)); await wait(0);
    }
  }
  for (let i = 0; i < out.length && i < 6; i++) { const c = hipOf(out[i]), p = await personAt(src, c[0], c[1]); if (p) out[i] = p; }
  return out.sort((a, b) => heightOf(b) - heightOf(a));
}
// The person at a tapped point, tried at several distances; box = [x0,y0,x1,y1] when the user drew one.
export async function personAt(src, x, y, box) {
  await loadModel(); let best = null; const S = Math.min(src.w, src.h);
  const sizes = box ? [1.25, 1.6, 2].map(k => k * Math.max(box[2] - box[0], box[3] - box[1])) : [.18, .28, .42, .65, 1].map(k => k * S);
  for (const s of sizes) {
    const p = poseIn(src, x - s / 2, y - s / 2, s); await wait(0); if (!p) continue;
    const b = boxOf(p), m = .12 * (b[3] - b[1]); if (x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m) continue;
    const fit = (b[3] - b[1]) / s, q = conf(p) - (fit > .92 ? .4 : 0) - (fit < .25 ? .2 : 0);
    if (!best || q > best.q) best = { q, p };
  }
  return best && best.q > .35 ? best.p : null;
}

// Follows one person from frame to frame by cropping around the last position.
class Follower {
  constructor(p) { this.set(p); this.lost = 0; this.H = heightOf(p); }
  set(p) { const b = boxOf(p); this.c = [hipOf(p)[0], (b[1] + b[3]) / 2]; }
  step(src) {
    const s = this.H * Math.min(3, 1.85 + this.lost * .15), [x, y] = this.c;
    const p = poseIn(src, x - s / 2, y - s / 2 - .1 * this.H, s);
    const h = p && heightOf(p), jump = p && Math.hypot(hipOf(p)[0] - x, hipOf(p)[1] - y);
    if (!p || conf(p) < .4 || h < .4 * this.H || h > 1.7 * this.H || jump > (.9 + .3 * this.lost) * this.H) { this.lost++; return null; }
    this.lost = 0; this.H += .1 * (Math.max(h, .85 * this.H) - this.H); this.set(p); return p;
  }
}

// Step 1 on a clip: walk through at 6 pictures a second and list the ball tosses.
export async function scan(src, person, tPerson, from, to, slow, tick) {
  await loadModel(); const dt = slow / 6, samples = [], total = Math.ceil((to - from) / dt), run = async (a, b, st) => {
    const fo = new Follower(person);
    for (let t = a; st > 0 ? t < b : t >= b; t += st) { await src.seek(t); let p = fo.step(src);
      // lost for a second: look over the whole picture for the nearest person of similar size
      if (!p && fo.lost % 10 === 3) { const c = fo.c, q = (await findPeople(src)).filter(q => heightOf(q) > .55 * fo.H && heightOf(q) < 1.8 * fo.H).sort((m, n) => Math.hypot(hipOf(m)[0] - c[0], hipOf(m)[1] - c[1]) - Math.hypot(hipOf(n)[0] - c[0], hipOf(n)[1] - c[1]))[0]; if (q) { fo.set(q); fo.lost = 0; p = q; } }
      samples.push({ t: t / slow, p }); await tick(samples.length, total); }
  };
  const t0 = Math.max(from, Math.min(to, tPerson));
  await run(t0, to, dt); if (t0 - dt >= from) await run(t0 - dt, from, -dt);
  samples.sort((a, b) => a.t - b.t);
  return { samples, tosses: findTosses(samples).map(c => ({ from: c.from * slow, to: c.to * slow })) };
}
const personNear = (samples, t) => samples.filter(s => s.p).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];

async function sharpen(src, poses, mid, a, slow, body) {
  const med = l => l.sort((x, y) => x - y)[l.length >> 1];
  for (let f = Math.max(0, mid - 4); f <= Math.min(poses.length - 1, mid + 3); f++) {
    if (!poses[f]) continue;
    await src.seek(a + (f + .5) / FPS * slow); const b = boxOf(poses[f]), x = hipOf(poses[f])[0], y = b[3] - .62 * body, l = [];
    for (const [z, dy] of [[1.65, -.05], [1.8, .05], [1.8, -.12], [1.95, 0], [2.1, -.05]]) { const s = z * body, p = poseIn(src, x - s / 2, y - s / 2 + dy * body, s); if (p) l.push(p); await wait(0); }
    if (l.length > 2) poses[f] = poses[f].map((_, i) => [0, 1, 2].map(d => med(l.map(p => p[i][d]))));
  }
}

// One forehand or backhand, from a second before the swing to .7 s after. win.t = roughly when (clip seconds), or win.contact = exactly.
export async function analyseStroke(src, scanned, win, opt, tick) {
  const { slow, hand, heightM } = opt, m = win.contact ?? win.t, a = Math.max(0, m - 1.1 * slow), b = Math.min(src.dur, m + .8 * slow), n = Math.floor((b - a) / slow * FPS), hit = hand === 'L' ? 9 : 10;
  const seed = personNear(scanned.samples, a / slow); if (!seed || n < 18) return null;
  const fo = new Follower(seed.p), near = scanned.samples.filter(s => s.p && s.t * slow >= a && s.t * slow <= b).map(s => s.p), P = near.length ? near : [seed.p];
  const med = l => l.sort((x, y) => x - y)[l.length >> 1], body = Math.max(heightOf(seed.p), med(P.map(heightOf))), feet = med(P.map(p => Math.max(p[LAN][1], p[RAN][1]))), xs = P.map(p => hipOf(p)[0]), cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const rw = Math.max(1.6 * body, Math.min(3.2 * body, Math.max(...xs) - Math.min(...xs) + 1.5 * body)), rh = rw * OUT_H / OUT_W, region = [cx - rw / 2, feet + .22 * body - rh, rw, rh], frames = [], [oc, ox] = cv(OUT_W, OUT_H); let poses = [];
  for (let f = 0; f < n; f++) { await src.seek(a + (f + .5) / FPS * slow); poses.push(fo.step(src)); src.draw(ox, region, OUT_W, OUT_H); frames.push(await new Promise(r => oc.toBlob(r, 'image/jpeg', .82))); await tick(f + 1, n + 28); }
  const at = win.contact != null ? Math.max(3, Math.min(n - 3, Math.round((win.contact - a) / slow * FPS - .5))) : null, settle = () => { const fl = sides(poses); poses = smooth(poses.map((p, f) => fl[f] ? mirror(p) : p)); return strokeKeys(poses, FPS, hit, at); };
  let keys = settle(); if (!keys) return null; if (!keys.solid && !keys.serve) opt.lost = true; if (!keys.solid || at == null && (keys.serve || keys.travel < .4)) return null;
  await sharpen(src, poses, keys.contact, a, slow, body); keys = settle(); if (!keys || !keys.solid || at == null && (keys.serve || keys.travel < .45)) return null;
  const S = { frames, poses, region, fps: FPS, t0: a, slow, heightM, keys, m: {}, q3: [], at: a / slow + keys.contact / FPS, weight: keys.peak * keys.travel };
  return await readStroke(S, i => tick(n + i, n + 28)) ? S : null;
}
// 3D points for the frames before contact, then the six traits. Run again after the contact frame was moved.
export async function readStroke(S, step = async () => { }) {
  const c = S.keys.contact; for (let f = Math.max(0, c - 20), i = 0; f <= Math.min(S.frames.length - 1, c + 4); f++, i++) if (S.q3[f] === undefined) { S.q3[f] = (await joints3(S, [f], 1))[0] || null; await step(i); }
  const r = strokeFeatures(S.poses, S.q3, S.keys, S.fps); if (!r) return null;
  S.kind = r.kind; S.two = r.two; S.f = r.f; S.keys = { ...S.keys, trophy: r.turnAt, finish: r.finish, start: Math.max(0, c - 20) }; return S;
}
export function moveContact(S, f) { const k = strokeKeys(S.poses, S.fps, S.keys.hit, f); if (k) S.keys = { ...S.keys, ...k }; return !!k; }

// Step 2: one serve at 30 pictures a second (of real time). Returns everything the replay needs, or null.
export async function analyseServe(src, scanned, win, opt, tick) {
  const { slow, hand, heightM } = opt, a = Math.max(0, win.from), b = Math.min(src.dur, win.to), n = Math.floor((b - a) / slow * FPS);
  const seed = personNear(scanned.samples, a / slow); if (!seed || n < 15) return null;
  const H = heightOf(seed.p), fo = new Follower(seed.p); let poses = [], shots = [];
  // region kept for replay and ball search: from below the feet to well above the highest toss
  const near = scanned.samples.filter(s => s.p && s.t * slow >= a - .3 && s.t * slow <= b + .3).map(s => s.p), P = near.length ? near : [seed.p];
  const med = l => l.sort((x, y) => x - y)[l.length >> 1], body = Math.max(H, med(P.map(heightOf))), feet = med(P.map(p => Math.max(p[LAN][1], p[RAN][1]))), cx = med(P.map(p => hipOf(p)[0]));
  const rh = 2.5 * body, rw = rh * OUT_W / OUT_H, region = [cx - rw / 2, feet - 2.32 * body, rw, rh];
  // the ball is about 1/26 of a person’s height: scale so it is ~9 px wide
  const k = Math.min(1, 236 / body), bw = Math.round(rw * k), bh = Math.round(rh * k), ball = new BallFinder(bw, bh, 236 * Math.min(1, body * k / 236) / 26);
  const [oc, ox] = cv(OUT_W, OUT_H), [, bx] = cv(bw, bh, { willReadFrequently: true });
  for (let f = 0; f < n; f++) {
    await src.seek(a + (f + .5) / FPS * slow);
    poses.push(fo.step(src));
    src.draw(ox, region, OUT_W, OUT_H); shots.push(await new Promise(r => oc.toBlob(r, 'image/jpeg', .82)));
    src.draw(bx, region, bw, bh); ball.add(bx.getImageData(0, 0, bw, bh).data);
    await tick(f + 1, n);
  }
  // Fast arms blur, so look again at the frames around the swing with several crops and take the middle answer.
  const rough = win.contact == null && findKeys(smooth(poses), FPS, hand), mid = win.contact != null ? Math.round((win.contact - a) / slow * FPS - .5) : rough?.contact;
  if (mid != null) await sharpen(src, poses, mid, a, slow, body);
  poses = smooth(poses);
  const cands = ball.finish().map(l => l.map(c => ({ x: region[0] + c.x / k, y: region[1] + c.y / k, w: c.w })));
  const keys = win.contact != null ? completeKeys(poses, FPS, Math.max(3, Math.min(n - 1, Math.round((win.contact - a) / slow * FPS - .5))), hand === 'L' ? 9 : hand === 'R' ? 10 : 0) : findKeys(poses, FPS, hand);
  if (!keys || !poses.some(Boolean)) return null;
  // drop the quiet part before the serve so the replay starts at the toss
  const cut = Math.max(0, keys.start - 15);
  const S = { frames: shots.slice(cut), poses: poses.slice(cut), cands: cands.slice(cut), region, fps: FPS, t0: a + cut / FPS * slow, slow, heightM, keys: { ...keys, start: keys.start - cut, trophy: keys.trophy - cut, contact: keys.contact - cut } };
  return refit(S);
}
// Recompute ball flight + numbers after key frames, height or a hand-placed ball change.
export function refit(S) {
  if (S.kind) return S;
  const { poses, keys, fps, heightM } = S;
  S.toss = S.cands ? fitToss(S.cands, poses, keys, fps, heightM) : S.toss;
  let b = S.toss; const cb = S.tap || b?.contactBall, ap = S.apex ?? b?.apex;
  // a hand-placed ball or top frame: height follows from free fall between the two moments
  if (cb && (S.tap || S.apex != null)) { const g = 9.81 * keys.body / heightM / fps / fps, dt = ap == null ? null : Math.max(0, keys.contact - ap); b = { contactBall: cb, apexY: dt == null ? null : cb[1] - g * dt * dt / 2 }; }
  S.ball = b;
  S.m = measure(poses, keys, fps, heightM, b);
  return S.m ? S : null;
}

// 3D joints (metres) at a few replay frames, used to compare serves filmed from different angles.
export async function joints3(S, list, enough = 9) {
  const lm = await loadModel(), out = [], [c, x] = cv(384, 384), [, rx, ry, rw] = [0, ...S.region];
  for (const f of list) {
    let got = 0; const p = S.poses[f], b = S.frames[f]; if (!p || !b) continue; const im = await createImageBitmap(b), k = im.width / rw, q = boxOf(p), cx = (q[0] + q[2]) / 2, cy = (q[1] + q[3]) / 2, body = S.keys.body;
    for (const [z, dy] of [[1.6, -.05], [1.85, -.1], [2.1, 0]]) {
      const s = z * body; x.fillStyle = '#777'; x.fillRect(0, 0, 384, 384); x.drawImage(im, (cx - s / 2 - rx) * k, (cy - s / 2 + dy * body - ry) * k, s * k, s * k, 0, 0, 384, 384);
      const r = lm.detect(c), L = r.landmarks[0], G = r.worldLandmarks[0]; if (!L) continue;
      const P = COCO.map(i => [cx - s / 2 + L[i].x * s, cy - s / 2 + dy * body + L[i].y * s]), J = [5, 6, 11, 12, 13, 14, 15, 16], gap = R => J.reduce((a, i) => a + Math.hypot(R[i][0] - p[i][0], R[i][1] - p[i][1]), 0) / J.length;
      const Q = COCO.map(i => [G[i].x, G[i].y, G[i].z]), d = gap(P), e = S.q3 ? gap(mirror(P)) : 9e9; if (Math.min(d, e) < .16 * body) { out.push(e < d ? mirror(Q) : Q); if (++got >= enough) break; }
    }
    im.close(); await wait(0);
  }
  return out;
}

// Yellow-green or simply moving blobs of ball size. Stores 7-bit green + 1 colour bit per pixel.
export class BallFinder {
  constructor(w, h, d) { this.w = w; this.h = h; this.area = Math.PI * d * d / 4; this.f = []; }
  add(px) {
    const n = this.w * this.h, a = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = px[j], g = px[j + 1], b = px[j + 2], mx = Math.max(r, g), mn = Math.min(r, g, b);
      // hue 52–104°, some saturation, not dark
      let c = 0; if (g >= 130 && b === mn && (mx - mn) * 255 > 35 * mx) { const hue = g >= r ? 120 - 60 * (r - b) / (g - b || 1) : 60 * (g - b) / (r - b || 1); c = hue >= 52 && hue <= 104 ? 1 : 0; }
      a[i] = (g & 254) | c;
    }
    this.f.push(a);
  }
  finish() {
    const { w, h, f } = this, n = w * h, bg = new Uint8Array(n), step = Math.max(1, Math.floor(f.length / 9)), pick = f.filter((_, i) => i % step === 0).slice(0, 9), v = new Uint8Array(pick.length);
    for (let i = 0; i < n; i++) { for (let j = 0; j < pick.length; j++) v[j] = pick[j][i] & 254; v.sort(); bg[i] = v[pick.length >> 1]; }
    const lab = new Int32Array(n), stack = new Int32Array(n), lim = Math.floor(n * .72);  // nothing below the hips is a toss
    const out = f.map((a, fi) => {
      const prev = f[fi - 1] || f[fi + 1] || a, res = [];
      for (const colour of [1, 0]) {
        lab.fill(0);
        const on = i => Math.abs((a[i] & 254) - bg[i]) > 18 && (!colour || a[i] & 1) && Math.abs((a[i] & 254) - (prev[i] & 254)) > (colour ? 4 : 14);
        for (let s = 0; s < lim; s++) {
          if (lab[s] || !on(s)) continue;
          let sp = 0, c = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; stack[sp++] = s; lab[s] = 1;
          while (sp) {
            const i = stack[--sp], x = i % w, y = (i - x) / w; c++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            for (const q of [x && i - 1, x < w - 1 && i + 1, y && i - w, y < h - 1 && i + w]) if (q && !lab[q] && on(q)) { lab[q] = 1; stack[sp++] = q; }
          }
          const r = c / this.area, asp = (x1 - x0 + 1) / (y1 - y0 + 1);
          if (r < (colour ? .1 : .3) || r > 3.2 || asp > 2.6 || asp < .38) continue;
          const X = sx / c + .5, Y = sy / c + .5; if (res.some(q => Math.hypot(q.x - X, q.y - Y) < 5)) continue;
          res.push({ x: X, y: Y, w: colour ? 1 : .45, r });
        }
      }
      return res.sort((p, q) => q.w - p.w || Math.abs(Math.log(p.r)) - Math.abs(Math.log(q.r))).slice(0, 14);
    });
    this.f = []; return out;
  }
}
