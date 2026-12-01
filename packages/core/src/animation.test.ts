import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnimationPlan } from '@kiosko/sdk';
import { AnimationScheduler, DEFAULT_GAP, MAX_FRAMES, SYNC_DATA_LEAD_MS, SYNC_GRID_MS, SYNC_LATE_MS, SYNC_LEAD_MS, checkPlan, gridAfter, slotAfter, slotAt, syncKey, syncRnd, type Slot } from './animation.ts';
import type { Animatable } from './compositor.ts';

const plan = (over: Partial<AnimationPlan> = {}): AnimationPlan => ({ id: 'wag', frames: 10, fps: 12, ...over });

/** A shown widget whose `ask` records why it was asked and answers `answer`. */
function widget(over: Partial<Animatable> & { answer?: (trigger: 'idle' | 'data') => AnimationPlan | null; asked?: unknown[] } = {}): Animatable {
  const { answer = () => plan(), asked = [], ...rest } = over;
  return {
    tileId: 't1',
    instanceId: 'w1',
    type: 'test/cat',
    def: {},
    data: { n: 1 },
    sources: { 'a/b': { v: 1 } },
    ended: () => undefined,
    ask: (trigger, _rnd, prev) => {
      asked.push({ trigger, prev });
      return answer(trigger);
    },
    ...rest,
  };
}

test('checkPlan: what plays, what is cut down and what is refused', () => {
  const ok = checkPlan(plan({ fps: 30 }), 12);
  assert.ok(typeof ok !== 'string');
  assert.equal(ok.fps, 12, 'the screen ceiling wins');
  assert.equal(ok.interruptible, true);
  assert.equal((checkPlan(plan({ interruptible: false }), 12) as { interruptible: boolean }).interruptible, false);
  for (const bad of [null, 'x', { frames: 10, fps: 12 }, plan({ frames: 2 }), plan({ frames: 5.5 }), plan({ frames: MAX_FRAMES + 1 }), plan({ fps: 0 }), plan({ fps: Number.NaN })]) {
    assert.equal(typeof checkPlan(bad, 12), 'string', JSON.stringify(bad));
  }
  const held = checkPlan(plan({ frames: 11, hold: { at: 0.86, ms: 5000 } }), 12);
  assert.ok(typeof held !== 'string');
  assert.deepEqual(held.hold, { index: 9, ms: 5000 });
  // A hold at the very ends would sit on the still picture, which isn't sent: it moves inside.
  assert.equal((checkPlan(plan({ frames: 11, hold: { at: 0, ms: 1 } }), 12) as { hold: { index: number } }).hold.index, 1);
  assert.equal((checkPlan(plan({ frames: 11, hold: { at: 1, ms: 1 } }), 12) as { hold: { index: number } }).hold.index, 9);
});

test('a widget seen for the first time is not asked: starting up sets nothing off', () => {
  const s = new AnimationScheduler(() => 0);
  const asked: unknown[] = [];
  assert.deepEqual(s.next([widget({ asked })], 1000, 12), []);
  assert.equal(asked.length, 0);
});

test('idle questions come after the gap, and the next one waits for another gap', () => {
  const s = new AnimationScheduler(() => 0); // rnd 0: the shortest gap
  const asked: unknown[] = [];
  const w = widget({ asked, def: { animationGap: { minMs: 5000, maxMs: 9000 } } });
  s.next([w], 0, 12); // seen
  assert.deepEqual(s.next([w], 4999, 12), []);
  assert.equal(asked.length, 0);
  const due = s.next([w], 5000, 12);
  assert.equal(due.length, 1);
  assert.equal(due[0]!.play.plan.id, 'wag');
  assert.deepEqual(asked, [{ trigger: 'idle', prev: undefined }]);
  // Asked again only after another gap, even if the last answer was a plan.
  assert.deepEqual(s.next([w], 5001, 12), []);
  assert.equal(asked.length, 1);
  assert.equal(s.next([w], 10_000, 12).length, 1);
});

