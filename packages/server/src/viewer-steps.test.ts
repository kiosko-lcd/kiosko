import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Patch } from '@kiosko/core/viewer-kit';
import { StepQueue, type StepPart } from '../../web/src/viewer/steps.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A picture as the fake decoder makes it: which part it was, and whether it was let go. */
interface Img {
  id: number;
  closed: boolean;
}

/** A step queue over fake pictures: what it decoded, drew and let go, and when. */
function harness(o: { maxPx?: number; decodeMs?: number } = {}) {
  const t0 = performance.now();
  const h = {
    decoded: [] as Img[],
    drawn: [] as { ids: number[]; at: number }[],
    shown: 0,
    lost: 0,
    fits: true,
    peakPx: 0,
    q: null as unknown as StepQueue<Img>,
  };
  h.q = new StepQueue<Img>({
    decode: async (bytes) => {
      await sleep(o.decodeMs ?? 1);
      if (bytes[0] === 0) throw new Error('not a picture');
      const img = { id: bytes[0]!, closed: false };
      h.decoded.push(img);
      return img;
    },
    release: (img) => {
      assert.equal(img.closed, false, `picture ${img.id} let go twice`);
      img.closed = true;
    },
    draw: (parts: StepPart<Img>[]) => {
      h.drawn.push({ ids: parts.map((p) => p.img.id), at: performance.now() - t0 });
      return h.fits;
    },
    shown: (lost) => {
      h.shown++;
      if (lost) h.lost++;
    },
    now: () => performance.now(),
    ...(o.maxPx ? { maxPx: o.maxPx } : {}),
  });
  const watch = setInterval(() => (h.peakPx = Math.max(h.peakPx, h.q.heldPx)), 1);
  return { h, t0, stop: () => clearInterval(watch) };
}

/** A PATCH of 100×100 parts; each id is a part's first byte (0: one that doesn't decode). */
const patch = (steps: { at: number; ids: number[] }[], reset = false): Patch => ({
  n: 1,
  width: 400,
  height: 400,
  reset,
  steps: steps.map((s) => ({ at: s.at, parts: s.ids.map((id, i) => ({ x: (i % 4) * 100, y: 0, w: 100, h: 100, data: new Uint8Array([id]) })) })),
});

test('steps: shown in order, each whole and not before its time; one due while decoding, as soon as it is', async () => {
  const { h, t0, stop } = harness({ decodeMs: 30 });
  const now = performance.now();
  const r = await h.q.take(patch([{ at: 0, ids: [1, 2] }, { at: now + 80, ids: [3] }, { at: now + 160, ids: [4] }]));
  assert.deepEqual(r.ok, true);
  await sleep(250);
  stop();
  assert.deepEqual(h.drawn.map((d) => d.ids), [[1, 2], [3], [4]]);
  assert.ok(h.drawn[0]!.at >= 25, 'the first waited for its parts');
  assert.ok(h.drawn[1]!.at >= now - t0 + 79, `the second at its time (${h.drawn[1]!.at})`);
  assert.ok(h.drawn[2]!.at >= now - t0 + 159);
  assert.ok(h.decoded.every((img) => img.closed), 'every picture let go once drawn');
  assert.equal(h.q.heldPx, 0);
});

test('steps: a RESET drops what waits, its pictures let go, even those still decoding', async () => {
  const { h, stop } = harness({ decodeMs: 20 });
  const now = performance.now();
  const first = h.q.take(patch([{ at: now + 500, ids: [1] }, { at: now + 600, ids: [2] }]));
  await sleep(5);
  const second = await h.q.take(patch([{ at: 0, ids: [9] }], true));
  assert.equal((await first).ok, true);
  assert.equal(second.ok, true);
  await sleep(50);
  stop();
  assert.deepEqual(h.drawn.map((d) => d.ids), [[9]]);
  assert.equal(h.q.length, 0);
  assert.ok(h.decoded.every((img) => img.closed));
  assert.equal(h.q.heldPx, 0);
});

test('steps: decoded pictures held under the budget; the ACK waits for room, then everything is shown and let go', async () => {
  // 10 Kpx per step, room for 3.
  const { h, stop } = harness({ maxPx: 30_000 });
  const now = performance.now();
  const steps = Array.from({ length: 12 }, (_, k) => ({ at: now + 20 + 15 * k, ids: [k + 1] }));
  const r = await h.q.take(patch(steps));
  assert.equal(r.ok, true);
  assert.ok(h.drawn.length >= 9, `the ACK came once the last step had room (${h.drawn.length} shown)`);
  await sleep(100);
  stop();
  assert.equal(h.drawn.length, 12);
  assert.ok(h.peakPx <= 30_000, `held ${h.peakPx} px at most`);
  assert.ok(h.decoded.every((img) => img.closed));
});

test('steps: a part that does not decode: not taken, nothing of it waits, its pictures let go', async () => {
  const { h, stop } = harness();
  const now = performance.now();
  const r = await h.q.take(patch([{ at: now + 100, ids: [1] }, { at: now + 150, ids: [2, 0] }]));
  assert.equal(r.ok, false);
  assert.equal(h.q.length, 0);
  await sleep(200);
  stop();
  assert.equal(h.drawn.length, 0);
  assert.ok(h.decoded.every((img) => img.closed));
  assert.equal(h.q.heldPx, 0);
});

test('steps: parts for a picture it does not have: the queue cleared, and it says so', async () => {
  const { h, stop } = harness();
  h.fits = false;
  const now = performance.now();
  await h.q.take(patch([{ at: 0, ids: [1] }, { at: now + 300, ids: [2] }]));
  await sleep(20);
  stop();
  assert.equal(h.lost, 1);
  assert.equal(h.q.length, 0);
  assert.ok(h.decoded.every((img) => img.closed));
});

test('steps: one due much later than Kiosko ever sends ahead (a clock misjudged) is shown at once', async () => {
  const { h, stop } = harness();
  await h.q.take(patch([{ at: performance.now() + 60_000, ids: [1] }]));
  await sleep(20);
  stop();
  assert.deepEqual(h.drawn.map((d) => d.ids), [[1]]);
});
