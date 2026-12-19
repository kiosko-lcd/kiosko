import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { CANVAS, Registry, Runtime, normalize, onConfigCommit, type Config, type ConfigCommitter } from '@kiosko/core';
import type { Patch } from '@kiosko/core/viewer-kit';
import type { Canvas } from '@kiosko/sdk';

const { createCanvas, loadImage } = CANVAS;

import core, { pushes } from '@kiosko/plugin-core';
import { ViewerClient, type KeyStore, type ViewerCue, type ViewerState, type WsLike } from '../../web/src/viewer/client.ts';
import { followViewer } from './browser-api.ts';
import { startServer } from './server.ts';
import { freePort, portOf } from './listening.test-helper.ts';
import { PUSH_FAILURES_PER_MINUTE } from './screens-server.ts';
import { starterConfig } from './starter.ts';

process.env.KIOSKO_QUIET = '1';

const until = async (what: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await what())) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
};


class MemStore implements KeyStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

/** A Kiosko with the network-screens server on (or not), and a way to call the editor's API; `more` goes into its config. */
async function kiosko(t: TestContext, net?: Config['networkScreens'], sandbox?: Parameters<typeof startServer>[0]['sandbox'], more: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-browser-'));
  mkdirSync(join(dir, 'viewer'));
  writeFileSync(join(dir, 'viewer', 'index.html'), '<!doctype html><title>viewer</title>');
  writeFileSync(join(dir, 'viewer', 'viewer.js'), 'console.log(1)');
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>editor</title>');
  writeFileSync(join(dir, 'secret.txt'), 'editor file');
  const reg = new Registry();
  reg.add(core);
  const cfg = normalize({ ...starterConfig(reg, { locale: 'en' }), ...(net ? { networkScreens: net } : {}), ...more });
  const rt = new Runtime(reg, cfg);
  rt.browsers.setOptions({ waitMs: 300, maxWaitMs: 2000 });
  const configPath = join(dir, 'config.json');
  writeFileSync(configPath, JSON.stringify(cfg));
  // Its own folder (the pushes' file, the log), never the user's.
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, home: dir, version: '0', checkUpdates: false, homeassistant: false, ...(sandbox !== undefined ? { sandbox } : {}) });
  // The editor on a port the system picks; the network screens on the config's (or, off, one nothing listens on).
  const p = { editor: await portOf(srv.server), net: net?.port ?? (await freePort()) };
  rt.start();
  const viewers: ViewerClient[] = [];
  t.after(async () => {
    for (const v of viewers) v.stop();
    srv.close();
    rt.stop();
    await srv.networkScreensReady();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${p.editor}${path}`, { method, headers: { 'content-type': 'application/json', 'x-kiosko': '1', authorization: `Bearer ${srv.auth.session()}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  /**
   * A viewer as the page runs it, with Node's WebSocket. With `parts`, it
   * takes PATCHes too and keeps the picture they build, as the page does
   * (each step drawn at its time).
   */
  const viewer = (store = new MemStore(), size = { w: 1280, h: 800 }, parts = false, touch = false, sound = false) => {
    const v = {
      /** The sounds Kiosko sent (CUE), to a viewer that plays them (`sound`). */
      cues: [] as ViewerCue[],
      store,
      size,
      /** What Kiosko said of taps (SET), to a viewer that sends them (`touch`). */
      sets: [] as { input?: boolean; ring?: boolean }[],
      states: [] as ViewerState[],
      frames: [] as { n: number; bytes: number; jpeg: boolean }[],
      patches: [] as Patch[],
      /** When the last frame or patch came (ms since the epoch). */
      gotAt: 0,
      picture: null as Canvas | null,
      client: null as unknown as ViewerClient,
    };
    const draw = async (p: Patch) => {
      for (const st of p.steps) {
        const wait = st.at ? st.at - performance.now() : 0;
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        for (const part of st.parts) {
          if (part.x === 0 && part.y === 0 && part.w === p.width && part.h === p.height && (v.picture?.width !== p.width || v.picture?.height !== p.height)) v.picture = createCanvas(p.width, p.height);
          v.picture!.getContext('2d').drawImage(await loadImage(Buffer.from(part.data)), part.x, part.y);
        }
      }
    };
    let drawing = Promise.resolve();
    const onPatch = (p: Patch, done: (ok: boolean, dec?: number) => void) => {
      v.patches.push(p);
      v.gotAt = Date.now();
      done(true, 1);
      drawing = drawing.then(() => draw(p));
    };
    v.client = new ViewerClient({
      url: `ws://127.0.0.1:${rt.config.networkScreens?.port ?? p.net}/ws`,
      store,
      WebSocket: WebSocket as unknown as new (url: string) => WsLike,
      id: 'Test tablet',
      size: () => v.size,
      onState: (s) => v.states.push(s),
      onFrame: (n, img, done) => {
        v.frames.push({ n, bytes: img.length, jpeg: img[0] === 0xff && img[1] === 0xd8 });
        v.gotAt = Date.now();
        done(true, 3);
      },
      ...(parts ? { onPatch, now: () => performance.now() } : {}),
      ...(touch ? { input: true, onSet: (x: { input?: boolean; ring?: boolean }) => v.sets.push(x) } : {}),
      ...(sound ? { onCue: (c: ViewerCue) => v.cues.push(c) } : {}),
      retryMs: 50,
      maxRetryMs: 200,
    });
    viewers.push(v.client);
    v.client.start();
    return v;
  };
  return { rt, srv, call, viewer, port: p, configPath, dir };
}

const state = (v: { client: ViewerClient }) => v.client.state;

test('network screens: off unless the config says so, nothing listens', async (t) => {
  const k = await kiosko(t);
  await k.srv.networkScreensReady();
  const st = await k.call('GET', '/api/browser');
  assert.equal(st.body.enabled, false);
  assert.equal(st.body.listening, false);
  // Nothing on the port it would use.
  for (const port of [k.port.net, 7429]) {
    const refused = await new Promise<boolean>((ok) => {
      const s = connect({ host: '127.0.0.1', port });
      s.once('connect', () => (s.destroy(), ok(false)));
      s.once('error', () => ok(true));
    });
    if (port === k.port.net) assert.ok(refused, 'nothing listens on its port');
  }
  // Switched on in the config, it listens; switched off, it stops.
  const cur = (await k.call('GET', '/api/state')).body;
  const on = structuredClone(cur.config);
  on.networkScreens = { enabled: true, host: '127.0.0.1', port: k.port.net };
  assert.equal((await k.call('PUT', '/api/config', { config: on, baseRev: cur.rev })).status, 200);
  await k.srv.networkScreensReady();
  assert.equal((await fetch(`http://127.0.0.1:${k.port.net}/`)).status, 200);
  const st2 = (await k.call('GET', '/api/browser')).body;
  assert.equal(st2.listening, true);
  assert.deepEqual(st2.urls, [`http://127.0.0.1:${k.port.net}/`]);
  const cur2 = (await k.call('GET', '/api/state')).body;
  const off = structuredClone(cur2.config);
  off.networkScreens.enabled = false;
  await k.call('PUT', '/api/config', { config: off, baseRev: cur2.rev });
  await k.srv.networkScreensReady();
  await assert.rejects(fetch(`http://127.0.0.1:${k.port.net}/`));
});

test('network screens: only the viewer is served there; the editor and its API are not', async (t) => {
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() });
  await k.srv.networkScreensReady();
  const net = k.rt.config.networkScreens!.port;
  const at = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${net}${path}`, init);
  const home = await at('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /viewer/);
  assert.match(home.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  assert.equal((await at('/viewer.js')).status, 200);
  for (const path of ['/api/state', '/api/config', '/api/version', '/api/events', '/api/browser', '/api/plugins/install', '/api/screens/x/frame.jpg', '/secret.txt', '/../secret.txt', '/%2e%2e/secret.txt', '/index.html/../secret.txt', '/assets/app.js', '/viewer', '/ws/x']) {
    const r = await at(path);
    assert.equal(r.status, 404, path);
    assert.doesNotMatch(await r.text(), /editor|"config"|version/, path);
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    assert.equal((await at('/api/config', { method, headers: { 'x-kiosko': '1', 'content-type': 'application/json' }, body: method === 'DELETE' ? null : '{}' })).status, 404, method);
    assert.equal((await at('/', { method, body: method === 'DELETE' ? null : 'x' })).status, 404, `${method} /`);
  }
  // The editor still answers on its own port, as before.
  assert.equal((await k.call('GET', '/api/version')).status, 200);
  // A WebSocket from a page of another site is refused.
  const foreign = await new Promise<string>((ok) => {
    const s = connect({ host: '127.0.0.1', port: net }, () => s.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${net}\r\nOrigin: http://evil.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${Buffer.alloc(16, 1).toString('base64')}\r\n\r\n`));
    let got = '';
    s.on('data', (d) => (got += d));
    s.on('close', () => ok(got));
    s.on('error', () => ok(got));
  });
  assert.match(foreign, /^HTTP\/1\.1 403/);
});