test('the default gap is used when the widget declares none, and rnd picks within it', () => {
  const asked: unknown[] = [];
  const hi = new AnimationScheduler(() => 0.999999);
  const w = widget({ asked });
  hi.next([w], 0, 12);
  assert.deepEqual(hi.next([w], DEFAULT_GAP.minMs, 12), [], 'with a high rnd it is not due at the minimum');
  assert.equal(hi.next([w], DEFAULT_GAP.maxMs, 12).length, 1);
});

test('a null answer is fine and schedules the next question just the same', () => {
  const s = new AnimationScheduler(() => 0);
  const asked: unknown[] = [];
  const w = widget({ asked, answer: () => null, def: { animationGap: { minMs: 1000, maxMs: 1000 } } });
  s.next([w], 0, 12);
  assert.deepEqual(s.next([w], 1000, 12), []);
  assert.deepEqual(s.next([w], 1500, 12), []);
  assert.equal(asked.length, 1);
  assert.deepEqual(s.next([w], 2000, 12), []);
  assert.equal(asked.length, 2);
});

test('a change of data or of a source asks with trigger data and the previous state, without waiting for the gap', () => {
  const s = new AnimationScheduler(() => 0);
  const asked: { trigger: string; prev: { data: unknown; sources: Record<string, unknown> } }[] = [];
  const before = widget({ asked: asked as unknown[] });
  s.next([before], 0, 12);
  const afterData = widget({ asked: asked as unknown[], data: { n: 2 }, sources: before.sources });
  assert.equal(s.next([afterData], 100, 12).length, 1);
  assert.equal(asked[0]!.trigger, 'data');
  assert.equal(asked[0]!.prev.data, before.data);
  s.ended('w1', 200);
  // Same data again: nothing changed, nothing asked.
  assert.deepEqual(s.next([afterData], 300, 12), []);
  assert.equal(asked.length, 1);
  // A source replaced: asked, with the old source in prev.
  const afterSource = widget({ asked: asked as unknown[], data: afterData.data, sources: { 'a/b': { v: 2 } } });
  assert.equal(s.next([afterSource], 400, 12).length, 1);
  assert.equal(asked[1]!.trigger, 'data');
  assert.deepEqual(asked[1]!.prev.sources, { 'a/b': { v: 1 } });
});

test('the cooldown holds a data reaction back after an animation ended', () => {
  const s = new AnimationScheduler(() => 0);
  const asked: unknown[] = [];
  const w0 = widget({ asked, def: { animationCooldownMs: 10_000, animationGap: { minMs: 1e9, maxMs: 1e9 } } });
  s.next([w0], 0, 12);
  const w1 = { ...w0, data: { n: 2 } };
  assert.equal(s.next([w1], 100, 12).length, 1);
  s.ended('w1', 1000);
  const w2 = { ...w0, data: { n: 3 } };
  assert.deepEqual(s.next([w2], 5000, 12), [], 'within the cooldown');
  assert.equal(asked.length, 1);
  const w3 = { ...w0, data: { n: 4 } };
  assert.equal(s.next([w3], 11_000, 12).length, 1, 'after it');
});

test('an invalid plan is reported and ignored, and a widget that throws is just not animated', () => {
  const bad: string[] = [];
  const s = new AnimationScheduler(() => 0, (type, why) => bad.push(`${type}: ${why}`));
  const w = widget({ answer: () => plan({ frames: 1 }), def: { animationGap: { minMs: 0, maxMs: 0 } } });
  s.next([w], 0, 12);
  assert.deepEqual(s.next([w], 1, 12), []);
  assert.equal(bad.length, 1);
  assert.match(bad[0]!, /test\/cat: frames must be/);
});

