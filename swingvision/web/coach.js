// The practice loop: one serve in, one instruction out. One thing at a time until five in a row are right.
import { SPEC, BONES, grade } from './core.js';

const GOAL = 5, UNIT = { '°': '度', ' cm': '公分', ' m': '公尺', ' 秒': '秒' };
const fmt = r => r.v == null ? '—' : r.d ? r.v.toFixed(r.d) : String(r.v);
const cueOf = r => r.v < r.lo ? r.cueLow : r.cueHigh;
export const newSession = (k, heightM) => ({ k: k || null, lock: !!k, heightM, streak: 0, runs: [], count: 0, done: [] });
const run = (s, k) => { s.k = k; s.streak = 0; s.runs.push({ k, balls: [] }); return s.runs[s.runs.length - 1]; };

// Decides what to show and say after one serve. m = the measured numbers.
export function advise(s, m) {
  const g = grade(m, s.heightM), rows = Object.fromEntries(g.rows.map(r => [r.k, r])), next = () => g.rows.filter(r => r.ok === false && !s.done.includes(r.k)).sort((a, b) => b.off - a.off)[0];
  s.count++; let intro = '';
  if (!s.k) {
    const w = next(); if (!w) return { state: 'ok', num: `${g.good}/${g.seen}`, unit: '', name: '這一球', cue: '都到位，加點力', say: '這球都到位。下一球加一點力。' };
    run(s, w.k); intro = `先練${w.name}。`;
  }
  let u = s.runs[s.runs.length - 1]; if (!u) u = run(s, s.k);
  const r = rows[s.k], base = { k: r.k, num: fmt(r), unit: r.unit, name: r.name };
  if (r.v == null) return { ...base, state: 'none', cue: '球沒看清楚，再一球', say: '球沒看清楚，這球不算。再一球。' };
  const prev = u.balls[u.balls.length - 1]; u.balls.push({ v: r.v, ok: r.ok, off: r.off || 0 });
  const v = `${fmt(r)}${UNIT[r.unit]}`;
  if (r.ok) {
    s.streak++;
    if (s.streak >= GOAL) {
      s.done.push(s.k); const w = s.lock ? null : next(); s.streak = 0;
      if (w) { run(s, w.k); return { ...base, state: 'ok', cue: `過關！換練${w.name}`, say: `${v}，連續${GOAL}球到位，過關。接下來練${w.name}，${cueOf(w)}。` }; }
      if (!s.lock) s.k = null; return { ...base, state: 'ok', cue: `連續 ${GOAL} 球到位`, say: `${v}，連續${GOAL}球到位。很穩，可以加力了。` };
    }
    return { ...base, state: 'ok', cue: s.streak > 1 ? `連續 ${s.streak} 球到位` : '就是這樣', say: `${intro}${v}，到位。${s.streak > 1 ? `連續${s.streak}球。` : '再一球一樣的。'}` };
  }
  s.streak = 0; const better = prev && !prev.ok && r.off < prev.off * .85, cue = cueOf(r);
  return { ...base, state: 'off', cue, note: better ? '有進步' : '', say: `${intro}${v}。${better ? '有進步，' : ''}${cue}。` };
}
export function recap(s) {
  const u = s.runs.filter(q => q.balls.length).sort((a, b) => b.balls.length - a.balls.length)[0]; if (!u) return null;
  const n = u.balls.length, h = Math.min(5, Math.floor(n / 2)), avg = l => l.reduce((a, b) => a + b.v, 0) / l.length;
  return { k: u.k, n, hit: u.balls.filter(b => b.ok).length, from: h ? avg(u.balls.slice(0, h)) : null, to: h ? avg(u.balls.slice(-h)) : null, h, balls: u.balls };
}