test('browser screens: pair with the code it shows (a wrong one first), frames, turning, reload, revoke', async (t) => {
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() });
  await k.srv.networkScreensReady();
  const commits: ConfigCommitter[] = [];
  t.after(onConfigCommit((c) => c.path === k.configPath && commits.push(c.by)));
  const v = viewer(k);
  await until(() => state(v).kind === 'pairing');
  const first = (state(v) as { code: string }).code;
  assert.match(first, /^\d{6}$/);
  const list = (await k.call('GET', '/api/browser')).body;
  assert.equal(list.waiting.length, 1);
  const w = list.waiting[0];
  assert.equal(w.uid, v.client.uid);
  assert.deepEqual([w.id, w.w, w.h], ['Test tablet', 1280, 800]);
  // Unpaired: no frame, whatever Kiosko paints.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(v.frames.length, 0);

  // A wrong code: refused, the browser makes a new one, and the next try has to wait.
  const wrong = String((Number(first) + 1) % 1_000_000).padStart(6, '0');
  const bad = await k.call('POST', '/api/browser/pair', { uid: w.uid, code: wrong });
  assert.equal(bad.status, 409);
  assert.equal(bad.body.code, 'browser.badCode');
  await until(() => state(v).kind === 'pairing' && (state(v) as { code: string }).code !== first);
  const second = (state(v) as { code: string }).code;
  const early = await k.call('POST', '/api/browser/pair', { uid: w.uid, code: second });
  assert.equal(early.status, 429);
  assert.equal(early.body.code, 'browser.wait');
  assert.equal(v.store.getItem('kiosko.viewer.key'), null);
  await new Promise((r) => setTimeout(r, 450));

  // The right one: a new screen with the browser's size, its key in the config only.
  const ok = await k.call('POST', '/api/browser/pair', { uid: w.uid, code: second });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const saved = JSON.parse(readFileSync(k.configPath, 'utf8'));
  const s = saved.screens.find((x: any) => x.id === ok.body.screenId);
  assert.equal(s.device.driver, 'browser');
  assert.equal(s.device.uid, v.client.uid);
  assert.match(s.device.key, /^[0-9a-f]{64}$/);
  assert.equal(v.store.getItem('kiosko.viewer.key'), s.device.key);
  assert.deepEqual([s.width, s.height, s.rotate], [1280, 800, 0]);
  assert.equal((await k.call('GET', '/api/browser')).body.waiting.length, 0);

  // It connects with its key and gets frames, decoded here and ACKed.
  await until(() => state(v).kind === 'live');
  await until(() => v.frames.length > 0);
  assert.ok(v.frames[0]!.jpeg);
  await until(async () => (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === s.id)?.device.browser?.online === true);
  const dev = (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === s.id).device;
  assert.equal(dev.code, 'browserOnline');
  assert.equal(dev.browser.address, '127.0.0.1');

  // Turned to portrait: the screen turns with it.
  v.size = { w: 800, h: 1280 };
  v.client.sizeChanged();
  await until(() => {
    const x = k.rt.config.screens.find((y) => y.id === s.id)!;
    return x.width === 800 && x.height === 1280 && x.rotate === 90;
  });
  // A few pixels less (an address bar): not worth new layouts.
  v.size = { w: 800, h: 1250 };
  v.client.sizeChanged();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(k.rt.config.screens.find((y) => y.id === s.id)!.height, 1280);

  // Reloaded (the same storage): back without pairing again, and the picture comes at once.
  v.client.stop();
  const n = v.frames.length;
  const again = viewer(k, v.store, { w: 800, h: 1280 });
  await until(() => state(again).kind === 'live');
  await until(() => again.frames.length > 0);
  assert.ok(!again.states.some((x) => x.kind === 'pairing'));
  assert.equal(v.frames.length, n);

  // Revoked in the editor: it forgets its key and shows a code again; the config has no key any more.
  const un = await k.call('POST', `/api/screens/${s.id}/browser/unpair`);
  assert.deepEqual(un.body, { ok: true, told: true });
  await until(() => state(again).kind === 'pairing');
  assert.equal(again.store.getItem('kiosko.viewer.key'), null);
  assert.equal(JSON.parse(readFileSync(k.configPath, 'utf8')).screens.find((x: any) => x.id === s.id).device.key, undefined);
  const frames = again.frames.length;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(again.frames.length, frames, 'no frame after revoking');
  // Each change was a commit, saying who made it: the pairing, the screen following its browser once, the revoking.
  assert.deepEqual(commits, [
    { kind: 'pairing', driver: 'browser', change: 'pair', screen: s.id },
    { kind: 'follow', screen: s.id },
    { kind: 'pairing', driver: 'browser', change: 'unpair', screen: s.id },
  ]);
});

