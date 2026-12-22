import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { DEFAULT_THEME, definePlugin, defineWidget, t, themeById } from '@kiosko/sdk';
import { KEPT_SCREENFULS, MIN_LINE_PX, chromeMetrics, composePage, composeWidget, rotateCanvas, tileBoxes, tileCacheKey, type TileCache } from './compositor.ts';
import type { Page } from './config/model.ts';
import type { TurnMemos } from './layout/stack.ts';
import { normalize as norm } from './config/store.ts';
import { openDevice } from './devices.ts';
import { Registry } from './registry.ts';

const calls: string[] = [];
/** Labels of the `test/slot` widgets painted, in order. */
const painted: string[] = [];
const probes: { box: { x: number; y: number; w: number; h: number }; time: string; workday: string; located: boolean }[] = [];
const reg = new Registry();
reg.add(
  definePlugin({
    id: 'test',
    name: 'Test',
    version: '1',
    widgets: [
      defineWidget({ id: 'boom', name: 'Boom', render: () => { throw new Error('kaput'); } }),
      defineWidget({
        id: 'probe',
        name: 'Probe',
        options: t.object({ empty: t.boolean(), urgent: t.boolean() }),
        render: (g, ctx) => {
          probes.push({ box: { ...ctx.box }, time: ctx.fmt.time(ctx.now), workday: ctx.workday.start, located: !!ctx.location });
          g.fillStyle = '#00ff00';
          g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
        },
        empty: ({ options }) => options.empty,
        urgent: ({ options }) => options.urgent,
      }),
      defineWidget({
        id: 'slot',
        name: 'Slot',
        options: t.object({ label: t.string({ default: 'x' }), empty: t.boolean(), anim: t.boolean() }),
        // Has a fetch: no data yet is "loading".
        fetch: async () => 1,
        render: (_g, { options }) => {
          painted.push(options.label);
        },
        empty: ({ options }) => options.empty,
        animation: ({ options }) => (options.anim ? { id: 'a', frames: 3, fps: 10 } : null),
      }),
      defineWidget({ id: 'fed', name: 'Fed', sources: ['test/feed'], render: (_g, { sources }) => void painted.push(`fed:${String(sources['test/feed'])}`) }),
      defineWidget({
        id: 'mark',
        name: 'Mark',
        options: t.object({ label: t.string({ default: 'x' }), urgent: t.boolean(), hidden: t.boolean(), idle: t.boolean() }),
        redraw: 'minute',
        render: (g, { box, options }) => {
          calls.push(options.label);
          g.fillStyle = '#ff0000';
          g.fillRect(box.x, box.y, box.w, box.h);
        },
        urgent: ({ options }) => options.urgent,
        visible: ({ options }) => !options.hidden,
        idle: ({ options }) => options.idle,
        demo: () => ({ options: { label: 'demo' } }),
      }),
    ],
    sources: [{ id: 'feed', name: 'Feed', read: async () => 1 }],
  }),
);
const cfg = norm({});
const screen = { width: 400, height: 200, pixelShift: { enabled: false, amplitude: 0, periodMs: 1 } };
const page = (tiles: Page['tiles']): Page => ({ id: 'p', name: 'p', grid: { cols: 4, rows: 2, gap: 0, padding: 0 }, gravity: 'none', background: {}, tiles });
const W = (id: string, type: string, options: Record<string, unknown> = {}) => ({ id, type, options });
const compose = (p: Page, now = 0) => composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: reg, now, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });

test('a widget that throws only breaks its own tile', () => {
  calls.length = 0;
  const r = compose(page([
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('1', 'test/boom')], rotateMs: 0, chrome: 'card' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('2', 'test/mark', { label: 'ok' })], rotateMs: 0, chrome: 'bare' },
  ]));
  assert.match(r.tiles[0]!.error ?? '', /kaput/);
  assert.equal(r.tiles[1]!.error, undefined);
  assert.deepEqual(calls, ['ok']);
});

test('urgent beats rotation, hidden ones are skipped, unknown types are ignored', () => {
  const r = compose(page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 1000, chrome: 'bare', widgets: [W('1', 'test/mark'), W('2', 'test/mark', { hidden: true }), W('3', 'test/mark', { urgent: true }), W('4', 'nope/missing')] }]));
  assert.equal(r.tiles[0]!.shown, '3');
});

test('idle only when every shown widget is idle; nextAt follows redraw and turns', () => {
  const both = compose(page([
    { id: 'a', x: 0, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [W('1', 'test/mark', { idle: true })] },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [W('2', 'test/mark', { idle: false })] },
  ]), 1000);
  assert.equal(both.idle, false);
  assert.equal(both.nextAt, 60_000);
  const one = compose(page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 5000, chrome: 'bare', widgets: [W('1', 'test/mark', { idle: true }), W('2', 'test/mark', { idle: true })] }]), 1000);
  assert.equal(one.idle, true);
  assert.equal(one.nextAt, 5000);
});

test('gallery thumbnails use demo options; placed widgets keep theirs', () => {
  calls.length = 0;
  composeWidget({ cfg, registry: reg, theme: DEFAULT_THEME, type: 'test/mark', width: 100, height: 100 });
  composeWidget({ cfg, registry: reg, theme: DEFAULT_THEME, type: 'test/mark', width: 100, height: 100, options: { label: 'mine' } });
  assert.deepEqual(calls, ['demo', 'mine']);
});