/* ---------- screen ---------- */
const $ = id => document.getElementById(id);
const rowOf = (k, H) => { const s = SPEC.find(q => q.k === k), f = s.rel ? H : 1; return { ...s, lo: s.lo * f, hi: s.hi * f, min: s.min * f, max: s.max * f }; };
const goal = r => r.hi >= r.max && r.unit === '°' ? `${Math.round(r.lo)} 以上` : `${+r.lo.toFixed(r.d || 0)}–${+r.hi.toFixed(r.d || 0)}`;
// Every ball of this drill as a dot; the band is where it should land.
export function dots(balls, r) {
  const L = balls.slice(-14), W = 280, H = 64, top = Math.max(r.max, ...L.map(b => b.v)), bot = Math.min(r.min, ...L.map(b => b.v)), y = v => 8 + (top - v) / (top - bot || 1) * (H - 16), x = i => 14 + i * (W - 28) / Math.max(9, L.length - 1);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${r.name}，最近 ${L.length} 球，${L.filter(b => b.ok).length} 球到位"><rect class="band" x="0" y="${y(r.hi)}" width="${W}" height="${Math.max(3, y(r.lo) - y(r.hi))}" rx="3"/>${L.map((b, i) => `<circle class="${b.ok ? 'in' : 'out'}" cx="${x(i)}" cy="${y(b.v)}" r="${i === L.length - 1 ? 7.5 : 5}"/>`).join('')}</svg>`;
}
export class Screen {
  constructor(el) {
    this.el = el; el.innerHTML = '<div class="cam"></div><div class="res"><p class="nm"></p><p class="nu"></p><p class="cue"></p></div><p class="msg"></p><div class="dots"></div>';
    for (const k of ['cam', 'nm', 'nu', 'cue', 'msg', 'dots']) this[k] = el.querySelector('.' + k); this.state('wait');
  }
  state(s, msg = '') { this.el.dataset.s = s; this.msg.textContent = msg; }
  note(msg) { this.msg.textContent = msg; }
  result(a, balls, r) { this.nm.textContent = a.name + (a.note ? '　' + a.note : r && r.k === a.k ? `　目標 ${goal(r)}` : ''); this.nu.textContent = a.num; const u = document.createElement('small'); u.textContent = a.unit; this.nu.append(u); this.cue.textContent = a.cue; this.dots.innerHTML = r ? dots(balls, r) : ''; this.state(a.state); }
}

/* ---------- voice ---------- */
let tts = null, sound = true;
(async () => { try { tts = await window.claude?.use?.('tts'); } catch { } })();
const zh = () => { try { const v = speechSynthesis.getVoices().filter(v => /^(zh|cmn)/i.test(v.lang)); return v.find(q => /TW|Hant/i.test(q.lang)) || v[0]; } catch { } };
try { speechSynthesis.getVoices(); } catch { }
export function say(text) {
  if (!sound) return; const v = zh();
  if (v || !tts) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); if (v) u.voice = v; u.lang = v?.lang || 'zh-TW'; u.rate = 1.05; u.volume = 1; speechSynthesis.speak(u); return; } catch { } }
  tts?.speak(text, { language: 'zh-TW' }).catch(() => { });
}