test('browser screens: a key Kiosko does not have gets nothing, and the viewer goes back to pairing', async (t) => {
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() });
  await k.srv.networkScreensReady();
  // A browser screen in the config with one key; a viewer with its id but another key.
  const cur = (await k.call('GET', '/api/state')).body;
  const cfg = structuredClone(cur.config);
  cfg.screens[0].device = { driver: 'browser', uid: 'abcdefabcdef', key: 'aa'.repeat(32) };
  assert.equal((await k.call('PUT', '/api/config', { config: cfg, baseRev: cur.rev })).status, 200);
  const store = new MemStore();
  store.setItem('kiosko.viewer.uid', 'abcdefabcdef');
  store.setItem('kiosko.viewer.key', 'bb'.repeat(32));
  const v = viewer(k, store);
  await until(() => state(v).kind === 'pairing');
  assert.equal(v.frames.length, 0);
  assert.ok(!v.states.some((x) => x.kind === 'live'));
  assert.equal(store.getItem('kiosko.viewer.key'), null);
});

test('followViewer: turns on a change of orientation, resizes on a real change only', () => {
  const reg = new Registry();
  reg.add(core);
  const s = normalize({ screens: [{ width: 1280, height: 800, device: { driver: 'browser', uid: 'abcdefabcdef' }, pages: [{ tiles: [{ x: 0, y: 0, w: 4, h: 2 }] }] }] }).screens[0]!;
  assert.equal(followViewer(s, 1270, 790), false);
  assert.equal(followViewer(s, 800, 1280), true);
  assert.deepEqual([s.width, s.height, s.rotate], [800, 1280, 90]);
  assert.equal(followViewer(s, 1920, 1080), true);
  assert.deepEqual([s.width, s.height, s.rotate], [1920, 1080, 0]);
  s.device = { driver: 'browser', uid: 'abcdefabcdef', follow: false };
  assert.equal(followViewer(s, 800, 1280), false);
});

