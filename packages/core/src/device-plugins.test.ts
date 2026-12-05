import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { defineDevice, definePlugin, defineWidget, inkTheme, t, type DeviceCapabilities, type DeviceContext, type DeviceDefinition, type DeviceFrame, type PluginDefinition } from '@kiosko/sdk';
import { validateConfig } from './config/check.ts';
import { normalize } from './config/store.ts';
import type { Screen } from './config/model.ts';
import { DefinedDevice, outputFor } from './device-plugins.ts';
import { FileDevice, builtinDefinition, openPluginDevice, sandboxBlocks } from './devices.ts';
import { unwrapFrame, wrapFrame } from './frame-adapt.ts';
import { lintPlugin } from './plugin-lint.ts';
import { pluginManifest } from './plugin-meta.ts';
import type { Clock } from './presence.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import { ScreenRunner } from './screen-runner.ts';

process.env.KIOSKO_QUIET = '1';

/** A clock the test moves by hand. */
class FakeClock implements Clock {
  t = 1_000_000;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private ids = 0;
  now(): number {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.ids;
    this.timers.push({ at: this.t + ms, fn, id });
    return id;
  }
  clearTimeout(h: unknown): void {
    this.timers = this.timers.filter((x) => x.id !== h);
  }
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const next = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers = this.timers.filter((x) => x !== next);
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }
}

const tick = () => new Promise((r) => setImmediate(r));
const SCREEN = { id: 's', name: 'S', width: 8, height: 2, rotate: 0 };

/** A device that records what it is given, with the capabilities the test asks for. */
function recorder(caps: DeviceCapabilities, o: { failOpen?: boolean; asyncOpen?: boolean } = {}) {
  const got: DeviceFrame[] = [];
  const events: string[] = [];
  let ctx!: DeviceContext<{ label: string }>;
  const def = defineDevice({
    id: 'rec',
    name: 'Recorder',
    options: t.object({ label: t.string({ default: 'x' }) }),
    capabilities: caps,
    open(c) {
      ctx = c;
      events.push(`open ${c.options.label}`);
      if (o.failOpen) throw new Error('no such board');
      const handle = {
        send: (f: DeviceFrame) => void got.push(f),
        close: () => void events.push('close'),
        setRotation: (r: number) => void events.push(`rotate ${r}`),
        pausedChanged: (p: boolean) => void events.push(`paused ${p}`),
      };
      return o.asyncOpen ? new Promise((r) => setTimeout(() => r(handle), 5)) : handle;
    },
  });
  return { def, got, events, ctx: () => ctx };
}

const raw = (n: number) => wrapFrame({ format: 'gray8', width: 8, height: 2, stride: 8, data: Buffer.alloc(16, n) });

test('the device API: open with validated options, frames with their metadata, close', async () => {
  const r = recorder({ formats: ['gray8'], color: { kind: 'gray', levels: 4 } });
  const d = new DefinedDevice({ driver: 'p/rec', def: r.def, cfg: { driver: 'p/rec', label: true } as never, screen: { ...SCREEN }, log: () => undefined });
  // A wrong option type falls back to its default.
  assert.deepEqual(r.events, ['open x']);
  assert.equal(d.status.ok, true);
  assert.match(d.status.message, /Recorder: ready/);
  await d.send(raw(1));
  assert.equal(r.got.length, 1);
  const f = r.got[0]!;
  assert.deepEqual({ format: f.format, width: f.width, height: f.height, stride: f.stride, seq: f.seq, color: f.color }, { format: 'gray8', width: 8, height: 2, stride: 8, seq: 1, color: { kind: 'gray', levels: 4 } });
  assert.equal(f.data.length, 16);
  assert.equal(r.ctx().latest(), f);
  // The same frame again: not sent.
  await d.send(raw(1));
  assert.equal(r.got.length, 1);
  await d.send(raw(2));
  assert.equal(r.got.length, 2);
  assert.equal(r.got[1]!.seq, 2);
  assert.equal(d.status.framesSent, 2);
  // The plugin's words on the card, in the user's language when it gives several.
  r.ctx().setStatus({ ok: false, message: { en: 'battery low', es: 'batería baja' } });
  assert.deepEqual([d.status.ok, d.status.message], [false, 'battery low']);
  const signal = r.ctx().signal;
  d.close();
  assert.ok(signal.aborted);
  assert.deepEqual(r.events, ['open x', 'close']);
  await d.send(raw(3));
  assert.equal(r.got.length, 2, 'nothing after close');
});

