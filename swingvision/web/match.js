// The "how close is it" part of the page: score, what to copy next, and the style drawn over your own frames.
import { BONES, LWR, RWR, LAN, RAN, LHI, RHI } from './core.js';
import { compare, readStyle, untangle, TRAITS, FH_TRAITS, BH_TRAITS } from './style.js';
import { STYLE, FOREHAND, BACKHAND } from './style-data.js';

const KIND = {
  serve: { style: STYLE, traits: TRAITS, tiles: ['Toss hand up', 'Deepest bend'], text: 'Early toss arm, a deep bend and tilted shoulders, then a fast push up.' },
  forehand: { style: FOREHAND, traits: FH_TRAITS, tiles: ['Turned', 'Finish'], text: 'A big shoulder turn with the free arm stretched across, then a long swing from low to high.' },
  backhand: { style: BACKHAND, traits: BH_TRAITS, tiles: ['Turned', 'Finish'], text: 'Two hands. A wide step in, the top arm reaching far back, then a compact swing up through the ball.' },
};
const kindOf = S => KIND[S.kind || 'serve'];

const $ = id => document.getElementById(id), SW = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15], mid = (p, a, b) => p[a].map((v, i) => (v + p[b][i]) / 2);

/* ---------- drawn figure ---------- */
function limb(x, P, list, col, w) { x.strokeStyle = col; x.lineWidth = w; x.lineCap = x.lineJoin = 'round'; for (const l of list) { x.beginPath(); for (const i of l) x.lineTo(...P[i]); x.stroke(); } }
function figure(cv, t, F) {
  const i = Math.min(F.frames.length - 1, Math.max(0, t)), a = Math.floor(i), b = Math.min(F.frames.length - 1, a + 1), u = i - a, W = cv.width = Math.round(cv.clientWidth * Math.min(2, devicePixelRatio || 1)), H = cv.height = Math.round(W * 4 / 3), x = cv.getContext('2d'), k = H * (F.scale || .415) / 1000;
  const at = (X, Y) => [W * (F.scale ? .5 : .43) + X * k, H * .945 - Y * k], mix = (p, q, n) => p[n] + (q[n] - p[n]) * u, P = Array.from({ length: 18 }, (_, j) => at(mix(F.frames[a], F.frames[b], 2 * j), mix(F.frames[a], F.frames[b], 2 * j + 1)));
  x.fillStyle = '#10346f'; x.fillRect(0, 0, W, H); x.fillStyle = '#17498f'; x.fillRect(0, H * .9, W, H * .1); x.fillStyle = '#fff'; x.fillRect(0, H * .895, W, H * .008);
  x.strokeStyle = '#dcf04a88'; x.lineWidth = W * .007; x.setLineDash([W * .012, W * .02]); x.beginPath(); for (let f = F.rise; f <= Math.min(a, F.contact); f++) if (F.ball[f]) x.lineTo(...at(...F.ball[f])); x.stroke(); x.setLineDash([]);
  const w = W * .042; limb(x, P, [[5, 11], [6, 12], [5, 6], [11, 12]], '#c9dcf7', w); x.fillStyle = '#c9dcf7'; x.beginPath(); for (const j of [5, 6, 12, 11]) x.lineTo(...P[j]); x.fill();
  limb(x, P, [[12, 14, 16]], '#a9c6ee', w); limb(x, P, [[11, 13, 15]], '#fff', w); limb(x, P, [[5, 7, 9]], '#fff', w * .8);
  x.fillStyle = '#fff'; x.beginPath(); const n = mid(P, 5, 6), h = P[0]; x.arc(h[0] * .8 + n[0] * .2, h[1] * .9 + n[1] * .1 - w * .3, w * 1.15, 0, 7); x.fill();
  const g = P[10], q = P[17], L = Math.hypot(q[0] - g[0], q[1] - g[1]) || 1, d = [(q[0] - g[0]) / L, (q[1] - g[1]) / L], r = Math.max(L * .5, w * .9), c = [q[0] - d[0] * r * .55, q[1] - d[1] * r * .55];
  x.strokeStyle = '#dcf04a'; x.lineWidth = w * .3; x.beginPath(); x.moveTo(...g); x.lineTo(c[0] - d[0] * r * .55, c[1] - d[1] * r * .55); x.stroke(); x.beginPath(); x.ellipse(c[0], c[1], r * .58, r * .4, Math.atan2(d[1], d[0]), 0, 7); x.stroke();
  limb(x, P, [[6, 8, 10]], '#a9c6ee', w * .8);
  const B = F.ball[a], C = F.ball[b]; if (B) { const z = at(...(C ? [mix(B, C, 0), mix(B, C, 1)] : B)); x.fillStyle = '#dcf04a'; x.beginPath(); x.arc(...z, w * .55, 0, 7); x.fill(); }
}
export function hero(cv, btn) {
  let F = STYLE.figure, end = F.frames.length - 1; const still = matchMedia('(prefers-reduced-motion: reduce)').matches, show = () => figure(cv, t, F); let t = still ? F.coil : 0, on = !still, last = 0, hold = 0, seen = true;
  const label = () => { btn.textContent = on ? 'Pause' : 'Play'; };
  const tick = now => { if (!on || !seen) return; const dt = Math.min(100, now - last) / 1000; last = now; if (hold > 0) hold -= dt; else { t += dt * 30 * (F.scale ? .28 : .5); if (t >= end) { t = end; hold = 1.2; show(); t = 0; requestAnimationFrame(tick); return; } show(); } requestAnimationFrame(tick); };
  const go = () => { last = performance.now(); requestAnimationFrame(tick); };
  btn.onclick = () => { on = !on; label(); if (on) go(); }; label(); show(); if (on) go();
  new ResizeObserver(show).observe(cv); new IntersectionObserver(e => { const v = e[0].isIntersecting; if (v && !seen && on) { seen = v; go(); } seen = v; }).observe(cv);
  // called when another stroke is picked
  return kind => { const { style, text } = KIND[kind]; F = style.figure; end = F.frames.length - 1; t = on ? 0 : F.coil; hold = 0; show(); $('figname').textContent = 'Style: ' + style.name; $('figtext').textContent = `${text} Measured from ${style.count} by Carlos Alcaraz at the 2026 US Open. Not affiliated with or endorsed by him.`; cv.setAttribute('aria-label', `Drawn figure hitting a ${kind} in the ${style.name} style`); };
}