/** A viewer on `k`'s network-screens server. */
function viewer(k: Awaited<ReturnType<typeof kiosko>>, store?: MemStore, size?: { w: number; h: number }, parts = false, touch = false, sound = false) {
  return k.viewer(store, size, parts, touch, sound);
}

test('browser screens in parts: a viewer that says `patch` gets the picture in PATCHes, knows its clock, and what it rebuilds is the screen', async (t) => {
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() });
  await k.srv.networkScreensReady();
  const v = viewer(k, undefined, { w: 640, h: 360 }, true);
  await until(() => state(v).kind === 'pairing');
  const w = (await k.call('GET', '/api/browser')).body.waiting[0];
  const ok = await k.call('POST', '/api/browser/pair', { uid: w.uid, code: (state(v) as { code: string }).code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const id = ok.body.screenId as string;
  await until(() => v.patches.length > 0 && !!v.picture);
  assert.equal(v.frames.length, 0, 'no FRAME to a viewer that takes parts');
  assert.equal(v.patches[0]!.reset, true);
  const dev = async () => (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === id).device.browser;
  await until(async () => (await dev()).clockMs !== null, 5000);
  assert.equal((await dev()).parts, true);
  assert.ok((await dev()).clockMs < 50, 'its clock known to a few ms on the same machine');

  // What it rebuilt from the parts is what the screen shows (JPEG aside).
  await new Promise((r) => setTimeout(r, 400));
  const frame = k.rt.lastFrame(id)!;
  const img = await loadImage(Buffer.from(await frame.image()));
  const c = createCanvas(img.width, img.height);
  c.getContext('2d').drawImage(img, 0, 0);
  const want = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const got = v.picture!.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let se = 0;
  for (let i = 0; i < want.length; i += 4) for (let j = 0; j < 3; j++) se += (want[i + j]! - got[i + j]!) ** 2;
  const psnr = 10 * Math.log10((255 * 255) / Math.max(1e-9, se / ((want.length / 4) * 3)));
  assert.ok(psnr > 28, `rebuilt ≈ shown (PSNR ${psnr.toFixed(1)} dB)`);

  // Reloaded: back at once with the picture rebuilt from what Kiosko kept, without waiting for a repaint.
  v.client.stop();
  const again = viewer(k, v.store, { w: 640, h: 360 }, true);
  await until(() => again.patches.length > 0, 5000);
  assert.equal(again.patches[0]!.reset, true);
});