test('by default one animation per call, the one that waited longest goes first, and the other keeps its turn', () => {
  const s = new AnimationScheduler(() => 0);
  const mk = (id: string, gap: number) => widget({ instanceId: id, def: { animationGap: { minMs: gap, maxMs: gap } } });
  const a = mk('a', 10), b = mk('b', 5);
  s.next([a, b], 0, 12);
  // Both are due at 20; b has been due since 5 and a since 10: b first, though a is first on the page.
  assert.deepEqual(s.next([a, b], 20, 12).map((d) => d.animatable.instanceId), ['b']);
  // a still has its question pending, and gets it next.
  assert.deepEqual(s.next([a, b], 21, 12).map((d) => d.animatable.instanceId), ['a']);
  // Not shown for a while: when it shows again it is a first sight, not asked.
  s.next([a], 30, 12);
  assert.deepEqual(s.next([b], 100, 12), []);
});

test('with a higher limit, several are asked at once', () => {
  const s = new AnimationScheduler(() => 0);
  const gap = { animationGap: { minMs: 10, maxMs: 10 } };
  const list = ['a', 'b', 'c'].map((id) => widget({ instanceId: id, def: gap }));
  s.next(list, 0, 12, 2);
  assert.deepEqual(s.next(list, 10, 12, 2).map((d) => d.animatable.instanceId), ['a', 'b']);
  assert.deepEqual(s.next(list, 11, 12, 2).map((d) => d.animatable.instanceId), ['c']);
});

test('a data change that has to wait its turn is not lost, and it keeps the state from before it', () => {
  const s = new AnimationScheduler(() => 0);
  const asked: { id: string; trigger: string; prev: { data: unknown } | undefined }[] = [];
  const mk = (id: string, n: number) => widget({ instanceId: id, data: { n }, def: { animationGap: { minMs: 1e9, maxMs: 1e9 } }, ask: (trigger, _rnd, prev) => { asked.push({ id, trigger, prev }); return plan(); } } as Partial<Animatable>);
  s.next([mk('a', 1), mk('b', 1)], 0, 12);
  const changed = [mk('a', 2), mk('b', 2)];
  const first = s.next(changed, 100, 12);
  assert.equal(first.length, 1);
  // Same data now, nothing new changed, but the second widget's reaction is still owed.
  const second = s.next(changed, 200, 12);
  assert.equal(second.length, 1);
  assert.notEqual(second[0]!.animatable.instanceId, first[0]!.animatable.instanceId);
  assert.deepEqual(asked.map((x) => x.trigger), ['data', 'data']);
  assert.deepEqual((asked[1]!.prev!.data as { n: number }).n, 1, 'what it had before the change, not the same data');
});

// ---------- synchronized animations (animationSync) ----------

const GAP = { minMs: 15_000, maxMs: 40_000 };
/** A moment of today's epoch: what the slots are counted from. */
const T = Date.parse('2026-12-01T21:00:00Z');

test('sync: the key is the type and the options, whatever their order', () => {
  assert.equal(syncKey('cats/room', { room: 'estudio', projects: ['a', 'b'] }), syncKey('cats/room', { projects: ['a', 'b'], room: 'estudio' }));
  assert.notEqual(syncKey('cats/room', { room: 'estudio' }), syncKey('cats/room', { room: 'cocina' }));
  assert.notEqual(syncKey('cats/room', { room: 'estudio' }), syncKey('cats/other', { room: 'estudio' }));
  assert.notEqual(syncKey('cats/room', { projects: ['a', 'b'] }), syncKey('cats/room', { projects: ['b', 'a'] }), 'a list keeps its order');
});

