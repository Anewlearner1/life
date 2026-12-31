{
const $ = id => document.getElementById(id);
const byId = new Map(EPISODES.map(e => [e.id, e]));
const ep = n => byId.get('ep' + String(n).padStart(2, '0'));
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const WORK = 30, REST = 30, READY = 15;

const PLAN = [
  ['呼吸與支撐', [1, 4, 5]], ['骨盆控制', [6, 8, 9]], ['抗伸展', [4, 12, 16]], ['低強度恢復', [1, 11, 3]],
  ['側向穩定', [9, 26, 48]], ['後側控制', [20, 38, 19]], ['全身整合', [48, 21, 14]],
];
// [easier, harder] for each exercise in the plan. Draft, waiting for a coach's review.
const SWAP = {1: [0, 5], 3: [1, 5], 4: [1, 8], 5: [4, 19], 6: [4, 32], 8: [6, 10], 9: [6, 10], 11: [3, 19], 12: [8, 13], 14: [8, 37],
  16: [5, 17], 19: [5, 21], 20: [5, 21], 21: [19, 22], 26: [9, 27], 38: [6, 40], 48: [10, 21]};
// One-sided holds: the clip shows the right side down, so the first round is mirrored.
const SIDES = {ep26: ['左側在下', '右側在下'], ep27: ['左側在下', '右側在下']};

// ---- progress, kept in this browser ----
const KEY = 'axon.v2';
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
let log = {days: {}, plan: []};
try { log = Object.assign(log, JSON.parse(localStorage.getItem(KEY))); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(log)); } catch {} };
const nextDay = () => { const i = PLAN.findIndex((_, n) => !log.plan.includes(n)); return i < 0 ? 0 : i; };
function streak() {
  const d = new Date();
  if (!log.days[today(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  while (log.days[today(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---- home ----
function home() {
  const n = nextDay(), [name, list] = PLAN[n], done = !!log.days[today()], s = streak();
  $('h1').innerHTML = done ? '今天<br>練完了' : '今天<br>練六分鐘';
  $('lead').textContent = done ? `連續 ${s} 天。還有力氣的話，可以先練下一天。` : `${name}：${list.map(i => ep(i).zh).join('、')}。不用器材，鋪張墊子就能開始。`;
  $('start').innerHTML = `${log.plan.length ? '開始' : '從'}第 ${n + 1} 天${log.plan.length ? '' : '開始'}<small aria-hidden="true">6:00</small>`;
  $('start').onclick = () => train(n);
  $('dots').innerHTML = PLAN.map((_, i) => `<i class="${log.plan.includes(i) ? 'done' : i === n ? 'now' : ''}"></i>`).join('');
  const e = ep(list[1]);
  if (!$('heroVid').src.endsWith(e.id + '.mp4')) { $('heroVid').src = `l/${e.id}.mp4`; $('heroVid').poster = `l/${e.id}.jpg`; }
  $('heroTag').textContent = `${e.zh}，橘色是${e.muscle}`;
  $('days').innerHTML = PLAN.map(([t, l], i) => `<button class="day${log.plan.includes(i) ? ' done' : ''}" data-day="${i}"><h3>第 ${i + 1} 天<small>${t}</small></h3><div class="trio">${
    l.map(x => `<span><img src="l/${ep(x).id}.jpg" alt="" loading="lazy">${ep(x).zh}</span>`).join('')}</div><em>${log.plan.includes(i) ? '再練一次' : '開始'}</em></button>`).join('');
}
$('days').addEventListener('click', ev => { const b = ev.target.closest('[data-day]'); if (b) train(+b.dataset.day); });

// ---- scroll story ----
const count = m => EPISODES.filter(e => m.includes(e.muscle)).length;
const STORY = [
  ['核心<br>不只腹肌', '它是圍住軀幹的一整圈肌肉。往下捲，看它們各自在哪裡。'],
  ['橫膈膜', '核心的上蓋，也是主要的呼吸肌。吸氣時往下降。', ['橫膈膜']],
  ['腹直肌', '從肋骨下緣一路到骨盆，把兩端拉近，也防止腰往下塌。', ['腹直肌']],
  ['腹斜肌', '包在腰的兩側，負責轉動身體，也負責不讓身體被轉動。', ['腹斜肌']],
  ['腹橫肌', '最深的一層，像一條寬腰帶，從側面繞到前面。', ['腹橫肌']],
  ['背肌', '沿著脊椎排列，讓身體挺直，和前側互相平衡。', ['豎脊肌', '多裂肌', '腰方肌']],
  ['臀大肌', '把髖部伸直的主力。它有力，腰就不用代勞。', ['臀大肌']],
  ['一起動<br>才穩', '七天菜單會把這些地方都練過一次。'],
];
$('words').innerHTML = STORY.map(([h, p, m]) => `<article><h2>${h}</h2><p>${m ? `<b>${count(m)} 個動作</b>` : ''}${p}</p></article>`).join('');
const FRAMES = 85, frames = [], pen = $('fig').getContext('2d');
let shown = -1, loading = false;
function near(n) { for (let d = 0; d < FRAMES; d++) for (const i of [n - d, n + d]) if (frames[i]?.ready) return i; return -1; }
function scrub() {
  const box = $('core').getBoundingClientRect();
  if (!loading && box.top < innerHeight * 2) load();
  if (box.top > innerHeight || box.bottom < 0) return;
  const p = Math.min(1, Math.max(0, (64 - box.top) / (box.height - innerHeight + 64)));
  $('rail').style.transform = `scaleX(${p})`;
  const at = Math.round(p * (STORY.length - 1));
  [...$('words').children].forEach((a, i) => a.classList.toggle('on', i === at));
  const i = near(Math.round(p * (FRAMES - 1)));
  if (i >= 0 && i !== shown) { shown = i; pen.clearRect(0, 0, 720, 900); pen.drawImage(frames[i], 0, 0, 720, 900); }
}
function load() {
  loading = true;
  // Coarse first, then fill in, so fast scrolling always has a frame to show.
  const order = [];
  for (const step of [12, 6, 3, 1]) for (let i = 0; i < FRAMES; i += step) if (!order.includes(i)) order.push(i);
  let k = 0;
  const next = () => {
    if (k >= order.length) return;
    const i = order[k++], im = new Image();
    im.onload = () => { im.ready = true; frames[i] = im; scrub(); next(); };
    im.onerror = next;
    im.src = `s/${String(i).padStart(2, '0')}.webp`;
  };
  for (let j = 0; j < 5; j++) next();
}
let queued = false;
addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; scrub(); }); } }, {passive: true});
addEventListener('resize', scrub);

// ---- sound ----
let audio;
function beep(hz, ms, vol = .28) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = 'triangle'; o.frequency.value = hz;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + ms / 1000);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + ms / 1000);
}
let lock;
const awake = async on => { try { if (on) lock = await navigator.wakeLock.request('screen'); else { await lock?.release(); lock = null; } } catch {} };