test('browser screens: paused (nothing painted) while no browser shows it, a full frame when one comes back', async (t) => {
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() });
  await k.srv.networkScreensReady();
  const v = viewer(k);
  await until(() => state(v).kind === 'pairing');
  const w = (await k.call('GET', '/api/browser')).body.waiting[0];
  const ok = await k.call('POST', '/api/browser/pair', { uid: w.uid, code: (state(v) as { code: string }).code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const id = ok.body.screenId as string;
  const screen = async () => (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === id);
  await until(() => v.frames.length > 0);
  assert.equal((await screen()).presence.state, 'present');
  assert.equal((await screen()).paused, false);

  // Gone: absent, and the screen is paused; nothing is painted for it.
  v.client.stop();
  await until(async () => (await screen()).paused === true);
  assert.equal((await screen()).presence.state, 'absent');
  const painted: string[] = [];
  const onFrame = (f: { screenId: string }) => void (f.screenId === id && painted.push(f.screenId));
  k.rt.on('frame', onFrame);
  t.after(() => k.rt.off('frame', onFrame));
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(painted.length, 0, 'nothing painted while no browser shows it');

  // Back (the same storage): resumed, and a full frame comes although the page looks the same.
  const again = viewer(k, v.store);
  await until(() => state(again).kind === 'live');
  await until(() => again.frames.length > 0);
  assert.ok(again.frames[0]!.jpeg);
  await until(async () => (await screen()).paused === false);
  assert.equal((await screen()).presence.state, 'present');
});

test('network screens in a sandbox: on 127.0.0.1 whatever the config says, unless it may use the LAN', async (t) => {
  const sb = (allow: ('usb' | 'remote' | 'lan')[]) => ({ dir: tmpdir(), allow: new Set(allow), registry: tmpdir(), expires: null });
  const shut = await kiosko(t, { enabled: true, host: '0.0.0.0', port: await freePort() }, sb([]));
  await shut.srv.networkScreensReady();
  const a = (await shut.call('GET', '/api/browser')).body;
  assert.deepEqual([a.listening, a.host, a.sandboxed], [true, '127.0.0.1', true]);
  assert.deepEqual(shut.srv.screens?.listening?.host, '127.0.0.1');
  const open = await kiosko(t, { enabled: true, host: '0.0.0.0', port: await freePort() }, sb(['lan']));
  await open.srv.networkScreensReady();
  const b = (await open.call('GET', '/api/browser')).body;
  assert.deepEqual([b.listening, b.host, b.sandboxed], [true, '0.0.0.0', undefined]);
});

