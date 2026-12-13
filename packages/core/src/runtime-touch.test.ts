import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeviceInput } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import type { Device, DeviceStatus } from './devices.ts';
import { InputListeners } from './remote/screen-input.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import type { TapOutcome } from './touch.ts';
import plugin from './threads/fixtures/touch-plugin.ts';

process.env.KIOSKO_QUIET = '1';

const MODULE = new URL('./threads/fixtures/touch-plugin.ts', import.meta.url).href;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 8000, what = 'timed out') {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(10);
  assert.ok(cond(), what);
}

/** A touch panel: numbers the frames it is given, shows each at once (its ACK), and is touched by the test. */
class TouchPanel implements Device {
  status: DeviceStatus = { driver: 'file', ok: true, message: 'fake', framesSent: 0, lastSentAt: null };
  seq = 0;
  frames = 0;
  private shown = new Map<number, number>();
  private readonly taps = new InputListeners();
  readonly input = { kinds: ['tap'] as const, on: (l: (e: DeviceInput) => void) => this.taps.on(l) };
  async send(): Promise<void> {
    this.seq++;
    this.frames++;
    this.shown.set(this.seq, Date.now());
  }
  shownAt(seq: number): number | null {
    return this.shown.get(seq) ?? null;
  }
  close(): void {}
  /** A finger on the glass, on the frame there now (or `seq`), `age` ms ago. */
  touch(x: number, y: number, o: { seq?: number; age?: number } = {}): void {
    this.taps.emit({ kind: 'tap', x, y, seq: o.seq ?? this.seq, age: o.age ?? 20 });
  }
}

class TouchRuntime extends Runtime {
  panel = new TouchPanel();
  taps: TapOutcome[] = [];
  override openDevice(): Device {
    return this.panel;
  }
}

/**
 * A 200×100 screen pinned to `p1`: on its left a stack of two (`a`, `b`),
 * on its right one widget alone (`c`); `p2` has one tile. Every widget has
 * something to show from the start.
 */
function setup(threads: 'never' | 'always', screen: Record<string, unknown> = {}): TouchRuntime {
  const reg = new Registry();
  reg.add(plugin, 'test', MODULE);
  const solid = (id: string, color: string) => ({ id, type: 'tp/solid', options: { color } });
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
        pinnedPage: 'p1',
        touch: { holdMs: 1500, wakeMs: 1000 },
        interludes: [{ id: 'i', type: 'tp/long', enabled: false, everyMs: 3_600_000, maxSeconds: 600 }],
        pages: [
          {
            id: 'p1',
            name: 'p1',
            grid: { cols: 2, rows: 1, gap: 0, padding: 0 },
            tiles: [
              { id: 'stack', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', rotateMs: 3_600_000, widgets: [solid('a', '#ff0000'), solid('b', '#00ff00')] },
              { id: 'one', x: 1, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [solid('c', '#0000ff')] },
            ],
          },
          { id: 'p2', name: 'p2', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't2', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [solid('d', '#ffffff')] }] },
        ],
        ...screen,
      },
    ],
  });
  const rt = new TouchRuntime(reg, cfg);
  rt.on('tap', (o: TapOutcome) => rt.taps.push(o));
  return rt;
}

const frame = (rt: Runtime) => rt.lastFrame('s');
const shownIn = (rt: Runtime, tile: string) => frame(rt)?.tiles.find((t) => t.id === tile)?.shown ?? null;
/** The next tap's outcome, after `act`. */
async function tapped(rt: TouchRuntime, act: () => void): Promise<TapOutcome> {
  const n = rt.taps.length;
  act();
  await until(() => rt.taps.length > n, 4000, 'an outcome');
  return rt.taps[n]!;
}

