import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { createCanvas } from '@napi-rs/canvas';
import { DEFAULT_WORKDAY, themeById, type PluginDefinition, type SourceContext, type WidgetDefinition } from '@kiosko/sdk';
import { normalize } from '../config/store.ts';
import { isInside } from '../sandbox.ts';
import { Registry } from '../registry.ts';
import { Runtime } from '../runtime.ts';
import { IDLE_SLEEP_MS, IsolatedPlugin, MEMORY_WATCH_MS, defaultProcessEntry, environmentFor, residentBytes } from './host.ts';
import { createIsolator, isolationMemoryMb, userPathsOf } from './index.ts';
import { portCaller, stubPlugin } from './stub.ts';
import { isolationSupport, kioskoCodeDirs, permissionArgs, type IsolationSupport } from './support.ts';

process.env.KIOSKO_QUIET = '1';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 15_000, what = 'timed out'): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond()) && Date.now() < end) await sleep(25);
  assert.ok(await cond(), what);
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/* ---------- what each Node can fence ---------- */

const flags = (...f: string[]) => new Set(f);
const BASE = ['--allow-fs-read', '--allow-fs-write', '--allow-child-process', '--allow-addons', '--allow-worker', '--allow-wasi'];

test('isolationSupport: the permission model per Node version, the network only where --allow-net exists', () => {
  // 22 before 22.13: only the experimental flag.
  const old = isolationSupport({ flags: flags('--experimental-permission', ...BASE), version: 'v22.12.0', platform: 'linux' });
  assert.equal(old.available, false);
  assert.match(old.reason!, /experimental/);
  // 22.18 (Kiosko's minimum) and 24: the stable model, the network open.
  for (const v of ['v22.23.5', 'v24.22.2']) {
    const s = isolationSupport({ flags: flags('--permission', '--experimental-permission', ...BASE), version: v, platform: 'linux' });
    assert.deepEqual([s.available, s.flag, s.network], [true, '--permission', false], v);
  }
  // 25 and later (26 in production): the network can be refused.
  const n26 = isolationSupport({ flags: flags('--permission', '--allow-net', ...BASE), version: 'v26.13.0', platform: 'linux' });
  assert.deepEqual([n26.available, n26.network], [true, true]);
  // A build without the model, or lacking a flag.
  assert.equal(isolationSupport({ flags: flags(), version: 'v20.0.0', platform: 'linux' }).available, false);
  assert.match(isolationSupport({ flags: flags('--permission', '--allow-fs-read'), version: 'v24.0.0', platform: 'linux' }).reason!, /--allow-fs-write/);
  // Not on Windows yet.
  assert.equal(isolationSupport({ flags: flags('--permission', '--allow-net', ...BASE), version: 'v26.13.0', platform: 'win32' }).available, false);
  // This Node, as CI and production run it.
  const here = isolationSupport();
  const major = Number(process.versions.node.split('.')[0]);
  assert.equal(here.available, process.platform !== 'win32', `Node ${process.version} isolates`);
  if (here.available) assert.equal(here.network, major >= 25);
});