for (const parts of [true, false]) {
  test(`browser screens: a tap goes to Kiosko on the frame that was shown, ${parts ? 'in parts' : 'in whole frames'}; Kiosko says whether it wants them`, async (t) => {
    const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() });
    await k.srv.networkScreensReady();
    const v = viewer(k, undefined, { w: 640, h: 360 }, parts, true);
    await until(() => state(v).kind === 'pairing');
    const w = (await k.call('GET', '/api/browser')).body.waiting[0];
    const ok = await k.call('POST', '/api/browser/pair', { uid: w.uid, code: (state(v) as { code: string }).code });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const id = ok.body.screenId as string;
    // Two empty pages: a tap anywhere goes to the other.
    const cur = (await k.call('GET', '/api/state')).body;
    const cfg = structuredClone(cur.config);
    const sc = cfg.screens.find((x: any) => x.id === id);
    sc.pixelShift = { enabled: false };
    sc.pages = ['a', 'b'].map((p) => ({ id: p, name: p, grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [] }));
    assert.equal((await k.call('PUT', '/api/config', { config: cfg, baseRev: cur.rev })).status, 200);
    await until(() => state(v).kind === 'live');
    await until(() => v.sets.some((x) => x.input === true && x.ring === true), 5000);
    const screen = async () => (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === id);
    assert.deepEqual((await screen()).touch.input, ['tap']);
    // What the viewer drew last: the number it names it by.
    const shown = () => (parts ? v.patches.at(-1)?.n : v.frames.at(-1)?.n);
    await until(() => shown() !== undefined && k.rt.lastFrame(id)?.pageId !== undefined, 5000);
    await new Promise((r) => setTimeout(r, 900));
    // The viewer has drawn what Kiosko shows now: a slow machine can still be bringing it the page before.
    await until(() => v.gotAt >= k.rt.lastFrame(id)!.at, 5000);
    const from = k.rt.lastFrame(id)!.pageId;
    const taps: any[] = [];
    const onTap = (o: any) => void (o.screenId === id && taps.push(o));
    k.rt.on('tap', onTap);
    t.after(() => k.rt.off('tap', onTap));
    assert.ok(v.client.tap(100, 50, shown()!, 40));
    await until(() => taps.length === 1, 3000);
    assert.equal(taps[0].result, 'page', JSON.stringify(taps[0]));
    assert.deepEqual([taps[0].from, taps[0].x, taps[0].y], [from, 100, 50]);
    await until(() => k.rt.lastFrame(id)?.pageId === taps[0].to, 3000);
    assert.equal((await screen()).touch.last.result, 'page');
    // A frame it never got, a tap that isn't one: left out.
    await new Promise((r) => setTimeout(r, 300));
    v.client.tap(100, 50, 999_999, 0);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(taps.length, 1);
    // Taps off for this screen: the viewer hears it.
    const cur2 = (await k.call('GET', '/api/state')).body;
    const off = structuredClone(cur2.config);
    off.screens.find((x: any) => x.id === id).touch = { mode: 'off', feedback: false };
    assert.equal((await k.call('PUT', '/api/config', { config: off, baseRev: cur2.rev })).status, 200);
    await until(() => v.sets.some((x) => x.input === false && x.ring === false), 5000);
  });
}

