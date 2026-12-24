// render.mjs stills EP01[,EP02…]  -> one still per shot in build/stills/
// render.mjs video EP01[,EP02…]   -> silent H.264 in build/video/ (one browser per episode list)
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {episodes} from '../src/episodes.mjs';
import {timeline} from '../src/timeline.mjs';

const root = new URL('..', import.meta.url).pathname;
const [mode = 'stills', wanted = episodes.map(e => e.id).join(',')] = process.argv.slice(2);
const durations = JSON.parse(await readFile(root + 'build/voice/durations.json', 'utf8'));
const bundle = await build({entryPoints: [root + 'src/scene.mjs'], bundle: true, write: false, format: 'iife',
  globalName: 'Scene', nodePaths: [root + 'node_modules'], logLevel: 'warning'});
const assets = {'/assets/anatomy.glb': root + 'axon/public/assets/anatomy.glb', '/assets/core-muscles.glb': root + 'assets/core-muscles.glb'};
const server = createServer(async (req, res) => {
  if (req.url === '/') res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><canvas width="1080" height="1920"></canvas><script src="/js"></script>');
  else if (req.url === '/js') res.writeHead(200, {'Content-Type': 'application/javascript; charset=utf-8'}).end(bundle.outputFiles[0].contents);
  else if (assets[req.url]) res.end(await readFile(assets[req.url]));
  else res.writeHead(404).end();
}).listen(0, '127.0.0.1');
await once(server, 'listening');

const browser = await chromium.launch({executablePath: process.env.AXON_CHROMIUM || '/opt/pw-browsers/chromium', args: ['--no-proxy-server', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(async () => { await document.fonts.ready; window.scene = await Scene.init(document.querySelector('canvas')); });
  for (const id of wanted.split(',')) {
    const index = episodes.findIndex(e => e.id === id);
    const plan = timeline(episodes[index], durations);
    await page.evaluate(([i, d]) => scene.load(i, d), [index, durations]);
    const grab = async frame => Buffer.from(await page.evaluate(f => scene.jpeg(f), frame), 'base64');
    if (mode === 'stills') {
      await mkdir(root + 'build/stills', {recursive: true});
      for (const shot of plan.shots) {
        await writeFile(`${root}build/stills/${id}-${String(shot.index).padStart(2, '0')}.jpg`, await grab(shot.start + Math.floor(shot.frames * .86)));
      }
    } else {
      await mkdir(root + 'build/video', {recursive: true});
      const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-',
        '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19',
        '-maxrate', '10M', '-bufsize', '20M', '-g', '60', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        `${root}build/video/${id}.mp4`], {stdio: ['pipe', 'inherit', 'inherit']});
      const done = once(ffmpeg, 'close');
      for (let f = 0; f < plan.frames; f++) {
        if (!ffmpeg.stdin.write(await grab(f))) await once(ffmpeg.stdin, 'drain');
        if (f % 300 === 0) console.log(id, f, '/', plan.frames);
      }
      ffmpeg.stdin.end();
      const [code] = await done;
      if (code) throw new Error('ffmpeg failed for ' + id);
    }
    if (errors.length) throw errors[0];
    console.log(id, mode, 'done');
  }
} finally {
  await browser.close();
  server.close();
}
