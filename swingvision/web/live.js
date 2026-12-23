// Watches the camera, notices each serve by itself, and measures it seconds later.
// The last few seconds of pictures live in a ring of small canvases; nothing is recorded or sent.
import { NOSE, LAN, RAN, LWR, RWR, hipOf, heightOf, smooth, findKeys } from './core.js';
import { COCO, conf, boxOf, fetchModel, loadModel, PATHS, BallFinder, refit } from './engine.js';

const RW = 444, RH = 592, BODY = RH / 2.5, FPS = 30, KEEP = 3.4, AFTER = 1.9, BEFORE = 1.1;
const wait = ms => new Promise(r => setTimeout(r, ms)), med = l => [...l].sort((a, b) => a - b)[l.length >> 1];
const canvas = (w, h, o) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', o)]; };

// Pose model in a worker; falls back to this thread where workers cannot run it.
class Eye {
  async init(onMB) {
    const model = await fetchModel(onMB); [this.c, this.x] = canvas(512, 512);
    try {
      this.w = new Worker(new URL('pose-worker.js', document.baseURI)); this.n = 0; this.q = new Map();
      this.w.onmessage = e => { const p = this.q.get(e.data.id); this.q.delete(e.data.id); p && (e.data.ok ? p.ok(e.data.L) : p.no(new Error(e.data.error))); };
      this.w.onerror = () => { for (const p of this.q.values()) p.no(new Error('worker')); this.q.clear(); };
      await Promise.race([this.ask({ init: { ...PATHS, model } }), wait(25000).then(() => { throw new Error('worker timeout'); })]);
      this.x.fillRect(0, 0, 512, 512); await this.ask({ bmp: await createImageBitmap(this.c) });   // warm up
    } catch { this.w?.terminate(); this.w = null; this.lm = await loadModel(onMB); }
  }
  ask(d) { return new Promise((ok, no) => { const id = ++this.n; this.q.set(id, { ok, no }); this.w.postMessage({ id, ...d }, d.bmp ? [d.bmp] : []); }); }
  // img covers the area [ax,ay,aw,ah] of the picture; look at the square x,y,s
  async see(img, [ax, ay, aw, ah], x, y, s) {
    const c = this.x, k = 512 / s; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#10243f'; c.fillRect(0, 0, 512, 512); c.setTransform(k, 0, 0, k, -x * k, -y * k); c.drawImage(img, ax, ay, aw, ah);
    const t = performance.now(), L = this.w ? await this.ask({ bmp: await createImageBitmap(this.c) }) : (this.lm.detect(this.c).landmarks[0] || null)?.map(p => [p.x, p.y, p.visibility ?? 1]);
    this.ms = .8 * (this.ms || 100) + .2 * (performance.now() - t); await wait(0);
    return L && COCO.map(i => [x + L[i][0] * s, y + L[i][1] * s, L[i][2]]);
  }
  close() { this.w?.terminate(); }
}