test('browser screens: a page left open across an update hears that Kiosko serves another viewer, once', async (t) => {
  const port = await freePort();
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port });
  await k.srv.networkScreensReady();
  let updates = 0;
  const states: ViewerState[] = [];
  const v = new ViewerClient({
    url: `ws://127.0.0.1:${port}/ws`,
    store: new MemStore(),
    WebSocket: WebSocket as unknown as new (url: string) => WsLike,
    id: 'Old tablet',
    size: () => ({ w: 800, h: 1280 }),
    onState: (s) => states.push(s),
    onFrame: (_n, _b, done) => done(true),
    onUpdate: () => updates++,
    retryMs: 50,
    maxRetryMs: 200,
  });
  v.start();
  t.after(() => v.stop());
  await until(() => v.state.kind === 'pairing');
  // Kiosko restarts its network screens with the same viewer: nothing to do.
  const turn = async (enabled: boolean) => {
    const cur = (await k.call('GET', '/api/state')).body;
    const cfg = structuredClone(cur.config);
    cfg.networkScreens = { enabled, host: '127.0.0.1', port };
    assert.equal((await k.call('PUT', '/api/config', { config: cfg, baseRev: cur.rev })).status, 200);
    await k.srv.networkScreensReady();
  };
  const pairings = () => states.filter((s) => s.kind === 'pairing').length;
  await turn(false);
  await turn(true);
  await until(() => pairings() >= 2);
  assert.equal(updates, 0);
  // Updated: another viewer served.
  writeFileSync(join(k.dir, 'viewer', 'viewer.js'), 'console.log(2)');
  await turn(false);
  await turn(true);
  await until(() => updates === 1);
});

const PUSH_TOKEN = 'wr_0123456789abcdefABCDEF';

test('network screens: pushes from the network only when switched on, POST only, with the push name\'s token; the reception page with them; nothing else of the API', async (t) => {
  const port = await freePort();
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port }, undefined, { push: { hooks: [{ name: 'waiting-room', token: PUSH_TOKEN }] } });
  t.after(() => pushes.configure([]));
  mkdirSync(join(k.dir, 'call'));
  writeFileSync(join(k.dir, 'call', 'index.html'), '<!doctype html><title>call page</title>');
  writeFileSync(join(k.dir, 'call', 'call.js'), 'console.log("call")');
  await k.srv.networkScreensReady();
  const at = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);
  const post = (body: unknown, token = PUSH_TOKEN, path = '/api/push/waiting-room', method = 'POST') => at(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  // Off (the default): neither the pushes nor the page are there.
  assert.equal((await post({ id: 'A-001', to: 'Room 1' })).status, 404);
  assert.equal((await at('/call/')).status, 404);

  // Switched on: no restart needed.
  k.rt.apply(normalize({ ...k.rt.config, networkScreens: { ...k.rt.config.networkScreens!, pushes: true } }));
  const ok = await post({ id: 'A-042', to: 'Room 3', action: 'call' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json() as { name: string }).name, 'waiting-room');
  assert.match(ok.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  assert.deepEqual(pushes.get('waiting-room')?.payload, { id: 'A-042', to: 'Room 3', action: 'call' });
  // PUT and `?token=` too, as on the editor's port.
  assert.equal((await at(`/api/push/waiting-room?token=${PUSH_TOKEN}`, { method: 'PUT', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'id=A-043&to=Room+3' })).status, 200);
  assert.deepEqual(pushes.get('waiting-room')?.payload, { id: 'A-043', to: 'Room 3' });
  // What a push holds is read on the editor's port only; forgetting it too.
  for (const method of ['GET', 'DELETE', 'PATCH']) {
    const r = await at('/api/push/waiting-room', { method, headers: { authorization: `Bearer ${PUSH_TOKEN}` } });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get('allow'), 'POST, PUT');
  }
  assert.deepEqual(pushes.get('waiting-room')?.payload, { id: 'A-043', to: 'Room 3' }, 'not forgotten');
  // The same size limit.
  assert.equal((await post({ big: 'x'.repeat(70 * 1024) })).status, 413);
  // Nothing else of the API, with or without the token.
  for (const path of ['/api/state', '/api/config', '/api/push', '/api/push/', '/api/push/waiting-room/x', '/api/pushes/waiting-room', '/api/browser', '/api/screens/x/test-sound', '/api/alerts', '/secret.txt', '/call/../secret.txt', '/call/secret.txt']) {
    for (const method of ['GET', 'POST']) {
      const r = await at(path, { method, headers: { authorization: `Bearer ${PUSH_TOKEN}`, 'x-kiosko': '1', 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) });
      assert.equal(r.status, 404, `${method} ${path}`);
      assert.doesNotMatch(await r.text(), /editor|"config"|version|secret/, `${method} ${path}`);
    }
  }
  // The reception page, with the viewer's headers; on the editor's port as well.
  const page = await at('/call/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /call page/);
  assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.equal((await at('/call/call.js')).status, 200);
  const editorPage = await fetch(`http://127.0.0.1:${k.port.editor}/call/`);
  assert.match(await editorPage.text(), /call page/);

  // A wrong token: 401 like an unknown name; an address that keeps trying waits, even with the right one.
  assert.equal((await post({ id: 'B-001' }, 'wrong-token-0123456789')).status, 401);
  assert.equal((await post({ id: 'B-001' }, PUSH_TOKEN, '/api/push/nobody')).status, 401);
  for (let i = 2; i < PUSH_FAILURES_PER_MINUTE; i++) assert.equal((await post({ id: 'B-001' }, `wrong-token-${i}-0123456789`)).status, 401);
  const wait = await post({ id: 'B-001' });
  assert.equal(wait.status, 429);
  assert.ok(Number(wait.headers.get('retry-after')) > 0);
  // The editor's port is not affected.
  const local = await fetch(`http://127.0.0.1:${k.port.editor}/api/push/waiting-room`, { method: 'POST', headers: { authorization: `Bearer ${PUSH_TOKEN}` }, body: '{"id":"B-002"}' });
  assert.equal(local.status, 200);

  // Switched off again: gone at once.
  k.rt.apply(normalize({ ...k.rt.config, networkScreens: { ...k.rt.config.networkScreens!, pushes: false } }));
  assert.equal((await at('/call/')).status, 404);
  assert.equal((await post({ id: 'C-001' })).status, 404);
});