test('rotateCanvas swaps dimensions for 90/270 and keeps them for 180', () => {
  const c = createCanvas(400, 100);
  assert.deepEqual([rotateCanvas(c, 90).width, rotateCanvas(c, 90).height], [100, 400]);
  assert.deepEqual([rotateCanvas(c, 180).width, rotateCanvas(c, 180).height], [400, 100]);
  assert.equal(rotateCanvas(c, 0), c);
});

test('the file device writes frame.jpg atomically and counts frames', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-'));
  const dev = openDevice({ driver: 'file', dir }, () => undefined);
  await dev.send(Buffer.from('frame-1'));
  await dev.send(Buffer.from('frame-2'));
  assert.deepEqual(readdirSync(dir), ['frame.jpg']);
  assert.equal(readFileSync(join(dir, 'frame.jpg'), 'utf8'), 'frame-2');
  assert.equal(dev.status.framesSent, 2);
  assert.ok(dev.status.ok);
});

test('normalize fills a hand-written config', () => {
  const n = norm({ screens: [{ name: 'x', width: 480, height: 480, pages: [{ tiles: [{ x: 0, y: 0, w: 2, h: 2, widgets: [{ type: 'core/clock' }] }] }] }] });
  const s = n.screens[0]!;
  assert.equal(s.device.driver, 'virtual');
  assert.equal(s.pages[0]!.grid.cols, 6);
  assert.equal(s.pages[0]!.tiles[0]!.widgets[0]!.options && typeof s.pages[0]!.tiles[0]!.widgets[0]!.id, 'string');
});

test('the tile cache repaints only tiles whose inputs changed', () => {
  calls.length = 0;
  const cache = new Map();
  let data: unknown = { v: 1 };
  const p = page([
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('1', 'test/mark', { label: 'A' })], rotateMs: 0, chrome: 'bare' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('2', 'test/mark', { label: 'B' })], rotateMs: 0, chrome: 'bare' },
  ]);
  const run = (now: number) => composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: reg, now, working: true, dataOf: (i) => (i.id === '2' ? data : undefined), sourcesOf: () => ({}), cache });
  run(1000);
  assert.deepEqual(calls, ['A', 'B']);
  run(2000); // same minute, same data: nothing repainted
  assert.deepEqual(calls, ['A', 'B']);
  data = { v: 2 }; // B's data changes
  run(3000);
  assert.deepEqual(calls, ['A', 'B', 'B']);
  run(61_000); // new minute: both (redraw: 'minute')
  assert.deepEqual(calls, ['A', 'B', 'B', 'A', 'B']);
});

test('sameAs: the same tiles from the cache make the same key, and a tile painted anew a new one', () => {
  calls.length = 0;
  const cache = new Map();
  let data: unknown = { v: 1 };
  const p = page([
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('1', 'test/mark', { label: 'A' })], rotateMs: 0, chrome: 'bare' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('2', 'test/mark', { label: 'B' })], rotateMs: 0, chrome: 'card' },
    { id: 'c', x: 0, y: 1, w: 1, h: 1, widgets: [], rotateMs: 0, chrome: 'card' },
  ]);
  const run = (now: number, o: { shift?: boolean } = {}) =>
    composePage({ cfg, screen: o.shift ? { ...screen, pixelShift: { enabled: true, amplitude: 2, periodMs: 1000 } } : screen, page: p, theme: DEFAULT_THEME, registry: reg, now, working: true, dataOf: (i) => (i.id === '2' ? data : undefined), sourcesOf: () => ({}), cache });
  const first = run(1000).sameAs;
  assert.ok(first);
  assert.equal(run(2000).sameAs, first, 'nothing changed: the same key');
  assert.deepEqual(calls, ['A', 'B'], 'and nothing painted again');
  data = { v: 2 };
  const after = run(4000).sameAs;
  assert.ok(after && after !== first, "B's new data: a new key");
  assert.equal(run(5000).sameAs, after);
  assert.notEqual(run(5000, { shift: true }).sameAs, after, 'a pixel shift moves everything');
  // An animation frame is painted outside the cache, and previews have none: no key.
  assert.equal(composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: reg, now: 5000, working: true, dataOf: () => undefined, sourcesOf: () => ({}), cache, animate: [{ tileId: 'a', instanceId: '1', frame: { plan: { id: 'x', frames: 3, fps: 10 }, i: 1, t: 0.5 } }] }).sameAs, null);
  assert.equal(composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: reg, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}) }).sameAs, null);
});

/** Composes with a cache kept between frames, as the panel does. */
function cached(o: { data?: Record<string, unknown>; feed?: () => unknown; minDataMs?: number } = {}) {
  const cache: TileCache = new Map();
  const data = o.data ?? {};
  const frame = (p: Page, now: number, extra: object = {}) =>
    composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: reg, now, working: true, dataOf: (i) => data[i.id], sourcesOf: (types) => Object.fromEntries((types ?? []).map((x) => [x, o.feed?.()])), cache, ...(o.minDataMs === undefined ? {} : { minDataMs: o.minDataMs }), ...extra });
  return { cache, data, frame };
}

test('the tile cache keeps a picture per widget: a turn that comes back with nothing new is not painted', () => {
  painted.length = 0;
  const c = cached({ data: { '1': 1, '2': 1 } });
  const p = stackOf([slot('1'), slot('2')]);
  const looks = [0, 10_000, 20_000, 30_000].map((t) => c.frame(p, t).sameAs);
  assert.deepEqual(painted, ['1', '2'], 'each painted once in four turns');
  assert.equal(looks[2], looks[0]);
  assert.notEqual(looks[1], looks[0]);
  c.data['1'] = 2;
  c.frame(p, 40_000);
  c.frame(p, 50_000);
  assert.deepEqual(painted, ['1', '2', '1'], 'only the one with new data');
});