test('the device API: an async open is waited for; a failing one says why on the card', async () => {
  const a = recorder({ formats: ['gray8'] }, { asyncOpen: true });
  const d = new DefinedDevice({ driver: 'p/rec', def: a.def, cfg: { driver: 'p/rec' } as never, screen: { ...SCREEN }, log: () => undefined });
  await d.send(raw(1));
  assert.equal(a.got.length, 1);
  d.close();
  const logs: string[] = [];
  const b = recorder({ formats: ['gray8'] }, { failOpen: true });
  const e = new DefinedDevice({ driver: 'p/rec', def: b.def, cfg: { driver: 'p/rec' } as never, screen: { ...SCREEN }, log: (m) => logs.push(m) });
  assert.equal(e.status.ok, false);
  assert.match(e.status.message, /no such board/);
  assert.equal(e.status.code, 'error');
  assert.ok(logs.some((m) => /cannot open/.test(m)));
  await e.send(raw(1)); // never throws
});

test('the device API: presence, rotation and pausing reach the plugin', () => {
  const r = recorder({ formats: ['png'], presence: true, rotates: true });
  const d = new DefinedDevice({ driver: 'p/rec', def: r.def, cfg: { driver: 'p/rec' } as never, screen: { ...SCREEN, rotate: 90 }, log: () => undefined });
  const presence = () => d.presence;
  assert.equal(presence(), undefined, 'not said yet: painted as always');
  r.ctx().setPresence('absent', 'asleep for good');
  assert.deepEqual(presence(), { state: 'absent', why: 'asleep for good' });
  r.ctx().setPresence('present');
  assert.equal(presence()?.state, 'present');
  d.setRotation(180);
  d.pausedChanged(true);
  assert.deepEqual(r.events, ['open x', 'rotate 90', 'rotate 180', 'paused true']);
});

test('maxFps: frames that come too soon wait, and the newest one wins', async () => {
  const clock = new FakeClock();
  const r = recorder({ formats: ['gray8'], maxFps: 0.5 });
  const d = new DefinedDevice({ driver: 'p/rec', def: r.def, cfg: { driver: 'p/rec' } as never, screen: { ...SCREEN }, log: () => undefined, clock });
  await d.send(raw(1));
  clock.advance(500);
  await d.send(raw(2));
  clock.advance(500);
  await d.send(raw(3));
  assert.deepEqual(r.got.map((f) => f.data[0]), [1], 'one every 2 s');
  clock.advance(999);
  await tick();
  assert.deepEqual(r.got.map((f) => f.data[0]), [1]);
  clock.advance(1);
  await tick();
  assert.deepEqual(r.got.map((f) => f.data[0]), [1, 3], 'the last one, 2 s after the first; 2 never went');
  await d.send(raw(4));
  assert.equal(r.got.length, 2);
  clock.advance(2000);
  await tick();
  assert.deepEqual(r.got.map((f) => f.data[0]), [1, 3, 4]);
  d.close();
});

test('partial: what changed since the frame the screen really has', async () => {
  const clock = new FakeClock();
  const r = recorder({ formats: ['gray8'], partial: true, maxFps: 1 });
  const d = new DefinedDevice({ driver: 'p/rec', def: r.def, cfg: { driver: 'p/rec' } as never, screen: { ...SCREEN }, log: () => undefined, clock });
  const frame = (set: [number, number][]) => {
    const data = Buffer.alloc(16);
    for (const [x, y] of set) data[y * 8 + x] = 255;
    return wrapFrame({ format: 'gray8', width: 8, height: 2, stride: 8, data });
  };
  await d.send(frame([]));
  assert.equal(r.got[0]!.changed, null, 'the first: all of it');
  clock.advance(1000);
  await d.send(frame([[2, 1]]));
  assert.deepEqual(r.got[1]!.changed, { x: 2, y: 1, w: 1, h: 1 });
  // Merged by maxFps: measured against [2,1], not against the frame that never went.
  await d.send(frame([[2, 1], [7, 0]]));
  await d.send(frame([[2, 1], [5, 0]]));
  clock.advance(1000);
  await tick();
  assert.deepEqual(r.got[2]!.changed, { x: 5, y: 0, w: 1, h: 1 });
  d.close();
});