/* ---------- the style over your frame ---------- */
// Turn the 3D style figure until it is seen from where your camera stood, then stand it on your feet.
function fit(S, m) {
  const R = S.keys.hit === RWR, src = q => R ? q : SW.map(i => [-q[i][0], q[i][1], q[i][2]]), poses = S.kind ? S.poses : untangle(S.poses, S.fps).poses, toss = R ? LWR : RWR; let top = S.kind ? 0 : Math.ceil(m.t.rise);
  if (!S.kind) for (let f = top; f <= m.t.coil; f++) if (poses[f] && (!poses[top] || poses[f][toss][1] < poses[top][toss][1])) top = f;
  const st = kindOf(S).style, M = (S.kind ? [[S.keys.trophy, src(st.poses[0])], [S.keys.finish, src(st.poses[1])]] : [[top, src(STYLE.up)], [Math.round(m.t.coil), src(STYLE.coil)]]).filter(([f]) => poses[f]), J = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]; if (!M.length) return null; let best = null;
  // rallies are played crouched, which hides some of the standing height: let the figure grow a little
  for (const g of S.kind ? [1, 1.07, 1.14, 1.21] : [1]) for (let d = 0; d < 360; d += 4) {
    const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180); let e = 0;
    const V = M.map(([f, q]) => { const p = poses[f], v = q.map(a => [c * a[0] + s * a[2], a[1]]), h = mid(p, LHI, RHI), k = S.keys.body * g; for (const j of J) e += Math.hypot(v[j][0] * k + h[0] - p[j][0], v[j][1] * k + h[1] - p[j][1]); return { f, v, k }; });
    if (!best || e < best.e) best = { e, V };
  }
  return best.V.map(({ f, v, k }) => { const p = poses[f], a = mid(p, LAN, RAN), b = mid(v, LAN, RAN); return { f, p, g: v.map(q => [(q[0] - b[0]) * k + a[0], (q[1] - b[1]) * k + a[1]]) }; });
}
function drawTile(x, S, bmp, o, X, Y, W, H) {
  const [rx, ry, rw] = S.region, k0 = bmp.width / rw, all = [...o.p, ...o.g], bx = Math.min(...all.map(q => q[0])), ex = Math.max(...all.map(q => q[0])), by = Math.min(...all.map(q => q[1])), ey = Math.max(...all.map(q => q[1])), h = Math.min(bmp.height / k0, Math.max((ey - by) * 1.22, (ex - bx) * 1.22 * H / W)), w = h * W / H;
  const L = Math.max(rx, Math.min(rx + rw - w, (bx + ex) / 2 - w / 2)), T = Math.max(ry, Math.min(ry + bmp.height / k0 - h, by - h * .1)), k = W / w, pt = q => [X + (q[0] - L) * k, Y + (q[1] - T) * k], u = W / 300;
  x.save(); x.beginPath(); x.rect(X, Y, W, H); x.clip(); x.fillStyle = '#0a1f42'; x.fillRect(X, Y, W, H); x.drawImage(bmp, (L - rx) * k0, (T - ry) * k0, w * k0, h * k0, X, Y, W, H); x.fillStyle = '#0a1f4240'; x.fillRect(X, Y, W, H);
  const g = o.g.map(pt), p = o.p.map(pt); limb(x, g, BONES, '#0a1f42aa', 11 * u); limb(x, g, BONES, '#dcf04a', 7 * u); limb(x, p, BONES, '#0a1f42aa', 6 * u); limb(x, p, BONES, '#fff', 3.2 * u); x.restore();
}