test('the tile cache keeps the other pages too, but not a picture whose minute is over', () => {
  calls.length = 0;
  painted.length = 0;
  const c = cached({ data: { s: 1 } });
  const one = page([{ id: 'a', x: 0, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [slot('s')] }, { id: 'b', x: 2, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [W('m', 'test/mark', { label: 'M' })] }]);
  const two: Page = { ...page([]), id: 'q' };
  c.frame(one, 0);
  c.frame(two, 20_000);
  c.frame(one, 40_000);
  assert.deepEqual([painted, calls], [['s'], ['M']]);
  c.frame(two, 60_000);
  assert.deepEqual([...c.cache.keys()], [tileCacheKey('p', 'a', 's')], 'the minute widget can never be reused: dropped');
  c.frame(one, 80_000);
  assert.deepEqual([painted, calls], [['s'], ['M', 'M']]);
});

test('the tile cache keeps a bounded number of pictures off screen, the most recently used', () => {
  const ids = ['1', '2', '3', '4', '5'];
  const c = cached({ data: Object.fromEntries(ids.map((i) => [i, 1])) });
  // A tile as big as the screen: each picture is a screenful.
  const p = stackOf(ids.map((i) => slot(i)));
  ids.forEach((_, i) => c.frame(p, i * 10_000));
  assert.equal(c.cache.size, 1 + KEPT_SCREENFULS);
  assert.deepEqual([...c.cache.keys()], ['3', '4', '5'].map((i) => tileCacheKey('p', 'a', i)));
});

test('minDataMs: data that keeps changing repaints a tile once per interval, and the last one always shows', () => {
  painted.length = 0;
  let n = 0;
  const c = cached({ feed: () => n, minDataMs: 1000 });
  const p = page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 0, chrome: 'bare', widgets: [W('1', 'test/fed')] }]);
  c.frame(p, 0);
  for (let t = 250; t <= 2250; t += 250) {
    n = t;
    c.frame(p, t);
  }
  assert.deepEqual(painted, ['fed:0', 'fed:250', 'fed:1250', 'fed:2250'], 'the first change at once');
  n = 2500;
  const held = c.frame(p, 2500);
  assert.equal(held.nextAt, 3250, 'asks to be painted when its time is up');
  assert.equal(held.widgets['a']!.sources['test/feed'], 2250, 'a tap finds what is shown');
  c.frame(p, held.nextAt);
  assert.equal(painted.at(-1), 'fed:2500');
  n = 3300;
  c.frame(p, 3300, { minDataMs: 0 });
  assert.equal(painted.at(-1), 'fed:3300', 'no limit: at once');
});

test('minDataMs: a widget that needs the user, another widget or an animation is not held', () => {
  const c = cached({ data: { '1': 1, '2': 1 }, minDataMs: 1000 });
  const tile = (widgets: Page['tiles'][number]['widgets']) => page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 0, chrome: 'bare', widgets }]);
  calls.length = 0;
  const mark = (id: string, urgent = false) => tile([W(id, 'test/mark', { label: id, urgent })]);
  c.frame(mark('1', true), 0);
  c.data['1'] = 2;
  c.frame(mark('1', true), 100);
  c.data['1'] = 3;
  c.frame(mark('1', true), 200);
  assert.deepEqual(calls, ['1', '1', '1'], 'urgent: every change');
  c.frame(mark('2'), 300);
  assert.deepEqual(calls, ['1', '1', '1', '2']);
  // After an animation (painted with the latest data) the still picture has it too.
  painted.length = 0;
  const s = tile([slot('s', { anim: true })]);
  c.data['s'] = 1;
  c.frame(s, 1000);
  c.data['s'] = 2;
  c.frame(s, 1100);
  c.data['s'] = 3;
  c.frame(s, 1200);
  assert.equal(painted.length, 2, 'held');
  c.frame(s, 1300, { animate: [{ tileId: 'a', instanceId: 's', frame: { plan: { id: 'a', frames: 3, fps: 10 }, i: 1, t: 0.5 } }] });
  c.frame(s, 1400);
  assert.equal(painted.length, 4, 'the frame, and the still one with the same data');
});

const pixel = (c: Canvas, x: number, y: number) => [...c.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)];

test('zoom: the widget gets a smaller (or bigger) box and is painted scaled to fill its tile', () => {
  const run = (zoom?: number) => {
    probes.length = 0;
    const r = compose(page([{ id: 'a', x: 1, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [{ ...W('1', 'test/probe'), ...(zoom === undefined ? {} : { zoom }) }] }]));
    return { box: probes[0]!.box, canvas: r.canvas };
  };
  assert.deepEqual(run().box, { x: 100, y: 0, w: 200, h: 200 });
  const big = run(2);
  assert.deepEqual(big.box, { x: 100, y: 0, w: 100, h: 100 });
  // Painting its whole (smaller) box still covers the whole tile, and only it.
  assert.deepEqual(pixel(big.canvas, 101, 1), [0, 255, 0]);
  assert.deepEqual(pixel(big.canvas, 298, 198), [0, 255, 0]);
  assert.notDeepEqual(pixel(big.canvas, 302, 100), [0, 255, 0]);
  const dense = run(0.5);
  assert.deepEqual(dense.box, { x: 100, y: 0, w: 400, h: 400 });
  assert.deepEqual(pixel(dense.canvas, 298, 198), [0, 255, 0]);
  assert.notDeepEqual(pixel(dense.canvas, 302, 100), [0, 255, 0]);
  // Out of range: clamped to 0.5–2; nonsense: 1.
  assert.deepEqual(run(9).box, { x: 100, y: 0, w: 100, h: 100 });
  assert.deepEqual(run(Number.NaN).box, { x: 100, y: 0, w: 200, h: 200 });
});