test('pull: painted only when the screen will ask, and once for each wake', async () => {
  const clock = new FakeClock();
  const r = recorder({ formats: ['png'], mode: 'pull', leadMs: 1000 });
  const d = new DefinedDevice({ driver: 'p/rec', def: r.def, cfg: { driver: 'p/rec' } as never, screen: { ...SCREEN }, log: () => undefined, clock });
  const pull = d.pull!;
  assert.ok(pull, 'a pull device says when it is due');
  const t0 = clock.now();
  assert.ok(pull.due(t0), 'once at the start, so there is a picture to give');
  pull.painted(t0);
  assert.ok(!pull.due(t0 + 60_000), 'then not until told');
  r.ctx().wakeAt(t0 + 15 * 60_000);
  assert.ok(!pull.due(t0 + 14 * 60_000 - 1));
  assert.ok(pull.due(t0 + 15 * 60_000 - 1000), 'leadMs before the wake');
  pull.painted(t0 + 15 * 60_000 - 1000);
  assert.ok(!pull.due(t0 + 15 * 60_000 + 5000), 'once');
  // A frame for a pull screen is kept, not sent.
  await d.send(raw(1));
  assert.equal(r.got.length, 0);
  assert.equal(r.ctx().latest()?.data[0], 1);
  // Woken early: paint now, and the plugin gets the new frame.
  const asked = r.ctx().paintNow();
  assert.ok(pull.due(clock.now()));
  await d.send(raw(2));
  pull.painted(clock.now());
  assert.equal((await asked)?.data[0], 2);
  // Nothing painted in time: the latest one.
  const late = r.ctx().paintNow(500);
  clock.advance(600);
  assert.equal((await late)?.data[0], 2);
  r.ctx().wakeAt(null);
  pull.painted(clock.now());
  assert.ok(!pull.due(clock.now() + 3_600_000));
  d.close();
});

/* ---------- through the runtime ---------- */

/** What a widget saw of the theme, by screen. */
const seenThemes = new Map<string, string>();
const paints = { n: 0 };

function plugin(devices: DeviceDefinition<any>[], screens = devices.map((d) => d.id), perms: PluginDefinition['permissions'] = {}): PluginDefinition {
  return definePlugin({
    id: 'dev',
    name: 'Devices test',
    version: '1.0.0',
    permissions: { ...perms, screens },
    devices,
    widgets: [
      defineWidget({
        id: 'mark',
        name: 'Mark',
        chrome: 'bare',
        // Painted again every second: the runner's tile cache doesn't hide whether it was asked to paint.
        redraw: 'second',
        options: t.object({ tag: t.string({ default: '' }) }),
        render: (g, ctx) => {
          paints.n++;
          seenThemes.set(ctx.options.tag, ctx.theme.id);
          g.fillStyle = ctx.theme.colors.bg;
          g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
          g.fillStyle = ctx.theme.colors.ink;
          g.fillRect(ctx.box.x + 4, ctx.box.y + 4, 20, 10);
        },
      }),
    ],
  });
}

function screenWith(id: string, device: Record<string, unknown>, more: Partial<Screen> = {}): Partial<Screen> {
  return { id, name: id, width: 64, height: 32, device: device as never, pixelShift: { enabled: false, amplitude: 0, periodMs: 60_000 }, pages: [{ id: 'p', tiles: [{ id: 't', x: 0, y: 0, w: 6, h: 3, widgets: [{ id: `w-${id}`, type: 'dev/mark', options: { tag: id } }] }] } as never], ...more };
}

function runtime(p: PluginDefinition, screens: Partial<Screen>[], theme = 'midnight') {
  const reg = new Registry();
  reg.add(p);
  const cfg = normalize({ theme, screens });
  const rt = new Runtime(reg, cfg);
  rt.apply(cfg);
  const runner = (id: string) => (rt as unknown as { runners: Map<string, ScreenRunner> }).runners.get(id)!;
  return { rt, reg, cfg, runner };
}

