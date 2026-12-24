import { SPEC, BONES, angle, grade, hipOf, heightOf, completeKeys, serveSpeed, bounceTime } from './core.js';
import * as E from './engine.js';
import { findSwings } from './strokes.js';
import { SITE, setup, example } from './coach.js';
import { setupMatch, hero } from './match.js';

const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const store = { get(k, d) { try { return localStorage.getItem('serve-' + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('serve-' + k, v); } catch { } } };
const st = { demo: [], mine: [], list: [], cur: 0, other: 0, f: 0, play: false, rate: .4, bones: true, path: true, cmp: false, sel: null, pick: false };
const A = () => st.list[st.cur], B = () => st.list[st.other === st.cur ? (st.cur ? 0 : 1) : st.other];
const height = () => Math.max(100, Math.min(220, +$('height').value || 175)) / 100;
const fmt = (r, v = r.v) => v == null ? '—' : r.d ? v.toFixed(r.d) : Math.round(v);

const relabel = () => { const n = {}; for (const s of st.mine) { const k = s.kind || 'serve'; n[k] = (n[k] || 0) + 1; s.label = k[0].toUpperCase() + k.slice(1) + ' ' + n[k]; } };
// a forehand or backhand has no serve numbers
const gradeOf = s => s.kind ? { rows: [], good: 0, seen: 0 } : grade(s.m, s.heightM);

/* ---------- frames ---------- */
const cache = new Map();
// demo pictures come as one file of base64 JPEGs
const unpack = S => S.pack ||= (async () => {
  const r = await fetch(S.packUrl); if (!r.ok) throw new Error('frames');
  (await r.json()).forEach((t, i) => { const s = atob(t), b = new Uint8Array(s.length); for (let j = 0; j < s.length; j++) b[j] = s.charCodeAt(j); S.frames[i] ||= new Blob([b], { type: 'image/jpeg' }); });
})().catch(e => { S.pack = null; throw e; });
function bitmap(S, f) {
  const key = S.id + ':' + f; let c = cache.get(key);
  if (c) { cache.delete(key); cache.set(key, c); return c; }
  c = { bmp: null }; cache.set(key, c);
  c.p = (async () => {
    if (!S.frames[f]) await unpack(S);
    c.bmp = await createImageBitmap(S.frames[f]); return c.bmp;
  })();
  c.p.catch(() => cache.delete(key));
  if (cache.size > 44) { const [k, o] = cache.entries().next().value; cache.delete(k); o.p.then(b => b.close?.(), () => { }); }
  return c;
}
const clampF = (S, f) => Math.max(0, Math.min(S.frames.length - 1, f));

/* ---------- drawing ---------- */
const dpr = () => Math.min(2, devicePixelRatio || 1);
function paint(cv, S, f) {
  const c = bitmap(S, f); cv.want = S.id + ':' + f;
  if (!c.bmp) { c.p.then(() => { if (cv.want === S.id + ':' + f) paint(cv, S, f); }, () => { }); return; }
  const cw = cv.clientWidth || 360, W = Math.round(cw * dpr()), H = Math.round(W * 4 / 3); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const x = cv.getContext('2d'); x.drawImage(c.bmp, 0, 0, W, H);
  overlay(x, S, f, W, H, W / cw, cw < 260);
}
function overlay(x, S, f, W, H, u, small) {
  const [rx, ry, rw] = S.region, k = W / rw, P = S.poses[f], K = S.keys, pt = q => [(q[0] - rx) * k, (q[1] - ry) * k], hit = K.hit, toss = hit === 10 ? 9 : 10;
  const line = (a, col, w, dash = []) => { x.beginPath(); for (const q of a) x.lineTo(...q); x.strokeStyle = col; x.lineWidth = w * u; x.setLineDash(dash.map(d => d * u)); x.lineCap = x.lineJoin = 'round'; x.stroke(); x.setLineDash([]); };
  const dot = (q, r, col) => { x.beginPath(); x.arc(q[0], q[1], r * u, 0, 7); x.fillStyle = col; x.fill(); };
  const tag = (t, X, Y, hot) => {
    if (x.canvas.plain) return;
    const s = (small ? 13 : 16) * u; x.font = `700 ${s}px "Barlow Semi Condensed",Barlow,sans-serif`; const w = x.measureText(t).width + 12 * u, h = s * 1.45;
    X = Math.max(4 * u, Math.min(W - w - 4 * u, X)); Y = Math.max(h / 2 + 4 * u, Math.min(H - h / 2 - 4 * u, Y));
    x.fillStyle = hot ? '#dcf04a' : '#0d2447e6'; x.beginPath(); x.roundRect ? x.roundRect(X, Y - h / 2, w, h, 5 * u) : x.rect(X, Y - h / 2, w, h); x.fill(); x.fillStyle = hot ? '#12294c' : '#fff'; x.textBaseline = 'middle'; x.fillText(t, X + 6 * u, Y + u);
  };
  const near = (a, b, c) => f >= a - b && f <= a + c;
  if (st.path) {
    const path = S.toss?.path?.filter(p => p[0] <= f).map(p => pt([p[1], p[2]])) || [];
    if (path.length > 1) { line(path, '#0d244799', 6); line(path, '#dcf04a', 3); }
    if (path.length && f <= K.contact) dot(path[path.length - 1], 5, '#dcf04a');
    const b = S.ball;
    if (b?.contactBall && near(K.contact, 0, 4) && S.g) {
      const g = pt(b.contactBall), v = Object.fromEntries(S.g.rows.map(r => [r.k, r])), X = Math.min(W - 26 * u, g[0] + .16 * W);
      const gy = g[1] + v.contact.v / S.heightM * K.body * k;
      line([[X, g[1]], [X, gy]], '#fff', 2); line([[g[0], g[1]], [X + 7 * u, g[1]]], '#fff', 2, [4, 5]); line([[X - 7 * u, gy], [X + 7 * u, gy]], '#fff', 2); tag(fmt(v.contact) + ' m', X + 6 * u, (g[1] + gy) / 2, st.sel === 'contact');
      if (b.apexY != null && v.toss.v > 3) { const ay = (b.apexY - ry) * k; line([[X, ay], [X, g[1]]], '#dcf04a', 3); line([[X - 7 * u, ay], [X + 7 * u, ay]], '#dcf04a', 3); tag(fmt(v.toss) + ' cm', X + 6 * u, (ay + g[1]) / 2, true); }
    }
    if (S.tap && near(K.contact, 0, 1)) { x.beginPath(); x.arc(...pt(S.tap), 9 * u, 0, 7); x.strokeStyle = '#dcf04a'; x.lineWidth = 3 * u; x.stroke(); }
  }
  if (!P || !st.bones) return;
  const arm = (w, on) => [w - 4, w - 2, w].map(i => pt(P[i])), hot = '#dcf04a';
  for (const [a, b] of BONES) line([pt(P[a]), pt(P[b])], '#0d244780', small ? 5 : 7);
  for (const [a, b] of BONES) line([pt(P[a]), pt(P[b])], '#fff', small ? 2.5 : 3.5);
  const late = S.kind || f > K.contact - (K.contact - K.trophy) * .6;
  const hl = { knee: [[11, 13, 15], [12, 14, 16]], elbow: [[hit - 4, hit - 2, hit]], tossarm: [[toss - 4, toss - 2, toss]] }[st.sel] || (late ? [[hit - 4, hit - 2, hit]] : f < K.trophy - 8 ? [[toss - 4, toss - 2, toss]] : [[11, 13, 15], [12, 14, 16]]);
  for (const h of hl) line(h.map(i => pt(P[i])), hot, small ? 3 : 4.5);
  for (let i = 5; i < 17; i++) dot(pt(P[i]), small ? 2.5 : 4, '#fff');
  if (st.sel === 'tilt') { const m = (a, b) => pt([(P[a][0] + P[b][0]) / 2, (P[a][1] + P[b][1]) / 2]), s = m(5, 6), a = m(15, 16); line([a, [a[0], s[1]]], '#fff', 2, [5, 6]); line([a, s], hot, 4); }
  const left = pt(P[hit - 4])[0] > W * .55 ? -1 : 1, side = (q, t, h) => tag(t, left > 0 ? q[0] - 62 * u : q[0] + 16 * u, q[1], h);
  const kn = Math.round((angle(P[11], P[13], P[15]) + angle(P[12], P[14], P[16])) / 2), mk = pt([(P[13][0] + P[14][0]) / 2, (P[13][1] + P[14][1]) / 2]);
  side(mk, 'Knee ' + kn + '°', st.sel === 'knee');
  // the arm reading is only trusted close to the event it is measured at
  const v = k0 => S.g?.rows.find(r => r.k === k0);
  if (S.kind) return;
  if (f < K.trophy - 8) { if (!st.sel || st.sel === 'tossarm') side(pt(P[toss - 2]), 'Toss arm ' + Math.round(angle(P[toss - 4], P[toss - 2], P[toss])) + '°', st.sel === 'tossarm'); }
  else if (late && (!st.sel || st.sel === 'elbow')) side(pt(P[hit - 2]), 'Elbow ' + (near(K.contact, 1, 1) && v('elbow')?.v ? fmt(v('elbow')) : Math.round(angle(P[hit - 4], P[hit - 2], P[hit]))) + '°', st.sel === 'elbow');
}
function render() {
  const S = A(); if (!S) return; const n = S.kind ? ['Start', 'Turn'] : ['Toss', 'Trophy']; n.forEach((t, i) => { const b = $('phases').children[i]; if (b && b.textContent !== t) b.textContent = t; });
  st.f = clampF(S, st.f); paint($('cA'), S, st.f);
  if (st.cmp && st.list.length > 1) { const T = B(); paint($('cB'), T, clampF(T, st.f - S.keys.contact + T.keys.contact)); $('nB').textContent = T.label; }
  $('nA').textContent = S.label; const dt = (st.f - S.keys.contact) / S.fps;
  $('scrub').value = st.f; $('scrub').setAttribute('aria-valuetext', Math.abs(dt) < .01 ? 'Contact' : Math.abs(dt).toFixed(2) + (dt < 0 ? ' s before contact' : ' s after contact'));
  let on = -1; PH.forEach(([, at], i) => { if (st.f >= at(S)) on = i; });
  [...$('phases').children].forEach((b, i) => b.setAttribute('aria-pressed', i === on));
}
const PH = [['Start', S => S.keys.start], ['Trophy', S => S.keys.trophy], ['Contact', S => S.keys.contact], ['Finish', S => S.keys.finish ?? clampF(S, S.keys.contact + 10)]];

/* ---------- report ---------- */
function worst(g) { return g.rows.filter(r => r.ok === false).sort((a, b) => b.off - a.off)[0]; }
function report() {
  const S = A(), g = S.g = gradeOf(S); for (const s of st.list) s.g ||= gradeOf(s); $('undo').disabled = !S.hist?.length; if (S.kind) return;
  const w = worst(g), serves = st.list.filter(s => !s.kind);
  const same = w && serves.length > 1 ? serves.filter(s => s.g.rows.find(r => r.k === w.k).ok === false).length : 0;
  const missing = g.rows.some(r => r.v == null);
  $('focus').innerHTML = w ? `<b class="t">Furthest from the usual range: ${w.name.toLowerCase()}</b><span class="big">${fmt(w)}<small>${w.unit}</small></span><p>${w.k === 'toss' ? 'This is how far the ball rises above your contact point. The reference range is 10–70 cm. ' : ''}${w.tip}${same > 1 ? (same === serves.length ? (same === 2 ? ' Both serves show it.' : ` All ${same} serves show it.`) : ` ${same} of ${serves.length} serves show it.`) : ''}</p><p><b>Drill:</b> ${w.drill}</p>`
    : missing ? '<b class="t">The ball was not found</b><p>So contact height and toss height are missing. Stop on the contact frame and press “Mark the ball” to add them.</p>'
      : '<b class="t">All eight are in range</b><p>Your motion is steady enough to add speed.</p><p><b>Drill:</b> keep the toss and rhythm the same and hit ten serves, building from 60% effort to full. Film it again and see which number slips first.</p>';
  let u = ''; if (serves.length > 2) { const sp = SPEC.map(s => { const v = serves.map(q => q.m[s.k]).filter(n => n != null); return { s, d: v.length > 2 ? (Math.max(...v) - Math.min(...v)) / (g.rows.find(r => r.k === s.k).hi - g.rows.find(r => r.k === s.k).lo) : 0 }; }).sort((a, b) => b.d - a.d)[0]; if (sp.d > .3) u = ` Least consistent across ${serves.length} serves: ${sp.s.name.toLowerCase()}.`; }
  $('sum').textContent = `${g.good} of ${g.seen} are in the reference range (light blue).${serves.length > 1 ? ' Hollow dots are your other serves.' : ''}${u}`;
  $('rows').innerHTML = g.rows.map(r => {
    const X = v => Math.max(0, Math.min(100, (v - r.min) / (r.max - r.min) * 100)), oth = serves.filter(s => s !== S).map(s => s.g.rows.find(q => q.k === r.k).v).filter(v => v != null).slice(0, 12);
    return `<button data-k="${r.k}" class="${r.ok === false ? 'off' : ''}" aria-pressed="${st.sel === r.k}"><span>${r.name}</span><span class="rng"><i style="left:${X(r.lo)}%;right:${100 - X(r.hi)}%"></i>${oth.map(v => `<u class="o" style="left:${X(v)}%"></u>`).join('')}${r.v == null ? '' : `<u style="left:${X(r.v)}%"></u>`}</span><em>${fmt(r)}${r.v == null ? '' : `<small>${r.unit}</small>`}</em></button>`;
  }).join('');
  $('textout').textContent = summary(S);
  $('undo').disabled = !S.hist?.length;
}
const summary = S => `${S.label}: ${S.g.good} of ${S.g.seen} in range\n` + S.g.rows.filter(r => r.v != null).map(r => `${r.name}: ${fmt(r)}${r.unit}${r.ok ? '' : ' (work on this)'}`).join('\n') + (S.kmh ? `\nEstimated speed: about ${S.kmh} km/h` : '');
function chips() {
  const L = st.list; $('chips').innerHTML = L.map((s, i) => `<button data-i="${i}" aria-pressed="${i === st.cur}">${esc(s.label)}</button>`).join('') + (st.list === st.demo ? (st.mine.length ? '<button data-go="mine">My serves</button>' : '<span>Example: two real practice serves</span>') : '<button data-go="demo">See the example</button><button data-go="drop">Remove this one</button>');
  $('tC').disabled = L.length < 2; $('fB').hidden = !(st.cmp && L.length > 1); document.querySelector('.play').classList.toggle('cmp', !$('fB').hidden);
}
function speedSec() {
  const L = st.list.filter(s => s.kmh), demo = st.list === st.demo, max = Math.max(220, ...L.map(s => s.kmh));
  $('bars').innerHTML = [...L.map(s => [s.label, s.kmh, '']), ['Goal', 200, ' goal']].map(([n, v, c]) => `<div class="sb${c}"><span>${esc(n)}</span><div><i style="width:${v / max * 100}%">${v}</i></div></div>`).join('');
  $('speednote').textContent = (demo ? 'The two example speeds are rough estimates from where the ball was on this court and could be off by 20%. ' : L.length ? 'Speed comes from the time between contact and the bounce, with a rough allowance for air drag. ' : 'Mark the frame where the ball lands to get its speed. ') + `Landing near the service line, a 100 km/h serve takes about ${bounceTime(100, 18, 2.6).toFixed(2)} s to bounce, 150 km/h ${bounceTime(150, 18, 2.6).toFixed(2)} s and 200 km/h only ${bounceTime(200, 18, 2.6).toFixed(2)} s.`;
  $('measure').textContent = demo ? 'Measure speed in my video' : 'Measure this serve';
}
function show(i, f) {
  if (i !== st.cur) { st.other = st.cur; st.cur = i; } const S = A();
  $('scrub').max = S.frames.length - 1; const n = S.frames.length - 1, q = v => (v / n * 100).toFixed(1) + '%', { start: a, trophy: b, contact: c } = S.keys, t = v => `#fff calc(${q(v)} - 1.5px) calc(${q(v)} + 1.5px)`;
  $('scrub').style.setProperty('--track', `linear-gradient(90deg,#ffffff40 ${q(a)},${t(a)},#8fbcf5 ${q(a)} ${q(b)},${t(b)},#8fbcf5 ${q(b)} ${q(c)},${t(c)},#ffffff40 ${q(c)})`);
  st.f = f ?? S.keys.contact; setKind(S.kind || 'serve', true); report(); chips(); speedSec(); render(); prefetch(S); match.show(S);
}
function use(list, i = 0) { st.list = list; st.cur = i; st.other = list.length > 1 ? (i ? i - 1 : 1) : i; if (list.length < 2) { st.cmp = false; $('tC').setAttribute('aria-pressed', false); } st.sel = null; for (const s of list) s.g = gradeOf(s); $('height').value = Math.round(list[i].heightM * 100); show(i); }
const prefetch = S => { if (S.packUrl) unpack(S).catch(() => { }); };

/* ---------- playback ---------- */
let last = 0, acc = 0;
function setPlay(on) {
  st.play = on; $('play').setAttribute('aria-label', on ? 'Pause' : 'Play'); $('play').innerHTML = `<svg viewBox="0 0 24 24"><path d="${on ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z'}"/></svg>`;
  if (on) { if (st.f >= A().frames.length - 1) st.f = 0; last = performance.now(); acc = 0; requestAnimationFrame(loop); }
}
function loop(t) {
  if (!st.play) return; const S = A(); acc += Math.min(200, t - last) / 1000 * S.fps * st.rate; last = t;
  for (let i = 1; i < 6; i++) if (st.f + i < S.frames.length) bitmap(S, st.f + i);
  if (acc >= 1) { const nx = clampF(S, st.f + Math.floor(acc)); if (bitmap(S, nx).bmp) { acc %= 1; st.f = nx; render(); } else acc = 1; }
  if (st.f >= S.frames.length - 1) { setPlay(false); return; } requestAnimationFrame(loop);
}
const step = d => { setPlay(false); st.f = clampF(A(), st.f + d); render(); };
const jump = f => { setPlay(false); st.f = f; render(); };

$('phases').innerHTML = PH.map(([n]) => `<button aria-pressed="false">${n}</button>`).join('');
$('phases').onclick = e => { const i = [...$('phases').children].indexOf(e.target.closest('button')); if (i >= 0 && A()) jump(PH[i][1](A())); };
$('play').onclick = () => A() && setPlay(!st.play); $('prev').onclick = () => A() && step(-1); $('next').onclick = () => A() && step(1);
$('scrub').oninput = e => jump(+e.target.value);
$('speed').onclick = e => { const b = e.target.closest('button'); if (!b) return; st.rate = +b.dataset.v; for (const q of $('speed').children) q.setAttribute('aria-pressed', q === b); };
const tog = (id, k) => $(id).onclick = e => { st[k] = !st[k]; $(id).setAttribute('aria-pressed', st[k]); chips(); render(); };
tog('tB', 'bones'); tog('tP', 'path'); tog('tC', 'cmp');
$('chips').onclick = e => { const b = e.target.closest('button'); if (!b) return; setPlay(false); if (b.dataset.i) show(+b.dataset.i); else if (b.dataset.go === 'demo') use(st.demo, 1); else if (b.dataset.go === 'mine') use(st.mine); else { st.mine.splice(st.cur, 1); relabel(); st.mine.length ? use(st.mine) : use(st.demo, 1); } };
$('rows').onclick = e => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k, S = A(); st.sel = st.sel === k ? null : k; for (const q of $('rows').children) q.setAttribute('aria-pressed', q.dataset.k === st.sel); if (st.sel) jump(k === 'knee' ? S.keys.trophy : k === 'tossarm' ? Math.round(S.keys.start + (S.keys.trophy - S.keys.start) * .4) : S.keys.contact); else render(); };
$('stage').onkeydown = e => { if (!A()) return; const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); step(d); } else if (e.key === ' ') { e.preventDefault(); setPlay(!st.play); } };
let drag = null;
$('stage').onpointerdown = e => { if (!st.pick && A()) drag = { x: e.clientX, f: st.f }; };
addEventListener('pointermove', e => { if (drag && Math.abs(e.clientX - drag.x) > 5) jump(clampF(A(), drag.f + Math.round((e.clientX - drag.x) / $('stage').clientWidth * 60))); });
addEventListener('pointerup', () => drag = null); addEventListener('pointercancel', () => drag = null);