/* ---------- live practice ---------- */
export function setup({ store, takeServes, pickFile, pause }) {
  const dlg = $('live'), scr = new Screen($('lscr')), video = document.createElement('video'), cv = document.createElement('canvas'); video.playsInline = video.muted = true; video.className = 'hid'; scr.cam.append(video, cv);
  let live = null, s = null, serves = [], lock = null, shown = false, id = 0;
  const pane = n => { for (const k of ['lset', 'lrun', 'lno', 'lsum']) $(k).hidden = k !== n; };
  $('what').innerHTML = '<option value="">自動挑最該改的</option>' + SPEC.map(q => `<option value="${q.k}">${q.name}</option>`).join('');
  $('what').value = store.get('what', ''); $('lh').value = store.get('height', '175'); $('lhand').value = store.get('hand', 'auto'); $('lsound').checked = store.get('sound', '1') === '1';
  const log = () => { try { return JSON.parse(store.get('log', '[]')) || []; } catch { return []; } };
  const lastLine = () => { const l = log().slice(-1)[0], q = l && SPEC.find(q => q.k === l.k); $('lastrun').hidden = !q; if (q) $('lastrun').textContent = `上次（${l.d}）練${q.name}，${l.n} 球裡 ${l.hit} 球到位。`; };
  lastLine();
  const open = () => { pause(); pane('lset'); if (!dlg.open) dlg.showModal(); };
  $('start').onclick = open;
  // allowing the camera can reload the page: bring the person back to where they were
  try { if (sessionStorage.getItem('serve-cam')) { sessionStorage.removeItem('serve-cam'); open(); $('lhint').textContent = '相機準備好了，再按一次開始。'; } } catch { }

  function preview() {   // what the camera sees, with the tracked skeleton
    if (!live || live.dead) return; const w = video.videoWidth, h = video.videoHeight;
    if (w && live.on && !live.hold) { const W = 640, H = Math.round(W * h / w); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; } const x = cv.getContext('2d'), k = W / w; x.drawImage(video, 0, 0, W, H); const p = live.pose; if (p && live.region) { x.lineCap = 'round'; for (const [c, l] of [['#0d244799', 7], ['#fff', 3.5]]) { x.strokeStyle = c; x.lineWidth = l; for (const [a, b] of BONES) { x.beginPath(); x.moveTo(p[a][0] * k, p[a][1] * k); x.lineTo(p[b][0] * k, p[b][1] * k); x.stroke(); } } } }
    setTimeout(preview, 90);
  }
  function on(state, info) {
    if (state === 'look') { if (!shown) scr.state('look', '站到底線，讓我看到你全身'); else scr.note('看不到你，回到畫面裡'); }
    if (state === 'frame') { if (!shown) scr.state('look', info); else scr.note(info); say(info); }
    if (state === 'ready') { if (!shown) { scr.state('ready', '看到你了，發球吧'); say('看到你了，發球吧。'); } else scr.note(''); }
    // nothing changes and nothing is said during the toss, so the player is not disturbed
    if (state === 'think') scr.note('算一下…');
    if (state === 'miss') scr.note('沒看到擊球，這次不算');
    if (state === 'error') { say('出了問題，請回來看手機。'); scr.state('look', '分析停住了。按「結束」後再開始一次。'); }
    if (state === 'serve') {
      const S = info, a = advise(s, S.m), u = s.runs[s.runs.length - 1]; serves.push(S); if (serves.length > 12) serves.shift(); shown = true;
      const q = a.state !== 'none' && u ? (u.balls.length ? u : s.runs[s.runs.length - 2]) : u; scr.result(a, q?.balls || [], q ? rowOf(q.k, s.heightM) : null); say(a.say); $('lcount').textContent = `${s.count} 球`;
    }
  }
  $('lgo').onclick = async () => {
    const H = Math.max(100, Math.min(220, +$('lh').value || 175)) / 100, me = ++id; sound = $('lsound').checked; for (const [k, v] of [['what', $('what').value], ['height', Math.round(H * 100)], ['hand', $('lhand').value], ['sound', sound ? '1' : '0']]) store.set(k, v);
    s = newSession($('what').value, H); serves = []; shown = false; $('lcount').textContent = ''; $('lhint').textContent = ''; pane('lrun'); scr.dots.innerHTML = ''; scr.state('look', '正在打開相機…'); say('好，開始。');
    try { sessionStorage.setItem('serve-cam', '1'); } catch { }
    dlg.requestFullscreen?.().catch(() => { }); try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; }
    if (me !== id) return; live = new (await import('./live.js')).Live(video, on, () => ({ hand: $('lhand').value, heightM: H }));
    try { const L = live; const p = L.start(mb => { if (!shown && me === id) scr.state('look', `第一次使用，下載分析模型 ${mb.toFixed(0)} / 21 MB`); }); preview(); await p; try { sessionStorage.removeItem('serve-cam'); } catch { } if (me === id && !shown && scr.el.dataset.s !== 'ready') scr.state('look', '站到底線，讓我看到你全身'); }
    catch (e) { if (me !== id) return; halt(); try { if (e.name !== 'NotAllowedError') sessionStorage.removeItem('serve-cam'); } catch { } $('lwhy').textContent = e.name === 'NotAllowedError' ? '相機沒有打開。如果你剛剛按了「允許」，頁面會重新整理，再按一次開始就好。如果你在 Claude App 裡，App 不讓網頁用相機，請改用手機的 Safari 或 Chrome 打開 claude.ai，再開這一頁。' : e.name === 'NotFoundError' ? '這台裝置沒有相機。請用手機打開這一頁。' : e.name === 'NotReadableError' ? '相機正被別的 App 使用。關掉它再試一次。' : '沒有成功開始（' + e.message + '）。檢查網路後再試一次。'; pane('lno'); }
  };
  function halt() { id++; live?.stop(); live = null; lock?.release?.().catch(() => { }); lock = null; if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); try { speechSynthesis.cancel(); } catch { } }
  function finish() {
    const had = !!s && !$('lrun').hidden; halt(); const r = had && recap(s);
    if (!r) { if (serves.length) takeServes(serves.splice(0)); s = null; dlg.close(); return; }
    const q = rowOf(r.k, s.heightM), f = v => v.toFixed(q.d || 0) + q.unit; pane('lsum');
    $('sumt').textContent = `${s.count} 球，練${q.name}`; $('sumn').textContent = `${r.hit}/${r.n}`; $('sumx').textContent = r.from != null && r.n >= 4 ? `到位。前 ${r.h} 球平均 ${f(r.from)}，最後 ${r.h} 球平均 ${f(r.to)}。` : '到位。多打幾球，就能看出有沒有變化。'; $('sumd').innerHTML = dots(r.balls, q); $('sumdrill').textContent = q.drill;
    const d = new Date(); store.set('log', JSON.stringify([...log(), { d: `${d.getMonth() + 1}/${d.getDate()}`, k: r.k, n: r.n, hit: r.hit, a: r.from, b: r.to }].slice(-40))); lastLine(); if (serves.length) takeServes(serves.splice(0)); s = null;
  }
  $('lend').onclick = finish; dlg.addEventListener('cancel', e => { e.preventDefault(); $('lrun').hidden ? (halt(), dlg.close()) : finish(); });
  for (const b of dlg.querySelectorAll('[data-close]')) b.onclick = () => { halt(); dlg.close(); };
  $('sumsee').onclick = () => { dlg.close(); $('replay').scrollIntoView(); }; $('sumagain').onclick = open; $('lfile').onclick = () => { dlg.close(); pickFile(); }; $('lretry').onclick = open;
  document.addEventListener('visibilitychange', () => { if (document.hidden && live) finish(); });
}

