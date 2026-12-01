import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { definePlugin, defineWidget } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import type { Device, DeviceOwner, DeviceStatus } from './devices.ts';
import { FrameLog } from './frame-log.ts';
import { isFull, type FrameUpdate } from './frame-parts.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import plugin, { feed } from './threads/fixtures/plugin.ts';

process.env.KIOSKO_QUIET = '1';

const MODULE = new URL('./threads/fixtures/plugin.ts', import.meta.url).href;
const W = 128;
const H = 32;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 8000, what = 'timed out') {
  const end = Date.now() + ms;
  while (!(await cond()) && Date.now() < end) await sleep(20);
  assert.ok(await cond(), what);
}

/** A panel that takes parts (or not, `takes`), with a clock (`clock`) or not: it keeps what it gets. */
class PartsPanel implements Device {
  status: DeviceStatus = { driver: 'file', ok: true, message: 'fake', framesSent: 0, lastSentAt: null };
  updates: FrameUpdate[] = [];
  frames: Buffer[] = [];
  owner: DeviceOwner | null = null;
  takes = true;
  clock = false;
  parts(): boolean {
    return this.takes;
  }
  timeline(): boolean {
    return this.takes && this.clock;
  }
  async update(u: FrameUpdate): Promise<void> {
    this.updates.push(u);
  }
  async send(frame: Buffer): Promise<void> {
    this.frames.push(frame);
  }
  close(): void {}
}

class PanelRuntime extends Runtime {
  panel = new PartsPanel();
  override openDevice(): Device {
    return this.panel;
  }
}

/** A 128×32 screen: the left half shows `tt/fill` (the colour the test feeds), the right half nothing. */
function setup(threads: 'never' | 'always'): PanelRuntime {
  const reg = new Registry();
  reg.add(plugin, 'test', MODULE);
  const cfg = normalize({
    threads,
    screens: [
      {
        id: 's',
        name: 's',
        width: W,
        height: H,
        maxFps: 20,
        pixelShift: { enabled: false },
        device: { driver: 'virtual' },
        pages: [{ id: 'p', name: 'p', grid: { cols: 2, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'left', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 'tt/fill' }] }] }],
      },
    ],
  });
  return new PanelRuntime(reg, cfg);
}

/** The picture the screen shows after drawing every update in order. */
async function rebuild(updates: FrameUpdate[]): Promise<Uint8ClampedArray> {
  const c = createCanvas(W, H);
  const g = c.getContext('2d');
  for (const u of updates) for (const p of u.parts) g.drawImage(await loadImage(Buffer.from(p.data)), p.x, p.y);
  return g.getImageData(0, 0, W, H).data;
}

const pixel = (px: Uint8ClampedArray, x: number, y: number) => [px[(y * W + x) * 4]!, px[(y * W + x) * 4 + 1]!, px[(y * W + x) * 4 + 2]!];
const near = (a: number[], b: number[], tol = 40) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

for (const threads of ['never', 'always'] as const) {
  test(`parts (${threads}): the first frame goes whole, then only what changed; nothing when nothing did; the picture rebuilt is the screen's`, async (t) => {
    const rt = setup(threads);
    rt.start();
    t.after(() => rt.stop());
    const p = rt.panel;
    await until(() => !!feed.color && p.updates.length >= 1, 8000, 'a first frame');
    assert.ok(isFull(p.updates[0]!), 'the first one is whole');
    assert.equal(p.frames.length, 0, 'no whole frames sent the old way');

    feed.color!({ color: '#ff0000' });
    await until(async () => near(pixel(await rebuild(p.updates), 10, 10), [255, 0, 0]), 8000, 'red on the left');
    const last = p.updates[p.updates.length - 1]!;
    assert.ok(!isFull(last), 'a change on the left is a part');
    for (const part of last.parts) assert.ok(part.x + part.w <= W / 2, `inside the left half: ${JSON.stringify({ ...part, data: undefined })}`);
    const whole = p.updates[0]!.parts[0]!.data.length;
    assert.ok(last.parts.reduce((n, x) => n + x.data.length, 0) < whole * 1.5, 'not more than a whole frame');

    // Settled: nothing new goes.
    const n = p.updates.length;
    await sleep(700);
    assert.equal(p.updates.length, n, 'nothing changed, nothing sent');

    // Rebuilt from the parts, it is what the screen painted (JPEG aside).
    const shown = await rebuild(p.updates);
    const editor = rt.lastFrame('s')!;
    const img = await loadImage(Buffer.from(await editor.image()));
    const c = createCanvas(W, H);
    c.getContext('2d').drawImage(img, 0, 0);
    const want = c.getContext('2d').getImageData(0, 0, W, H).data;
    let se = 0;
    for (let i = 0; i < want.length; i += 4) for (let k = 0; k < 3; k++) se += (want[i + k]! - shown[i + k]!) ** 2;
    const psnr = 10 * Math.log10((255 * 255) / Math.max(1e-9, se / ((want.length / 4) * 3)));
    assert.ok(psnr > 28, `rebuilt ≈ painted (PSNR ${psnr.toFixed(1)} dB)`);
  });

  test(`parts (${threads}): a screen that stops taking parts gets whole frames; back to parts, a whole one first; a whole one when the device asks`, async (t) => {
    const rt = setup(threads);
    rt.start();
    t.after(() => rt.stop());
    const p = rt.panel;
    await until(() => !!feed.color && p.updates.length >= 1);
    feed.color!({ color: '#00ff00' });
    await until(() => p.updates.length >= 2);

    p.takes = false;
    p.owner!.modeChanged();
    // Nothing changed on the page, but the screen that only takes whole frames has none yet.
    await until(() => p.frames.length >= 1, 8000, 'a whole frame the old way at once');
    feed.color!({ color: '#0000ff' });
    await until(() => p.frames.length >= 2, 8000, 'whole frames the old way');

    p.takes = true;
    p.owner!.modeChanged();
    const before = p.updates.length;
    feed.color!({ color: '#ffffff' });
    await until(() => p.updates.length > before);
    assert.ok(isFull(p.updates[before]!), 'back in parts: whole first');

    const n = p.updates.length;
    p.owner!.fullWanted();
    await until(() => p.updates.length > n, 8000, 'a whole frame when asked');
    assert.ok(isFull(p.updates[n]!));
  });
}