/* ---------- corrections ---------- */
const snap = S => (S.hist ||= []).push(JSON.stringify({ keys: S.keys, tap: S.tap ?? null, apex: S.apex ?? null }));
function redo(S, msg) {
  if (S.kind && !E.moveContact(S, S.keys.contact) || !E.refit(S)) { $('fixmsg').textContent = 'No body was found near this frame, so it can’t be measured.'; undo(true); return; }
  S.g = null; const f = st.f; show(st.cur, f); $('fixmsg').textContent = msg;
}
function undo(quiet) { const S = A(), h = S.hist?.pop(); if (!h) return; Object.assign(S, JSON.parse(h)); E.refit(S); S.g = null; show(st.cur, st.f); if (!quiet) $('fixmsg').textContent = 'Last change undone.'; }
$('undo').onclick = () => undo();
$('fix').onclick = e => {
  const k = e.target.closest('button')?.dataset.k, S = A(); if (!k || !S) return; setPlay(false); const f = st.f, K = S.keys;
  const bad = k === 'contact' ? f < 5 && 'Contact can’t be at the very start of the clip.' : f >= K.contact && 'This frame is after contact. Check the contact frame first.'; if (bad) { $('fixmsg').textContent = bad; return; }
  snap(S);
  if (k === 'contact' && S.kind) S.keys = { ...K, contact: Math.max(12, Math.min(S.frames.length - 7, f)) }; else if (k === 'contact') { S.keys = completeKeys(S.poses, S.fps, f, K.hit, K.body); S.tap = null; } else if (k === 'apex') S.apex = f; else S.keys = { ...K, [k]: f };
  redo(S, 'Updated. The numbers have been recalculated.');
};
$('tapball').onclick = () => { const S = A(); if (!S) return; jump(S.keys.contact); st.pick = true; st.cmp = false; $('tC').setAttribute('aria-pressed', false); chips(); render(); $('stage').classList.add('pick'); $('hint').textContent = 'Tap the centre of the ball'; $('hint').hidden = false; $('stage').scrollIntoView({ block: 'center' }); };
$('cA').onclick = e => { if (!st.pick) return; const S = A(), r = $('cA').getBoundingClientRect(); st.pick = false; $('hint').hidden = true; $('stage').classList.remove('pick'); snap(S); S.tap = [S.region[0] + (e.clientX - r.left) / r.width * S.region[2], S.region[1] + (e.clientY - r.top) / r.height * S.region[3]]; redo(S, 'Contact height now uses the spot you tapped.'); };
$('height').onchange = () => { $('height').value = Math.round(height() * 100); store.set('height', $('height').value); for (const S of st.list) { S.heightM = height(); E.refit(S); S.g = null; } show(st.cur, st.f); $('fixmsg').textContent = 'Recalculated with the new height.'; };