for (const threads of ['never', 'always'] as const) {
  test(`touch (${threads}): a tap on a stack shows its next widget, on a lone widget the next page; both for holdMs, then back (a pinned page too)`, async (t) => {
    const rt = setup(threads);
    rt.start();
    t.after(() => rt.stop());
    await until(() => frame(rt)?.pageId === 'p1' && !!shownIn(rt, 'stack'), 8000, 'p1 painted');
    // Settled: nothing changed by itself just before.
    await sleep(800);
    const first = shownIn(rt, 'stack')!;
    const other = first === 'a' ? 'b' : 'a';
    const o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.equal(o.result, 'stack');
    assert.deepEqual([o.tile, o.from, o.to, o.back], ['stack', first, other, undefined]);
    await until(() => shownIn(rt, 'stack') === other, 2000, 'the next widget shows');
    // The other tile stays as it was.
    assert.equal(shownIn(rt, 'one'), 'c');

    await sleep(200);
    const p = await tapped(rt, () => rt.panel.touch(150, 50));
    assert.deepEqual([p.result, p.from, p.to, p.tile], ['page', 'p1', 'p2', 'one']);
    await until(() => frame(rt)?.pageId === 'p2', 2000, 'the next page shows');
    // A tap chose it: the next one acts on it at once (it is not a change by itself).
    await sleep(200);
    const q = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.deepEqual([q.result, q.to], ['page', 'p1']);
    await until(() => frame(rt)?.pageId === 'p1');
    await sleep(200);
    assert.equal((await tapped(rt, () => rt.panel.touch(150, 50))).to, 'p2');
    // holdMs (1.5 s) without a tap: back to the pinned page.
    await until(() => frame(rt)?.pageId === 'p1', 4000, 'back to the pinned page');
    assert.equal(shownIn(rt, 'stack'), first, 'and the stack to its own turn');
    const st = rt.status().screens[0]!.touch;
    assert.deepEqual(st.input, ['tap']);
    assert.equal(st.mode, 'navigate');
    assert.equal(st.last?.result, 'page');
  });

  test(`touch (${threads}): an alert that just came is not dismissed; read, a tap dismisses it everywhere; a critical one takes two taps`, async (t) => {
    const rt = setup(threads);
    rt.start();
    t.after(() => rt.stop());
    await until(() => frame(rt)?.pageId === 'p1');
    rt.postAlert({ id: 'door', level: 'warn', title: 'Door' });
    await until(() => frame(rt)?.alert === 'door', 4000, 'the alert on the panel');
    const early = await tapped(rt, () => rt.panel.touch(10, 10));
    assert.deepEqual([early.result, early.why], ['ignored', 'settle']);
    await sleep(800);
    const ok = await tapped(rt, () => rt.panel.touch(10, 10));
    assert.deepEqual([ok.result, ok.alert], ['alert', 'door']);
    assert.ok(!rt.listAlerts().some((a) => a.id === 'door'), 'seen, as from the editor');
    await until(() => frame(rt)?.alert === undefined && frame(rt)?.pageId === 'p1', 2000, 'the page back');

    rt.postAlert({ id: 'fire', level: 'critical', title: 'Fire' });
    await until(() => frame(rt)?.alert === 'fire', 4000);
    await sleep(800);
    const once = await tapped(rt, () => rt.panel.touch(10, 10));
    assert.deepEqual([once.result, once.confirm], ['alert', true]);
    assert.ok(rt.listAlerts().some((a) => a.id === 'fire'), 'still there after one tap');
    await sleep(200);
    const twice = await tapped(rt, () => rt.panel.touch(10, 10));
    assert.deepEqual([twice.result, twice.confirm], ['alert', undefined]);
    assert.ok(!rt.listAlerts().some((a) => a.id === 'fire'));
  });

  test(`touch (${threads}): the page changed by itself just before the finger went down: the tap brings back the one before`, async (t) => {
    const rt = setup(threads);
    rt.start();
    t.after(() => rt.stop());
    await until(() => frame(rt)?.pageId === 'p1');
    await sleep(300);
    // Pinned from outside (Home Assistant, the editor): for the screen, a change by itself.
    const sent = rt.panel.frames;
    rt.pin('s', 'p2');
    // On the glass, not only made: with threads, the frame's news can reach the runtime before the frame reaches the panel,
    // and a finger then would fall on p1's frame, settled.
    await until(() => frame(rt)?.pageId === 'p2' && rt.panel.frames > sent, 4000);
    const o = await tapped(rt, () => rt.panel.touch(50, 50));
    assert.deepEqual([o.result, o.to, o.back], ['page', 'p1', true]);
    await until(() => frame(rt)?.pageId === 'p1', 2000, '"wait, I was looking at that"');
  });
}