test('zoom: the card title stays as it is; only the content is scaled', () => {
  probes.length = 0;
  compose(page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 0, chrome: 'card', widgets: [{ ...W('1', 'test/probe'), title: 'Hi' }] }]));
  const plain = probes[0]!.box;
  probes.length = 0;
  compose(page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 0, chrome: 'card', widgets: [{ ...W('1', 'test/probe'), title: 'Hi', zoom: 1.25 }] }]));
  const z = probes[0]!.box;
  assert.deepEqual([z.x, z.y], [plain.x, plain.y]);
  assert.ok(Math.abs(z.w - plain.w / 1.25) < 1e-9 && Math.abs(z.h - plain.h / 1.25) < 1e-9);
});

test('zoom is part of the tile cache key', () => {
  const cache = new Map();
  const run = (zoom: number) => {
    probes.length = 0;
    composePage({ cfg, screen, page: page([{ id: 'a', x: 0, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [{ ...W('1', 'test/probe'), zoom }] }]), theme: DEFAULT_THEME, registry: reg, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}), cache });
    return probes.length;
  };
  assert.equal(run(1), 1);
  assert.equal(run(1), 0);
  assert.equal(run(1.5), 1);
});

test('takeOver off: an urgent widget takes its turn like the rest', () => {
  const tile = (takeOver?: boolean) => page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 1000, chrome: 'bare', widgets: [W('1', 'test/probe'), { ...W('2', 'test/probe', { urgent: true }), ...(takeOver === undefined ? {} : { takeOver }) }] }]);
  assert.equal(compose(tile()).tiles[0]!.shown, '2');
  assert.equal(compose(tile(true)).tiles[0]!.shown, '2');
  assert.equal(compose(tile(false)).tiles[0]!.shown, '1');
  assert.equal(compose(tile(false), 1000).tiles[0]!.shown, '2');
});

// Passing the turn (0.2.15): a widget with nothing to show (empty, no data yet, failing) gives its turn to the others of its tile.
const slot = (id: string, o: { empty?: boolean; anim?: boolean; hideWhenEmpty?: boolean } = {}) => ({ id, type: 'test/slot', options: { label: id, ...(o.empty ? { empty: true } : {}), ...(o.anim ? { anim: true } : {}) }, ...(o.hideWhenEmpty === undefined ? {} : { hideWhenEmpty: o.hideWhenEmpty }) });
const stackOf = (widgets: Page['tiles'][number]['widgets'], rotateMs = 10_000) => page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs, chrome: 'bare', widgets }]);
/** A panel: a cache and a turn memory kept between frames, data by instance id, failing ids. */
function panel(p: Page, o: { data?: Record<string, unknown>; failed?: Set<string>; sources?: Record<string, unknown>; memory?: boolean } = {}) {
  const cache = new Map();
  const turns: TurnMemos = new Map();
  const data: Record<string, unknown> = o.data ?? {};
  return {
    data,
    frame: (now: number) => composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: reg, now, working: true, dataOf: (i) => data[i.id], sourcesOf: (types) => Object.fromEntries((types ?? []).map((x) => [x, o.sources?.[x]])), failedOf: (i) => !!o.failed?.has(i.id), cache, ...(o.memory === false ? {} : { turns }) }),
  };
}
const all = { '1': 1, '2': 1, '3': 1 };

test('skip: an empty widget passes its turn by default when its tile has another to show', () => {
  const p = panel(stackOf([slot('1', { empty: true }), slot('2'), slot('3')]), { data: { ...all } });
  const seen = [0, 10_000, 20_000, 30_000, 40_000].map((t) => p.frame(t).tiles[0]!.shown);
  assert.deepEqual(seen, ['2', '3', '2', '3', '2']);
  // Without a panel's memory (the editor): the same skip, from the wall clock.
  assert.equal(compose(stackOf([W('1', 'test/probe', { empty: true }), W('2', 'test/probe')])).tiles[0]!.shown, '2');
});

test('skip: when every widget of the tile is empty, the first is shown', () => {
  const p = panel(stackOf([slot('1', { empty: true }), slot('2', { empty: true })]), { data: { ...all } });
  for (const t of [0, 10_000, 20_000, 35_000]) assert.equal(p.frame(t).tiles[0]!.shown, '1');
});

test('skip: a widget alone in its tile shows as before, empty, loading or failing', () => {
  assert.equal(panel(stackOf([slot('1', { empty: true })], 0), { data: { ...all } }).frame(0).tiles[0]!.shown, '1');
  assert.equal(panel(stackOf([slot('1')], 0)).frame(0).tiles[0]!.shown, '1', 'no data yet');
  assert.equal(panel(stackOf([slot('1')], 0), { data: { ...all }, failed: new Set(['1']) }).frame(0).tiles[0]!.shown, '1', 'failing');
  // hideWhenEmpty: true hides it even alone, as it always did.
  assert.equal(panel(stackOf([slot('1', { empty: true, hideWhenEmpty: true })], 0), { data: { ...all } }).frame(0).tiles[0]!.shown, null);
});