test('pull through the runner: a screen painted at its cadence, with a fake clock', async () => {
  const r = recorder({ formats: ['png'], color: { kind: 'mono' }, mode: 'pull', leadMs: 2000 });
  const { rt, runner } = runtime(plugin([r.def]), [screenWith('ink', { driver: 'dev/rec' })]);
  try {
    const run = runner('ink');
    assert.ok(run instanceof ScreenRunner, 'pull screens paint on the main thread');
    const t0 = 5_000_000;
    const before = paints.n;
    await run.update(t0);
    assert.equal(paints.n, before + 1, 'once at the start');
    const first = r.ctx().latest();
    assert.ok(first, 'a frame to serve');
    assert.equal(first.format, 'png');
    assert.equal(first.data[25], 0, '1-bit grayscale PNG');
    assert.equal(r.got.length, 0, 'kept, never pushed');
    // Data changes and ticks in between: nothing painted.
    for (let k = 1; k <= 20; k++) {
      run.dataChanged({ instance: 'w-ink' });
      await run.update(t0 + k * 250);
    }
    assert.equal(paints.n, before + 1);
    // The screen asked and will be back in 10 minutes: painted 2 s before, once.
    r.ctx().wakeAt(t0 + 600_000);
    await run.update(t0 + 597_999);
    assert.equal(paints.n, before + 1);
    await run.update(t0 + 598_000);
    assert.equal(paints.n, before + 2);
    await run.update(t0 + 598_250);
    await run.update(t0 + 601_000);
    assert.equal(paints.n, before + 2);
  } finally {
    rt.stop();
  }
});

test('push through the runner: adapted to the device (1 bit), unchanged frames left out', async () => {
  const r = recorder({ formats: ['mono1'], color: { kind: 'mono' } });
  const { rt, runner } = runtime(plugin([r.def]), [screenWith('m', { driver: 'dev/rec' })]);
  try {
    const run = runner('m');
    await run.update(Date.now());
    await tick();
    assert.equal(r.got.length, 1);
    const f = r.got[0]!;
    assert.deepEqual([f.format, f.width, f.height, f.stride, f.data.length], ['mono1', 64, 32, 8, 256]);
    // The ink theme: white paper with the black mark at (4,4).
    const bit = (x: number, y: number) => (f.data[y * 8 + (x >> 3)]! >> (7 - (x & 7))) & 1;
    assert.equal(bit(0, 0), 1, 'paper is white');
    assert.equal(bit(10, 8), 0, 'ink is black');
    // Repainted with nothing new: the same bytes, not sent again.
    run.invalidate();
    await run.update(Date.now() + 1000);
    await tick();
    assert.equal(r.got.length, 1);
    // What the editor shows is the frame as the screen shows it.
    const jpeg = await run.lastInfo!.image();
    assert.equal(jpeg[0], 0xff);
  } finally {
    rt.stop();
  }
});

test("a frame's size: the screen's limit is a JPEG's; raw pixels are only held to what the device says it takes", async () => {
  const over = (rt: Runtime) => rt.logs.filter((l) => /are over the/.test(l.message));
  // 64×32 RGBA is 8 KB, over a screen limit of 1 KB that only a JPEG could be squeezed into.
  const free = recorder({ formats: ['rgba'] });
  const a = runtime(plugin([free.def]), [screenWith('a', { driver: 'dev/rec' }, { maxBytes: 1000 })]);
  try {
    await a.runner('a').update(Date.now());
    await tick();
    assert.equal(free.got[0]!.data.length, 8192);
    assert.deepEqual(over(a.rt), []);
  } finally {
    a.rt.stop();
  }
  // The device itself says 1 KB: that is worth saying.
  const tight = recorder({ formats: ['rgba'], maxBytes: 1000 });
  const b = runtime(plugin([tight.def]), [screenWith('b', { driver: 'dev/rec' })]);
  try {
    await b.runner('b').update(Date.now());
    await tick();
    assert.match(over(b.rt)[0]?.message ?? '', /frames of 8 KB \(rgba\) are over the 1 KB the screen takes/);
  } finally {
    b.rt.stop();
  }
});