/* ---------- section ---------- */
const val = (r, v, H) => v == null ? '—' : r.len ? Math.round(v * H * 100) : r.d ? v.toFixed(r.d) : Math.round(v), esc = s => String(s).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
// one line per trait: mine, the style's, and how far off
const rowsHtml = (rows, H, bad) => rows.map(r => { const z = r.p == null ? 0 : Math.max(-1, Math.min(1, (r.v - r.want) / r.tol / 2.4)); return `<div class="mr${r === bad ? ' off' : ''}"><span>${r.name}</span><em>${val(r, r.v, H)}<small>${r.v == null ? '' : r.unit}</small></em><em>${val(r, r.want, H)}<small>${r.unit}</small></em><i aria-hidden="true">${r.p == null ? '' : `<u style="left:${50 + z * 46}%"></u>`}</i></div>`; }).join('');
export function setupMatch({ current, bitmap, joints3, readStroke, saveFile, practise, film }) {
  let run = 0, now = null;
  const sig = S => JSON.stringify([S.keys, S.m.toss && Math.round(S.m.toss), S.heightM]);
  async function read(S) {
    if (S.st?.sig === sig(S)) return S.st.m; const key = sig(S); let m;
    if (S.kind) { if (!await readStroke(S)) return null; m = { f: S.f, t: {} }; } else
    if (S.pre) { m = await readStyle(S, null); if (m) Object.assign(m.f, S.pre); } else m = await readStyle(S, joints3);
    if (m) { m.c = compare(m.f, kindOf(S).style.ref, kindOf(S).traits); m.fit = fit(S, m); } S.st = { sig: sig(S), m }; return m;
  }
  async function show(S) {
    const me = ++run; now = null; $('msave').disabled = true; if (S.st?.sig !== sig(S)) { $('mscore').textContent = '…'; $('mof').textContent = 'Comparing ' + S.label; $('mcopy').innerHTML = $('mrows').innerHTML = ''; }
    let m; try { m = await read(S); } catch { m = null; } if (me !== run) return;
    if (!m?.c.seen) { $('mscore').textContent = '—'; $('mof').textContent = 'This one couldn’t be compared. Check the contact frame below, or try another.'; $('mtiles').hidden = true; return; }
    now = { S, m }; const { c } = m, H = S.heightM, bad = c.rows.filter(r => r.p != null).sort((a, b) => a.p - b.p)[0], ok = bad.p >= 75;
    $('mscore').innerHTML = `${c.score}<small>%</small>`; const st = kindOf(S).style; ['mc0', 'mc1'].forEach((id, i) => $(id).textContent = kindOf(S).tiles[i]); $('mof').textContent = `${S.label} compared with “${st.name}”` + (S.kind === 'backhand' && !S.two ? '. It looks one-handed and this style uses two, so only the legs and turn count' : c.seen < 6 ? `, on the ${c.seen} of 6 traits it could measure` : '');
    const live = !S.kind && { toss: 'toss', knee: 'knee', tempo: 'rhythm' }[bad.k];
    $('mcopy').innerHTML = ok ? '<b>All of it is close</b><p>Keep the same motion and add speed a little at a time.</p>' : `<p class="cue">Copy this next</p><b>${bad.v < bad.want ? bad.low : bad.high}</b><p>${bad.drill2 && (bad.v < bad.want) === !!bad.flip ? bad.drill2 : bad.drill}</p>${live ? '<button id="mlive">Practise this live</button>' : ''}`; if (!ok && live) $('mlive').onclick = () => practise(live);
    $('mrows').innerHTML = '<div class="mr hd"><span></span><span>You</span><span>Style</span><span></span></div>' + rowsHtml(c.rows, H, ok ? null : bad);
    $('mtiles').hidden = !m.fit; if (m.fit) { const L = await Promise.all(m.fit.map(o => bitmap(S, o.f).p)).catch(() => null); if (me !== run) return; if (!L) { $('mtiles').hidden = true; return; } m.fit.forEach((o, i) => { const cv = $('mt' + i); if (!cv) return; cv.width = 600; cv.height = 800; drawTile(cv.getContext('2d'), S, L[i], o, 0, 0, 600, 800); }); }
    $('msave').disabled = false;
  }
  $('msave').onclick = async () => {
    if (!now) return; const { S, m } = now, c = document.createElement('canvas'), W = c.width = 1080, H = c.height = 1350, x = c.getContext('2d'), t = (s, X, Y, f, col = '#fff', al = 'left') => { x.font = f + ',sans-serif'; x.fillStyle = col; x.textAlign = al; x.fillText(s, X, Y); }; $('msavemsg').textContent = 'Making the picture…';
    try {
      x.fillStyle = '#1d5fbd'; x.fillRect(0, 0, W, H); t(m.c.score + '%', 56, 210, '700 210px "Barlow Semi Condensed"', '#dcf04a'); x.font = '700 210px "Barlow Semi Condensed",sans-serif'; const w = x.measureText(m.c.score + '%').width; t('like “' + kindOf(S).style.name + '”', 90 + w, 130, '800 46px Barlow'); t('Next ball', 90 + w, 190, '500 34px Barlow', '#cfe0f8');
      const L = await Promise.all((m.fit || []).map(o => bitmap(S, o.f).p)); L.forEach((b, i) => drawTile(x, S, b, m.fit[i], 56 + i * 492, 260, 476, 600)); t('White is me, yellow is the style', 56, 906, '500 28px Barlow', '#cfe0f8');
      m.c.rows.forEach((r, i) => { const Y = 975 + i * 52; t(r.name, 56, Y, '500 34px Barlow'); t(val(r, r.v, S.heightM) + (r.v == null ? '' : r.unit), 760, Y, '700 40px "Barlow Semi Condensed"', '#fff', 'right'); t(val(r, r.want, S.heightM) + r.unit, 1024, Y, '700 40px "Barlow Semi Condensed"', '#dcf04a', 'right'); });
      t(`Measured from ${kindOf(S).style.count} by Carlos Alcaraz. Not affiliated with or endorsed by him.`, 56, 1312, '400 25px Barlow', '#cfe0f8');
      await saveFile({ filename: `my-${S.kind || 'serve'}-match.png`, data: await new Promise(r => c.toBlob(r, 'image/png')) }); $('msavemsg').textContent = '';
    } catch { $('msavemsg').textContent = 'It wasn’t saved. Take a screenshot instead.'; }
  };
  // nothing filmed yet for this stroke: show what will be measured
  function empty(kind) {
    run++; now = null; const { style, traits } = KIND[kind]; $('msave').disabled = true; $('mtiles').hidden = true; $('mscore').textContent = '?'; $('mof').textContent = `Your ${kind} against “${style.name}”`;
    $('mcopy').innerHTML = `<b>Film a few ${kind}s</b><p>Put the phone behind the baseline at waist height with your whole body in view. A 10 to 20 second clip is enough. Every ${kind} in it gets its own score.</p><button id="mfilm">Compare my ${kind}</button>`; $('mfilm').onclick = film;
    $('mrows').innerHTML = rowsHtml(compare({}, style.ref, traits).rows, 1.75, null);
  }
  return { show, empty };
}