test('skip: hideWhenEmpty false never skips; true hides it even when it is the only one', () => {
  const never = panel(stackOf([slot('1', { empty: true, hideWhenEmpty: false }), slot('2')]), { data: { ...all } });
  assert.deepEqual([0, 10_000, 20_000].map((t) => never.frame(t).tiles[0]!.shown), ['1', '2', '1']);
  const neverLoading = panel(stackOf([slot('1', { hideWhenEmpty: false }), slot('2')]), { data: { '2': 1 } });
  assert.deepEqual([0, 10_000, 20_000].map((t) => neverLoading.frame(t).tiles[0]!.shown), ['1', '2', '1'], 'false: not even while loading');
  const hide = panel(stackOf([slot('1', { empty: true, hideWhenEmpty: true }), slot('2', { empty: true })]), { data: { ...all } });
  assert.equal(hide.frame(0).tiles[0]!.shown, '2', 'true: out of the rotation, even when the others are empty too');
});

test('skip: a widget with no data yet, or failing, passes its turn; a tile with only loading widgets shows the first', () => {
  const loading = panel(stackOf([slot('1'), slot('2'), slot('3')]), { data: { '2': 1, '3': 1 } });
  assert.deepEqual([0, 10_000, 20_000].map((t) => loading.frame(t).tiles[0]!.shown), ['2', '3', '2']);
  const failing = panel(stackOf([slot('1'), slot('2'), slot('3')]), { data: { ...all }, failed: new Set(['3']) });
  assert.deepEqual([0, 10_000, 20_000].map((t) => failing.frame(t).tiles[0]!.shown), ['1', '2', '1']);
  // A widget that reads a source: no data until the source has delivered.
  const fed = panel(stackOf([W('1', 'test/fed'), slot('2')]), { data: { '2': 1 } });
  assert.equal(fed.frame(0).tiles[0]!.shown, '2');
  const fedOk = panel(stackOf([W('1', 'test/fed'), slot('2')]), { data: { '2': 1 }, sources: { 'test/feed': 7 } });
  assert.equal(fedOk.frame(0).tiles[0]!.shown, '1');
  // First run: everything loading shows the first one; it gives way as soon as another has data.
  const first = panel(stackOf([slot('1'), slot('2')]));
  assert.equal(first.frame(0).tiles[0]!.shown, '1');
  assert.equal(first.frame(1000).tiles[0]!.shown, '1');
  first.data['2'] = 1;
  assert.equal(first.frame(1500).tiles[0]!.shown, '2');
});

test('skip: a skipped widget is never painted nor offered an animation, and the tile is not painted again', () => {
  painted.length = 0;
  const p = panel(stackOf([slot('1', { empty: true, anim: true }), slot('2', { anim: true })]), { data: { ...all } });
  const looks: (string | null)[] = [];
  for (let t = 0; t <= 60_000; t += 2500) {
    const r = p.frame(t);
    assert.deepEqual(r.animatable.map((a) => a.instanceId), ['2']);
    looks.push(r.sameAs);
  }
  assert.deepEqual(painted, ['2'], 'painted once, then reused from the cache across turns');
  assert.equal(new Set(looks).size, 1, 'the same look every frame: nothing to encode again');
});

test('skip: no flicker: turns keep the wall clock, nothing is on for less than half a turn', () => {
  // A fake clock walks the tile every 250 ms while widget 1 empties and fills at awkward moments.
  const data: Record<string, unknown> = { ...all };
  const empties = new Set<string>();
  const widgets = () => [slot('1', { empty: empties.has('1') }), slot('2', { empty: empties.has('2') }), slot('3')];
  const cache = new Map();
  const turns: TurnMemos = new Map();
  const frame = (now: number) => composePage({ cfg, screen, page: stackOf(widgets()), theme: DEFAULT_THEME, registry: reg, now, working: true, dataOf: (i) => data[i.id], sourcesOf: () => ({}), cache, turns }).tiles[0]!.shown;
  const flips: Record<number, () => void> = {
    // 1 empties early in its own turn and comes back mid-turn; later it empties for good.
    1000: () => empties.add('1'), 7000: () => empties.delete('1'), 24_000: () => empties.add('1'),
    // 2 flaps every 750 ms for a while.
    ...Object.fromEntries(Array.from({ length: 16 }, (_, k) => [30_000 + k * 750, () => (k % 2 ? empties.delete('2') : empties.add('2'))])),
  };
  const runs: { id: string | null; from: number; to: number }[] = [];
  for (let now = 0; now <= 80_000; now += 250) {
    flips[now]?.();
    const id = frame(now);
    const last = runs.at(-1);
    if (last && last.id === id) last.to = now;
    else runs.push({ id, from: now, to: now });
  }
  // Every run but the last lasted at least half a turn (5 s).
  for (const r of runs.slice(0, -1)) assert.ok(r.to + 250 - r.from >= 5000, `${r.id} on for ${r.to + 250 - r.from} ms at ${r.from}`);
  // Changes only on a turn's beat, or half a turn after the widget shown had nothing left (1 at 1 s, then 24 s); 2's flapping changes nothing.
  assert.deepEqual(runs.map((r) => `${r.id}@${r.from}`), ['1@0', '2@5000', '3@10000', '1@20000', '2@25000', '3@30000', '2@40000', '3@50000', '2@60000', '3@70000', '2@80000']);
});