test('touch: a tap is painted at once, not at the next tick', async (t) => {
  const rt = setup('never');
  rt.start();
  t.after(() => rt.stop());
  await until(() => frame(rt)?.pageId === 'p1' && !!shownIn(rt, 'stack'));
  await sleep(800);
  // The runtime's loop stopped: only the tap paints.
  clearInterval((rt as unknown as { timer: NodeJS.Timeout }).timer);
  const before = rt.panel.frames;
  const o = await rt.tap('s', { x: 50, y: 50, space: 'page', downAt: Date.now() });
  assert.equal(o.result, 'stack');
  await until(() => rt.panel.frames > before && shownIn(rt, 'stack') === o.to, 2000, 'painted by the tap itself');
});

test('touch: off, switched off, a frame not kept, junk: nothing; the editor taps the page it shows', async (t) => {
  const rt = setup('never');
  rt.start();
  t.after(() => rt.stop());
  await until(() => frame(rt)?.pageId === 'p1');
  await sleep(800);
  assert.equal((await tapped(rt, () => rt.panel.touch(50, 50, { seq: 1_000_000 }))).why, 'late');
  await sleep(200);
  assert.equal((await tapped(rt, () => rt.panel.touch(500, 50))).why, 'outside');
  // The editor: on its picture's frame (`at`), in page coordinates.
  await sleep(200);
  const f = frame(rt)!;
  const e = await rt.tap('s', { x: 150, y: 10, space: 'page', frameAt: f.at, downAt: Date.now() });
  assert.deepEqual([e.result, e.to], ['page', 'p2']);
  await sleep(200);
  rt.setOff('s', true);
  assert.equal((await rt.tap('s', { x: 1, y: 1, space: 'page', downAt: Date.now() })).why, 'switchedOff');
  rt.setOff('s', false);
  rt.apply(normalize({ ...rt.config, screens: rt.config.screens.map((s) => ({ ...s, touch: { mode: 'off' } })) }));
  assert.equal((await rt.tap('s', { x: 1, y: 1, space: 'page', downAt: Date.now() })).why, 'off');
  assert.equal((await rt.tap('nope', { x: 1, y: 1, space: 'page', downAt: Date.now() })).why, 'off');
});

test('touch: too many taps count once', async (t) => {
  const rt = setup('never');
  rt.start();
  t.after(() => rt.stop());
  await until(() => frame(rt)?.pageId === 'p1');
  await sleep(800);
  const [a, b] = await Promise.all([rt.tap('s', { x: 150, y: 10, space: 'page', downAt: Date.now() }), rt.tap('s', { x: 150, y: 10, space: 'page', downAt: Date.now() })]);
  assert.equal(a.result, 'page');
  assert.equal(b.why, 'debounce');
});

test('touch: a screen asleep (sleepWhenIdle) wakes for wakeMs and does nothing else; then sleeps again', async (t) => {
  const rt = setup('never', { pinnedPage: undefined, sleepWhenIdle: true, pages: [{ id: 'p1', name: 'p1', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'z', type: 'tp/idle' }] }] }] });
  rt.start();
  t.after(() => rt.stop());
  await until(() => frame(rt)?.sleeping === true, 4000, 'asleep');
  await sleep(100);
  const o = await tapped(rt, () => rt.panel.touch(10, 10));
  assert.equal(o.result, 'wake');
  await until(() => frame(rt)?.sleeping === false, 2000, 'awake');
  await until(() => frame(rt)?.sleeping === true, 4000, 'asleep again after wakeMs');
});

test('touch: a tap cuts an interlude short', async (t) => {
  const rt = setup('never');
  rt.start();
  t.after(() => rt.stop());
  await until(() => frame(rt)?.pageId === 'p1');
  rt.playInterlude('s', 'i');
  await until(() => frame(rt)?.interlude === 'tp/long', 4000, 'playing');
  await sleep(800);
  const o = await tapped(rt, () => rt.panel.touch(10, 10));
  assert.equal(o.result, 'interlude');
  await until(() => rt.status().screens[0]!.interlude === null && frame(rt)?.interlude === null, 3000, 'back to the page');
});