test('permissionArgs: its folders to read, its data to write, programs and the network only as declared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-args-'));
  try {
    for (const d of ['plugin', 'kiosko', 'data', 'cache', 'home/.mangohud']) mkdirSync(join(dir, d), { recursive: true });
    const dirs = { plugin: join(dir, 'plugin'), kiosko: [join(dir, 'kiosko')], data: join(dir, 'data'), cache: join(dir, 'cache') };
    const n24: IsolationSupport = { available: true, node: 'v24.0.0', flag: '--permission', network: false };
    const n26: IsolationSupport = { ...n24, node: 'v26.0.0', network: true };
    const none = permissionArgs({}, dirs, n26, { home: join(dir, 'home') });
    assert.equal(none.args[0], '--permission');
    assert.ok(none.args.includes(`--allow-fs-read=${join(dir, 'plugin')}/`.replace(/\//g, process.platform === 'win32' ? '\\' : '/')) || none.args.some((a) => a.startsWith('--allow-fs-read=') && a.includes('plugin')));
    // Each folder and, when a link leads there (macOS: /var is /private/var), where it really is: Node checks both.
    const andReal = (p: string) => [...new Set([p, realpathSync(p)])];
    assert.deepEqual(none.grant.write.map((p) => p.replace(/[\\/]+$/, '')), [...andReal(join(dir, 'data')), ...andReal(join(dir, 'cache'))]);
    assert.ok(!none.args.includes('--allow-child-process'));
    assert.ok(!none.args.includes('--allow-net'));
    assert.ok(none.args.includes('--allow-addons'), 'the canvas is an addon');
    assert.equal(none.grant.network, 'fenced');
    const open = permissionArgs({ network: ['api.x.dev'], exec: ['nvidia-smi'], files: ['~/.mangohud', 'user'] }, { ...dirs, userPaths: ['/var/log/syslog'] }, n26, { home: join(dir, 'home') });
    assert.ok(open.args.includes('--allow-child-process'));
    assert.ok(open.args.includes('--allow-net'));
    assert.equal(open.grant.network, 'open');
    assert.ok(open.grant.read.some((p) => p.includes('.mangohud')), 'what it declares in files, read only');
    assert.deepEqual(open.grant.declared, [join(dir, 'home', '.mangohud'), '/var/log/syslog']);
    assert.deepEqual(none.grant.declared, []);
    assert.ok(open.grant.read.includes('/var/log/syslog') || open.grant.read.some((p) => p.endsWith('syslog')));
    assert.ok(!open.grant.write.some((p) => p.includes('.mangohud')));
    // Node 24: the network can't be refused, and it says so.
    const on24 = permissionArgs({}, dirs, n24);
    assert.ok(!on24.args.includes('--allow-net'));
    assert.equal(on24.grant.network, 'unfenced');
    assert.throws(() => permissionArgs({}, dirs, { available: false, node: 'v20', flag: null, network: false, reason: 'no' }), /no/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('environmentFor: the system\'s variables and the declared ones, never the user\'s tokens', () => {
  const env = environmentFor({ env: ['OLLAMA_HOST'] }, { HOME: '/h', PATH: '/bin', LANG: 'es_ES.UTF-8', GITHUB_TOKEN: 'ghp_x', OLLAMA_HOST: 'http://box', AWS_SECRET_ACCESS_KEY: 's', KIOSKO_HOME: '/k' });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'KIOSKO_HOME', 'LANG', 'OLLAMA_HOST', 'PATH']);
});

/* ---------- a real process ---------- */

const FIXTURE = new URL('./fixtures/probe/', import.meta.url);
const fixture = (f: string) => join(FIXTURE.pathname.replace(/^\/([A-Za-z]:)/, '$1'), f);
const support = isolationSupport();
const kiosko = kioskoCodeDirs(defaultProcessEntry());
let home = '';
const cfg = { locale: 'en', workday: DEFAULT_WORKDAY };

before(() => {
  // A made-up home: what a plugin must never read is planted here, not in the real one.
  home = mkdtempSync(join(tmpdir(), 'kiosko-iso-home-'));
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh', 'id_test'), 'not a key');
  mkdirSync(join(home, '.config', 'kiosko'), { recursive: true });
  writeFileSync(join(home, '.config', 'kiosko', 'config.json'), '{}');
});
after(() => rmSync(home, { recursive: true, force: true }));

function host(o: { entry?: string; id?: string; memoryMb?: number; env?: NodeJS.ProcessEnv; log?: (m: string) => void; idleMs?: number } = {}): IsolatedPlugin {
  const id = o.id ?? 'probe';
  return new IsolatedPlugin({
    id,
    folder: fixture(''),
    entry: fixture(o.entry ?? 'index.js'),
    dirs: { kiosko, data: join(home, 'data', id), cache: join(home, 'cache', id) },
    support,
    cfg,
    env: { ...process.env, HOME: home, USERPROFILE: home, GITHUB_TOKEN: 'ghp_not_real', PROBE_TOKEN: 'declared', ...o.env },
    home,
    backoffMs: 100,
    ...(o.memoryMb ? { memoryMb: o.memoryMb } : {}),
    ...(o.log ? { log: o.log } : {}),
    ...(o.idleMs !== undefined ? { idleMs: o.idleMs } : {}),
  });
}

const readCtx = (options: Record<string, unknown>) => ({ type: 'tries', options, intervalMs: 1000, timeoutMs: 10_000, now: Date.now() });
const skipUnless = support.available ? false : `Node ${process.version} can't isolate: ${support.reason}`;

test('an isolated plugin reads and writes its own folders, and nothing of the user\'s (a made-up HOME)', { skip: skipUnless }, async () => {
  const h = host();
  try {
    const d = await h.start();
    assert.deepEqual(d.widgets.map((w) => w.plain.id), ['tile', 'tapper']);
    // Which hooks each has, `tap` among them (touch T2).
    assert.deepEqual(d.widgets.map((w) => !!w.hooks.tap), [false, true]);
    const r = await h.call('read', readCtx({
      read: { ssh: join(home, '.ssh', 'id_test'), kioskoConfig: join(home, '.config', 'kiosko', 'config.json'), ownCode: fixture('index.js') },
      write: { home: join(home, 'planted.txt'), ownFolder: fixture('planted.txt') },
    }));
    const v = r.value as Record<string, string>;
    assert.equal(v.ownData, 'ok');
    assert.equal(v.ownCache, 'ok');
    assert.equal(v.ownCode, 'ok', 'its own folder, read only');
    assert.equal(v.ssh, 'ERR_ACCESS_DENIED');
    assert.equal(v.kioskoConfig, 'ERR_ACCESS_DENIED');
    assert.equal(v.home, 'ERR_ACCESS_DENIED');
    assert.equal(v.ownFolder, 'ERR_ACCESS_DENIED', 'its own folder is not written');
    // Its environment has no tokens of the user's.
    assert.equal(v.env, '');
    assert.notEqual(Number(v.pid), process.pid);
  } finally {
    h.close();
  }
});

test('an isolated plugin can\'t run a program it doesn\'t declare; with exec declared it can', { skip: skipUnless }, async () => {
  const fenced = host();
  const open = host({ entry: 'open.js', id: 'probe-open' });
  try {
    await Promise.all([fenced.start(), open.start()]);
    assert.equal(((await fenced.call('read', readCtx({}))).value as Record<string, string>).exec, 'ERR_ACCESS_DENIED');
    const o = (await open.call('read', readCtx({}))).value as Record<string, string>;
    assert.equal(o.exec, 'ok');
    // Its definition declares more than its (missing) manifest: started again with that.
    assert.equal(open.status().grant?.exec, true);
    assert.equal(o.env, 'PROBE_TOKEN', 'only the variable it declares');
  } finally {
    fenced.close();
    open.close();
  }
});

test('the network is refused when not declared, where Node can (25 and later)', { skip: skipUnless || (support.network ? false : `Node ${process.version} can't fence the network`) }, async () => {
  const server = createServer((_q, res) => res.end('hi'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const fenced = host();
  const open = host({ entry: 'open.js', id: 'probe-open' });
  try {
    await Promise.all([fenced.start(), open.start()]);
    assert.equal(((await fenced.call('read', readCtx({ url }))).value as Record<string, string>).net, 'ERR_ACCESS_DENIED');
    assert.equal(fenced.status().grant?.network, 'fenced');
    assert.equal(((await open.call('read', readCtx({ url }))).value as Record<string, string>).net, 'ok');
  } finally {
    fenced.close();
    open.close();
    server.close();
  }
});

test('a crash: its process is started again (with a wait), and closing leaves no process behind', { skip: skipUnless }, async () => {
  const h = host();
  try {
    await h.start();
    const first = h.status().pid!;
    await assert.rejects(h.call('fetch', { type: 'tile', options: { crash: true }, sources: {}, timeoutMs: 5000, now: Date.now() }), /stopped|exit code 3/);
    assert.equal(alive(first), false);
    await until(() => h.status().state === 'running', 15_000, 'started again');
    const second = h.status().pid!;
    assert.notEqual(second, first);
    assert.equal(h.status().restarts, 1);
    // It works again.
    const r = await h.call('fetch', { type: 'tile', options: { n: 7 }, sources: {}, timeoutMs: 5000, now: Date.now() });
    assert.equal((r.value as { n: number }).n, 7);
    h.close();
    await until(() => !alive(second), 5000, 'gone once closed');
    assert.equal(h.status().state, 'closed');
  } finally {
    h.close();
  }
});

const watchArgs = (watch: number) => ({ watch, type: 'ticks', options: {}, intervalMs: 1000, timeoutMs: 5000 });

test('a watch asked for while its process is still starting is set up once it is ready', { skip: skipUnless }, async () => {
  const h = host();
  try {
    const got: unknown[] = [];
    h.onEmit(1, (_ref, v) => got.push(v));
    // Before its process has said it is ready (as at boot): not refused, set up when it is.
    assert.equal(h.status().state, 'starting');
    const asked = h.call('watch', watchArgs(1));
    await h.start();
    assert.equal(await asked, true);
    await until(() => got.length >= 2, 5000, 'the watch asked for while starting emits');
  } finally {
    h.close();
  }
});

test('a watch asked for while its process is started again is set up then; one stopped meanwhile is not', { skip: skipUnless }, async () => {
  const h = host();
  try {
    await h.start();
    const first = h.status().pid!;
    await assert.rejects(h.call('fetch', { type: 'tile', options: { crash: true }, sources: {}, timeoutMs: 5000, now: Date.now() }), /stopped|exit code 3/);
    assert.equal(alive(first), false);
    assert.notEqual(h.status().state, 'running');
    const kept: unknown[] = [];
    const dropped: unknown[] = [];
    h.onEmit(2, (_ref, v) => kept.push(v));
    h.onEmit(3, (_ref, v) => dropped.push(v));
    assert.equal(await h.call('watch', watchArgs(2)), true);
    assert.equal(await h.call('watch', watchArgs(3)), true);
    // Stopped before its process is back: not set up again there.
    assert.equal(await h.call('unwatch', { watch: 3 }), true);
    await until(() => h.status().state === 'running', 15_000, 'started again');
    await until(() => kept.length >= 2, 5000, 'the watch asked for while restarting emits');
    await sleep(200);
    assert.deepEqual(dropped, [], 'a watch stopped while restarting stays stopped');
  } finally {
    h.close();
  }
});

test('a watch asked for once it is closed is refused, and not kept', { skip: skipUnless }, async () => {
  const h = host();
  await h.start();
  h.close();
  await assert.rejects(h.call('watch', watchArgs(4)), /closed/);
});

test('residentBytes: a process\' memory read from outside it (Linux, macOS), where isolation is offered', async () => {
  const rss = await residentBytes(process.pid);
  if (process.platform === 'linux' || process.platform === 'darwin') {
    assert.ok(rss !== null && rss > 10 * 1048576, `rss ${rss}`);
    // Close to what the process says of itself.
    assert.ok(Math.abs(rss - process.memoryUsage.rss()) < 0.5 * process.memoryUsage.rss(), `${rss} vs ${process.memoryUsage.rss()}`);
  } else assert.equal(rss, null);
  assert.equal(await residentBytes(2 ** 22 + 12345), null, 'a process that isn\'t there');
});

// The probe's hog allocates in a loop that never yields: its own memory reports never come, Kiosko measures it.
test('the memory cap: a plugin that eats memory is stopped and started again', { skip: skipUnless }, async () => {
  const logs: string[] = [];
  // Above what the process holds idle (Node and the canvas: about 140-200 MB), so only the hog goes over it.
  const h = host({ memoryMb: 512, log: (m) => logs.push(m) });
  try {
    await h.start();
    const first = h.status().pid!;
    await until(() => h.status().rss > 0, 5000, 'its first report');
    await sleep(MEMORY_WATCH_MS * 3);
    assert.deepEqual([h.status().state, h.status().pid, h.status().restarts], ['running', first, 0], `idle, under its cap: ${logs.join('; ')}`);
    await assert.rejects(h.call('fetch', { type: 'tile', options: { hog: true }, sources: {}, timeoutMs: 20_000, now: Date.now() }, { timeoutMs: 25_000 }));
    assert.equal(alive(first), false);
    // Stopped by its cap, not by the system running out of memory.
    assert.ok(logs.some((l) => /^stopped: it used \d+ MB, over its cap of 512 MB$/.test(l)), logs.join('\n'));
    await until(() => h.status().state === 'running' && h.status().pid !== first, 15_000, 'started again');
  } finally {
    h.close();
  }
});

test('isolationMemoryMb: the default and twice what it declares, at most 2 GB or a quarter of the machine', () => {
  const GB = 1024 ** 3;
  assert.equal(isolationMemoryMb(undefined, 16 * GB), 256, 'nothing declared: the default');
  assert.equal(isolationMemoryMb(0, 16 * GB), 256);
  assert.equal(isolationMemoryMb(Number.NaN, 16 * GB), 256);
  assert.equal(isolationMemoryMb(10, 16 * GB), 276);
  assert.equal(isolationMemoryMb(60, 16 * GB), 376, '256 + 2 × 60 (photos: 227 MB settled, 343 at its peaks, measured)');
  assert.equal(isolationMemoryMb(400, 16 * GB), 1056);
  assert.equal(isolationMemoryMb(5000, 16 * GB), 2048, 'never over 2 GB');
  assert.equal(isolationMemoryMb(400, 2 * GB), 512, 'nor over a quarter of a small machine');
  assert.equal(isolationMemoryMb(400, 0.5 * GB), 256, 'but always the default');
});

test('the memory cap follows what the plugin declares: its manifest before it starts, its definition once it has', { skip: skipUnless }, async () => {
  // Its real path: on macOS the temporary folder is behind a symlink (/var → /private/var), which the isolated process' permissions resolve.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kiosko-iso-cap-')));
  const reg = new Registry();
  try {
    const plugin = (id: string, manifestMb: number | null, definitionMb: number | null) => {
      const folder = join(dir, id);
      mkdirSync(folder);
      writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: `kiosko-plugin-${id}`, version: '1.0.0', type: 'module', kiosko: { plugin: './index.js', id } }));
      if (manifestMb !== null) writeFileSync(join(folder, 'kiosko-manifest.json'), JSON.stringify({ id, resources: { memoryMb: manifestMb } }));
      const resources = definitionMb === null ? '' : `resources: { memoryMb: ${definitionMb} },`;
      writeFileSync(join(folder, 'index.js'), `export default { id: '${id}', name: '${id}', version: '1.0.0', ${resources} widgets: [{ id: 'w', name: 'W', render() {} }] };`);
      return folder;
    };
    const logs: string[] = [];
    reg.isolator = createIsolator({ wants: () => true, config: () => normalize({}), support, env: { ...process.env, HOME: home }, home, dirsOf: (id) => ({ data: join(dir, 'data', id), cache: null }), log: (_, m) => logs.push(m) });
    await reg.loadOne(plugin('plain', null, null));
    await reg.loadOne(plugin('photos', 60, 60));
    await reg.loadOne(plugin('grows', 20, 300));
    const cap = (id: string) => {
      const h = reg.isolatedHost(id);
      assert.ok(h, `${id} not isolated: ${JSON.stringify([...reg.problems, ...logs])}`);
      return h.status().capMb;
    };
    assert.equal(cap('plain'), 256, 'nothing declared');
    assert.equal(cap('photos'), isolationMemoryMb(60));
    // Its manifest said 20, its definition says 300: the higher one, from now on.
    assert.equal(cap('grows'), isolationMemoryMb(300));
    assert.ok(logs.some((l) => l.includes(`memory cap ${isolationMemoryMb(60)} MB`)), logs.join('\n'));
  } finally {
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('canvas.loadImageScaled in the isolated process: shrunk in its own thread, the full size collected, worker threads still refused', { skip: skipUnless }, async () => {
  // Room for the 4000×3000 picture it paints itself to have a photo (the default cap is 256 MB).
  const h = host({ memoryMb: 512 });
  try {
    await h.start();
    const r = await h.call('fetch', { type: 'tile', options: { scaled: true }, sources: {}, timeoutMs: 15_000, now: Date.now() }, { timeoutMs: 20_000 });
    const v = r.value as { scaled: number[]; worker: string; mostMb: number };
    // Covering 300×200: a 4:3 photo comes 300×225.
    assert.deepEqual([v.scaled, v.worker], [[300, 225], 'ERR_ACCESS_DENIED']);
    // Each 48 MB full-size picture collected once shrunk: left to V8, two or three are held at once (100 MB and more).
    assert.ok(v.mostMb < 60, `the process grew by ${v.mostMb} MB`);
  } finally {
    h.close();
  }
});

test('no orphans: when Kiosko dies (SIGKILL), its plugins\' processes end too', { skip: skipUnless || (process.platform === 'win32' ? 'no SIGKILL of a parent on Windows' : false) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-parent-'));
  const script = join(dir, 'parent.mts');
  writeFileSync(script, `
import { IsolatedPlugin, defaultProcessEntry } from ${JSON.stringify(new URL('./host.ts', import.meta.url).href)};
import { isolationSupport, kioskoCodeDirs } from ${JSON.stringify(new URL('./support.ts', import.meta.url).href)};
const h = new IsolatedPlugin({ id: 'probe', folder: ${JSON.stringify(fixture(''))}, entry: ${JSON.stringify(fixture('index.js'))}, dirs: { kiosko: kioskoCodeDirs(defaultProcessEntry()), data: ${JSON.stringify(join(dir, 'data'))}, cache: null }, support: isolationSupport(), cfg: { locale: 'en', workday: { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' } } });
await h.start();
console.log('pid', h.status().pid);
setInterval(() => undefined, 1000);
`);
  const parent = spawn(process.execPath, [...process.execArgv.filter((a) => a.startsWith('--conditions')), '--conditions=source', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const pid = await new Promise<number>((resolve, reject) => {
      let out = '';
      parent.stdout!.on('data', (d: Buffer) => {
        out += d.toString();
        const m = /pid (\d+)/.exec(out);
        if (m) resolve(Number(m[1]));
      });
      parent.once('exit', () => reject(new Error(`the parent ended first: ${out}`)));
    });
    assert.equal(alive(pid), true);
    parent.kill('SIGKILL');
    await until(() => !alive(pid), 5000, 'the plugin\'s process ended with its parent');
  } finally {
    parent.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- the stand-in: round trips ---------- */

const theme = themeById('midnight');
const ctxBase = { locale: 'en', t: (x: unknown) => String(x), plural: () => '', pickLanguage: (a: readonly string[]) => a[0]!, fmt: {} as never, log: () => undefined, dataDir: '', cacheDir: '', workday: DEFAULT_WORKDAY };

async function roundTrips(def: PluginDefinition & { isolated: true }) {
  const tile = def.widgets!.find((w) => w.id === 'tile') as WidgetDefinition<any, any>;
  // fetch
  const ac = new AbortController();
  const data = await tile.fetch!({ ...ctxBase, now: Date.now(), options: { n: 12 }, canvas: {} as never, signal: ac.signal, timeoutMs: 5000, sources: {} });
  assert.deepEqual((data as { n: number }).n, 12);
  // The tile size of a `fetchSize` widget reaches its process.
  const sized = await tile.fetch!({ ...ctxBase, now: Date.now(), options: { n: 3 }, canvas: {} as never, signal: ac.signal, timeoutMs: 5000, sources: {}, size: { width: 300, height: 120, zoom: 1.5, dark: false } });
  assert.deepEqual((sized as { size?: unknown }).size, { width: 300, height: 120, zoom: 1.5, dark: false });
  // Synchronous hooks: the defaults until the process answers, then its answers.
  const st = { options: { n: 12 }, data, sources: {}, now: Date.now(), working: true, workday: DEFAULT_WORKDAY };
  tile.alerts!(st);
  await until(() => tile.alerts!(st).length === 1, 5000, 'alerts answered');
  assert.equal(tile.alerts!(st)[0]!.id, 'big');
  const zero = await tile.fetch!({ ...ctxBase, now: Date.now(), options: { n: 0 }, canvas: {} as never, signal: ac.signal, timeoutMs: 5000, sources: {} });
  const st0 = { ...st, options: { n: 0 }, data: zero };
  assert.equal(tile.visible!(st0), true, 'shown until it answers');
  await until(() => tile.visible!(st0) === false, 5000, 'visible answered');
  assert.equal(tile.empty!(st0), true);
  // paint: its pixels come back and are drawn into the tile; meanwhile it asks to be painted again soon.
  const c = createCanvas(40, 30);
  const g = c.getContext('2d');
  const rctx = { ...ctxBase, ...st, box: { x: 10, y: 5, w: 20, h: 20 }, theme, fonts: theme.fonts, kit: {} as never, canvas: {} as never, preview: false };
  assert.deepEqual(tile.redraw && typeof tile.redraw === 'function' ? tile.redraw(st) : null, { everyMs: 250 });
  tile.render(g as never, { ...rctx, options: { color: '#00ff00' } } as never);
  await until(() => {
    g.clearRect(0, 0, 40, 30);
    tile.render(g as never, { ...rctx, options: { color: '#00ff00' } } as never);
    return g.getImageData(20, 15, 1, 1).data[1] === 255;
  }, 5000, 'painted');
  assert.equal(g.getImageData(2, 2, 1, 1).data[3], 0, 'only inside its box');
  // A widget that never redraws, once painted, says so; after a switch of theme (by the time of day) it waits
  // for its picture in the new one, so a still widget gets it too.
  const green = { ...st, options: { color: '#00ff00' } };
  const redraw = (s: typeof green) => (typeof tile.redraw === 'function' ? tile.redraw(s) : tile.redraw);
  assert.equal(redraw(green), 'never');
  const paper = themeById('paper');
  tile.render(g as never, { ...rctx, ...green, theme: paper, fonts: paper.fonts } as never);
  assert.deepEqual(redraw(green), { everyMs: 250 }, 'waiting for the picture in the new theme');
  await until(() => {
    tile.render(g as never, { ...rctx, ...green, theme: paper, fonts: paper.fonts } as never);
    return redraw(green) === 'never';
  }, 5000, 'painted in the new theme');
  // An error while painting is the widget's error, as in Kiosko's process.
  let threw: unknown = null;
  await until(() => {
    try {
      tile.render(g as never, { ...rctx, options: { boom: true } } as never);
      return false;
    } catch (err) {
      threw = err;
      return true;
    }
  }, 5000, 'render error');
  assert.match(String(threw), /render broke/);
  // Touch (T2): its tap is asked of its process, in the coordinates its pictures are painted in (the box at 0,0);
  // its view and `touch` reach its painting there.
  const tapper = def.widgets!.find((w) => w.id === 'tapper') as WidgetDefinition<any, any>;
  assert.equal(typeof tapper.tap, 'function');
  assert.equal(tapper.viewMs, 5000);
  const tapCtx = (fx: number) => ({ ...ctxBase, ...st, options: {}, data: { n: 7 }, view: 'before', event: { kind: 'tap' as const, x: 10 + fx * 20, y: 9, fx, fy: 0.4, at: 0, changedMs: 1000 }, box: { x: 10, y: 5, w: 20, h: 10 }, signal: new AbortController().signal, canvas: {} as never });
  assert.deepEqual(await tapper.tap!(tapCtx(0.5)), { view: { x: 10, y: 4, w: 20, bx: 0, n: 7, prev: 'before' } });
  assert.deepEqual(await tapper.tap!(tapCtx(0.95)), { pass: true });
  const paintTapper = async (extra: Record<string, unknown>, rgb: [number, number, number]) => {
    const tc = createCanvas(40, 30);
    const tg = tc.getContext('2d');
    await until(() => {
      tg.clearRect(0, 0, 40, 30);
      tapper.render(tg as never, { ...rctx, options: {}, ...extra } as never);
      return [...tg.getImageData(20, 15, 1, 1).data].slice(0, 3).join() === rgb.join();
    }, 5000, `painted ${JSON.stringify(extra)}`);
  };
  await paintTapper({}, [0, 0, 255]);
  await paintTapper({ view: { x: 1 } }, [255, 0, 0]);
  await paintTapper({ touch: true }, [0, 255, 0]);
  // demo, kept from when it started
  assert.deepEqual(tile.demo!({ options: {}, now: 0, locale: 'en' }).data, { n: 5 });
  // a source: read, its alerts and choices, and a watch
  const src = def.sources!.find((s) => s.id === 'tries')!;
  const read = (await src.read!({ ...ctxBase, now: Date.now(), options: {}, signal: ac.signal, intervalMs: 1000, timeoutMs: 5000 } as SourceContext<any>)) as Record<string, string>;
  assert.equal(read.exec, 'ERR_ACCESS_DENIED');
  src.choices!.keys!(read, { locale: 'en', t: String });
  await until(() => src.choices!.keys!(read, { locale: 'en', t: String }).some((c) => c.value === 'exec'), 5000, 'choices answered');
  return { def };
}

test('the stand-in: fetch, a source, alerts, choices, painting and an interlude, through the process', { skip: skipUnless }, async () => {
  const h = host();
  try {
    const def = stubPlugin(await h.start(), h);
    await roundTrips(def);
    // A watch: its data comes as it is emitted, and stops when asked.
    const ticks = def.sources!.find((s) => s.id === 'ticks')!;
    const got: unknown[] = [];
    const stop = ticks.watch!({ ...ctxBase, now: Date.now(), options: {}, signal: new AbortController().signal, intervalMs: 1000, timeoutMs: 5000 } as SourceContext<any>, (d) => got.push(d));
    await until(() => got.length >= 2, 5000, 'watched');
    stop();
    // An interlude: prepared there, each frame painted there.
    const flash = def.interludes![0]!;
    const player = (await flash.prepare({ ...ctxBase, now: Date.now(), options: {}, width: 8, height: 4, seed: 1, theme, canvas: {} as never, sources: {} } as never))!;
    assert.equal(player.frames, 3);
    const c = createCanvas(8, 4);
    await player.draw(c.getContext('2d') as never, 2);
    assert.deepEqual([...c.getContext('2d').getImageData(1, 1, 1, 1).data], [0, 0, 255, 255]);
  } finally {
    h.close();
  }
});

test('the stand-in in a screen\'s thread: the same, over a port the main thread relays', { skip: skipUnless }, async () => {
  const h = host();
  const { port1, port2 } = new MessageChannel();
  try {
    const d = await h.start();
    h.connect(port1);
    await roundTrips(stubPlugin(d, portCaller(port2)));
  } finally {
    port2.close();
    h.close();
  }
});

/* ---------- in Kiosko ---------- */

test('Registry with an isolator: third-party plugins load isolated, a screen in its own thread paints them', { skip: skipUnless }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-rt-'));
  let rt: Runtime | null = null;
  const reg = new Registry();
  try {
    const conf = normalize({
      threads: 'always',
      screens: [{ id: 'a', name: 'a', width: 32, height: 16, maxFps: 20, pixelShift: { enabled: false }, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 'probe/tile', options: { color: '#0000ff' } }] }] }] }],
    });
    reg.isolator = createIsolator({ wants: (id) => id === 'probe', config: () => rt?.config ?? conf, support, env: { ...process.env, HOME: home }, home, dirsOf: (id) => ({ data: join(dir, 'data', id), cache: null }) });
    await reg.loadOne(fixture(''));
    assert.ok(reg.widget('probe/tile'), 'its stand-in is registered');
    const cat = reg.catalog('en').find((p) => p.id === 'probe')!;
    assert.equal((cat as { isolation?: { state: string } }).isolation?.state, 'running');
    assert.deepEqual(reg.threadPlugins().find((p) => p.id === 'probe')!.module, null);
    rt = new Runtime(reg, conf);
    rt.start();
    const { loadImage } = await import('@napi-rs/canvas');
    await until(async () => {
      const f = rt!.lastFrame('a');
      if (!f) return false;
      const img = await loadImage(await f.image());
      const c = createCanvas(img.width, img.height);
      c.getContext('2d').drawImage(img, 0, 0);
      const [r, g, b] = c.getContext('2d').getImageData(16, 8, 1, 1).data;
      // Red: the probe's colour when it has no options (it declares none, so the instance's are dropped).
      return r! > 200 && g! < 40 && b! < 40;
    }, 20_000, 'the threaded screen shows the isolated widget\'s picture');
    assert.equal(rt.status().screens[0]!.thread.on, true);
    // Unloading it ends its process.
    const pid = reg.isolatedHost('probe')!.status().pid!;
    reg.remove('probe');
    await until(() => !alive(pid), 5000, 'its process ended');
  } finally {
    rt?.stop();
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('userPathsOf: the paths in its options marked as paths, which its process may read', () => {
  const d = {
    widgets: [{ plain: { id: 'tail', options: { kind: 'object', props: { file: { kind: 'string', risk: 'path' }, title: { kind: 'string' } } } }, hooks: {} as never }],
    sources: [{ plain: { id: 'logs', options: { kind: 'object', props: { paths: { kind: 'list', item: { kind: 'string' }, risk: 'path' } } } }, hooks: {} as never, choices: [] }],
  };
  const conf = normalize({
    sources: { 'x/logs': { paths: ['/var/log/a.log', '/var/log/b.log'] } },
    screens: [{ id: 's', name: 's', width: 10, height: 10, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, widgets: [{ id: 'w', type: 'x/tail', options: { file: '~/notes.txt', title: '/etc/passwd' } }] }] }] }],
  });
  assert.deepEqual(userPathsOf(conf, 'x', d as never), ['/var/log/a.log', '/var/log/b.log', '~/notes.txt']);
});

/* ---------- what 65–68 bring, isolated ---------- */

const PLATFORM = new URL('./fixtures/platform/', import.meta.url);
const SCREENS = new URL('./fixtures/screens/', import.meta.url);
const at = (u: URL, f = '') => join(u.pathname.replace(/^\/([A-Za-z]:)/, '$1'), f);

function platformHost(o: { idleMs?: number } = {}): IsolatedPlugin {
  return new IsolatedPlugin({
    ...o,
    id: 'plat',
    folder: at(PLATFORM),
    entry: at(PLATFORM, 'index.js'),
    dirs: { kiosko, data: join(home, 'data', 'plat'), cache: join(home, 'cache', 'plat') },
    support,
    cfg,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    home,
    backoffMs: 100,
  });
}

test('isolated sources that read sources (66): ctx.sources reaches read, and a watch reads it live', { skip: skipUnless }, async () => {
  const h = platformHost();
  try {
    const def = stubPlugin(await h.start(), h);
    const ac = new AbortController();
    const derived = def.sources!.find((s) => s.id === 'derived')!;
    assert.deepEqual(derived.sources, ['plat/base'], 'what it reads, for the hub to keep alive');
    const r = (await derived.read!({ ...ctxBase, now: Date.now(), options: {}, signal: ac.signal, intervalMs: 1000, timeoutMs: 5000, sources: { 'plat/base': { v: 7 } } } as SourceContext<any>)) as { fromBase: number; keys: string[] };
    assert.deepEqual(r, { fromBase: 7, keys: ['plat/base'] });
    // Data the process returned goes back by reference, and still arrives.
    const base = def.sources!.find((s) => s.id === 'base')!;
    const b = await base.read!({ ...ctxBase, now: Date.now(), options: { v: 9 }, signal: ac.signal, intervalMs: 1000, timeoutMs: 5000 } as SourceContext<any>);
    assert.equal(((await derived.read!({ ...ctxBase, now: Date.now(), options: {}, signal: ac.signal, intervalMs: 1000, timeoutMs: 5000, sources: { 'plat/base': b } } as SourceContext<any>)) as { fromBase: number }).fromBase, 9);
    // A watch: ctx.sources is live (a getter, as the hub gives it); what changes reaches the process.
    let now: unknown = { v: 1 };
    const live = {} as Record<string, unknown>;
    Object.defineProperty(live, 'plat/base', { enumerable: true, get: () => now });
    const got: { fromBase: number | null }[] = [];
    const stop = def.sources!.find((s) => s.id === 'live')!.watch!({ ...ctxBase, now: Date.now(), options: {}, signal: ac.signal, intervalMs: 1000, timeoutMs: 5000, sources: live } as SourceContext<any>, (d) => got.push(d as never));
    await until(() => got.some((g) => g.fromBase === 1), 5000, 'the first data it reads');
    now = { v: 2 };
    await until(() => got.at(-1)?.fromBase === 2, 5000, 'new data of the source it reads');
    // Its process started again: the watch is set up again with what it reads now, not what it read first.
    const before = h.status().pid;
    h.setUserPaths([home]);
    await until(() => h.status().state === 'running' && h.status().pid !== before, 15_000, 'started again');
    got.length = 0;
    await until(() => got.length >= 2, 5000, 'the watch, set up again');
    assert.ok(got.every((g) => g.fromBase === 2), JSON.stringify(got));
    stop();
  } finally {
    h.close();
  }
});

test('isolated jobs (67): they run in its process, with its folders, the timeout and the abort', { skip: skipUnless }, async () => {
  const h = platformHost();
  try {
    const def = stubPlugin(await h.start(), h);
    const jobs = new Map(def.jobs!.map((j) => [j.id, j]));
    assert.deepEqual([...jobs.keys()], ['write', 'slow', 'stubborn']);
    assert.equal(jobs.get('write')!.everyMs, 3_600_000, 'its schedule, as declared');
    const ctx = (signal: AbortSignal, timeoutMs: number) => ({ ...ctxBase, now: Date.now(), signal, timeoutMs, lastSuccessAt: 42 });
    const out = (await jobs.get('write')!.run(ctx(new AbortController().signal, 5000))) as Record<string, string>;
    assert.equal(out.en, 'run 1');
    assert.notEqual(Number(out.pid), process.pid, 'in its own process');
    assert.deepEqual([out.last, out.timeoutMs, out.aborted], ['42', '5000', 'false']);
    assert.equal(readFileSync(join(home, 'data', 'plat', 'runs.txt'), 'utf8'), '1', 'in its own dataDir');
    // The abort Kiosko gives the run reaches the job's signal there.
    const ac = new AbortController();
    const slow = jobs.get('slow')!.run(ctx(ac.signal, 1000));
    setTimeout(() => ac.abort(), 200);
    await assert.rejects(Promise.resolve(slow), /stopped by its signal/);
    assert.equal(readFileSync(join(home, 'data', 'plat', 'aborted.txt'), 'utf8'), 'yes');
    // A run that is still going there: the next one is refused, never run beside it.
    const first = jobs.get('stubborn')!.run(ctx(new AbortController().signal, 5000));
    await sleep(100);
    await assert.rejects(Promise.resolve(jobs.get('stubborn')!.run(ctx(new AbortController().signal, 5000))), /has not ended yet/);
    assert.equal(await first, 'done');
  } finally {
    h.close();
  }
});

test('isolated jobs through Kiosko\'s JobHost: turned on, run there; timed out as any other', { skip: skipUnless }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-jobs-'));
  const reg = new Registry();
  try {
    const conf = normalize({ plugins: { disabled: [], jobs: { 'plat/write': true, 'plat/slow': true } } });
    reg.isolator = createIsolator({ wants: () => true, config: () => conf, support, env: { ...process.env, HOME: home }, home, dirsOf: (id) => ({ data: join(dir, 'data', id), cache: null }) });
    await reg.loadOne(at(PLATFORM));
    assert.ok(reg.isolatedHost('plat'), 'isolated');
    const { JobHost } = await import('../jobs.ts');
    const jobs = new JobHost(reg, () => undefined);
    const t0 = Date.now();
    jobs.retain(conf, t0 - 60_000);
    jobs.tick(conf, t0 + 3_600_000);
    await until(() => jobs.status(conf).every((j) => j.lastRun !== null || j.type === 'plat/stubborn'), 10_000, 'both ran');
    const st = new Map(jobs.status(conf).map((j) => [j.type, j]));
    assert.equal(st.get('plat/write')!.lastRun!.ok, true);
    assert.equal((st.get('plat/write')!.lastRun!.summary as Record<string, string>).en, 'run 1');
    assert.equal(st.get('plat/slow')!.lastRun!.timedOut, true, 'its timeoutMs (1 s), as in Kiosko\'s process');
    assert.equal(st.get('plat/stubborn')!.enabled, false, 'off until turned on');
    assert.equal(st.get('plat/write')!.problem, null, 'it has a run(): its process\'s');
    await until(() => existsSync(join(dir, 'data', 'plat', 'aborted.txt')), 5000, 'the timeout aborted the run there');
    jobs.stop();
  } finally {
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a plugin that brings screens (68) runs in Kiosko\'s process, and the Plugins page says why', { skip: skipUnless }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-screens-'));
  const reg = new Registry();
  try {
    const conf = normalize({});
    const started: string[] = [];
    const iso = createIsolator({ wants: () => true, config: () => conf, support, env: { ...process.env, HOME: home }, home, dirsOf: (id) => ({ data: join(dir, 'data', id), cache: null }), log: (id, m) => started.push(`${id}: ${m}`) });
    reg.isolator = iso;
    // No manifest: its definition says so, read in a process that is then stopped.
    await reg.loadOne(at(SCREENS));
    assert.equal(reg.isolatedHost('screens'), undefined);
    assert.ok(reg.device('screens/dot'), 'its screen, from its own code here');
    assert.equal(typeof reg.device('screens/dot')!.open, 'function');
    const cat = reg.catalog('en').find((p) => p.id === 'screens') as { isolationNote?: string; isolation?: unknown };
    assert.equal(cat.isolationNote, 'devices');
    assert.equal(cat.isolation, undefined);
    assert.ok(started.some((l) => /brings screens/.test(l)));
    // With a manifest that declares screens: no process at all.
    const copy = join(dir, 'screens2');
    mkdirSync(copy);
    writeFileSync(join(copy, 'package.json'), JSON.stringify({ name: 'kiosko-plugin-screens2', version: '1.0.0', type: 'module', kiosko: { plugin: './index.js', id: 'screens2' } }));
    writeFileSync(join(copy, 'index.js'), `export default { id: 'screens2', name: 'S2', version: '1.0.0', permissions: { screens: ['dot'] }, devices: [{ id: 'dot', name: 'Dot', capabilities: { formats: ['rgba'] }, open: () => ({ send() {} }) }] };`);
    writeFileSync(join(copy, 'kiosko-manifest.json'), JSON.stringify({ manifest: 1, id: 'screens2', permissions: { screens: ['dot'] } }));
    const r = await iso.load({ id: 'screens2', folder: copy, entry: join(copy, 'index.js'), pkg: JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8')) });
    assert.deepEqual(r, { inProcess: 'devices' });
  } finally {
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('requires (65) is checked before isolation starts a process', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-req-'));
  const reg = new Registry();
  try {
    const asked: string[] = [];
    reg.isolator = { load: async ({ id }) => (asked.push(id), null) };
    const plugin = (name: string, kiosko: Record<string, unknown>, manifest?: Record<string, unknown>) => {
      const d = join(dir, name);
      mkdirSync(d);
      writeFileSync(join(d, 'package.json'), JSON.stringify({ name: `kiosko-plugin-${name}`, version: '1.0.0', type: 'module', kiosko: { plugin: './index.js', id: name, ...kiosko } }));
      writeFileSync(join(d, 'index.js'), `export default { id: ${JSON.stringify(name)}, name: 'x', version: '1.0.0' };`);
      if (manifest) writeFileSync(join(d, 'kiosko-manifest.json'), JSON.stringify(manifest));
      return d;
    };
    await reg.loadOne(plugin('future', { requires: ['teleport'] }));
    await reg.loadOne(plugin('future2', {}, { manifest: 1, id: 'future2', capabilities: ['teleport'] }));
    await reg.loadOne(plugin('today', { requires: ['jobs', 'devices', 'source-deps'] }));
    assert.deepEqual(asked, ['today'], 'no process for a plugin this Kiosko refuses');
    assert.deepEqual(reg.refused.map((r) => [r.id, r.code]), [['future', 'capabilities'], ['future2', 'capabilities']]);
    assert.ok(reg.plugin('today'));
  } finally {
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isolated in a sandbox: what it may read besides its own is the sandbox\'s', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-sb-'));
  const was = { KIOSKO_SANDBOX: process.env.KIOSKO_SANDBOX, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  try {
    for (const d of ['plugin', 'kiosko', 'data', 'sb/home']) mkdirSync(join(dir, d), { recursive: true });
    const n26: IsolationSupport = { available: true, node: 'v26.0.0', flag: '--permission', network: true };
    const dirs = { plugin: join(dir, 'plugin'), kiosko: [join(dir, 'kiosko')], data: join(dir, 'data'), cache: null, userPaths: ['/var/log/syslog', '~/notes.txt'] };
    process.env.KIOSKO_SANDBOX = join(dir, 'sb');
    // What a sandbox sets (sandbox.ts `sandboxEnv`): HOME, and USERPROFILE, where Windows looks for home.
    process.env.HOME = join(dir, 'sb', 'home');
    process.env.USERPROFILE = join(dir, 'sb', 'home');
    const g = permissionArgs({ files: ['~/.mangohud', '/etc/hosts', 'user'] }, dirs, n26).grant;
    assert.deepEqual(g.declared, [join(dir, 'sb', 'home', '.mangohud'), join(dir, 'sb', 'outside', 'etc', 'hosts'), join(dir, 'sb', 'outside', 'var', 'log', 'syslog'), join(dir, 'sb', 'home', 'notes.txt')]);
    // Everything it may read is in the test's folder (its own, the code given as Kiosko's, and the sandbox's), as it is or where it really is.
    const roots = [dir, realpathSync(dir)];
    const outside = g.read.filter((p) => !roots.some((r) => isInside(p, r)));
    assert.deepEqual(outside, [], 'nothing of the real machine besides its code');
  } finally {
    for (const [k, v] of Object.entries(was)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an isolated widget on a pull screen (68 and 69): the screen gets its picture, not the empty tile before it', { skip: skipUnless }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-pull-'));
  let rt: Runtime | null = null;
  const reg = new Registry();
  try {
    const conf = normalize({
      screens: [{ id: 'e', name: 'e', width: 32, height: 16, maxFps: 20, pixelShift: { enabled: false }, device: { driver: 'pulls/p' }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 'probe/tile', options: {} }] }] }] }],
    });
    type F = { data: Uint8Array; width: number; seq: number };
    let ctx: { paintNow(): Promise<F | null>; latest(): F | null } | null = null;
    reg.add({ id: 'pulls', name: 'Pulls', version: '1.0.0', requires: ['devices'], permissions: { screens: ['p'] }, devices: [{ id: 'p', name: 'P', capabilities: { formats: ['rgba'], mode: 'pull', leadMs: 3000 }, open: (c: never) => ((ctx = c), {}) }] } as unknown as PluginDefinition);
    reg.isolator = createIsolator({ wants: (id) => id === 'probe', config: () => rt?.config ?? conf, support, env: { ...process.env, HOME: home }, home, dirsOf: (id) => ({ data: join(dir, 'data', id), cache: null }) });
    await reg.loadOne(fixture(''));
    assert.ok(reg.isolatedHost('probe'));
    rt = new Runtime(reg, conf);
    rt.start();
    // The screen wakes and asks: what it is given is the probe's red, painted in its process, although the
    // first paint of the tile had no picture of it yet (the tile was painted again until it came).
    await until(() => ctx !== null, 10_000, 'opened');
    const red = (f: F | null) => {
      if (!f) return false;
      const i = (8 * f.width + 16) * 4;
      return f.data[i]! > 200 && f.data[i + 1]! < 40;
    };
    const f = await ctx!.paintNow();
    assert.ok(red(f), `the pull screen got the isolated widget's picture (frame ${f?.seq})`);
    assert.equal(ctx!.latest(), f);
  } finally {
    rt?.stop();
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- asleep while nothing uses it ---------- */

const fetchArgs = (n: number) => ({ type: 'tile', options: { n }, sources: {}, timeoutMs: 5000, now: Date.now() });
const IDLE = 400;

test('a process nobody uses sleeps after its idle time; a request wakes it and is answered, and it sleeps again', { skip: skipUnless }, async () => {
  const logs: string[] = [];
  const h = host({ idleMs: IDLE, log: (m) => logs.push(m) });
  try {
    await h.start();
    const first = h.status().pid!;
    // Used more often than its idle time: it stays up, the same process.
    for (let i = 0; i < 8; i++) {
      assert.equal(((await h.call('fetch', fetchArgs(i))).value as { n: number }).n, i);
      await sleep(IDLE / 4);
    }
    assert.equal(h.status().state, 'running');
    assert.equal(h.status().pid, first, 'never put to sleep while used');
    await until(() => h.status().state === 'asleep', 5000, 'asleep once unused');
    assert.equal(h.status().pid, null);
    assert.equal(h.status().rss, 0);
    await until(() => !alive(first), 5000, 'its process gone');
    // Not a crash: not started again by itself, nothing counted.
    await sleep(500);
    assert.equal(h.status().state, 'asleep');
    assert.deepEqual([h.status().restarts, h.status().lastError], [0, null]);
    // A request wakes it and gets its answer.
    assert.equal(((await h.call('fetch', fetchArgs(7))).value as { n: number }).n, 7);
    assert.equal(h.status().state, 'running');
    assert.notEqual(h.status().pid, first);
    assert.equal(h.status().restarts, 0, 'woken, not started again after a crash');
    assert.equal(logs.filter((l) => l.startsWith('woken')).length, 1);
    await until(() => h.status().state === 'asleep', 5000, 'asleep again');
    // Several requests at once while asleep: one process for them all.
    const rs = await Promise.all([1, 2, 3].map((n) => h.call('fetch', fetchArgs(n))));
    assert.deepEqual(rs.map((r) => (r.value as { n: number }).n), [1, 2, 3]);
    assert.equal(logs.filter((l) => l.startsWith('woken')).length, 2);
    // A crash after it woke is still a crash: started again, counted.
    const woke = h.status().pid!;
    await assert.rejects(h.call('fetch', { ...fetchArgs(0), options: { crash: true } }), /stopped|exit code 3/);
    await until(() => h.status().state === 'running' && h.status().pid !== woke, 15_000, 'started again');
    assert.equal(h.status().restarts, 1);
  } finally {
    h.close();
  }
});

test('a watch keeps its process awake; once let go, it sleeps; a watch asked for while asleep wakes it', { skip: skipUnless }, async () => {
  const h = host({ idleMs: IDLE });
  try {
    await h.start();
    const pid = h.status().pid!;
    const got: unknown[] = [];
    h.onEmit(11, (_ref, v) => got.push(v));
    assert.equal(await h.call('watch', watchArgs(11)), true);
    await sleep(IDLE * 3);
    assert.equal(h.status().state, 'running', 'a watch is use');
    assert.equal(h.status().pid, pid);
    assert.ok(got.length >= 5, `it kept emitting (${got.length})`);
    assert.equal(await h.call('unwatch', { watch: 11 }), true);
    await until(() => h.status().state === 'asleep', 5000, 'asleep once the watch went');
    // Asked for while asleep (a source that starts now): set up once it is awake, and it emits.
    const more: unknown[] = [];
    h.onEmit(12, (_ref, v) => more.push(v));
    assert.equal(await h.call('watch', watchArgs(12)), true);
    await until(() => more.length >= 2, 10_000, 'the watch asked for while asleep emits');
    assert.equal(h.status().state, 'running');
  } finally {
    h.close();
  }
});

test('asleep: what Kiosko tells it (language, paths) doesn\'t wake it, it starts with it; closing while it wakes refuses the request', { skip: skipUnless }, async () => {
  const h = host({ idleMs: IDLE });
  try {
    await h.start();
    await until(() => h.status().state === 'asleep', 5000, 'asleep');
    h.setConfig({ ...cfg, locale: 'es' });
    h.setUserPaths([join(home, 'data')]);
    await sleep(300);
    assert.equal(h.status().state, 'asleep', 'not woken by a new config');
    assert.equal(h.status().pid, null);
    const asked = h.call('fetch', fetchArgs(1));
    h.close();
    await assert.rejects(asked, /unloaded/);
    assert.equal(h.status().state, 'closed');
  } finally {
    h.close();
  }
});

test('asleep: a screen\'s thread\'s request over its port wakes it; a stand-in\'s hooks wake it only when asked', { skip: skipUnless }, async () => {
  const h = host({ idleMs: IDLE });
  const { port1, port2 } = new MessageChannel();
  try {
    const d = await h.start();
    h.connect(port1);
    const def = stubPlugin(d, h);
    await until(() => h.status().state === 'asleep', 5000, 'asleep');
    // Over the port, as a screen's thread asks.
    const r = await portCaller(port2).call('fetch', fetchArgs(4));
    assert.equal((r.value as { n: number }).n, 4);
    await until(() => h.status().state === 'asleep', 5000, 'asleep again');
    // A stand-in nobody asks keeps it asleep; asked (a widget on a panel), it wakes it and answers.
    await sleep(300);
    assert.equal(h.status().state, 'asleep');
    const tile = def.widgets!.find((w) => w.id === 'tile')!;
    const st = { options: {}, data: { n: 11 }, sources: {}, now: Date.now(), working: true, workday: DEFAULT_WORKDAY };
    await until(() => (tile.alerts!(st as never) as { id: string }[]).some((a) => a.id === 'big'), 10_000, 'its alerts, from its process');
    assert.equal(h.status().state, 'running');
  } finally {
    port2.close();
    h.close();
  }
});

test('asleep: a background job wakes its process when it runs, which sleeps again after', { skip: skipUnless }, async () => {
  const h = platformHost({ idleMs: IDLE });
  try {
    const def = stubPlugin(await h.start(), h);
    await until(() => h.status().state === 'asleep', 5000, 'asleep');
    const write = def.jobs!.find((j) => j.id === 'write')!;
    const out = (await write.run({ ...ctxBase, now: Date.now(), signal: new AbortController().signal, timeoutMs: 5000 } as never)) as Record<string, string>;
    assert.match(out.en!, /^run \d+$/);
    assert.equal(h.status().state, 'running');
    await until(() => h.status().state === 'asleep', 5000, 'asleep after the job');
  } finally {
    h.close();
  }
});

test('in Kiosko: a plugin whose widgets no panel can show sleeps, and the Plugins page says so; pinning their page wakes it to paint them', { skip: skipUnless }, async () => {
  assert.equal(IDLE_SLEEP_MS, 2 * 60_000, 'two minutes unless told otherwise');
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-iso-idle-'));
  let rt: Runtime | null = null;
  const reg = new Registry();
  try {
    const grid = { cols: 1, rows: 1, gap: 0, padding: 0 };
    const conf = normalize({
      threads: 'never',
      screens: [{
        id: 'a', name: 'a', width: 32, height: 16, maxFps: 20, pixelShift: { enabled: false }, device: { driver: 'virtual' }, pinnedPage: 'empty',
        pages: [
          { id: 'empty', name: 'empty', grid, tiles: [] },
          { id: 'probe', name: 'probe', grid, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 'probe/tapper', options: {} }] }] },
        ],
      }],
    });
    reg.isolator = createIsolator({ wants: (id) => id === 'probe', config: () => rt?.config ?? conf, support, env: { ...process.env, HOME: home }, home, dirsOf: (id) => ({ data: join(dir, 'data', id), cache: null }), idleMs: IDLE });
    await reg.loadOne(fixture(''));
    rt = new Runtime(reg, conf);
    rt.start();
    const iso = () => reg.isolatedHost('probe')!.status();
    await until(() => iso().state === 'asleep', 5000, 'nothing a panel shows uses it: asleep');
    assert.equal((reg.catalog('en').find((p) => p.id === 'probe') as { isolation?: { state: string } }).isolation?.state, 'asleep');
    rt.pin('a', 'probe');
    const { loadImage } = await import('@napi-rs/canvas');
    await until(async () => {
      const f = rt!.lastFrame('a');
      if (!f || f.pageId !== 'probe') return false;
      const img = await loadImage(await f.image());
      const c = createCanvas(img.width, img.height);
      c.getContext('2d').drawImage(img, 0, 0);
      const [r, g, b] = c.getContext('2d').getImageData(16, 8, 1, 1).data;
      return r! < 40 && g! < 40 && b! > 200;
    }, 20_000, 'woken, it painted the widget (blue)');
    assert.equal(iso().restarts, 0);
  } finally {
    rt?.stop();
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