/* ---------- take away ---------- */
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(summary(A())); $('outmsg').textContent = 'Copied.'; } catch { $('outmsg').textContent = 'Copying isn’t available here. Press and hold the text above to select it.'; } };
let downloads = null;
(async () => { try { downloads = await window.claude?.use?.('downloads'); } catch { } if (!downloads && SITE) downloads = { save: saveFile }; if (downloads) $('save').hidden = $('msave').hidden = false; })();
// on a phone the share sheet can put the picture in Photos; elsewhere it is a normal download
async function saveFile({ filename, data }) {
  const f = new File([data], filename, { type: data.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) { try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
if (SITE) navigator.serviceWorker?.register('sw.js').catch(() => { });
$('save').onclick = async () => {
  $('outmsg').textContent = 'Making the picture…';
  try {
    const S = A(), c = document.createElement('canvas'); c.width = 1200; c.height = 1180; const x = c.getContext('2d'); x.fillStyle = '#1d5fbd'; x.fillRect(0, 0, 1200, 1180); x.fillStyle = '#fff'; x.textBaseline = 'alphabetic'; x.font = '900 46px Barlow,sans-serif'; x.fillText('Next ball  ·  ' + S.label, 40, 76);
    const fs = [S.keys.start, S.keys.trophy, S.keys.contact, clampF(S, S.keys.contact + 8)], nm = ['Toss', 'Trophy', 'Contact', 'Finish'];
    for (let i = 0; i < 4; i++) { const t = document.createElement('canvas'); t.width = 270; t.height = 360; const y = t.getContext('2d'); y.drawImage(await bitmap(S, fs[i]).p, 0, 0, 270, 360); overlay(y, S, fs[i], 270, 360, 1, true); x.drawImage(t, 40 + i * 283, 110); x.fillStyle = '#fff'; x.font = '700 28px Barlow,sans-serif'; x.fillText(nm[i], 40 + i * 283, 510); }
    S.g.rows.forEach((r, i) => { const X = 40 + (i % 2) * 570, Y = 590 + (i >> 1) * 82; x.fillStyle = r.ok === false ? '#dcf04a' : '#fff'; x.font = '500 30px Barlow,sans-serif'; x.fillText(r.name, X, Y); x.font = '700 46px "Barlow Semi Condensed",Barlow,sans-serif'; const t = r.v == null ? '—' : fmt(r) + r.unit; x.fillText(t, X + 530 - x.measureText(t).width, Y + 4); x.fillStyle = '#ffffff55'; x.fillRect(X, Y + 22, 530, 2); });
    const w = worst(S.g); x.fillStyle = '#fff'; x.font = '700 32px Barlow,sans-serif'; x.fillText(w ? 'Fix first: ' + w.name.toLowerCase() : 'All eight are in range', 40, 960); x.font = '400 26px Barlow,sans-serif';
    let ln = '', Y = 1005; for (const ch of (w ? w.drill : 'Keep the toss and rhythm the same and build from 60% effort to full.').split(/(?<= )/)) { if (x.measureText(ln + ch).width > 1110) { x.fillText(ln, 40, Y); Y += 40; ln = ''; } ln += ch; } x.fillText(ln, 40, Y); x.font = '400 22px Barlow,sans-serif'; x.fillText('Angles are within about 10 degrees. Heights are scaled from player height. Ranges are rules of thumb.', 40, 1145);
    await downloads.save({ filename: 'serve-' + (st.cur + 1) + '.png', data: await new Promise(r => c.toBlob(r, 'image/png')) }); $('outmsg').textContent = '';
  } catch { $('outmsg').textContent = 'It wasn’t saved. Use Copy text or take a screenshot instead.'; }
};

/* ---------- own video ---------- */
const dlg = $('dlg'), panel = n => { for (let i = 1; i < 5; i++) $('s' + i).hidden = i !== n; $('dt').textContent = ['', 'Analyse my video', 'Check the clip and player', 'Analysing', 'Measure speed'][n]; };
const own = { src: null, person: null, tp: 0, t: 0, busy: 0, stop: false, manual: false, last: 't0', ms: 120 };
const err = (id, t) => { $(id).hidden = !t; $(id).textContent = t || ''; };
const sec = t => Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');
const openPick = () => { setPlay(false); own.manual = false; panel(1); err('e1'); if (!dlg.open) dlg.showModal(); };
$('open').onclick = openPick; $('repick').onclick = () => { openPick(); $('file').value = ''; };
$('dclose').onclick = () => { own.stop = true; dlg.close(); }; dlg.addEventListener('cancel', () => own.stop = true);
const WHY = { decode: 'This browser can’t read the video. It is probably in the iPhone’s HEVC format. Open this page in Safari on an iPhone or Mac, or choose Settings → Camera → Formats → Most Compatible on the iPhone and film again.', slow: 'The video is taking too long to open. If it is in the cloud, download it to this device first.', seek: 'The video got stuck partway. Choose a shorter range, or pick the video again.', Failed: 'The analysis model didn’t download. Check your connection and try again.' };
const why = e => WHY[e.message] || (/fetch|network|model|load/i.test(e.message) ? WHY.Failed : 'Something went wrong (' + e.message + '). Reload and try again, or choose a shorter range.');

$('file').onchange = e => e.target.files[0] && load(e.target.files[0]);
for (const t of ['dragover', 'dragleave', 'drop']) addEventListener(t, e => { e.preventDefault(); $('drop').classList.toggle('over', t === 'dragover'); if (t === 'drop' && e.dataTransfer?.files[0] && !dlg.open | !$('s1').hidden) { openPick(); load(e.dataTransfer.files[0]); } });
async function load(file) {
  err('e1'); if (file.type && !file.type.startsWith('video/')) return err('e1', 'That isn’t a video. Choose a MOV or MP4 file.');
  $('drop').querySelector('b').textContent = 'Opening the video…';
  try {
    const src = await E.Source.open(file); if (own.src && !st.mine.some(s => s.src === own.src)) own.src.close(); own.src = src; own.manual = false; manual(false);
    const d = src.dur; for (const id of ['t0', 't1']) $(id).max = d; $('t0').value = 0; $('t1').value = d; own.person = null; err('e2'); panel(2); own.t = Math.min(.3, d / 2); await showAt(own.t); labels();
    await autoPick();
  } catch (e) { if ($('s2').hidden) { panel(1); err('e1', why(e)); } else err('e2', why(e)); } finally { $('drop').querySelector('b').textContent = 'Choose a video'; }
}
const labels = () => { $('o0').textContent = sec(+$('t0').value); $('o1').textContent = sec(+$('t1').value); const n = $('t1').value - $('t0').value, s = n / $('slow').value * 6 * own.ms * 1.4 / 1000; $('est').textContent = own.manual ? '' : `Scanning ${n.toFixed(0)} s of video takes about ${s < 60 ? Math.max(5, Math.ceil(s / 5) * 5) + ' s' : Math.ceil(s / 60) + ' min'} on this device, plus a little more for each stroke.`; };
function drawPv(box) {
  const s = own.src, c = $('pv'), W = Math.min(1280, s.w), H = Math.round(W * s.h / s.w); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const x = c.getContext('2d'), k = W / s.w; s.draw(x, [0, 0, s.w, s.h], W, H);
  const p = own.person && Math.abs(own.tp - own.t) < .02 ? own.person : null, b = box || (p && E.boxOf(p)), lw = W / 320;
  if (p && !box) { x.strokeStyle = '#fff'; x.lineWidth = lw; for (const [a, d] of BONES) { x.beginPath(); x.moveTo(p[a][0] * k, p[a][1] * k); x.lineTo(p[d][0] * k, p[d][1] * k); x.stroke(); } }
  if (b) { const m = box ? 0 : .1 * (b[3] - b[1]); x.strokeStyle = '#dcf04a'; x.lineWidth = lw * 1.4; x.strokeRect((b[0] - m) * k, (b[1] - m) * k, (b[2] - b[0] + 2 * m) * k, (b[3] - b[1] + 2 * m) * k); }
  // small figure: add a close-up so it is clear who was picked
  if (p && !box && heightOf(p) < .4 * s.h) { const ph = H * .62, pw = ph * .6, h = 1.5 * heightOf(p), w = h * .6, c0 = hipOf(p), X = c0[0] > s.w / 2 ? 0 : W - pw; x.save(); x.beginPath(); x.rect(X, H - ph, pw, ph); x.clip(); const t = document.createElement('canvas'); t.width = pw; t.height = ph; s.draw(t.getContext('2d'), [c0[0] - w / 2, E.boxOf(p)[1] - .2 * h, w, h], t.width, t.height); x.drawImage(t, X, H - ph); x.restore(); x.lineWidth = lw * 1.4; x.strokeRect(X, H - ph, pw, ph); }
}
let want = null, seeking = false;
async function showAt(t) { want = t; if (seeking) return; seeking = true; try { while (want !== null) { const w = want; want = null; await own.src.seek(w); own.t = w; drawPv(); } } finally { seeking = false; } }
const msg = t => $('pvmsg').textContent = t;
async function withBusy(fn) { const id = ++own.busy; $('go').disabled = true; try { await E.loadModel(mb => msg(`First use: downloading the analysis model, ${mb.toFixed(0)} of 21 MB`)); if (id !== own.busy) return; await fn(() => id === own.busy); } catch (e) { msg('Not ready to analyse yet.'); err('e2', why(e)); } finally { if (id === own.busy) ready(); } }
function ready() { $('go').disabled = !own.person || own.manual; $('manual').disabled = !own.person; if (own.person) msg('The person in the box will be analysed. Wrong one? Tap the right person.'); labels(); }
const autoPick = hint => withBusy(async ok => {
  msg('Looking for people…'); await new Promise(r => setTimeout(r, 30)); const a = performance.now(), t = own.t; let L = await E.findPeople(own.src); if (!ok()) return; own.ms = Math.max(30, Math.min(900, (performance.now() - a) / 14));
  if (hint) L.sort((p, q) => Math.hypot(hipOf(p)[0] - hint[0], hipOf(p)[1] - hint[1]) - Math.hypot(hipOf(q)[0] - hint[0], hipOf(q)[1] - hint[1]));
  own.person = L[0] || null; own.tp = t; drawPv(); if (!L[0]) msg('Nobody was found automatically. Tap the player, or drag a box around them.');
});
const pickAt = (x, y, box) => withBusy(async ok => { msg('Checking…'); const p = await E.personAt(own.src, x, y, box); if (!ok()) return; if (p) { own.person = p; own.tp = own.t; err('e2'); } drawPv(); if (!p) { own.person = null; msg('Nobody was recognised there. Try dragging a box from head to feet.'); } });
{ let d = null; const pv = $('pv'), at = e => { const r = pv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * own.src.w, (e.clientY - r.top) / r.height * own.src.h]; };
  pv.onpointerdown = e => { if (!own.src) return; d = { a: at(e), x: e.clientX, y: e.clientY }; pv.setPointerCapture(e.pointerId); };
  pv.onpointermove = e => { if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) { const b = at(e); d.box = [Math.min(d.a[0], b[0]), Math.min(d.a[1], b[1]), Math.max(d.a[0], b[0]), Math.max(d.a[1], b[1])]; drawPv(d.box); } };
  pv.onpointerup = () => { if (!d) return; const b = d.box; b ? pickAt((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, b) : pickAt(...d.a); d = null; }; pv.onpointercancel = () => { d = null; drawPv(); }; }
for (const id of ['t0', 't1']) {
  $(id).oninput = () => { const o = $(id === 't0' ? 't1' : 't0'); if (!own.manual) { if (id === 't0' && +$('t0').value > o.value - .8) $('t0').value = o.value - .8; if (id === 't1' && +$('t1').value < +o.value + .8) $('t1').value = +o.value + .8; } labels(); showAt(+$(id).value); };
  $(id).onchange = async () => { await showAt(+$(id).value); if (own.manual) { autoPick(own.person && hipOf(own.person)); return; } if (own.person && (own.tp < +$('t0').value - .05 || own.tp > +$('t1').value + .05)) { const h = hipOf(own.person); await showAt(+$('t0').value); autoPick(h); } };
}
$('rot').onclick = async () => { own.src.rot = (own.src.rot + 90) % 360; own.person = null; drawPv(); autoPick(); };
$('h2').value = store.get('height', '175'); $('hand').value = store.get('hand', 'auto'); $('height').value = $('h2').value;
function kindUi() { const s = $('kind').value !== 'serve', a = $('hand').options[0]; a.hidden = a.disabled = s; if (s && $('hand').value === 'auto') $('hand').value = 'R'; $('kindnote').hidden = !s; }
$('kind').onchange = kindUi; $('hand').onchange = () => store.set('hand', $('hand').value); $('slow').onchange = labels;
function manual(on) { own.manual = on; $('manual').hidden = !on; $('go').hidden = on; $('t1').hidden = on; document.querySelector('label[for=t1]').hidden = on; document.querySelector('label[for=t0]').firstChild.textContent = on ? 'Contact at ' : 'From '; }

const opts = () => ({ slow: +$('slow').value, hand: $('hand').value, heightM: Math.max(100, Math.min(220, +$('h2').value || 175)) / 100 });
$('go').onclick = () => run(); $('manual').onclick = () => run(own.t);
async function run(contact) {
  const want = $('kind').value, swing = want !== 'serve', noun = swing ? 'stroke' : 'serve';
  const src = own.src, o = opts(), from = +$('t0').value, to = +$('t1').value, done = []; store.set('height', Math.round(o.heightM * 100)); own.stop = false; panel(3); $('bar').value = 0; $('pleft').textContent = ''; $('cancel').textContent = 'Cancel';
  const lv = $('lv'); lv.width = 640; lv.height = Math.round(640 * src.h / src.w); let t0 = performance.now(), n0 = 0;
  const tick = async (i, n) => {
    if (own.stop) throw new E.Cancelled(); if (i % 3 === 1) src.draw(lv.getContext('2d'), [0, 0, src.w, src.h], lv.width, lv.height);
    $('bar').value = i / n; if (i > 6) { const s = (performance.now() - t0) / i * (n - i) / 1000; $('pleft').textContent = s > 1 ? `About ${Math.ceil(s)} s left in this step` : ''; } await new Promise(r => setTimeout(r, 0));
  };
  const one = async (sc, w) => { t0 = performance.now(); const S = await E.analyseServe(src, sc, w, o, tick); if (S) { S.src = src; S.id = 'm' + Math.random(); done.push(S); $('cancel').textContent = `Show the ${done.length} finished`; } };
  let fail = null, found = 0, low = false;
  try {
    if (contact != null) { $('ptext').textContent = `Analysing this ${noun}…`; found = 1; const sc1 = { samples: [{ t: own.tp / o.slow, p: own.person }] }; if (swing) { t0 = performance.now(); const S = await E.analyseStroke(src, sc1, { contact }, o, tick); if (S) { S.src = src; S.id = 'm' + Math.random(); done.push(S); } } else await one({ samples: [{ t: own.tp / o.slow, p: own.person }] }, { from: Math.max(0, contact - 2.2 * o.slow), to: contact + .8 * o.slow, contact }); const S = done[0]; if (S && !swing && S.poses[S.keys.contact]?.[S.keys.hit][1] > S.poses[S.keys.contact]?.[0][1]) { done.pop(); low = true; } }
    else {
      $('ptext').textContent = `Looking for ${noun}s…`; const sc = await E.scan(src, own.person, own.tp, from, to, o.slow, tick), T = swing ? findSwings(sc.samples) : sc.tosses; found = T.length;
      if (swing) for (let i = 0; i < T.length; i++) {
        $('ptext').textContent = `Checking swing ${i + 1} of ${T.length}`; t0 = performance.now(); const S = await E.analyseStroke(src, sc, { t: T[i].t * o.slow }, o, tick); if (!S) continue;
        // two hits within .8 s are the same swing: keep the stronger
        const p = done.findIndex(q => Math.abs(q.at - S.at) < .8); if (p >= 0 && done[p].weight >= S.weight) continue; S.src = src; S.id = 'm' + Math.random(); p >= 0 ? done[p] = S : done.push(S); $('cancel').textContent = `Show the ${done.length} finished`;
      } else
      for (let i = 0; i < T.length; i++) { $('ptext').textContent = `Found ${T.length} serve${T.length > 1 ? 's' : ''}, analysing number ${i + 1}`; await one(sc, { from: Math.max(from, T[i].from - .9 * o.slow), to: Math.min(to, T[i].to + o.slow) }); }
    }
  } catch (e) { if (!(e instanceof E.Cancelled)) fail = e; }
  if (done.length) { const at = st.mine.length; st.mine.push(...done); relabel(); dlg.close(); const pick = done.findIndex(s => (s.kind || 'serve') === want); use(st.mine, at + Math.max(0, pick)); $('fixmsg').textContent = pick < 0 ? `No ${want} was found in this clip, so this is a ${done[0].kind}.` : ''; $('match').scrollIntoView(); return; }
  panel(2); await showAt(own.tp).catch(() => { }); ready();
  if (own.stop) return; if (fail) return err('e2', why(fail));
  manual(true); ready(); $('manual').disabled = !own.person;
  err('e2', low ? 'The racket hand isn’t above the head here, so this doesn’t look like contact. Try another frame.' : contact != null ? 'The whole body wasn’t found around this frame. Try another frame, or mark the player again.' : swing && o.lost ? 'The player was lost in too many frames. Film closer, so the player fills about a third of the picture, with nobody walking in front.' : swing ? 'No forehand or backhand was found in this clip. You can drag to the contact frame yourself and press “This is contact”.' : (found ? 'Someone raised an arm, but no swing was seen. ' : 'No serve was found in this clip. ') + 'You can drag to the contact frame yourself and press “This is contact”.');
}
$('cancel').onclick = () => { own.stop = true; };

/* ---------- speed by bounce ---------- */
const bs = { i: 0, z: null };
const bt0 = S => S.t0 + (S.keys.contact + .5) / S.fps * S.slow;
async function drawB() {
  const S = A(), s = S.src, c = $('bv'), i = bs.i; await s.seek(bt0(S) + i / 60 * S.slow); if (i !== bs.i) return drawB(); const W = 1000, H = Math.round(W * s.h / s.w); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const z = bs.z ? 4 : 1, w = s.w / z, h = s.h / z, x = bs.z ? Math.max(0, Math.min(s.w - w, bs.z[0] - w / 2)) : 0, y = bs.z ? Math.max(0, Math.min(s.h - h, bs.z[1] - h / 2)) : 0; bs.v = [x, y, w, h]; s.draw(c.getContext('2d'), bs.v, W, H); $('bt').value = i;
  const dt = i / 60, d = +$('dist').value, dr = S.m.contact || 1.5 * S.heightM; bs.kmh = null;
  if (dt < .22) { $('bres').textContent = `${dt.toFixed(2)} s after contact`; $('berr').textContent = 'Tap the picture to zoom in, and tap again to zoom out.'; $('bok').disabled = true; return; }
  const v = t => Math.round(serveSpeed(t, d, dr).first); bs.kmh = v(dt); $('bres').textContent = `Bounced after ${dt.toFixed(2)} s: about ${bs.kmh} km/h off the racket`; $('berr').textContent = `One frame out (1/30 s) would make it ${v(dt + 1 / 30)}–${v(dt - 1 / 30)} km/h.`; $('bok').disabled = bs.kmh > 235; if (bs.kmh > 235) $('berr').textContent = 'That is too fast to be real. The ball probably hasn’t landed yet, so drag further.';
}
$('measure').onclick = () => { if (st.list === st.demo) return openPick(); setPlay(false); if (!A().src) { $('speednote').textContent = 'Live practice keeps only the serve itself, not the bounce. To measure speed, use a recorded video.'; return; } const S = A(), left = (S.src.dur - bt0(S)) / S.slow; panel(4); dlg.showModal(); if (left < .25) { $('bres').textContent = 'The video ends right after contact, so the bounce isn’t in it.'; $('berr').textContent = 'Film one more second next time.'; $('bok').disabled = true; $('bt').max = 0; } else { $('bt').max = Math.floor(Math.min(1.5, left) * 60) - 1; } bs.i = 0; bs.z = null; if (left >= .25) drawB(); };
const goB = i => { bs.i = Math.max(0, Math.min(+$('bt').max, i)); drawB(); };
$('bt').oninput = e => goB(+e.target.value); $('bm').onclick = () => goB(bs.i - 1); $('bp').onclick = () => goB(bs.i + 1); $('dist').onchange = drawB;
$('bv').onclick = e => { const r = $('bv').getBoundingClientRect(), [x, y, w, h] = bs.v || []; if (!w) return; bs.z = bs.z ? null : [x + (e.clientX - r.left) / r.width * w, y + (e.clientY - r.top) / r.height * h]; drawB(); };
$('bok').onclick = () => { if (!bs.kmh) return; A().kmh = bs.kmh; dlg.close(); report(); speedSec(); };

/* ---------- filming picture ---------- */
function howto() {
  const s = $('howto'), W = Math.max(300, s.clientWidth), H = W < 560 ? 250 : 300; s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.style.height = H + 'px';
  const g = H - 46, px = W * .7, hP = (g - 20) / 2.45, head = g - hP, cam = W * .1, cy = g - hP * .55, T = (x, y, t, a = 'start', c = '#fff') => `<text x="${x}" y="${y}" fill="${c}" text-anchor="${a}" font-size="${W < 560 ? 14 : 17}" font-weight="700">${t}</text>`;
  s.innerHTML = `<rect width="${W}" height="${H}" fill="#8db9ea"/><rect y="${g - hP * .75}" width="${W}" height="${hP * .75}" fill="#1d5fbd"/><rect y="${g}" width="${W}" height="46" fill="#123f82"/>
  <path d="M${cam + 8} ${cy}L${px + hP * .75} 14V${g + 14}Z" fill="#dcf04a" opacity=".28"/><path d="M${px + hP * .75} 14V${g + 14}" stroke="#dcf04a" stroke-width="3" stroke-dasharray="7 6"/>
  <path d="M${cam} ${cy + 8}V${g}M${cam} ${g - 26}l-16 26M${cam} ${g - 26}l16 26" stroke="#0e2443" stroke-width="4" stroke-linecap="round"/><rect x="${cam - 9}" y="${cy - 17}" width="18" height="34" rx="4" fill="#0e2443"/><rect x="${cam + 4}" y="${cy - 10}" width="5" height="20" rx="2" fill="#fff"/>
  <g stroke="#0e2443" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="${hP * .07}"><path d="M${px} ${head + hP * .22}L${px - hP * .03} ${g - hP * .48}L${px + hP * .06} ${g - hP * .25}L${px - hP * .02} ${g - 3}M${px - hP * .03} ${g - hP * .48}L${px - hP * .16} ${g - hP * .25}L${px - hP * .22} ${g - 3}M${px} ${head + hP * .24}L${px + hP * .16} ${head + hP * .04}L${px + hP * .2} ${head - hP * .16}M${px} ${head + hP * .26}L${px - hP * .2} ${head + hP * .3}L${px - hP * .2} ${head + hP * .1}"/><path d="M${px - hP * .02} ${head + hP * .3}L${px - hP * .03} ${g - hP * .5}" stroke="#fff" stroke-width="${hP * .16}"/></g>
  <circle cx="${px}" cy="${head + hP * .08}" r="${hP * .075}" fill="#0e2443"/><ellipse cx="${px - hP * .27}" cy="${head - hP * .06}" rx="${hP * .08}" ry="${hP * .12}" fill="none" stroke="#0e2443" stroke-width="3" transform="rotate(-20 ${px - hP * .27} ${head - hP * .06})"/><path d="M${px - hP * .23} ${head + hP * .05}l${hP * .03} ${hP * .06}" stroke="#0e2443" stroke-width="4"/><circle cx="${px + hP * .2}" cy="${head - hP * .85}" r="7" fill="#dcf04a" stroke="#0e2443" stroke-width="1.5"/>
  ${T(cam - 20, H - 16, 'Phone at waist height')}${W < 560 ? T(W - 16, H - 16, 'About 6 m behind', 'end') : T((cam + px) / 2 + 40, H - 16, 'About 6 m behind', 'middle')}${T(px - hP * .1, 34, 'One body height of sky', 'end', '#0e2443')}`;
}
const ro = new ResizeObserver(() => { howto(); render(); }); ro.observe($('howto')); ro.observe($('stage'));
document.fonts?.ready.then(render);

/* ---------- live practice hands its serves to the replay ---------- */
setup({ store, pause: () => A() && setPlay(false), pickFile: () => $('open').click(), takeServes(L) { const at = st.mine.length; st.mine.push(...L); relabel(); use(st.mine, Math.min(at, st.mine.length - 1)); } });

/* ---------- how close is it ---------- */
const match = setupMatch({ current: A, bitmap, joints3: E.joints3, saveFile: f => downloads.save(f), readStroke: E.readStroke, film: () => openPick(), practise: k => { $('start').click(); $('what').value = k; } });
const setFig = hero($('fig'), $('figplay'));
// serve, forehand or backhand: the picture, the wording and which parts of the page apply
function setKind(kind, own) {
  if (st.kind !== kind) { st.kind = kind; setFig(kind); $('open').textContent = `Compare my ${kind}`; $('kind').value = kind; kindUi(); document.body.dataset.kind = kind; for (const b of $('kinds').children) b.setAttribute('aria-pressed', b.dataset.k === kind); }
  document.body.classList.toggle('nostroke', !own);
}
$('kinds').onclick = e => {
  const k = e.target.closest('button')?.dataset.k; if (!k || k === st.kind) return; setPlay(false); const i = st.mine.findLastIndex(s => (s.kind || 'serve') === k);
  if (i >= 0) use(st.mine, i); else if (k === 'serve' && st.demo.length) use(st.demo, 1); else { setKind(k, false); chips(); match.empty(k); }
}; $('start2').onclick = () => $('start').click();

/* ---------- start with the demo ---------- */
(async () => {
  try {
    const L = await Promise.all([1, 2].map(async i => { const [S, first] = await Promise.all([fetch(`demo/serve${i}.json`).then(r => r.json()), fetch(`demo/serve${i}-first.jpg`).then(r => r.blob())]); S.id = 'd' + i; S.label = `Serve ${i}`; S.kmh = [118, 95][i - 1]; S.frames = Array(S.n).fill(null); S.frames[S.keys.contact] = first; S.packUrl = `demo/serve${i}-frames.json`; S.pre = [{ knee: 143, tilt: 28 }, { knee: 126, tilt: 31 }][i - 1]; return E.refit(S); }));
    st.demo = L; if (!st.mine.length) use(L, 1);
    const play = example($('ex'), L, paint, () => Promise.all(L.map(unpack))); $('explay').onclick = () => play(true);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setTimeout(() => play(), 1500);
  } catch { $('sum').textContent = 'The example didn’t load. Reload the page to see it. You can still analyse your own video.'; }
})();
