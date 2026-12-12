#!/usr/bin/env node
// Renders the panels' boot animation beforehand: Kioskito switching Kiosko on
// (bootAt in packages/web/src/mascot/model.ts), walking on the spot and without
// its cable, as square frames on a transparent background in one sprite sheet.
// Core's welcome.ts moves them across the panel and draws the cable, the plug,
// the spark and the logo. Also Kioskito still for the first-run card
// (cardAt): kioskito-card.webp, pointing and waving side by side, and
// kioskito-card.json, each pose's box in its square.
//
//   node scripts/mascot-boot-frames.mjs [--cell 256] [--fps 15]
//
// Writes packages/core/assets/kioskito-boot.webp and kioskito-boot.json: cell,
// columns, frames, fps; the story's moments in seconds (`arrive`, `plug`,
// `awake`); and where Kioskito is in its square, as fractions of it: `feet` its
// soles, `left` and `right` its widest once it has turned, and for each frame
// its belly's port (`port`) and its right hand (`hand`), as [x, y]. Each frame is rendered at twice its size and scaled
// down. It drives a Chrome or Chromium already on this machine, headless and on
// the real GPU, over the DevTools protocol (as scripts/panel3d-film.mjs): nothing
// to install. CHROME=/path/to/chrome picks one.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const cell = Number(opt('--cell', 256));
const fps = Number(opt('--fps', 15));
const out = join(root, 'packages/core/assets');

const chromePath = process.env.CHROME ?? ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((c) => (c.startsWith('/') ? existsSync(c) : spawnSync('which', [c]).status === 0));
if (!chromePath) throw new Error('No Chrome or Chromium found: set CHROME=/path/to/chrome.');