/** A 160×80 screen with one widget that animates once (frames 6 at 10 fps), on a panel that takes parts. */
function animated(clock: boolean): { rt: PanelRuntime; sentAt: number[] } {
  let played = 0;
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 't',
      name: 'T',
      version: '1',
      widgets: [
        defineWidget({
          id: 'anim',
          name: 'Anim',
          chrome: 'bare',
          render: (g, ctx) => {
            g.fillStyle = '#000';
            g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
            g.fillStyle = '#0f0';
            g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w * (ctx.anim?.t ?? 0.5), ctx.box.h / 4);
          },
          animationGap: { minMs: 0, maxMs: 0 },
          animation: ({ trigger }) => (trigger === 'idle' && !played++ ? { id: 'slide', frames: 6, fps: 10 } : null),
        }),
      ],
    }),
  );
  const cfg = normalize({
    threads: 'never',
    screens: [{ id: 's', name: 's', width: 160, height: 80, maxFps: 30, pixelShift: { enabled: false }, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'tile', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 't/anim', options: {} }] }] }] }],
  });
  const rt = new PanelRuntime(reg, cfg);
  rt.rnd = () => 0;
  rt.panel.clock = clock;
  const sentAt: number[] = [];
  const update = rt.panel.update.bind(rt.panel);
  rt.panel.update = async (u) => {
    sentAt.push(Date.now());
    return update(u);
  };
  return { rt, sentAt };
}

test('parts: on a screen whose clock is known, an animation goes ahead of time, every frame with the moment it is shown', async (t) => {
  const { rt, sentAt } = animated(true);
  rt.start();
  t.after(() => rt.stop());
  const p = rt.panel;
  // The still frame, then the 4 frames between the stills.
  await until(() => p.updates.filter((u) => u.at !== undefined).length >= 4, 8000, 'the animation frames');
  const timed = p.updates.map((u, i) => ({ u, sent: sentAt[i]! })).filter((x) => x.u.at !== undefined);
  const ats = timed.map((x) => x.u.at!);
  for (let k = 1; k < ats.length; k++) assert.equal(ats[k]! - ats[k - 1]!, 100, 'one every 100 ms (10 fps)');
  assert.ok(ats[0]! - timed[0]!.sent >= 200, `the first one a little ahead (${ats[0]! - timed[0]!.sent} ms)`);
  assert.ok(timed.at(-1)!.sent - timed[0]!.sent < 100, 'all of them sent at once, not one by one');
  for (const x of timed) assert.ok(!isFull(x.u), 'parts, not whole frames');
});

test('parts: without the screen\'s clock, the frames go one by one, none skipped, with no time', async (t) => {
  const { rt, sentAt } = animated(false);
  rt.start();
  t.after(() => rt.stop());
  const p = rt.panel;
  await until(() => p.updates.length >= 5 && rt.status().screens[0]!.animation === null, 8000, 'the animation played');
  assert.ok(p.updates.every((u) => u.at === undefined));
  const span = sentAt[4]! - sentAt[1]!;
  assert.ok(span >= 250, `paced at its fps (${span} ms for 3 steps)`);
});