test('the theme: ink on a screen of few colours, by itself; the screen\'s own theme wins', async () => {
  const mono = recorder({ formats: ['png'], color: { kind: 'mono' } });
  const g4 = { ...recorder({ formats: ['png'], color: { kind: 'gray', levels: 4 } }).def, id: 'g4' };
  const spectra = { ...recorder({ formats: ['png'], color: { kind: 'palette', colors: ['#000000', '#FFFFFF', '#C8281E', '#E6C800', '#1E3C9B', '#28783C'] } }).def, id: 'six' };
  const lcd = { ...recorder({ formats: ['jpeg'] }).def, id: 'lcd' };
  const { rt, runner } = runtime(plugin([mono.def, g4, spectra, lcd]), [
    screenWith('mono', { driver: 'dev/rec' }),
    screenWith('gray', { driver: 'dev/g4' }),
    screenWith('six', { driver: 'dev/six' }),
    screenWith('lcd', { driver: 'dev/lcd' }),
    screenWith('own', { driver: 'dev/rec' }, { theme: 'paper' }),
  ]);
  try {
    for (const id of ['mono', 'gray', 'six', 'lcd', 'own']) await runner(id).update(Date.now());
    assert.equal(seenThemes.get('mono'), 'ink');
    assert.equal(seenThemes.get('gray'), 'ink-gray4');
    assert.equal(seenThemes.get('six'), 'ink-palette');
    assert.equal(seenThemes.get('lcd'), 'midnight', 'full colour: the config\'s');
    assert.equal(seenThemes.get('own'), 'paper', 'chosen for the screen');
  } finally {
    rt.stop();
  }
  // The ink themes: black on white, grays on the device's levels, alerts in the palette's red.
  assert.deepEqual([inkTheme({ kind: 'mono' }).colors.bg, inkTheme({ kind: 'mono' }).colors.ink, inkTheme({ kind: 'mono' }).colors.inkFaint], ['#FFFFFF', '#000000', '#000000']);
  assert.equal(inkTheme({ kind: 'gray', levels: 4 }).colors.inkDim, '#555555');
  assert.equal(inkTheme({ kind: 'gray', levels: 16 }).colors.inkDim, '#555555');
  const six = inkTheme({ kind: 'palette', colors: ['#000000', '#FFFFFF', '#C8281E', '#E6C800', '#1E3C9B', '#28783C'] });
  assert.deepEqual([six.colors.bg, six.colors.ink, six.colors.alert, six.colors.ok, six.colors.info], ['#FFFFFF', '#000000', '#C8281E', '#28783C', '#1E3C9B']);
  // A pale yellow can't be text on paper: warn takes the red.
  assert.notEqual(six.colors.warn, '#E6C800');
});

test('presence through the runtime: a plugin screen that says it is absent is paused', async () => {
  const r = recorder({ formats: ['png'], presence: true });
  const { rt, runner } = runtime(plugin([r.def]), [screenWith('pp', { driver: 'dev/rec' })]);
  try {
    r.ctx().setPresence('absent', 'unplugged');
    (rt as unknown as { refreshPresence(): void }).refreshPresence();
    assert.equal(runner('pp').paused, true);
    r.ctx().setPresence('present');
    (rt as unknown as { refreshPresence(): void }).refreshPresence();
    assert.equal(runner('pp').paused, false);
  } finally {
    rt.stop();
  }
});

test('a missing or undeclared screen: said on the card, never painted on another', () => {
  const r = recorder({ formats: ['png'] });
  const { rt, reg, runner } = runtime(plugin([r.def], []), [screenWith('u', { driver: 'dev/rec' })]);
  try {
    assert.equal(reg.device('dev/rec'), undefined, 'not declared in permissions.screens');
    assert.ok(reg.problems.some((p) => /without declaring it in permissions\.screens/.test(p.message)));
    assert.equal(runner('u').device.status.code, 'pluginMissing');
    assert.deepEqual(r.events, [], 'never opened');
    assert.equal(reg.catalog('en')[0]!.devices.length, 0);
  } finally {
    rt.stop();
  }
});

test('a plugin screen in a sandbox: hardware and the LAN are off unless allowed', () => {
  assert.equal(sandboxBlocks({ devices: ['usb'] }, () => false), 'usb');
  assert.equal(sandboxBlocks({ network: ['lan'] }, (w) => w !== 'lan'), 'lan');
  assert.equal(sandboxBlocks({ files: ['user'] }, () => false), null);
  assert.equal(sandboxBlocks({ devices: ['usb'] }, () => true), null);
  const r = recorder({ formats: ['png'] });
  const screen = { id: 'x', name: 'x', width: 8, height: 8, rotate: 0, device: { driver: 'dev/rec' } as never };
  const before = process.env.KIOSKO_SANDBOX;
  process.env.KIOSKO_SANDBOX = mkdtempSync(join(tmpdir(), 'kiosko-sb-'));
  try {
    const d = openPluginDevice(screen, { def: r.def, permissions: { devices: ['usb'], screens: ['rec'] } }, () => undefined);
    assert.equal(d.status.code, 'sandboxOff');
    assert.deepEqual(r.events, []);
    const ok = openPluginDevice(screen, { def: r.def, permissions: { screens: ['rec'] } }, () => undefined);
    assert.equal(ok.status.code, undefined);
    ok.close();
  } finally {
    if (before === undefined) delete process.env.KIOSKO_SANDBOX;
    else process.env.KIOSKO_SANDBOX = before;
  }
});

