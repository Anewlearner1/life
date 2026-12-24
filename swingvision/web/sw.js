// Lets the page work on a court with no signal once it has been used online.
// Raise V whenever a file in models/, vendor/ or demo/ changes.
const V = 'next-ball-4';
const SHELL = ['./', 'style.css', 'app.js', 'coach.js', 'core.js', 'engine.js', 'live.js', 'pose-worker.js', 'style.js', 'strokes.js', 'style-data.js', 'match.js', 'demo/serve.mp4', 'demo/forehand.mp4', 'demo/backhand.mp4'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('next-ball-') && n !== V).map(n => caches.delete(n)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url), mine = u.origin === location.origin; if (e.request.method !== 'GET' || !mine && !/^fonts\./.test(u.hostname)) return;
  const keep = async () => { const r = await fetch(e.request); if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(V).then(k => k.put(e.request, c)).catch(() => { })); } return r; };
  const saved = () => caches.match(e.request, { ignoreSearch: e.request.mode === 'navigate' });
  // big files never change under the same name: use the saved copy. The rest: newest first, saved copy when offline.
  e.respondWith(!mine || /\/(models|vendor|demo)\//.test(u.pathname) ? saved().then(r => r || keep()) : keep().catch(async () => await saved() || Response.error()));
});