// ---- guided session: ready, then three stations × two rounds with rests between ----
let run = null;
const dlg = $('play');
function train(day) {
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  const phases = [{type: 'ready', len: READY, k: 0}];
  for (let k = 0; k < 6; k++) { phases.push({type: 'work', len: WORK, k}); if (k < 5) phases.push({type: 'rest', len: REST, k: k + 1}); }
  run = {day, list: PLAN[day][1].slice(), phases, at: 0, left: READY, last: performance.now(), paused: false, tick: -1, did: 0};
  dlg.showModal(); document.body.classList.add('lock'); $('heroVid').pause(); awake(true);
  paint();
}
const phase = () => run.phases[run.at];
function paint() {
  const {type, k} = phase(), e = ep(run.list[k % 3]), round = Math.floor(k / 3), rest = type !== 'work', side = SIDES[e.id]?.[round];
  const base = PLAN[run.day][1][k % 3], swap = SWAP[base], now = run.list[k % 3];
  const opts = [swap[0], base, swap[1]], pos = opts.indexOf(now), lower = opts[pos - 1], upper = opts[pos + 1];
  const prep = e.steps.filter(s => s[0] === 'setup').map(s => s[2]);
  dlg.innerHTML = `<div class="run ${rest ? 'rest' : 'work'}">
    <div class="top"><div class="segs" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map(() => '<i><b></b></i>').join('')}</div><button class="x" id="quit">結束</button></div>
    <div class="mid"><div class="pic"><video src="l/${e.id}.mp4" poster="l/${e.id}.jpg" muted loop playsinline autoplay class="${side === '左側在下' ? 'flip' : ''}"></video></div>
    <div class="txt"><p class="kick">${type === 'ready' ? '準備第一個動作' : rest ? '休息，接下來是' : `第 ${round + 1} 輪，第 ${k % 3 + 1} 站`}${side ? `，${side}` : ''}</p><h2>${e.zh}</h2>
    <div class="clock" id="clock" role="timer"></div>${rest ? `<ul>${prep.map(s => `<li>${s}</li>`).join('')}</ul>` : `<p class="cue">${e.cue}</p>`}</div></div>
    <div class="keys"><button id="easier" ${lower ? '' : 'disabled'}>簡單一點</button><button id="harder" ${upper ? '' : 'disabled'}>難一點</button><button id="pause">${run.paused ? '繼續' : '暫停'}</button><button class="main" id="skip">${rest ? '直接開始' : '下一個'}</button></div></div>`;
  $('quit').onclick = () => dlg.close();
  $('pause').onclick = () => hold(!run.paused);
  $('skip').onclick = () => advance(false);
  const change = to => () => { run.list[k % 3] = to; if (type === 'work') { run.at--; run.left = 10; } run.tick = -1; paint(); };
  if (lower) $('easier').onclick = change(lower);
  if (upper) $('harder').onclick = change(upper);
  dlg.querySelector('video').play().catch(() => {});
  if (run.paused) dlg.querySelector('.run').classList.add('paused');
  clock();
}
function clock() {
  const {type, len, k} = phase(), s = Math.ceil(run.left);
  $('clock').textContent = s;
  dlg.querySelector('.run').classList.toggle('end', s <= 3);
  dlg.querySelectorAll('.segs b').forEach((b, i) => {
    const done = i < k ? 1 : i === k && type === 'work' ? 1 - run.left / len : 0;
    b.style.transform = `scaleX(${done})`;
  });
  if (s !== run.tick) { if (s <= 3 && s > 0) beep(660, 130); run.tick = s; }
}
function hold(on) {
  run.paused = on; run.last = performance.now();
  $('pause').textContent = on ? '繼續' : '暫停';
  dlg.querySelector('.run').classList.toggle('paused', on);
  const v = dlg.querySelector('video'); on ? v.pause() : v.play().catch(() => {});
}
function advance(natural) {
  if (phase().type === 'work' && run.left <= WORK / 2) run.did++;
  if (++run.at >= run.phases.length) return finish();
  run.left = phase().len; run.tick = -1; run.last = performance.now();
  if (phase().type === 'work') beep(990, 420); else beep(440, 360);
  paint();
}
setInterval(() => {
  if (!run || run.done || run.paused) return;
  const now = performance.now();
  run.left -= (now - run.last) / 1000; run.last = now;
  if (run.left <= 0) advance(true); else clock();
}, 100);
document.addEventListener('visibilitychange', () => { if (!run || run.done) return; if (document.hidden) hold(true); else awake(true); });
function finish() {
  run.done = true; awake(false);
  if (run.did < 3) { // mostly skipped: be kind, but do not mark the day
    dlg.innerHTML = '<div class="fin"><img src="s/00.webp" alt=""><h2>今天先<br>到這裡</h2><p>至少做完三站才會記一天。隨時可以再回來。</p><button id="bye">回首頁</button></div>';
    $('bye').onclick = () => dlg.close();
    return;
  }
  (log.days[today()] ??= []).push(run.day);
  const fresh = !log.plan.includes(run.day);
  if (fresh) log.plan.push(run.day);
  save();
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 420, .22), i * 130));
  const all = log.plan.length === PLAN.length;
  dlg.innerHTML = `<div class="fin"><img src="s/00.webp" alt=""><h2>第 ${run.day + 1} 天<br>完成</h2><div class="row"><div><div class="big">${streak()}</div>連續天數</div><div><div class="big">${log.plan.length}<small>/7</small></div>七天菜單</div></div>
    <div class="week">${PLAN.map((_, i) => `<i class="${log.plan.includes(i) ? 'done' : ''}${fresh && i === run.day ? ' new' : ''}"></i>`).join('')}</div>
    <p>${all ? '七天全部完成。接下來可以依肌群自由練。' : `明天是第 ${nextDay() + 1} 天：${PLAN[nextDay()][0]}。`}</p><button id="bye">回首頁</button></div>`;
  $('bye').onclick = () => dlg.close();
}
dlg.addEventListener('close', () => { run = null; dlg.innerHTML = ''; document.body.classList.remove('lock'); awake(false); home(); scrollTo(0, 0); if (!calm) $('heroVid').play().catch(() => {}); });

home(); scrub();
if (calm) $('heroVid').pause();
}