test('skip: what changes for existing configs is only the skip: stacks with something to show rotate as before', () => {
  const p = panel(stackOf([slot('1'), slot('2'), slot('3')]), { data: { ...all } });
  const stateless = panel(stackOf([slot('1'), slot('2'), slot('3')]), { data: { ...all }, memory: false });
  for (let t = 0; t < 120_000; t += 1000) assert.equal(p.frame(t).tiles[0]!.shown, stateless.frame(t).tiles[0]!.shown, `at ${t}`);
});

test('the render context carries fmt (with the config time format), workday and location', () => {
  const at = new Date(2026, 10, 10, 21, 5).getTime();
  const run = (c: typeof cfg) => {
    probes.length = 0;
    composePage({ cfg: c, screen, page: page([{ id: 'a', x: 0, y: 0, w: 2, h: 2, rotateMs: 0, chrome: 'bare', widgets: [W('1', 'test/probe')] }]), theme: DEFAULT_THEME, registry: reg, now: at, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });
    return probes[0]!;
  };
  assert.equal(run(norm({ locale: 'en-US', timeFormat: '24h' })).time, '21:05');
  assert.equal(run(norm({ locale: 'es', timeFormat: '12h' })).time, '9:05 p. m.');
  const p = run(norm({ locale: 'es', workday: { start: '07:30' }, location: { latitude: 1, longitude: 2 } }));
  assert.deepEqual([p.time, p.workday, p.located], ['21:05', '07:30', true]);
});

// ---------- animations ----------
const frames: { id: string; anim?: { i: number; t: number; plan: string }; frame?: number }[] = [];
const animReg = new Registry();
animReg.add(
  definePlugin({
    id: 'anim',
    name: 'Anim',
    version: '1',
    widgets: [
      defineWidget({
        id: 'wag',
        name: 'Wag',
        options: t.object({ tag: t.string({ default: 'a' }) }),
        render: (g, ctx) => {
          frames.push({ id: ctx.options.tag, ...(ctx.anim ? { anim: { i: ctx.anim.i, t: ctx.anim.t, plan: ctx.anim.plan.id } } : {}), ...(ctx.frame !== undefined ? { frame: ctx.frame } : {}) });
          g.fillStyle = ctx.anim ? '#0000ff' : '#00ff00';
          g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
        },
        animation: ({ trigger, rnd }) => (trigger === 'idle' && rnd() < 2 ? { id: 'wag', frames: 5, fps: 10 } : null),
      }),
      defineWidget({ id: 'still', name: 'Still', render: (g, ctx) => { g.fillStyle = '#ff0000'; g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h); } }),
    ],
  }),
);
const composeA = (p: Page, extra: Partial<Parameters<typeof composePage>[0]> = {}) =>
  composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: animReg, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}), ...extra });

test('animation: the shown widgets that can animate are listed, and asking one gives its plan', () => {
  const r = composeA(page([{ id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('w1', 'anim/wag')], rotateMs: 0, chrome: 'bare' }, { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('w2', 'anim/still')], rotateMs: 0, chrome: 'bare' }]));
  assert.deepEqual(r.animatable.map((a) => [a.tileId, a.instanceId, a.type]), [['a', 'w1', 'anim/wag']]);
  assert.deepEqual(r.animatable[0]!.ask('idle', () => 0), { id: 'wag', frames: 5, fps: 10 });
  assert.equal(r.animatable[0]!.ask('data', () => 0), null);
  // The editor's preview never animates.
  assert.equal(composeA(page([{ id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('w1', 'anim/wag')], rotateMs: 0, chrome: 'bare' }]), { preview: true }).animatable.length, 0);
});

test('animation: only the animated tile gets the frame, and it is never taken from or put in the cache', () => {
  const tiles: Page['tiles'] = [
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('w1', 'anim/wag', { tag: 'one' })], rotateMs: 0, chrome: 'bare' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('w2', 'anim/wag', { tag: 'two' })], rotateMs: 0, chrome: 'bare' },
  ];
  const cache = new Map();
  composeA(page(tiles), { cache });
  frames.length = 0;
  const still = [...cache.get(tileCacheKey('p', 'a', 'w1'))!.canvas.toBuffer('image/png')];
  const r = composeA(page(tiles), { cache, animate: [{ tileId: 'a', instanceId: 'w1', frame: { plan: { id: 'wag', frames: 5, fps: 10 }, i: 2, t: 0.5 } }] });
  // Tile b came from the cache (no render), tile a painted frame 2 of the plan.
  assert.deepEqual(frames, [{ id: 'one', anim: { i: 2, t: 0.5, plan: 'wag' }, frame: 2 }]);
  assert.deepEqual([...cache.get(tileCacheKey('p', 'a', 'w1'))!.canvas.toBuffer('image/png')], still, 'the cached still picture is untouched');
  assert.notEqual(r.canvas.toBuffer('image/png').toString('base64'), composeA(page(tiles), { cache }).canvas.toBuffer('image/png').toString('base64'));
  // And right after, the still frame comes back from the cache.
  frames.length = 0;
  composeA(page(tiles), { cache });
  assert.deepEqual(frames, []);
});

test('animation: a widget of another tile with the same type is not animated by mistake', () => {
  const tiles: Page['tiles'] = [
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('w1', 'anim/wag', { tag: 'one' })], rotateMs: 0, chrome: 'bare' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('w2', 'anim/wag', { tag: 'two' })], rotateMs: 0, chrome: 'bare' },
  ];
  frames.length = 0;
  composeA(page(tiles), { animate: [{ tileId: 'b', instanceId: 'w2', frame: { plan: { id: 'wag', frames: 5, fps: 10 }, i: 1, t: 0.25 } }] });
  assert.deepEqual(frames.filter((f) => f.anim).map((f) => f.id), ['two']);
  assert.deepEqual(frames.filter((f) => !f.anim).map((f) => f.id), ['one']);
});

