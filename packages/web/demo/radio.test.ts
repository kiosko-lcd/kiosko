import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radioGroup, radioStep, tabStop } from '../src/forms/radio.ts';

const all = (n: number) => Array.from({ length: n }, () => true);

test('radio keys: the arrows go to the next and the previous radio, round from one end to the other', () => {
  const four = all(4);
  assert.equal(radioStep('ArrowRight', 0, four), 1);
  assert.equal(radioStep('ArrowDown', 2, four), 3);
  assert.equal(radioStep('ArrowLeft', 2, four), 1);
  assert.equal(radioStep('ArrowUp', 1, four), 0);
  // The pattern goes round (as a browser's own radios do).
  assert.equal(radioStep('ArrowRight', 3, four), 0);
  assert.equal(radioStep('ArrowDown', 3, four), 0);
  assert.equal(radioStep('ArrowLeft', 0, four), 3);
  assert.equal(radioStep('ArrowUp', 0, four), 3);
});

test('radio keys: Home and End, the first and the last', () => {
  assert.equal(radioStep('Home', 2, all(4)), 0);
  assert.equal(radioStep('End', 1, all(4)), 3);
  // Already there: still that one (the key is the group's, nothing to choose).
  assert.equal(radioStep('Home', 0, all(4)), 0);
});

test('radio keys: right to left, ← and → swap; ↑ and ↓ do not', () => {
  assert.equal(radioStep('ArrowLeft', 0, all(3), true), 1);
  assert.equal(radioStep('ArrowRight', 0, all(3), true), 2);
  assert.equal(radioStep('ArrowDown', 0, all(3), true), 1);
  assert.equal(radioStep('ArrowUp', 0, all(3), true), 2);
});

test('radio keys: a radio that cannot be chosen is passed over', () => {
  const some = [true, false, true, false];
  assert.equal(radioStep('ArrowRight', 0, some), 2);
  assert.equal(radioStep('ArrowRight', 2, some), 0);
  assert.equal(radioStep('ArrowLeft', 0, some), 2);
  assert.equal(radioStep('Home', 2, [false, true, true]), 1);
  assert.equal(radioStep('End', 0, [true, true, false]), 1);
  // The only one that can be: it stays there.
  assert.equal(radioStep('ArrowRight', 1, [false, true, false]), 1);
  assert.equal(radioStep('ArrowRight', 0, [false, false]), null);
});

test('radio keys: other keys, and an empty group, are not the group\'s', () => {
  for (const key of ['Enter', ' ', 'Tab', 'Escape', 'a', 'PageDown']) assert.equal(radioStep(key, 1, all(3)), null, key);
  assert.equal(radioStep('ArrowRight', 0, []), null);
});

test('radio Tab stop: the chosen radio, else the first', () => {
  assert.equal(tabStop(2, 4), 2);
  assert.equal(tabStop(-1, 4), 0);
  // An index the group no longer has (a radio gone): the first, so the group is still reached.
  assert.equal(tabStop(5, 4), 0);
  const g = radioGroup([false, false, true]);
  assert.deepEqual([0, 1, 2].map(g.tabIndex), [-1, -1, 0]);
  const none = radioGroup([false, false]);
  assert.deepEqual([0, 1].map(none.tabIndex), [0, -1]);
});
