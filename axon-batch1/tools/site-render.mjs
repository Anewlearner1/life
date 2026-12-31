// Website pictures. node tools/site-render.mjs test | loops EP01,EP04 | story
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {episodes} from '../src/episodes.mjs';

const root = new URL('..', import.meta.url).pathname, GROUND = '#0b0b0c';
const [mode, wanted = ''] = process.argv.slice(2);
const durations = JSON.parse(await readFile(root + 'build/voice/durations.json', 'utf8'));
const bundle = await build({entryPoints: [root + 'src/scene.mjs'], bundle: true, write: false, format: 'iife', globalName: 'Scene', nodePaths: [root + 'node_modules'], logLevel: 'warning'});
const assets = {'/assets/anatomy.glb': root + 'axon/public/assets/anatomy.glb', '/assets/core-muscles.glb': root + 'assets/core-muscles.glb'};
const server = createServer(async (req, res) => {
  if (req.url === '/') res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><canvas width="1080" height="1920"></canvas><script src="/js"></script>');
  else if (req.url === '/js') res.writeHead(200, {'Content-Type': 'application/javascript; charset=utf-8'}).end(bundle.outputFiles[0].contents);
  else if (assets[req.url]) res.end(await readFile(assets[req.url]));
  else res.writeHead(404).end();
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch({executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']});
const page = await browser.newPage();
page.on('pageerror', e => { console.error(e); process.exit(1); });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async () => { window.scene = await Scene.init(document.querySelector('canvas')); scene.siteLook(); });
const load = id => page.evaluate(([i, d]) => scene.load(i, d), [episodes.findIndex(e => e.id === id), durations]);
const fit = async m => { for (let f = m.start; f <= m.end; f += 9) await page.evaluate(f => scene.loopFrame(f, null, null, true), f); };
const loop = async f => Buffer.from(await page.evaluate(([f, c]) => scene.loopFrame(f, null, c), [f, GROUND]), 'base64');

// Scroll story: camera angle at each stop and the muscle that lights up there.
export const STOPS = [[-28, null], [-8, 'diaphragm'], [18, 'rectus'], [62, 'obliques'], [100, 'tva'], [178, 'erector'], [222, 'gluteus'], [340, 'all']];
const PER = 12;
if (mode === 'test') {
  await mkdir(root + 'build/check', {recursive: true});
  for (const id of ['EP04', 'EP38', 'EP19', 'EP49']) {
    await load(id);
    const m = await page.evaluate(() => scene.moves());
    console.log(id, m, await page.evaluate(() => scene.load.length));
    await fit(m);
    await writeFile(`${root}build/check/l-${id}.jpg`, await loop(m.start + 60));
  }
}
if (mode === 'loops') {
  await mkdir(root + 'site/l', {recursive: true});
  for (const id of wanted.split(',')) {
    await load(id);
    const m = await page.evaluate(() => scene.moves()), out = `${root}site/l/${id.toLowerCase()}`;
    await fit(m);
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '25', '-c:v', 'mjpeg', '-i', '-',
      '-vf', 'scale=960:-2:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-threads', '1',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', out + '.mp4'], {stdio: ['pipe', 'inherit', 'inherit']});
    const done = once(ff, 'close');
    // 1.25× speed: 25 fps, one and a half source frames per step.
    for (let f = m.start; f <= m.end; f += 1.5) if (!ff.stdin.write(await loop(f))) await once(ff.stdin, 'drain');
    ff.stdin.end();
    if ((await done)[0]) throw new Error(id);
    console.log(id, m.cam, ((m.end - m.start) / 37.5).toFixed(1) + 's');
  }
}
if (mode === 'story' || mode === 'test') {
  await mkdir(root + 'site/s', {recursive: true});
  await load('EP48');
  const total = (STOPS.length - 1) * PER;
  for (let n = 0; n <= total; n += mode === 'test' ? PER : 1) {
    const seg = Math.min(Math.floor(n / PER), STOPS.length - 2), k = n / PER - seg, e = k * k * (3 - 2 * k);
    const on = {};
    const add = (m, w) => { for (const g of m === 'all' ? ['rectus', 'obliques', 'erector', 'gluteus', 'diaphragm'] : m === 'erector' ? ['erector', 'multifidus'] : m ? [m] : []) on[g] = Math.max(on[g] ?? 0, w * (m === 'all' && g === 'diaphragm' ? .0 : 1)); };
    add(STOPS[seg][1], 1 - e); add(STOPS[seg + 1][1], e);
    const angle = STOPS[seg][0] + (STOPS[seg + 1][0] - STOPS[seg][0]) * e;
    const data = await page.evaluate(o => scene.storyFrame(o), {angle, on});
    await writeFile(`${root}${mode === 'test' ? 'build/check/s-' : 'site/s/'}${String(n).padStart(2, '0')}.webp`, Buffer.from(data, 'base64'));
  }
  console.log('story', total + 1);
}
await browser.close(); server.close();