test('outputFor: the first format that carries the colours, the screen\'s dither, rotation and pull', () => {
  const mk = (caps: DeviceCapabilities) => defineDevice({ id: 'x', name: 'X', capabilities: caps, open: () => ({}) });
  const of = (caps: DeviceCapabilities, more: { dither?: Screen['dither'] } = {}) => outputFor({ device: { driver: 'p/x' }, ...more }, () => mk(caps));
  assert.equal(of({ formats: ['mono1', 'png'], color: { kind: 'gray', levels: 4 } }).format, 'png', 'mono1 can\'t carry 4 grays');
  assert.equal(of({ formats: ['mono1', 'png'], color: { kind: 'mono' } }).format, 'mono1');
  assert.equal(of({ formats: ['png'], color: { kind: 'mono' }, dither: 'atkinson' }).dither, 'atkinson');
  assert.equal(of({ formats: ['png'], color: { kind: 'mono' }, dither: 'atkinson' }, { dither: 'none' }).dither, 'none');
  assert.equal(of({ formats: ['png'] }).dither, 'ordered');
  const o = of({ formats: ['jpeg'], rotates: true, mode: 'pull', maxFps: 0.1, maxBytes: 9000 });
  assert.deepEqual([o.wrap, o.rotates, o.pull, o.maxFps, o.maxBytes], [true, true, true, 0.1, 9000]);
  // A broken palette: full colour, never a crash.
  assert.equal(of({ formats: ['png'], color: { kind: 'palette', colors: ['red'] } }).color.kind, 'rgb');
  // Built-in drivers keep their road.
  assert.equal(outputFor({ device: { driver: 'usb' } }, () => undefined).wrap, false);
});

test('the file driver, ported to the device API, writes what it always wrote', async () => {
  const spec = outputFor({ device: { driver: 'file', dir: '/x' } }, builtinDefinition);
  assert.deepEqual([spec.wrap, spec.format, spec.color.kind], [true, 'jpeg', 'rgb']);
  assert.equal(outputFor({ device: { driver: 'file', dir: '/x', format: 'png' } }, builtinDefinition).format, 'png');
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-file-'));
  const dev = new FileDevice({ driver: 'file', dir });
  assert.deepEqual([dev.status.code, dev.status.params], ['fileWriting', { path: join(dir, 'frame.jpg') }]);
  const jpeg = createCanvas(30, 20).toBuffer('image/jpeg');
  // What the runner sends now (wrapped) and what it sent before (the plain JPEG): the same file.
  await dev.send(wrapFrame({ format: 'jpeg', width: 30, height: 20, stride: 0, data: jpeg }));
  assert.deepEqual(readFileSync(join(dir, 'frame.jpg')), jpeg);
  const png = createCanvas(30, 20).toBuffer('image/png');
  await dev.send(png);
  assert.deepEqual(readFileSync(join(dir, 'frame.jpg')), png);
  assert.deepEqual(readdirSync(dir), ['frame.jpg']);
  assert.equal(dev.status.framesSent, 2);
  dev.close();
  // A folder it can't write in: the same code and words as before, and not counted. (A file where a folder
  // should be, not /proc: Node 22 and 24 never return from a recursive mkdir there.)
  writeFileSync(join(dir, 'blocker'), 'not a folder');
  const nope = join(dir, 'blocker', 'nope');
  const bad = new FileDevice({ driver: 'file', dir: nope });
  await bad.send(jpeg);
  assert.equal(bad.status.ok, false);
  assert.equal(bad.status.code, 'fileError');
  assert.ok(bad.status.message.startsWith(`cannot write in ${nope}: `), bad.status.message);
  assert.equal(bad.status.framesSent, 0);
  bad.close();
  // Through a runner: a valid JPEG of the screen's size, as frame.jpg.
  const out = mkdtempSync(join(tmpdir(), 'kiosko-file-rt-'));
  const { rt, runner } = runtime(plugin([]), [screenWith('f', { driver: 'file', dir: out })]);
  try {
    await runner('f').update(Date.now());
    const written = readFileSync(join(out, 'frame.jpg'));
    assert.deepEqual([written[0], written[1]], [0xff, 0xd8]);
    assert.equal(unwrapFrame(written), null, 'no header in the file');
  } finally {
    rt.stop();
  }
});