test('parts: after an animation, the next change is a part, not a whole frame', async (t) => {
  let played = 0;
  let version = 0;
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 't',
      name: 'T',
      version: '1',
      widgets: [
        defineWidget({
          id: 'anim',
          name: 'Anim',
          chrome: 'bare',
          fetch: async () => ({ v: ++version }),
          intervalMs: 3_600_000,
          render: (g, ctx) => {
            g.fillStyle = '#000';
            g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
            // A thin sweeping bar: small parts each, but more than two whole (mostly black) frames all together.
            g.fillStyle = '#0f0';
            g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w * (ctx.anim?.t ?? 0), 8);
            // What the data says, in a corner.
            g.fillStyle = `hsl(${((ctx.data as { v?: number } | undefined)?.v ?? 0) * 90}, 80%, 50%)`;
            g.fillRect(ctx.box.x, ctx.box.y + ctx.box.h - 16, 16, 16);
          },
          animationGap: { minMs: 0, maxMs: 0 },
          animation: ({ trigger }) => (trigger === 'idle' && !played++ ? { id: 'sweep', frames: 24, fps: 30 } : null),
        }),
      ],
    }),
  );
  const cfg = normalize({
    threads: 'never',
    screens: [{ id: 's', name: 's', width: 160, height: 80, maxFps: 30, pixelShift: { enabled: false }, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'tile', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 't/anim', options: {} }] }] }] }],
  });
  const rt = new PanelRuntime(reg, cfg);
  rt.rnd = () => 0;
  rt.panel.clock = true;
  rt.start();
  t.after(() => rt.stop());
  const p = rt.panel;
  await until(() => played > 0 && p.updates.filter((u) => u.at !== undefined).length >= 5 && rt.status().screens[0]!.animation === null, 8000, 'the animation played');
  await sleep(300);
  const n = p.updates.length;
  // New data: the corner changes.
  rt.refreshWidget('w');
  await until(() => p.updates.length > n, 8000, 'the change went');
  // From the last frame of the animation on: back to the still page, then the new data, all in parts.
  const last = p.updates.map((u) => u.at !== undefined).lastIndexOf(true);
  const after = p.updates.slice(last + 1);
  assert.ok(after.length >= 2);
  assert.ok(after.every((u) => !isFull(u)), `parts, not a whole frame again (${after.map((u) => (isFull(u) ? 'whole' : 'part')).join(', ')})`);
});

test('parts: after an animation, one piece covers all it changed, so the driver can forget its parts', async (t) => {
  const { rt } = animated(true);
  rt.start();
  t.after(() => rt.stop());
  const p = rt.panel;
  await until(() => p.updates.filter((u) => u.at !== undefined).length >= 4 && rt.status().screens[0]!.animation === null, 8000, 'the animation played');
  await until(() => p.updates.map((u) => u.at !== undefined).lastIndexOf(true) < p.updates.length - 1, 4000, 'the frame after it');
  const last = p.updates.map((u) => u.at !== undefined).lastIndexOf(true);
  const anim = p.updates.filter((u) => u.at !== undefined).flatMap((u) => u.parts);
  const next = p.updates[last + 1]!;
  const covers = (c: { x: number; y: number; w: number; h: number }, r: { x: number; y: number; w: number; h: number }) => r.x >= c.x && r.y >= c.y && r.x + r.w <= c.x + c.w && r.y + r.h <= c.y + c.h;
  assert.ok(!isFull(next), 'a part, not the whole frame');
  assert.ok(anim.every((r) => next.parts.some((c) => covers(c, r))), 'every part of the animation is under a part of the next frame');
  // The driver's log forgets them.
  const log = new FrameLog();
  const now = Date.now();
  for (const u of p.updates) {
    log.push(u.at !== undefined ? { ...u, at: now - 1 } : u, now);
    const b = log.next({ now, aheadMs: 60_000 });
    if (b) log.acked(b, true);
  }
  assert.ok(log.size <= 3, `what is kept stays small (${log.size} entries)`);
});

test('parts: a clock ticking for long never sends a whole frame again (each tick covers the last)', async (t) => {
  const rt = setup('never');
  rt.start();
  t.after(() => rt.stop());
  const p = rt.panel;
  await until(() => !!feed.color && p.updates.length >= 1);
  // Many small changes, all in the same place: far more bytes than two whole frames, all covered.
  for (let k = 0; k < 40; k++) {
    feed.color!({ color: k % 2 ? '#ff0000' : '#00ff00' });
    const n = p.updates.length;
    await until(() => p.updates.length > n, 4000);
  }
  assert.equal(p.updates.slice(1).filter((u) => isFull(u)).length, 0, 'no whole frame after the first');
});