const scratch = mkdtempSync(join(tmpdir(), 'kioskito-boot-'));
try {
  // The page: the model on its stage, and a function that renders every frame into a sheet.
  const page = `
    import { createStage } from ${JSON.stringify(join(root, 'packages/web/src/mascot/stage.ts'))};
    import { bootAt, cardAt, BOOT_SECONDS, BOOT_ARRIVE, BOOT_PLUG, BOOT_AWAKE } from ${JSON.stringify(join(root, 'packages/web/src/mascot/model.ts'))};
    window.renderSheet = async (cell, fps) => {
      const big = cell * 2;
      const canvas = document.createElement('canvas');
      const stage = createStage(canvas, { pixelRatio: 1 });
      stage.resize(big, big);
      await stage.warm();
      const frames = Math.round(BOOT_SECONDS * fps);
      const columns = Math.ceil(Math.sqrt(frames));
      const rows = Math.ceil(frames / columns);
      const sheet = document.createElement('canvas');
      sheet.width = columns * cell;
      sheet.height = rows * cell;
      const g = sheet.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      const one = document.createElement('canvas');
      one.width = one.height = cell;
      const cg = one.getContext('2d');
      cg.imageSmoothingQuality = 'high';
      const edge = cg.createLinearGradient(0, 0, cell, 0);
      edge.addColorStop(0, 'rgba(0,0,0,0)');
      edge.addColorStop(0.08, '#000');
      edge.addColorStop(0.92, '#000');
      edge.addColorStop(1, 'rgba(0,0,0,0)');
      const r3 = (v) => Math.round(v * 1000) / 1000;
      // A point on the stage's canvas, in the square cut from it.
      const inCell = ([x, y]) => [r3((x - 0.12) / 0.78), r3((y - 0.09) / 0.78)];
      const port = [];
      const hand = [];
      for (let i = 0; i < frames; i++) {
        bootAt(stage.kioskito, i / fps);
        stage.render();
        port.push(inCell(stage.project(stage.kioskito.anchors.port)));
        hand.push(inCell(stage.project(stage.kioskito.anchors.handR)));
        // The square around it (the stage leaves room for other poses): x 12–90 %, y 9–87 %.
        // Its shadow fades out before the square's sides, rather than being cut by them
        // (masked on a canvas of its own: destination-in clears all the canvas outside it).
        cg.globalCompositeOperation = 'copy';
        cg.drawImage(canvas, big * 0.12, big * 0.09, big * 0.78, big * 0.78, 0, 0, cell, cell);
        cg.globalCompositeOperation = 'destination-in';
        cg.fillStyle = edge;
        cg.fillRect(0, 0, cell, cell);
        g.drawImage(one, (i % columns) * cell, Math.floor(i / columns) * cell);
      }
      // Where Kioskito is in its square (solid pixels: not its shadow).
      const box = (i) => {
        const d = g.getImageData((i % columns) * cell, Math.floor(i / columns) * cell, cell, cell).data;
        const b = [cell, cell, 0, 0];
        for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) if (d[(y * cell + x) * 4 + 3] > 200) {
          b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1);
        }
        return b.map((v) => v / cell);
      };
      const all = Array.from({ length: frames }, (_, i) => box(i));
      const turned = all.filter((_, i) => i / fps > BOOT_AWAKE);
      stage.dispose();
      return { data: sheet.toDataURL('image/webp', 0.9), meta: { cell, columns, frames, fps, arrive: BOOT_ARRIVE, plug: BOOT_PLUG, awake: BOOT_AWAKE, feet: r3(all[frames - 1][3]), left: r3(Math.min(...turned.map((b) => b[0]))), right: r3(Math.max(...turned.map((b) => b[2]))), port, hand } };
    };
    // The first-run card's Kioskito: still, pointing (beside the text) and waving (above it), side by side.
    window.renderCard = async (cell) => {
      const big = cell * 2;
      const canvas = document.createElement('canvas');
      const stage = createStage(canvas, { pixelRatio: 1 });
      stage.resize(big, big);
      await stage.warm();
      const poses = ['point', 'wave'];
      const sheet = document.createElement('canvas');
      sheet.width = poses.length * cell;
      sheet.height = cell;
      const g = sheet.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      const boxes = [];
      poses.forEach((pose, i) => {
        cardAt(stage.kioskito, pose);
        stage.render();
        g.drawImage(canvas, big * 0.06, big * 0.03, big * 0.9, big * 0.9, i * cell, 0, cell, cell);
        const d = g.getImageData(i * cell, 0, cell, cell).data;
        const b = [cell, cell, 0, 0];
        for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) if (d[(y * cell + x) * 4 + 3] > 200) {
          b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1);
        }
        boxes.push(b.map((v) => Math.round((v / cell) * 1000) / 1000));
      });
      stage.dispose();
      return { data: sheet.toDataURL('image/webp', 0.92), meta: { cell, poses, boxes } };
    };
    document.title = 'ready';
  `;
  await build({ stdin: { contents: page, resolveDir: root, loader: 'js' }, bundle: true, format: 'esm', outfile: join(scratch, 'page.js'), logLevel: 'warning', nodePaths: [join(root, 'node_modules')] });
  writeFileSync(join(scratch, 'index.html'), '<!doctype html><script type="module" src="page.js"></script>');
  const files = { '/': ['index.html', 'text/html'], '/page.js': ['page.js', 'text/javascript'] };
  const server = createServer((req, res) => {
    const f = files[new URL(req.url, 'http://x').pathname];
    if (!f) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': f[1] }).end(readFileSync(join(scratch, f[0])));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(scratch, 'profile')}`, '--no-first-run', '--ignore-gpu-blocklist', '--enable-gpu', ...(process.platform === 'linux' ? ['--use-angle=gl-egl'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    const endpoint = await new Promise((ok, fail) => {
      let log = '';
      chrome.stderr.on('data', (d) => {
        log += d;
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(log);
        if (m) ok(m[1]);
      });
      setTimeout(() => fail(new Error('Chrome did not start')), 20_000);
    });
    const ws = new WebSocket(endpoint);
    await new Promise((r) => (ws.onopen = r));
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m);
        pending.delete(m.id);
      }
    };
    const send = (method, params = {}, sessionId) => new Promise((ok) => {
      const id = ++seq;
      pending.set(id, ok);
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const { result: { targetId } } = await send('Target.createTarget', { url: `http://127.0.0.1:${port}/` });
    const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
      return r.result?.result?.value;
    };
    for (let i = 0; i < 60 && (await evaluate('document.title')) !== 'ready'; i++) await new Promise((r) => setTimeout(r, 250));
    const { data, meta } = await evaluate(`renderSheet(${cell}, ${fps})`);
    if (!data.startsWith('data:image/webp')) throw new Error('this Chrome cannot write WebP');
    writeFileSync(join(out, 'kioskito-boot.webp'), Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
    writeFileSync(join(out, 'kioskito-boot.json'), JSON.stringify(meta).replace(/,"(?=[a-z])/g, ',\n  "').replace(/^{/, '{\n  ').replace(/}$/, '\n}\n'));
    console.log(`${join(out, 'kioskito-boot.webp')}: ${meta.frames} frames of ${cell} px at ${fps} fps, ${meta.columns} a row`);
    const card = await evaluate(`renderCard(${cell * 2})`);
    writeFileSync(join(out, 'kioskito-card.webp'), Buffer.from(card.data.slice(card.data.indexOf(',') + 1), 'base64'));
    writeFileSync(join(out, 'kioskito-card.json'), JSON.stringify(card.meta) + '\n');
    console.log(`${join(out, 'kioskito-card.webp')}: ${card.meta.poses.join(', ')}, ${card.meta.cell} px`);
    ws.close();
  } finally {
    chrome.kill();
    server.close();
  }
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