test('config: a plugin screen with its options validates; unknown ones, drivers and switched-off plugins are said', () => {
  const r = recorder({ formats: ['png'] });
  const p = plugin([r.def]);
  const ok = validateConfig({ screens: [{ id: 's', device: { driver: 'dev/rec', label: 'hall' }, theme: 'ink', dither: 'atkinson' }] }, [p]);
  assert.deepEqual(ok.errors, []);
  const typo = validateConfig({ screens: [{ id: 's', device: { driver: 'dev/rec', lable: 'hall' } }] }, [p]);
  assert.ok(typo.errors.some((e) => e.path === 'screens[0].device.lable' || /lable/.test(e.message)), JSON.stringify(typo.errors));
  const wrongType = validateConfig({ screens: [{ id: 's', device: { driver: 'dev/rec', label: 3 } }] }, [p]);
  assert.ok(wrongType.errors.some((e) => /label/.test(e.path)));
  const unknown = validateConfig({ screens: [{ id: 's', device: { driver: 'dev/nope' } }] }, [p]);
  assert.ok(unknown.errors.some((e) => e.path === 'screens[0].device.driver' && /dev\/rec/.test(e.message)), 'lists the screens there are');
  // Not declared in permissions.screens: not offered at all.
  assert.ok(validateConfig({ screens: [{ id: 's', device: { driver: 'dev/rec' } }] }, [plugin([r.def], [])]).errors.length > 0);
  const off = validateConfig({ plugins: { disabled: ['dev'] }, screens: [{ id: 's', device: { driver: 'dev/rec' } }] }, [p]);
  assert.ok(off.warnings.some((w) => /switched off/.test(w.message)));
  // normalize keeps a screen's theme and dither, and drops a dither it doesn't know.
  const n = normalize({ screens: [{ theme: 'ink', dither: 'atkinson' }, { dither: 'sparkly' } as never] });
  assert.deepEqual([n.screens[0]!.theme, n.screens[0]!.dither, n.screens[1]!.dither], ['ink', 'atkinson', undefined]);
});

test('declaring screens: the linter, the manifest and the catalogue', () => {
  const r = recorder({ formats: ['png'], color: { kind: 'gray', levels: 4 }, mode: 'pull' });
  const undeclared = lintPlugin(plugin([r.def], []));
  assert.ok(undeclared.some((i) => i.level === 'error' && /permissions\.screens/.test(i.message)));
  const bad = lintPlugin(plugin([{ ...r.def, id: 'bad', capabilities: { formats: ['webp' as never] } }]));
  assert.ok(bad.some((i) => i.level === 'error' && /webp/.test(i.message)));
  const p = plugin([r.def], ['rec'], { devices: ['usb'] });
  assert.ok(!lintPlugin(p).some((i) => i.where === 'dev/rec' && i.level === 'error'));
  const m = pluginManifest(p);
  assert.deepEqual(m.permissions.screens, ['rec']);
  assert.deepEqual(m.devices?.map((d) => [d.type, d.color, d.pull]), [['dev/rec', { kind: 'gray', levels: 4 }, true]]);
  // A plugin with no screens: its manifest as it always was.
  assert.equal('devices' in pluginManifest(plugin([])), false);
  const reg = new Registry();
  reg.add(p);
  const cat = reg.catalog('en')[0]!;
  assert.deepEqual(cat.devices.map((d) => [d.type, d.name, d.capabilities?.mode]), [['dev/rec', 'Recorder', 'pull']]);
  assert.ok(reg.device('dev/rec'));
  reg.setDisabled(['dev']);
  assert.equal(reg.device('dev/rec'), undefined, 'a switched-off plugin brings nothing');
});