test('browser screens with sound: a viewer that plays sound gets the test, an alert\'s and in its language; an older one gets nothing', async (t) => {
  const k = await kiosko(t, { enabled: true, host: '127.0.0.1', port: await freePort() }, undefined, { locale: 'en' });
  await k.srv.networkScreensReady();
  const v = viewer(k, undefined, undefined, false, false, true);
  await until(() => state(v).kind === 'pairing');
  const paired = await k.call('POST', '/api/browser/pair', { uid: v.client.uid, code: (state(v) as { code: string }).code });
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  const id = paired.body.screenId as string;
  await until(() => state(v).kind === 'live');
  await until(async () => (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === id)?.device.browser?.sound === true);

  // The test plays whether the screen's sound is on or not.
  const test1 = await k.call('POST', `/api/screens/${id}/test-sound`);
  assert.deepEqual(test1.body, { ok: true, result: 'ok' });
  await until(() => v.cues.length === 1);
  assert.deepEqual(v.cues[0], { chime: 'dingdong', say: 'Sound test', lang: 'en', volume: 70 });

  // Sound on, at 40 %: an alert that speaks, as it takes the screen over.
  k.rt.apply(normalize({ ...k.rt.config, screens: k.rt.config.screens.map((s) => (s.id === id ? { ...s, sound: { on: true, volume: 40 } } : s)) }));
  const posted = await k.call('POST', '/api/alerts', { id: 'door', level: 'warn', title: 'Front door open', sound: 'speak', screens: [id] });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  await until(() => v.cues.length === 2);
  assert.deepEqual(v.cues[1], { chime: 'dingdong', say: 'Front door open', lang: 'en', volume: 40 });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(v.cues.length, 2, 'once');

  // A page from before sound (it doesn't say so): nothing is sent to it, and the test says why.
  v.client.stop();
  const old = viewer(k, v.store);
  await until(() => state(old).kind === 'live');
  await until(async () => (await k.call('GET', '/api/state')).body.status.screens.find((x: any) => x.id === id)?.device.browser?.online === true);
  const test2 = await k.call('POST', `/api/screens/${id}/test-sound`);
  assert.deepEqual(test2.body, { ok: false, result: 'noViewer' });
  assert.equal((await k.call('POST', '/api/screens/nope/test-sound')).status, 404);
  // A screen with no speaker (not a browser): said so.
  const usb = k.rt.config.screens.find((s) => s.device.driver !== 'browser');
  if (usb) assert.deepEqual((await k.call('POST', `/api/screens/${usb.id}/test-sound`)).body, { ok: false, result: 'cannot' });
});
