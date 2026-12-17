// Touch T2 (docs/es/estudio-tactil.md §3.4, §3.5, §4.2): a tap reaches the
// widget under the finger. Its view, a pass to the tile, a widget that acts
// (only with `touch.mode: all`, never about what just changed by itself, but
// a picture painted again is no change), `ctx.touch` per widget, fresh data,
// a slow one and one that throws; on the main thread and in a screen's
// thread.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { DeviceInput } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import type { Device, DeviceStatus } from './devices.ts';
import { InputListeners } from './remote/screen-input.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import type { TapOutcome } from './touch.ts';
import plugin, * as fixture from './threads/fixtures/touch-plugin.ts';

process.env.KIOSKO_QUIET = '1';

const MODULE = new URL('./threads/fixtures/touch-plugin.ts', import.meta.url).href;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 8000, what = 'timed out') {
  const end = Date.now() + ms;
  while (!(await cond()) && Date.now() < end) await sleep(20);
  assert.ok(await cond(), what);
}

/** A touch panel: numbers the frames it is given, shows each at once (its ACK), and is touched by the test. */
class TouchPanel implements Device {
  status: DeviceStatus = { driver: 'file', ok: true, message: 'fake', framesSent: 0, lastSentAt: null };
  seq = 0;
  private shown = new Map<number, number>();
  private readonly taps = new InputListeners();
  readonly input = { kinds: ['tap'] as const, on: (l: (e: DeviceInput) => void) => this.taps.on(l) };
  /** Run once, as the next frame is shown (a finger that lands just as the picture changes). */
  onShown: (() => void) | null = null;
  async send(): Promise<void> {
    this.seq++;
    this.shown.set(this.seq, Date.now());
    const then = this.onShown;
    this.onShown = null;
    if (then) queueMicrotask(then);
  }
  shownAt(seq: number): number | null {
    return this.shown.get(seq) ?? null;
  }
  close(): void {}
  touch(x: number, y: number): void {
    this.taps.emit({ kind: 'tap', x, y, seq: this.seq, age: 10 });
  }
}

class TouchRuntime extends Runtime {
  panel = new TouchPanel();
  taps: TapOutcome[] = [];
  override openDevice(): Device {
    return this.panel;
  }
}

