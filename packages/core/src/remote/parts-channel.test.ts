import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FramePart } from '../frame-parts.ts';
import { PartsChannel } from './parts-channel.ts';

const W = 320;
const H = 640;
const bytes = (n: number) => new Uint8Array(n);
const part = (x: number, y: number, w: number, h: number, n: number): FramePart => ({ x, y, w, h, data: bytes(n) });

test('channel: parts adding up to a few whole frames ask for a new whole one', () => {
  const ch = new PartsChannel();
  const now = 1_000_000;
  ch.push({ width: W, height: H, parts: [part(0, 0, W, H, 20_000)] }, now);
  assert.equal(ch.tooBig(now), false);
  // Ticks in different places (none covering another), due now.
  for (let k = 0; k < 10; k++) ch.push({ width: W, height: H, parts: [part(0, 32 * k, 32, 32, 16_000)] }, now);
  assert.equal(ch.tooBig(now), true, '160 KB of parts over a 20 KB frame');
});

test('channel: an animation sent ahead is not cut by a whole frame, however big it is; once played it counts', () => {
  const ch = new PartsChannel();
  const now = 1_000_000;
  ch.push({ width: W, height: H, parts: [part(0, 0, W, H, 20_000)] }, now);
  // 36 frames of a ball crossing a tile, each with the moment it is shown.
  for (let k = 0; k < 36; k++) ch.push({ width: W, height: H, at: now + 250 + 83 * k, parts: [part(16 * (k % 10), 64, 64, 64, 8_000)] }, now);
  assert.equal(ch.tooBig(now), false, 'what is still to come does not count: a whole frame now would make the screen drop it');
  assert.equal(ch.tooBig(now + 250 + 83 * 36), true, 'played, and not covered by later parts: it counts');
});
