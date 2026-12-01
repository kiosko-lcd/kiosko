import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameLog } from './frame-log.ts';
import type { FramePart, FrameUpdate } from './frame-parts.ts';

const W = 160;
const H = 64;
let id = 0;
/** A part whose bytes say which it is. */
const part = (x: number, y: number, w: number, h: number): FramePart => ({ x, y, w, h, data: new Uint8Array([++id]) });
const full = (at?: number): FrameUpdate => ({ width: W, height: H, parts: [part(0, 0, W, H)], ...(at !== undefined ? { at } : {}) });
const parts = (ps: FramePart[], at?: number): FrameUpdate => ({ width: W, height: H, parts: ps, ...(at !== undefined ? { at } : {}) });
const ids = (b: { steps: { parts: FramePart[] }[] } | null) => b?.steps.map((s) => s.parts.map((p) => p.data[0])) ?? null;

test('log: parts need a whole frame first; the first batch says RESET and carries it', () => {
  const log = new FrameLog();
  assert.equal(log.push(parts([part(0, 0, 16, 16)])), false, 'nothing to apply them to');
  assert.equal(log.push(full()), true);
  const b = log.next();
  assert.ok(b);
  assert.equal(b.reset, true);
  assert.equal(b.steps.length, 1);
  log.acked(b, true);
  assert.equal(log.next(), null, 'nothing new');
});

test('log: the newest wins for what was not sent yet; an update is one step, in order', () => {
  const log = new FrameLog();
  log.push(full());
  log.acked(log.next()!, true);
  const clockA = part(128, 0, 32, 16);
  log.push(parts([clockA]));
  const clockB = part(128, 0, 32, 16);
  const other = part(0, 32, 16, 16);
  log.push(parts([clockB, other]));
  const b = log.next();
  assert.deepEqual(ids(b), [[clockB.data[0], other.data[0]]], 'the clock painted twice before going: only the last');
  assert.equal(b!.reset, false);
});

test('log: what is in flight is not dropped; a later batch carries what came meanwhile', () => {
  const log = new FrameLog();
  log.push(full());
  log.acked(log.next()!, true);
  const a = part(0, 0, 16, 16);
  log.push(parts([a]));
  const flying = log.next()!;
  const b = part(0, 0, 16, 16);
  log.push(parts([b]));
  assert.equal(log.next()?.steps.length, 1, 'b can go while a is in flight? the driver waits for the ACK; the log just hands it');
  log.acked(flying, true);
});

test('log: steps with a time still to come are kept even when covered (an animation sent ahead)', () => {
  const log = new FrameLog();
  const now = 1_000_000;
  log.push(full(), now);
  log.acked(log.next({ now })!, true);
  const frames = [1, 2, 3].map((k) => part(32, 16, 32, 32));
  frames.forEach((f, k) => log.push(parts([f], now + 100 * (k + 1)), now));
  const b = log.next({ now, aheadMs: 1000 });
  assert.deepEqual(ids(b), frames.map((f) => [f.data[0]]));
  assert.deepEqual(b!.steps.map((s) => s.at), [now + 100, now + 200, now + 300]);
});

test('log: steps too far ahead wait; batches stop at the size limit (a lone big part still goes)', () => {
  const log = new FrameLog();
  const now = 5_000_000;
  log.push(full(), now);
  log.acked(log.next({ now })!, true);
  log.push(parts([part(0, 0, 16, 16)], now + 500), now);
  log.push(parts([part(16, 0, 16, 16)], now + 5000), now);
  assert.equal(log.next({ now, aheadMs: 1000 })?.steps.length, 1);
  const big = new FrameLog();
  big.push({ width: W, height: H, parts: [{ x: 0, y: 0, w: W, h: H, data: new Uint8Array(5000) }] }, now);
  assert.equal(big.next({ now, maxBytes: 100 })?.steps.length, 1);
  big.push(parts([part(0, 0, 16, 16)]), now);
  big.push(parts([part(16, 0, 16, 16)]), now);
  const b = big.next({ now, maxBytes: 1 });
  assert.equal(b?.steps.length, 1, 'one at a time when each is over the limit');
});

test('log: a screen that comes back gets the whole picture again: the last whole frame and the parts not covered since', () => {
  const log = new FrameLog();
  const now = 7_000_000;
  log.push(full(), now);
  const f = log.next({ now })!;
  log.acked(f, true);
  const a = part(0, 0, 16, 16);
  const b = part(16, 0, 16, 16);
  log.push(parts([a]), now);
  log.push(parts([b]), now);
  log.acked(log.next({ now })!, true);
  const a2 = part(0, 0, 16, 16);
  log.push(parts([a2]), now);
  log.acked(log.next({ now })!, true);
  log.replay(now);
  const again = log.next({ now });
  assert.equal(again!.reset, true);
  assert.deepEqual(ids(again), [[f.steps[0]!.parts[0]!.data[0]], [b.data[0]], [a2.data[0]]], 'a went: a2 covers it');
});

test('log: once every cell of the whole frame is covered by later parts, it goes too', () => {
  const log = new FrameLog();
  log.push(full());
  log.acked(log.next()!, true);
  log.push(parts([part(0, 0, 80, 64), part(80, 0, 80, 64)]));
  log.acked(log.next()!, true);
  assert.equal(log.size, 2);
});

test('log: a whole frame replaces everything, even steps waiting for their time, and says RESET', () => {
  const log = new FrameLog();
  const now = 9_000_000;
  log.push(full(), now);
  log.acked(log.next({ now })!, true);
  log.push(parts([part(0, 0, 16, 16)], now + 300), now);
  log.push(full(), now);
  const b = log.next({ now });
  assert.equal(b!.reset, true);
  assert.equal(b!.steps.length, 1);
  assert.equal(log.size, 1);
});

test('log: a batch the screen could not take goes again, with everything, after a RESET', () => {
  const log = new FrameLog();
  log.push(full());
  log.acked(log.next()!, true);
  log.push(parts([part(0, 0, 16, 16)]));
  const b = log.next()!;
  log.acked(b, false);
  const again = log.next()!;
  assert.equal(again.reset, true);
  assert.equal(again.steps.length, 2);
});

test('log: a new size needs a whole frame', () => {
  const log = new FrameLog();
  log.push(full());
  assert.equal(log.push({ width: W + 16, height: H, parts: [part(0, 0, 16, 16)] }), false);
  assert.equal(log.push({ width: W + 16, height: H, parts: [part(0, 0, W + 16, H)] }), true);
  assert.equal(log.width, W + 16);
});

test('log: a whole frame with its moment still to come waits in the queue after what is due before it; one due now replaces everything', () => {
  const log = new FrameLog();
  const now = 11_000_000;
  log.push(full(), now);
  log.acked(log.next({ now })!, true);
  const a = part(0, 0, 16, 16);
  log.push(parts([a], now + 100), now);
  // A frame of the animation that changed a lot: whole, at its moment.
  const big = full(now + 200);
  log.push(big, now);
  const b = log.next({ now, aheadMs: 1000 });
  assert.equal(b!.reset, false, 'no RESET: the frames before it still show');
  assert.deepEqual(ids(b), [[a.data[0]], [big.parts[0]!.data[0]]]);
  assert.deepEqual(b!.steps.map((s) => s.at), [now + 100, now + 200]);
  log.acked(b!, true);
  // Due now: everything goes, RESET.
  log.push(full(), now + 300);
  const c = log.next({ now: now + 300 });
  assert.equal(c!.reset, true);
  assert.equal(log.size, 1);
});
