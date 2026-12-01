import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodePatch, patchSize, readPatch, type Patch } from './patch.ts';

const bytes = (...v: number[]) => new Uint8Array(v);

const sample: Patch = {
  n: 0xfffffffe,
  width: 1920,
  height: 462,
  reset: true,
  steps: [
    { at: 0, parts: [{ x: 0, y: 0, w: 1920, h: 462, data: bytes(0xff, 0xd8, 1, 2, 3) }] },
    {
      at: 1_764_626_400_123,
      parts: [
        { x: 1776, y: 16, w: 144, h: 48, data: bytes(0xff, 0xd8, 9) },
        { x: 0, y: 448, w: 16, h: 14, data: bytes(0x89, 0x50) },
      ],
    },
    { at: 5, parts: [] },
  ],
};

test('PATCH: what is written reads back the same, times above 32 bits included', () => {
  const b = encodePatch(sample);
  assert.equal(b.length, patchSize(sample.steps));
  const r = readPatch(b);
  assert.ok(r);
  assert.equal(r.n, sample.n);
  assert.equal(r.reset, true);
  assert.deepEqual([r.width, r.height], [1920, 462]);
  assert.deepEqual(
    r.steps.map((s) => ({ at: s.at, parts: s.parts.map((p) => ({ ...p, data: [...p.data] })) })),
    sample.steps.map((s) => ({ at: s.at, parts: s.parts.map((p) => ({ ...p, data: [...p.data] })) })),
  );
});

test('PATCH: a part outside the picture is refused when writing and when reading', () => {
  assert.throws(() => encodePatch({ ...sample, steps: [{ at: 0, parts: [{ x: 1910, y: 0, w: 16, h: 16, data: bytes(1) }] }] }));
  const b = encodePatch({ ...sample, steps: [{ at: 0, parts: [{ x: 1904, y: 0, w: 16, h: 16, data: bytes(1) }] }] });
  // Make it 1 px wider than the picture.
  b[10 + 9 + 5] = 17;
  assert.equal(readPatch(b), null);
});

test('PATCH: cut short, bytes left over, no steps or a zero size: null', () => {
  const b = encodePatch(sample);
  assert.equal(readPatch(b.subarray(0, b.length - 1)), null);
  const longer = new Uint8Array(b.length + 1);
  longer.set(b);
  assert.equal(readPatch(longer), null);
  assert.equal(readPatch(bytes(0, 0, 0, 1, 0, 0, 0, 1, 0, 0)), null);
  assert.equal(readPatch(bytes(1, 2, 3)), null);
  assert.throws(() => encodePatch({ ...sample, steps: [] }));
});