test('animation: several tiles can animate in the same frame, each with its own', () => {
  const tiles: Page['tiles'] = [
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('w1', 'anim/wag', { tag: 'one' })], rotateMs: 0, chrome: 'bare' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('w2', 'anim/wag', { tag: 'two' })], rotateMs: 0, chrome: 'bare' },
  ];
  frames.length = 0;
  composeA(page(tiles), {
    animate: [
      { tileId: 'a', instanceId: 'w1', frame: { plan: { id: 'wag', frames: 5, fps: 10 }, i: 1, t: 0.25 } },
      { tileId: 'b', instanceId: 'w2', frame: { plan: { id: 'wag', frames: 9, fps: 10 }, i: 6, t: 0.75 } },
    ],
  });
  assert.deepEqual(frames.map((f) => [f.id, f.anim?.i]), [['one', 1], ['two', 6]]);
});

test('animation: the hook is told where the widget paints, zoom included', () => {
  let seen: { x: number; y: number; w: number; h: number } | null = null;
  const reg2 = new Registry();
  reg2.add(definePlugin({ id: 'b', name: 'B', version: '1', widgets: [defineWidget({ id: 'w', name: 'W', render: () => undefined, animation: ({ box }) => ((seen = { ...box }), null) })] }));
  const run = (zoom?: number) => {
    seen = null;
    const inst = { id: 'w1', type: 'b/w', options: {}, ...(zoom ? { zoom } : {}) };
    const r = composePage({ cfg, screen, page: page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, widgets: [inst], rotateMs: 0, chrome: 'bare' }]), theme: DEFAULT_THEME, registry: reg2, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });
    r.animatable[0]!.ask('idle', () => 0);
    return seen!;
  };
  assert.deepEqual(run(), { x: 0, y: 0, w: 400, h: 200 });
  assert.deepEqual(run(2), { x: 0, y: 0, w: 200, h: 100 });
});

test('rotate: the page painted already turned is the page turned afterwards (but for edge antialiasing)', () => {
  const p = page([
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('w1', 'anim/still')], rotateMs: 0, chrome: 'card' },
    { id: 'b', x: 2, y: 0, w: 2, h: 1, widgets: [W('w2', 'anim/wag')], rotateMs: 0, chrome: 'bare' },
  ]);
  const flat = composeA(p, { noShift: true }).canvas;
  for (const r of [90, 180, 270]) {
    const turned = composeA(p, { noShift: true, rotate: r }).canvas;
    const expected = rotateCanvas(flat, r);
    assert.deepEqual([turned.width, turned.height], [expected.width, expected.height], `${r}°: size`);
    const a = turned.getContext('2d').getImageData(0, 0, turned.width, turned.height).data;
    const b = expected.getContext('2d').getImageData(0, 0, expected.width, expected.height).data;
    let differ = 0;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 2) differ++;
    // A quarter turn moves the rounded corners' antialiasing by a hair: a few edge pixels, nothing more.
    assert.ok(differ <= a.length / 10_000, `${r}°: ${differ} of ${a.length} channel values differ`);
  }
});

test('card title: dropped when it would leave the widget less than one line; kept where both fit, exactly as before', () => {
  const inst = { id: 'w', type: 'test/probe', options: {}, title: 'Runners' };
  // A 200×36 strip on the 1920×462 panel: with the title the widget had 1 px.
  const strip = tileBoxes(DEFAULT_THEME, 462, inst, { x: 0, y: 0, w: 200, h: 36 }, 'card');
  assert.equal(strip.title, false);
  assert.ok(strip.box.h >= MIN_LINE_PX, `the widget gets a line (${strip.box.h} px)`);
  assert.deepEqual(strip.box, tileBoxes(DEFAULT_THEME, 462, { ...inst, title: undefined }, { x: 0, y: 0, w: 200, h: 36 }, 'card').box, 'as if it had no title');
  // Common sizes: the same boxes the title always left.
  for (const [screenH, w, h] of [[462, 200, 72], [462, 320, 480], [462, 480, 231], [462, 172, 320], [462, 640, 154], [240, 320, 240], [240, 160, 60], [480, 480, 160]] as const) {
    const rect = { x: 10, y: 20, w, h };
    const m = chromeMetrics(DEFAULT_THEME, screenH, rect);
    const b = tileBoxes(DEFAULT_THEME, screenH, inst, rect, 'card');
    assert.equal(b.title, true, `${w}×${h} on a ${screenH} px panel keeps its title`);
    assert.deepEqual(b.outer, { x: 10 + m.pad, y: 20 + m.pad + m.titleBar, w: w - 2 * m.pad, h: h - 2 * m.pad - m.titleBar });
  }
  // Bare tiles never had a title.
  assert.equal(tileBoxes(DEFAULT_THEME, 462, inst, { x: 0, y: 0, w: 200, h: 36 }, 'bare').title, false);
});

