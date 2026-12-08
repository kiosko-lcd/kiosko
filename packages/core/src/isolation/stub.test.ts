/**
 * The stand-in's synchronous hooks, against a process that answers when the
 * test says: no real process, so the order of answers is the test's.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { createBaseContext, DEFAULT_THEME, DEFAULT_WORKDAY } from '@kiosko/sdk';
import { SOURCE_PROFILE } from '../config/profiles.ts';
import type { Caller, PluginDescriptor } from './protocol.ts';
import { stubPlugin } from './stub.ts';

interface Pending {
  op: string;
  args: unknown;
  resolve: (v: unknown) => void;
}

/** A process whose answers wait in `pending` until the test gives them. */
function slowProcess() {
  const pending: Pending[] = [];
  const caller: Caller = { call: ((op: string, args: unknown) => new Promise((resolve) => pending.push({ op, args, resolve }))) as Caller['call'] };
  /** Answers the oldest request still waiting for `op`. */
  const answer = async (op: string, value: unknown) => {
    const i = pending.findIndex((p) => p.op === op);
    assert.ok(i >= 0, `a ${op} request is waiting`);
    pending.splice(i, 1)[0]!.resolve(value);
    await new Promise((r) => setImmediate(r));
  };
  return { caller, pending, answer };
}

const descriptor = (): PluginDescriptor => ({
  meta: { id: 'probe', name: 'Probe', version: '0.0.0' } as never,
  widgets: [{ plain: { id: 'tile', name: 'Tile' }, hooks: { fetch: false, intervalOf: false, redraw: false, visible: false, urgent: false, alerts: true, empty: false, idle: false, demo: false, animation: false } }],
  sources: [{ plain: { id: 'drives', name: 'Drives' }, hooks: { read: false, watch: false, alerts: true, demo: false }, choices: [] }],
  interludes: [],
});

const alert = (id: string) => ({ id, level: 'warn', title: id });

test('a source\'s alerts, isolated: new data keeps the last answer until its own comes, so a seen alert isn\'t lost every read', async () => {
  const p = slowProcess();
  const src = stubPlugin(descriptor(), p.caller).sources!.find((s) => s.id === 'drives')!;
  const ask = (data: object) => src.alerts!({ data, options: {}, now: 0 }).map((a) => a.id);
  const first = { read: 1 };
  assert.deepEqual(ask(first), [], 'nothing answered yet');
  await p.answer('sourceAlerts', [alert('drop')]);
  assert.deepEqual(ask(first), ['drop']);
  // The next read: new data. Until the process answers for it, its last answer, not none.
  const second = { read: 2 };
  assert.deepEqual(ask(second), ['drop']);
  await p.answer('sourceAlerts', []);
  assert.deepEqual(ask(second), [], 'gone once the process says so');
  // Two reads in flight: the answer for the newer one wins, whichever comes last.
  const third = { read: 3 };
  const fourth = { read: 4 };
  ask(third);
  ask(fourth);
  assert.equal(p.pending.length, 2);
  p.pending[1]!.resolve([alert('new')]);
  await p.answer('sourceAlerts', [alert('old')]);
  assert.deepEqual(ask({ read: 5 }), ['new']);
  // Other options are another source: nothing of these.
  assert.deepEqual(src.alerts!({ data: { read: 6 }, options: { other: true }, now: 0 }), []);
});

test('a widget\'s alerts, isolated: the same with its state', async () => {
  const p = slowProcess();
  const tile = stubPlugin(descriptor(), p.caller).widgets!.find((w) => w.id === 'tile')!;
  const st = (data: object) => ({ options: { n: 1 }, data, sources: {}, now: 0, working: true, workday: DEFAULT_WORKDAY });
  const ask = (data: object) => tile.alerts!(st(data)).map((a) => a.id);
  const first = { fetch: 1 };
  assert.deepEqual(ask(first), []);
  await p.answer('state', { alerts: [alert('red')] });
  assert.deepEqual(ask(first), ['red']);
  const second = { fetch: 2 };
  assert.deepEqual(ask(second), ['red'], 'the last answer while the new one comes');
  await p.answer('state', { alerts: [] });
  assert.deepEqual(ask(second), []);
});

test('a widget\'s picture, isolated: while its own is painted, never the picture of another instance reading another source profile', async () => {
  const p = slowProcess();
  const tile = stubPlugin(descriptor(), p.caller).widgets!.find((w) => w.id === 'tile')!;
  const W = 20;
  const H = 10;
  /** A picture of one colour, as the process sends it. */
  const picture = (rgb: [number, number, number]) => ({ w: W, h: H, ms: 1, pixels: new Uint8Array(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]!)) });
  /** Paints the tile as the compositor does: the same widget and options, each instance with the data of its own profile. */
  const paint = (profile: string | undefined, drives: object) => {
    const g = createCanvas(W, H).getContext('2d');
    const ctx = { ...createBaseContext({ now: 0 }), options: { n: 1 }, data: undefined, sources: { 'probe/drives': drives }, working: true, box: { x: 0, y: 0, w: W, h: H }, theme: DEFAULT_THEME, fonts: DEFAULT_THEME.fonts, kit, canvas: { createCanvas, loadImage }, preview: false };
    tile.render(g, (profile ? { ...ctx, [SOURCE_PROFILE]: profile } : ctx) as never);
    return [...g.getImageData(W / 2, H / 2, 1, 1).data.slice(0, 4)];
  };
  const home = { name: 'home' };
  const office = { name: 'office' };
  assert.deepEqual(paint(undefined, home), [0, 0, 0, 0], 'nothing painted yet');
  assert.deepEqual(paint('office', office), [0, 0, 0, 0]);
  await p.answer('paint', picture([255, 0, 0]));
  assert.deepEqual(paint(undefined, home), [255, 0, 0, 255], 'its picture');
  assert.deepEqual(paint('office', office), [0, 0, 0, 0], 'not the default profile\'s: nothing rather than another one\'s data');
  await p.answer('paint', picture([0, 0, 255]));
  assert.deepEqual(paint('office', office), [0, 0, 255, 255], 'its own, once painted');
  // New data of its own profile: its last picture while the new one comes, as before.
  assert.deepEqual(paint('office', { name: 'office', read: 2 }), [0, 0, 255, 255]);
  assert.deepEqual(paint(undefined, { name: 'home', read: 2 }), [255, 0, 0, 255]);
});