test('sync: slots are uneven, within the gap, the middle of it on average, and the same from wherever they are looked for', () => {
  const key = syncKey('cats/room', { room: 'estudio' });
  let t = T;
  const slots: Slot[] = [];
  for (let i = 0; i < 400; i++) {
    const s = slotAfter(key, GAP, t);
    assert.ok(s.at > t);
    slots.push(s);
    t = s.at;
  }
  const gaps = slots.slice(1).map((s, i) => s.at - slots[i]!.at);
  for (const g of gaps) assert.ok(g >= GAP.minMs && g <= GAP.maxMs, `a gap of ${g} ms`);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  assert.ok(Math.abs(mean - 27_500) < 1500, `on average the middle of the gap (${Math.round(mean)} ms)`);
  assert.ok(new Set(gaps.map((g) => Math.round(g / 1000))).size > 10, 'not a fixed period');
  // From any moment, the next slot is one of the same ones.
  for (const s of slots.slice(1, 50)) {
    assert.deepEqual(slotAfter(key, GAP, s.at - 1), s);
    assert.equal(slotAt(key, GAP, s.k), s.at);
  }
  // Another key (other options) has slots of its own.
  const other = slotAfter(syncKey('cats/room', { room: 'cocina' }), GAP, T);
  assert.notEqual(other.at, slotAfter(key, GAP, T).at);
});

test('sync: slots are never closer than the lead, whatever the gap says', () => {
  const key = syncKey('t/w', {});
  const a = slotAfter(key, { minMs: 0, maxMs: 0 }, T);
  const b = slotAfter(key, { minMs: 0, maxMs: 0 }, a.at);
  assert.equal(b.at - a.at, SYNC_LEAD_MS);
});

test('sync: rnd comes from the key and the slot, and differs from slot to slot', () => {
  const key = syncKey('cats/room', {});
  const take = (r: () => number) => [r(), r(), r()];
  assert.deepEqual(take(syncRnd(key, 'idle', 7)), take(syncRnd(key, 'idle', 7)));
  assert.notDeepEqual(take(syncRnd(key, 'idle', 7)), take(syncRnd(key, 'idle', 8)));
  assert.notDeepEqual(take(syncRnd(key, 'idle', 7)), take(syncRnd(key, 'data', 7)));
  assert.notDeepEqual(take(syncRnd(key, 'idle', 7)), take(syncRnd(syncKey('cats/room', { room: 'x' }), 'idle', 7)));
  for (const v of take(syncRnd(key, 'idle', 7))) assert.ok(v >= 0 && v < 1);
});

/** A synchronized widget: what it was asked (when it starts, the first numbers of its rnd) goes to `asked`. */
function synced(asked: { trigger: string; now?: number; r: number[] }[], over: Partial<Animatable> = {}): Animatable {
  return widget({
    sync: syncKey('test/cat', {}),
    def: { animationGap: GAP },
    ask: (trigger, rnd, _prev, now) => {
      asked.push({ trigger, ...(now !== undefined ? { now } : {}), r: [rnd(), rnd()] });
      return plan();
    },
    ...over,
  });
}

test('sync: two screens that saw the widget at different times are asked at the same moment, with the same numbers, and play from the slot', () => {
  const key = syncKey('test/cat', {});
  // Different rnd, different first sight, different ticks: only Kiosko's clock is shared.
  const a = new AnimationScheduler(() => 0.1), b = new AnimationScheduler(() => 0.9);
  const askedA: { trigger: string; now?: number; r: number[] }[] = [], askedB: typeof askedA = [];
  const wa = synced(askedA), wb = synced(askedB, { instanceId: 'other-instance' });
  a.next([wa], T, 12);
  b.next([wb], T + 3_700, 12);
  const slot = slotAfter(key, GAP, T + 3_700 + SYNC_LEAD_MS);
  // Nothing until the slot's questions begin.
  assert.deepEqual(a.next([wa], slot.at - SYNC_LEAD_MS - 1, 12), []);
  const dueA = a.next([wa], slot.at - SYNC_LEAD_MS + 30, 12);
  const dueB = b.next([wb], slot.at - SYNC_LEAD_MS + 210, 12);
  assert.equal(dueA.length, 1);
  assert.equal(dueB.length, 1);
  assert.equal(dueA[0]!.at, slot.at);
  assert.equal(dueB[0]!.at, slot.at);
  assert.deepEqual(askedA, askedB, 'the same question');
  const r = syncRnd(key, 'idle', slot.k);
  assert.deepEqual(askedA[0], { trigger: 'idle', now: slot.at, r: [r(), r()] }, 'asked with the slot as now, and its numbers');
  // The next question is for the next slot, on both.
  const next = slotAfter(key, GAP, slot.at);
  a.ended(wa.instanceId, slot.at + 900, wa);
  assert.deepEqual(a.next([wa], next.at - SYNC_LEAD_MS - 1, 12), []);
  assert.equal(a.next([wa], next.at - SYNC_LEAD_MS, 12)[0]!.at, next.at);
});

