import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderWidget } from '@kiosko/sdk/testing';
import { AGENTS_SOURCE, HAPPY_MS, eyelids, kioskito, kioskitoMood } from './kioskito.ts';

const NOW = Date.UTC(2026, 11, 14, 10, 0);
const mood = (sessions: { state: string; since?: number }[], o: Partial<Parameters<typeof kioskitoMood>[0]> = {}) =>
  kioskitoMood({ face: 'auto', sessions: { sessions }, working: true, now: NOW, sleepOffHours: true, ...o });

test('kioskitoMood: an agent waiting for you comes first, then one that finished, then the hours', () => {
  assert.equal(mood([{ state: 'active' }, { state: 'permission' }]), 'wow');
  assert.equal(mood([{ state: 'waiting' }, { state: 'ready', since: NOW }]), 'wow');
  assert.equal(mood([{ state: 'ready', since: NOW - 60_000 }]), 'happy');
  assert.equal(mood([{ state: 'ready', since: NOW - HAPPY_MS - 1 }]), 'smile', 'pleased for a while, not for ever');
  assert.equal(mood([{ state: 'active' }]), 'smile');
  assert.equal(mood([], { working: false }), 'sleep');
  assert.equal(mood([], { working: false, sleepOffHours: false }), 'smile');
  assert.equal(mood([{ state: 'waiting' }], { working: false }), 'wow', 'an agent that waits wakes it up');
});

test('kioskitoMood: a fixed face wins, and no agents plugin is just a smile', () => {
  assert.equal(mood([{ state: 'waiting' }], { face: 'love' }), 'love');
  assert.equal(kioskitoMood({ face: 'auto', sessions: undefined, working: true, now: NOW, sleepOffHours: true }), 'smile');
  assert.equal(kioskitoMood({ face: 'auto', sessions: 'nonsense', working: true, now: NOW, sleepOffHours: true }), 'smile');
});

test('eyelids: a blink shuts both eyes halfway through and opens them again; a wink only the right one', () => {
  assert.deepEqual(eyelids('blink', 0), { left: 1, right: 1 });
  assert.ok(eyelids('blink', 0.5).left < 0.01 && eyelids('blink', 0.5).right < 0.01);
  assert.deepEqual(eyelids('blink', 1).left.toFixed(3), '1.000');
  assert.equal(eyelids('wink', 0.5).left, 1);
  assert.ok(eyelids('wink', 0.5).right < 0.01);
});

test('kioskito: every face paints inside its tile, on the 1.47" screen and on a panel tile', () => {
  for (const face of ['auto', 'smile', 'happy', 'wink', 'wow', 'love', 'sleep']) {
    for (const size of [{ w: 320, h: 172 }, { w: 172, h: 320 }, { w: 600, h: 200 }, { w: 60, h: 34 }]) {
      const r = renderWidget(kioskito, { options: { face }, size, now: NOW, sources: { [AGENTS_SOURCE]: { sessions: [] } } });
      assert.equal(r.outside, 0, `${face} at ${size.w}×${size.h}`);
    }
  }
});

test('kioskito: a change of mood hops; at rest an open-eyed face blinks or winks, a sleeping one does not', () => {
  const ask = (now: { sessions: unknown }, before?: { sessions: unknown }, rnd = 0.5) =>
    kioskito.animation!({
      options: { face: 'auto', sleepOffHours: true, glass: true },
      data: undefined,
      sources: { [AGENTS_SOURCE]: now },
      now: NOW,
      working: true,
      trigger: before ? 'data' : 'idle',
      ...(before ? { prev: { data: undefined, sources: { [AGENTS_SOURCE]: before } } } : {}),
      rnd: () => rnd,
      box: { x: 0, y: 0, w: 320, h: 172 },
    } as never);
  assert.equal(ask({ sessions: [{ state: 'waiting' }] }, { sessions: [{ state: 'active' }] })?.id, 'hop');
  assert.equal(ask({ sessions: [] })?.id, 'blink');
  assert.equal(ask({ sessions: [] }, undefined, 0.1)?.id, 'wink');
  assert.equal(ask({ sessions: [{ state: 'ready', since: NOW }] }), null, 'happy eyes are already shut');
});