/* ---------- the example on the front page: the same rules on two real serves ---------- */
export function example(el, L, paint, ready) {
  const scr = new Screen(el), cv = document.createElement('canvas'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', '示範發球'); scr.cam.append(cv); let tok = 0;
  const wait = ms => new Promise(r => setTimeout(r, ms)), steps = () => { const s = newSession('', L[0].heightM); return L.map(S => { const a = advise(s, S.m), u = s.runs[0]; return { S, a, balls: u.balls.slice(), r: rowOf(u.k, S.heightM) }; }); };
  const still = q => { cv.plain = true; paint(cv, q.S, q.S.keys.contact); scr.result(q.a, q.balls, q.r); };
  const all = steps(); still(all[1]);
  return async (voice = false) => {
    const me = ++tok; await ready(); if (me !== tok) return;
    for (const q of all) {
      cv.plain = false; scr.state('ready', '發球吧'); const { S } = q, n = Math.min(S.frames.length - 1, S.keys.contact + 14), t0 = performance.now();
      for (; ;) { const f = Math.floor((performance.now() - t0) / 1000 * S.fps); paint(cv, S, Math.min(f, n)); if (f >= n) break; await new Promise(r => requestAnimationFrame(r)); if (me !== tok) return; }
      scr.note('算一下…'); await wait(700); if (me !== tok) return; still(q); if (voice) { sound = true; say(q.a.say); } await wait(voice ? 4200 : 2600); if (me !== tok) return;
    }
  };
}