test('sync: a widget seen inside a slot\'s questions waits for the next one; a slot asked too late is let go', () => {
  const key = syncKey('test/cat', {});
  const s = new AnimationScheduler(() => 0);
  const asked: { trigger: string; now?: number; r: number[] }[] = [];
  const w = synced(asked);
  const slot = slotAfter(key, GAP, T);
  s.next([w], slot.at - SYNC_LEAD_MS + 100, 12); // seen
  assert.deepEqual(s.next([w], slot.at - SYNC_LATE_MS - 1, 12), [], 'first sight: not this slot');
  const second = slotAfter(key, GAP, slot.at);
  // Busy until too close to it (another animation, a slow paint): this one goes, the next one stays.
  assert.deepEqual(s.next([w], second.at - SYNC_LATE_MS + 1, 12), []);
  assert.equal(asked.length, 0);
  const third = slotAfter(key, GAP, second.at);
  assert.equal(s.next([w], third.at - SYNC_LEAD_MS + 1, 12)[0]!.at, third.at);
});

test('sync: a data reaction starts on the grid, with numbers from that step, the same for screens that saw the change in it', () => {
  const key = syncKey('test/cat', {});
  const a = new AnimationScheduler(() => 0.3), b = new AnimationScheduler(() => 0.7);
  const askedA: { trigger: string; now?: number; r: number[] }[] = [], askedB: typeof askedA = [];
  const mk = (asked: typeof askedA, n: number) => synced(asked, { data: { n }, def: { animationGap: { minMs: 1e9, maxMs: 1e9 } } });
  const t0 = Math.ceil(T / SYNC_GRID_MS) * SYNC_GRID_MS;
  a.next([mk(askedA, 1)], t0, 12);
  b.next([mk(askedB, 1)], t0, 12);
  const dueA = a.next([mk(askedA, 2)], t0 + 20, 12);
  const dueB = b.next([mk(askedB, 2)], t0 + 230, 12);
  assert.equal(dueA[0]!.at, gridAfter(t0 + 20));
  assert.equal(dueA[0]!.at, t0 + SYNC_DATA_LEAD_MS + SYNC_GRID_MS);
  assert.equal(dueB[0]!.at, dueA[0]!.at);
  assert.equal(askedA[0]!.trigger, 'data');
  assert.deepEqual(askedA, askedB);
  const r = syncRnd(key, 'data', dueA[0]!.at / SYNC_GRID_MS);
  assert.deepEqual(askedA[0]!.r, [r(), r()]);
});

test('sync: off, nothing changes: the gap is random, rnd is the scheduler\'s, and there is no moment to start at', () => {
  const s = new AnimationScheduler(() => 0.5);
  const asked: { trigger: string; now?: number; r: number[] }[] = [];
  const w = synced(asked, { sync: undefined, def: { animationGap: { minMs: 1000, maxMs: 3000 } } });
  s.next([w], T, 12);
  assert.deepEqual(s.next([w], T + 1999, 12), []);
  const due = s.next([w], T + 2000, 12);
  assert.equal(due.length, 1);
  assert.equal(due[0]!.at, undefined);
  assert.deepEqual(asked, [{ trigger: 'idle', r: [0.5, 0.5] }]);
});
