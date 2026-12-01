import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScreenClock } from './clock.ts';

test('clock: the offset comes from the fastest exchange; unknown until an answer', () => {
  const c = new ScreenClock();
  assert.equal(c.offset, null);
  assert.equal(c.toScreen(Date.now() + 1000), 0, 'unknown clock: at once');
  // The screen's clock reads Kiosko's epoch minus 1e12 (a time since boot).
  const truth = -1_000_000_000_000;
  const epoch = 1_764_626_400_000;
  // A slow exchange (400 ms, all of it on the way back) and a fast one (10 ms, even).
  const slow = c.ask(1000, epoch);
  assert.ok(c.answer({ k: slow.k, d: epoch + truth + 0 }, 1400));
  assert.ok(Math.abs(c.offset! - (truth - 200)) < 1, 'one sample: its estimate');
  const fast = c.ask(2000, epoch + 1000);
  assert.ok(c.answer({ k: fast.k, d: epoch + 1000 + truth + 5 }, 2010));
  assert.ok(Math.abs(c.offset! - truth) < 1, 'the fast one wins');
  assert.equal(c.uncertaintyMs, 5);
  assert.equal(c.toScreen(epoch + 5000, epoch + 1000), epoch + 5000 + truth);
  assert.equal(c.toScreen(epoch, epoch + 1000), 0, 'past: at once');
});

test('clock: answers it did not ask for, slow ones and junk are ignored; asks quickly at first, then every 15 s', () => {
  const c = new ScreenClock({ maxRttMs: 500 });
  assert.equal(c.answer({ k: 99, d: 1 }, 0), false);
  const a = c.ask(0, 0);
  assert.equal(c.answer({ k: a.k, d: 'x' }, 10), false);
  const b = c.ask(0, 0);
  assert.equal(c.answer({ k: b.k, d: 5 }, 900), false, 'over maxRttMs');
  assert.equal(c.answer({ k: b.k, d: 5 }, 10), false, 'answered once already');
  c.reset();
  assert.equal(c.due(0), true);
  c.ask(0, 0);
  assert.equal(c.due(100), false);
  assert.equal(c.due(300), true);
  c.ask(300, 0);
  c.ask(600, 0);
  assert.equal(c.due(1000), false);
  assert.equal(c.due(15_600), true);
});

test('clock: old samples are forgotten (clocks drift)', () => {
  const c = new ScreenClock({ maxAgeMs: 1000 });
  const a = c.ask(0, 0);
  c.answer({ k: a.k, d: 100 }, 2);
  const b = c.ask(5000, 5000);
  c.answer({ k: b.k, d: 5000 + 300 + 10 }, 5020);
  assert.ok(Math.abs(c.offset! - 300) < 1);
});