export class Live {
  // on(state, info): 'look' | 'frame' | 'ready' | 'toss' | 'think' | 'miss' | 'serve'
  constructor(video, on, opts) { this.v = video; this.on = on; this.o = opts; this.ring = []; this.free = []; this.gen = 0; this.hs = []; }
  async start(onMB) {
    // ask for the camera first: it needs the click, the download does not
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } });
    if (this.dead) return this.stop();
    this.v.srcObject = this.stream; this.v.muted = true; this.v.playsInline = true; await this.v.play();
    this.eye = new Eye(); await this.eye.init(onMB); if (this.dead) return this.stop();
    this.lastT = 0; this.grab(); this.watch().catch(e => { if (!this.dead) this.on('error', e); });
  }
  stop() { this.dead = true; this.stream?.getTracks().forEach(t => t.stop()); this.v.srcObject = null; this.eye?.close(); this.ring = this.free = []; }

  // m = the browser's own time stamps: they stay right even when this thread is late
  grab(m) {
    if (this.dead) return;
    const again = (_, m) => this.grab(m); this.v.requestVideoFrameCallback ? this.v.requestVideoFrameCallback(again) : setTimeout(again, 30);
    const t = (m?.captureTime ?? m?.presentationTime ?? performance.now()) / 1000; if (!this.region || this.hold || t - this.lastT < .024) return; this.lastT = t;
    while (this.ring.length && t - this.ring[0].t > KEEP) this.free.push(this.ring.shift());
    const s = this.free.pop() || (() => { const [c, x] = canvas(RW, RH); return { c, x }; })(); s.t = t; s.gen = this.gen;
    const k = RH / this.region[3]; s.x.setTransform(1, 0, 0, 1, 0, 0); s.x.fillStyle = '#10243f'; s.x.fillRect(0, 0, RW, RH); s.x.setTransform(k, 0, 0, k, -this.region[0] * k, -this.region[1] * k); s.x.drawImage(this.v, 0, 0); this.ring.push(s);
  }
  full() { return [0, 0, this.v.videoWidth, this.v.videoHeight]; }
  async find() {
    const [, , w, h] = this.full(), S = Math.min(w, h), found = [];
    for (const s of [S, S * .55]) {
      const nx = Math.ceil(1.4 * (w - s) / s) + 1, ny = Math.ceil(1.4 * (h - s) / s) + 1;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (this.dead) return null; const p = await this.eye.see(this.v, this.full(), nx > 1 ? i * (w - s) / (nx - 1) : (w - s) / 2, ny > 1 ? j * (h - s) / (ny - 1) : (h - s) / 2, s);
        if (p && conf(p) > .55 && heightOf(p) > .1 * S) found.push(p);
      }
      if (found.length) break;
    }
    const p = found.sort((a, b) => heightOf(b) - heightOf(a))[0]; if (!p) return null;
    const c = hipOf(p), z = 1.85 * heightOf(p); return await this.eye.see(this.v, this.full(), c[0] - z / 2, c[1] - z / 2, z) || p;
  }
  place(p) {
    this.hs.push(heightOf(p)); if (this.hs.length > 15) this.hs.shift(); const H = this.H = med(this.hs), feet = Math.max(p[LAN][1], p[RAN][1]), x = hipOf(p)[0];
    const r = [x - 2.5 * H * .75 / 2, feet - 2.32 * H, 2.5 * H * .75, 2.5 * H], o = this.region;
    if (!o || Math.abs(o[0] + o[2] / 2 - x) > .3 * H || Math.abs(o[1] - r[1]) > .3 * H || Math.abs(o[3] - r[3]) > .15 * r[3]) { this.region = r; this.gen++; }
  }
  framing(p) {
    const h = this.v.videoHeight, H = this.H, b = boxOf(p);
    if (H > .5 * h) return 'Move the phone further back'; if (H < .1 * h) return 'Come closer to the phone';
    if (b[3] > h * 1.01) return 'I can’t see your feet. Move the phone back'; if (Math.max(p[LAN][1], p[RAN][1]) - 1.75 * H < 0) return 'Leave more sky above your head'; return '';
  }
  async watch() {
    let p = null, lost = 9, up = null, seen = false, told = '';
    while (!this.dead) {
      if (lost > 5) { this.region = null; this.on('look'); up = null; seen = false; p = await this.find(); if (!p) { await wait(300); continue; } this.hs = []; lost = 0; }
      const c = hipOf(p), s = 1.85 * (this.H || heightOf(p)), t = performance.now() / 1000, q = await this.eye.see(this.v, this.full(), c[0] - s / 2, c[1] - s * .56, s); if (this.dead) return;
      if (!q || conf(q) < .4 || (this.H && (heightOf(q) < .45 * this.H || heightOf(q) > 1.8 * this.H))) { lost++; await wait(80); continue; }
      lost = 0; p = q; this.pose = p; const H = this.H || heightOf(p), lift = p[NOSE][1] - Math.min(p[LWR][1], p[RWR][1]);
      if (lift > .06 * H) {
        up ??= { t, n: 0 }; up.n++;
        if (this.region && (up.n >= 2 || lift > .2 * H)) {
          this.on('toss'); await wait(Math.max(0, (up.t + AFTER) * 1000 - performance.now())); this.hold = true; this.on('think');
          let S = null; try { S = await this.measure(up.t); } catch (e) { if (!this.dead) console.warn(e); } if (this.dead) return;
          this.on(S ? 'serve' : 'miss', S); this.free.push(...this.ring.splice(0)); this.hold = false; up = null;
          // wait for the arm to come down before looking for the next one
          await wait(400); lost = 0; seen = true; continue;
        }
      } else { up = null; this.place(p); const f = this.framing(p); if (f !== told || !seen) { told = f; seen = true; this.on(f ? 'frame' : 'ready', f); } }
      await wait(Math.max(20, 150 - this.eye.ms));
    }
  }
  async measure(tUp) {
    const R = this.ring.filter(s => s.gen === this.gen && s.t >= tUp - BEFORE && s.t <= tUp + AFTER); if (R.length < 25) return null;
    const gaps = R.slice(1).map((s, i) => [s.t, s.t - R[i].t]); const t0 = R[0].t, n = Math.floor((R[R.length - 1].t - t0) * FPS) + 1, area = this.region.slice(), F = []; let j = 0;
    for (let i = 0; i < n; i++) { const t = t0 + i / FPS; while (j < R.length - 1 && Math.abs(R[j + 1].t - t) <= Math.abs(R[j].t - t)) j++; F.push(R[j].c); }
    const H = this.H, poses = Array(n).fill(null); let last = this.anchor(area, H);
    const at = async (f, z = 1.85, dy = 0) => { const s = z * H, p = await this.eye.see(F[f], area, last[0] - s / 2, last[1] - s / 2 + dy * H, s); return p && conf(p) > .4 && heightOf(p) > .4 * H && heightOf(p) < 1.7 * H ? p : null; };
    const move = p => { last = [hipOf(p)[0], Math.max(p[LAN][1], p[RAN][1]) - .62 * H]; };
    for (let f = 0; f < n; f += 2) { if (this.dead) return null; const p = poses[f] = await at(f); if (p) move(p); }
    const fill = () => { for (let f = 1; f < n; f++) if (!poses[f] && poses[f - 1] && poses[f + 1]) poses[f] = poses[f - 1].map((q, i) => q.map((v, d) => (v + poses[f + 1][i][d]) / 2)); };
    const raw = poses.slice(); fill(); let keys = findKeys(smooth(poses), FPS, this.o().hand); if (!keys) return null;
    // the swing itself is too quick to skip pictures: look at every one, three times
    for (let f = Math.max(0, keys.contact - 5); f <= Math.min(n - 1, keys.contact + 4); f++) {
      if (this.dead) return null; const q = raw[f] || poses[f]; if (q) move(q); const l = [];
      for (const [z, d] of [[1.7, -.03], [1.85, .04], [2.05, -.05]]) { const p = await at(f, z, d); if (p) l.push(p); }
      if (l.length) poses[f] = l[0].map((_, i) => [0, 1, 2].map(d => med(l.map(p => p[i][d]))));
    }
    const P = smooth(poses); keys = findKeys(P, FPS, this.o().hand); if (!keys) return null;
    const [, bx] = canvas(RW, RH, { willReadFrequently: true }), bf = new BallFinder(RW, RH, BODY / 26), k = area[3] / RH;
    for (const c of F) { bx.drawImage(c, 0, 0); bf.add(bx.getImageData(0, 0, RW, RH).data); } await wait(0);
    const cands = bf.finish().map(l => l.map(c => ({ x: area[0] + c.x * k, y: area[1] + c.y * k, w: c.w })));
    const cut = Math.max(0, keys.start - 12), frames = await Promise.all(F.slice(cut).map(c => new Promise(r => c.toBlob(r, 'image/jpeg', .8))));
    const tc = t0 + keys.contact / FPS, gap = Math.max(0, ...gaps.filter(g => g[0] > tc - .5 && g[0] < tc + .12).map(g => g[1]));
    if (gap > .1) return null;   // pictures were skipped during the swing: no number is better than a wrong one
    const S = refit({ gap, frames, poses: P.slice(cut), cands: cands.slice(cut), region: area, fps: FPS, t0: 0, slow: 1, heightM: this.o().heightM, live: true, id: 'l' + Math.random(), keys: { ...keys, start: keys.start - cut, trophy: keys.trophy - cut, contact: keys.contact - cut } });
    // the ball must fall the way gravity says, or its height cannot be trusted
    if (S?.toss && (S.toss.curve < .75 || S.toss.curve > 1.3)) { S.toss = S.ball = null; S.cands = null; delete S.m.toss; delete S.m.contact; }
    return S;
  }
  anchor(a, H) { return [a[0] + a[2] / 2, a[1] + 2.32 * H - .62 * H]; }
}