test('card title: a strip with a title paints the widget in the whole strip and no title', () => {
  const strip = { width: 200, height: 36, pixelShift: { enabled: false, amplitude: 0, periodMs: 1 } };
  const one = (title?: string) => {
    probes.length = 0;
    const r = composePage({ cfg, screen: strip, page: { ...page([{ id: 'a', x: 0, y: 0, w: 4, h: 2, rotateMs: 0, chrome: 'card', widgets: [{ ...W('1', 'test/probe'), ...(title ? { title } : {}) }] }]) }, theme: DEFAULT_THEME, registry: reg, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });
    return { box: probes[0]!.box, png: r.canvas.toBuffer('image/png') };
  };
  const titled = one('Runners');
  const bare = one();
  assert.deepEqual(titled.box, bare.box);
  assert.ok(titled.png.equals(bare.png), 'byte-identical to the same tile without a title');
});

test('a page painted on a canvas used before, and tiles repainted on their old canvases, look exactly as on new ones', () => {
  const reg2 = new Registry();
  reg2.add(
    definePlugin({
      id: 'r',
      name: 'R',
      version: '1',
      widgets: [
        // Leaves a mess behind on purpose: a transform, alpha, a clip and a save it never restores.
        defineWidget({
          id: 'messy',
          name: 'Messy',
          render: (g, { box, data }) => {
            g.save();
            g.globalAlpha = 0.6;
            g.beginPath();
            g.rect(box.x, box.y, box.w / 2, box.h);
            g.clip();
            g.translate(7, 3);
            g.fillStyle = (data as { color?: string } | undefined)?.color ?? '#123456';
            g.fillRect(box.x, box.y, box.w, box.h);
          },
        }),
        defineWidget({ id: 'text', name: 'Text', render: (g, { box, data, theme }) => {
          g.fillStyle = theme.colors.ink;
          g.font = `20px "${theme.fonts.sans}"`;
          g.fillText(String((data as { n?: number } | undefined)?.n ?? 0), box.x + 4, box.y + 30);
        } }),
      ],
    }),
  );
  const p = page([
    { id: 'a', x: 0, y: 0, w: 2, h: 2, widgets: [W('m', 'r/messy')], rotateMs: 0, chrome: 'card' },
    { id: 'b', x: 2, y: 0, w: 2, h: 2, widgets: [W('t', 'r/text')], rotateMs: 0, chrome: 'card' },
  ]);
  const scr = { width: 400, height: 200, pixelShift: { enabled: false, amplitude: 0, periodMs: 1 } };
  const paint = (data: Record<string, unknown>, o: { into?: Canvas; cache?: Map<string, any> } = {}) =>
    composePage({ cfg, screen: scr, page: p, theme: DEFAULT_THEME, registry: reg2, now: 0, working: true, dataOf: (inst) => data[inst.id], sourcesOf: () => ({}), rotate: 180, ...(o.cache ? { cache: o.cache } : {}), ...(o.into ? { into: o.into } : {}) });
  const pixels = (c: Canvas) => Buffer.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
  const into = createCanvas(400, 200);
  const cache = new Map();
  for (const [i, data] of [{ m: { color: '#ff0000' }, t: { n: 1 } }, { m: { color: '#00ff00' }, t: { n: 1 } }, { m: { color: '#00ff00' }, t: { n: 22 } }, { m: { color: '#0000ff' }, t: { n: 333 } }].entries()) {
    const reused = paint(data, { into, cache });
    assert.equal(reused.canvas, into, 'painted on the canvas it was given');
    // As before: a new page canvas, and each tile painted on a new canvas of its own.
    assert.ok(pixels(reused.canvas).equals(pixels(paint(data, { cache: new Map() }).canvas)), `frame ${i}: the same pixels as on new canvases`);
  }
  // Another size: a new canvas, the one given is left alone.
  const small = createCanvas(10, 10);
  assert.notEqual(paint({}, { into: small }).canvas, small);
});

test('widgets that fetch at their tile\'s size are told the box each gets, shown or waiting their turn', () => {
  const r = new Registry();
  r.add(
    definePlugin({
      id: 'g',
      name: 'G',
      version: '1',
      widgets: [
        defineWidget({ id: 'pic', name: 'Pic', chrome: 'bare', fetchSize: true, fetch: async () => ({}), render: () => undefined }),
        defineWidget({ id: 'plain', name: 'Plain', render: () => undefined }),
      ],
    }),
  );
  // A 2×2 tile of the 4×2 grid on 400×200: 200×200, edge to edge (bare). The zoomed one gets half the box, painted twice as big.
  const p = page([{ id: 'a', x: 0, y: 0, w: 2, h: 2, rotateMs: 10_000, chrome: 'auto', widgets: [W('1', 'g/pic'), { ...W('2', 'g/pic'), zoom: 2 }, W('3', 'g/plain')] }]);
  const res = composePage({ cfg, screen, page: p, theme: DEFAULT_THEME, registry: r, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });
  assert.deepEqual(res.tiles[0]!.sizes, [
    { id: '1', width: 200, height: 200, zoom: 1, dark: true },
    { id: '2', width: 100, height: 100, zoom: 2, dark: true },
  ]);
  // On a light theme (paper), the same boxes, light.
  const paper = composePage({ cfg, screen, page: p, theme: themeById('paper'), registry: r, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });
  assert.deepEqual(paper.tiles[0]!.sizes!.map((s) => s.dark), [false, false]);
  // Without such widgets, nothing.
  const plain = composePage({ cfg, screen, page: page([{ id: 'b', x: 0, y: 0, w: 1, h: 1, rotateMs: 0, chrome: 'auto', widgets: [W('3', 'g/plain')] }]), theme: DEFAULT_THEME, registry: r, now: 0, working: true, dataOf: () => undefined, sourcesOf: () => ({}) });
  assert.equal(plain.tiles[0]!.sizes, undefined);
});