type W = { id: string; type: string; options?: Record<string, unknown> };
/** A 200×100 screen, one page: a tile on the left (`left`, its widgets in a stack) and one on the right (`right`). */
function setup(threads: 'never' | 'always', left: W[], right: W[], touch: Record<string, unknown> = {}): TouchRuntime {
  const reg = new Registry();
  reg.add(plugin, 'test', MODULE);
  const cfg = normalize({
    threads,
    screens: [
      {
        id: 's',
        name: 's',
        width: 200,
        height: 100,
        pixelShift: { enabled: false },
        device: { driver: 'virtual' },
        touch: { holdMs: 3000, ...touch },
        pages: [
          {
            id: 'p1',
            name: 'p1',
            grid: { cols: 2, rows: 1, gap: 0, padding: 0 },
            tiles: [
              { id: 'left', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', rotateMs: 3_600_000, widgets: left.map((w) => ({ options: {}, ...w })) },
              { id: 'right', x: 1, y: 0, w: 1, h: 1, chrome: 'bare', widgets: right.map((w) => ({ options: {}, ...w })) },
            ],
          },
        ],
      },
    ],
  });
  const rt = new TouchRuntime(reg, cfg);
  rt.on('tap', (o: TapOutcome) => rt.taps.push(o));
  return rt;
}

const frame = (rt: Runtime) => rt.lastFrame('s');
/** The colour the editor's picture of the screen has at a point, each channel `00` or `ff` (JPEG blurs the rest). */
async function colorAt(rt: Runtime, x: number, y: number): Promise<string> {
  const f = frame(rt);
  if (!f) return '';
  const img = await loadImage(Buffer.from(await f.image()));
  const c = createCanvas(img.width, img.height);
  c.getContext('2d').drawImage(img, 0, 0);
  const d = c.getContext('2d').getImageData(x, y, 1, 1).data;
  const q = (v: number) => (v >= 128 ? 'ff' : '00');
  return `#${q(d[0]!)}${q(d[1]!)}${q(d[2]!)}`;
}
async function tapped(rt: TouchRuntime, act: () => void): Promise<TapOutcome> {
  const n = rt.taps.length;
  act();
  await until(() => rt.taps.length > n, 8000, 'an outcome');
  return rt.taps[n]!;
}
async function started(rt: TouchRuntime, t: { after: (f: () => void) => void }): Promise<void> {
  rt.start();
  t.after(() => rt.stop());
  await until(() => frame(rt)?.pageId === 'p1' && !!frame(rt)?.tiles.find((x) => x.id === 'left')?.shown, 8000, 'p1 painted');
  await sleep(800);
}

for (const threads of ['never', 'always'] as const) {
  test(`touch T2 (${threads}): a tap changes the widget's view, painted at once; tap by tap; back to normal after viewMs`, async (t) => {
    const rt = setup(threads, [{ id: 'v', type: 'tp/views' }], [{ id: 'r', type: 'tp/solid', options: { color: '#0000ff' } }]);
    await started(rt, t);
    const normal = await colorAt(rt, 50, 50);
    assert.equal(normal, '#000000');
    let o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.deepEqual([o.result, o.tile, o.to, o.view], ['widget', 'left', 'v', 'set']);
    await until(async () => (await colorAt(rt, 50, 50)) === '#ff0000', 3000, 'view 1 painted');
    // The tile next to it is as it was.
    assert.equal(await colorAt(rt, 150, 50), '#0000ff');
    await sleep(300);
    o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.equal(o.view, 'set');
    await until(async () => (await colorAt(rt, 50, 50)) === '#00ff00', 3000, 'view 2 painted');
    await sleep(300);
    o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.equal(o.view, 'cleared');
    await until(async () => (await colorAt(rt, 50, 50)) === normal, 3000, 'back to the normal view');
    // A view goes back by itself after the widget's viewMs (1.2 s) without another tap.
    await sleep(300);
    o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.ok(o.until && o.until - o.at >= 1100 && o.until - o.at <= 1300, 'until when it lasts');
    await until(async () => (await colorAt(rt, 50, 50)) === '#ff0000', 3000, 'view 1 again');
    await until(async () => (await colorAt(rt, 50, 50)) === normal, 3000, 'back by itself');
  });

  test(`touch T2 (${threads}): a widget's pass goes to the tile (the next of its stack); a tap on its button stays with it`, async (t) => {
    const rt = setup(threads, [{ id: 'h', type: 'tp/half' }, { id: 'a', type: 'tp/solid', options: { color: '#ff00ff' } }], [{ id: 'r', type: 'tp/solid', options: { color: '#0000ff' } }]);
    await started(rt, t);
    // Which of the stack shows first is the wall clock's: a tap on the other brings `h`.
    if (frame(rt)?.tiles.find((x) => x.id === 'left')?.shown !== 'h') {
      assert.equal((await tapped(rt, () => rt.panel.touch(20, 50))).to, 'h');
      await until(() => frame(rt)?.tiles.find((x) => x.id === 'left')?.shown === 'h', 3000, 'h shows');
      await sleep(800);
    }
    // Its left half (fx < 0.5): its button.
    let o = await tapped(rt, () => rt.panel.touch(20, 50));
    assert.deepEqual([o.result, o.view], ['widget', 'set']);
    await until(async () => (await colorAt(rt, 20, 50)) === '#ffff00', 3000, 'its view');
    await sleep(300);
    // Its right half: passed on, the next widget of the stack.
    o = await tapped(rt, () => rt.panel.touch(80, 50));
    assert.deepEqual([o.result, o.from, o.to], ['stack', 'h', 'a']);
    await until(() => frame(rt)?.tiles.find((x) => x.id === 'left')?.shown === 'a', 3000, 'the next widget');
  });

  test(`touch T2 (${threads}): a widget that acts is asked only with touch.mode all, and not about what changed by itself just before`, async (t) => {
    // `navigate` (the default): not asked, the tap is the tile's (alone on the only page: nothing).
    let rt = setup(threads, [{ id: 'x', type: 'tp/act' }], [{ id: 'r', type: 'tp/solid' }]);
    await started(rt, t);
    let o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.notEqual(o.result, 'widget');
    rt.stop();
    // `all`: asked.
    rt = setup(threads, [{ id: 'x', type: 'tp/act' }], [{ id: 'r', type: 'tp/solid' }], { mode: 'all' });
    await started(rt, t);
    o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.deepEqual([o.result, o.view], ['widget', 'set']);
    rt.stop();
    // Its data changes by itself every 150 ms: never settled, never asked.
    rt = setup(threads, [{ id: 'x', type: 'tp/restless' }], [{ id: 'r', type: 'tp/solid' }], { mode: 'all' });
    await started(rt, t);
    // Tapped as a new picture is shown, not some time after the test sees it: a slow machine (the CI's) can take
    // longer than the window between noticing the picture and touching.
    o = await tapped(rt, () => {
      rt.panel.onShown = () => rt.panel.touch(50, 50);
    });
    assert.deepEqual([o.result, o.why], ['ignored', 'settle']);
    // With the window off (`settleMs: 0`), it is.
    rt.stop();
    rt = setup(threads, [{ id: 'x', type: 'tp/restless' }], [{ id: 'r', type: 'tp/solid' }], { mode: 'all', settleMs: 0 });
    await started(rt, t);
    o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.equal(o.result, 'widget');
  });

  test(`touch T2 (${threads}): one that acts, painted again every 250 ms with the same data (a running stopwatch), is asked at every tap`, async (t) => {
    const rt = setup(threads, [{ id: 'x', type: 'tp/act', options: { blink: true } }], [{ id: 'r', type: 'tp/solid' }], { mode: 'all', holdMs: 1000 });
    await started(rt, t);
    const outs: TapOutcome[] = [];
    // Each tap lands somewhere else in the 250 ms between two pictures (it was mostly "settle" when each picture counted).
    for (let i = 0; i < 12; i++) {
      outs.push(await tapped(rt, () => rt.panel.touch(50, 50)));
      // Never more than 4 a second (`TAPS_PER_SECOND`).
      await sleep(270 + (i % 4) * 30);
    }
    assert.deepEqual(outs.map((o) => o.result), outs.map(() => 'widget'), JSON.stringify(outs.map((o) => o.why ?? o.result)));
  });

  test(`touch T2 (${threads}): ctx.touch says whether a tap would reach the widget: one that acts is told no where its taps don't act`, async (t) => {
    const left = [{ id: 'a', type: 'tp/acthint' }];
    const right = [{ id: 'v', type: 'tp/viewhint' }];
    let rt = setup(threads, left, right);
    await started(rt, t);
    // `navigate`: the one that acts gets no taps (no hint); the one that only shows does.
    assert.deepEqual([await colorAt(rt, 50, 50), await colorAt(rt, 150, 50)], ['#000000', '#ffffff']);
    rt.stop();
    rt = setup(threads, left, right, { mode: 'all' });
    await started(rt, t);
    assert.deepEqual([await colorAt(rt, 50, 50), await colorAt(rt, 150, 50)], ['#ffffff', '#ffffff']);
    rt.stop();
    // `off`: neither.
    rt = setup(threads, left, right, { mode: 'off' });
    await started(rt, t);
    assert.deepEqual([await colorAt(rt, 50, 50), await colorAt(rt, 150, 50)], ['#000000', '#000000']);
  });

  test(`touch T2 (${threads}): refresh asks the main thread for fresh data; one that throws does nothing`, async (t) => {
    const rt = setup(threads, [{ id: 'g', type: 'tp/again' }], [{ id: 'th', type: 'tp/throws' }]);
    await started(rt, t);
    await until(() => fixture.fetched > 0, 4000, 'fetched once');
    const before = fixture.fetched;
    let o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.deepEqual([o.result, o.refresh], ['widget', true]);
    await until(() => fixture.fetched > before, 4000, 'fetched again');
    // The one that throws: nothing, and said why.
    await sleep(300);
    o = await tapped(rt, () => rt.panel.touch(150, 50));
    assert.deepEqual([o.result, o.why], ['ignored', 'failed']);
  });

  test(`touch T2 (${threads}): taps on a tile whose widget is still answering are dropped`, async (t) => {
    const rt = setup(threads, [{ id: 'sl', type: 'tp/slow' }], [{ id: 'r', type: 'tp/solid' }]);
    await started(rt, t);
    const n = rt.taps.length;
    rt.panel.touch(50, 50);
    await sleep(200);
    rt.panel.touch(50, 50);
    await until(() => rt.taps.length >= n + 2, 8000, 'both outcomes');
    const outs = rt.taps.slice(n, n + 2);
    assert.deepEqual(outs.map((o) => o.result).sort(), ['ignored', 'widget']);
    assert.equal(outs.find((o) => o.result === 'ignored')?.why, 'tapping');
  });
}

test("touch T2: the editor's tap on its picture reaches the widget too", async (t) => {
  const rt = setup('never', [{ id: 'v', type: 'tp/views' }], [{ id: 'r', type: 'tp/solid' }]);
  await started(rt, t);
  const o = await rt.tap('s', { x: 50, y: 50, space: 'page', frameAt: frame(rt)!.at, downAt: Date.now() });
  assert.deepEqual([o.result, o.view], ['widget', 'set']);
});
