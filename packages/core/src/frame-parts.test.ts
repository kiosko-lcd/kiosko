import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CELL, cellsToRects, changedCells, cropPixels, gridOf, isFull, planParts, type Rect } from './frame-parts.ts';

const W = 200;
const H = 100;

function picture(w = W, h = H, fill = 10): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h * 4).fill(fill);
}

function paint(px: Uint8ClampedArray, w: number, r: Rect, v = 200): void {
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) px.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 4);
}

/** Every changed pixel is inside some rectangle. */
function covers(rects: Rect[], a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, h: number): boolean {
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2] && a[i + 3] === b[i + 3]) continue;
      if (!rects.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)) return false;
    }
  return true;
}

test('changed cells: none for the same picture, the cell of a changed pixel otherwise (the last ones cut short by the edges)', () => {
  const a = picture();
  assert.equal(changedCells(a, picture(), W, H).count, 0);
  const b = picture();
  paint(b, W, { x: 199, y: 99, w: 1, h: 1 });
  const { mask, count } = changedCells(a, b, W, H);
  const { cols, rows } = gridOf(W, H);
  assert.deepEqual({ cols, rows }, { cols: 13, rows: 7 });
  assert.equal(count, 1);
  assert.equal(mask[(rows - 1) * cols + cols - 1], 1);
});

test('changed cells: works on unaligned buffers too (byte by byte)', () => {
  const a = new Uint8ClampedArray(W * H * 4 + 1).subarray(1);
  const b = new Uint8ClampedArray(W * H * 4 + 1).subarray(1);
  b[(50 * W + 50) * 4 + 2] = 99;
  assert.equal(changedCells(a, b, W, H).count, 1);
});

test('rectangles: one per changed region, on the grid, covering every changed pixel', () => {
  const a = picture();
  const b = picture();
  paint(b, W, { x: 3, y: 3, w: 20, h: 10 });
  paint(b, W, { x: 150, y: 70, w: 30, h: 20 });
  const plan = planParts({ pixels: a, width: W, height: H }, b, W, H, { maxShare: 0.9 });
  assert.ok(plan && !plan.full);
  assert.equal(plan.rects.length, 2);
  for (const r of plan.rects) {
    assert.equal(r.x % CELL, 0);
    assert.equal(r.y % CELL, 0);
    assert.ok(r.x + r.w <= W && r.y + r.h <= H);
  }
  assert.ok(covers(plan.rects, a, b, W, H));
});

test('rectangles: an L shape stays two parts; neighbours close together merge into one', () => {
  const { cols, rows } = gridOf(W, H);
  const mask = new Uint8Array(cols * rows);
  // An L: a column of 4 cells and a row of 6 at its foot.
  for (let r = 0; r < 4; r++) mask[r * cols] = 1;
  for (let c = 0; c < 6; c++) mask[4 * cols + c] = 1;
  const rects = cellsToRects(mask, W, H);
  assert.equal(rects.length, 2);
  assert.equal(rects.reduce((n, r) => n + (r.w / CELL) * (r.h / CELL), 0), 10, 'no unchanged cell sent');
  // Two single cells side by side with a gap of one: one part.
  const m2 = new Uint8Array(cols * rows);
  m2[2 * cols + 2] = m2[2 * cols + 4] = 1;
  assert.deepEqual(cellsToRects(m2, W, H), [{ x: 32, y: 32, w: 48, h: 16 }]);
});

test('plan: nothing changed is null; no previous picture, a new size or too much change is the whole frame', () => {
  const a = picture();
  assert.equal(planParts({ pixels: a, width: W, height: H }, picture(), W, H), null);
  assert.deepEqual(planParts(null, a, W, H), { full: true, rects: [] });
  assert.deepEqual(planParts({ pixels: picture(100, 100), width: 100, height: 100 }, a, W, H), { full: true, rects: [] });
  const b = picture();
  paint(b, W, { x: 0, y: 0, w: 150, h: 80 });
  assert.equal(planParts({ pixels: a, width: W, height: H }, b, W, H)?.full, true);
  // Many scattered dots: more parts than allowed.
  const c = picture();
  for (let k = 0; k < 30; k++) paint(c, W, { x: (k % 6) * 33, y: Math.floor(k / 6) * 20, w: 1, h: 1 });
  assert.equal(planParts({ pixels: a, width: W, height: H }, c, W, H, { maxRects: 3, maxShare: 1 })?.full, true);
});

test('crop and isFull', () => {
  const p = picture(4, 4, 0);
  paint(p, 4, { x: 1, y: 1, w: 2, h: 2 }, 7);
  const out = cropPixels(p, 4, { x: 1, y: 1, w: 2, h: 2 });
  assert.equal(out.length, 16);
  assert.ok(out.every((v) => v === 7));
  assert.equal(isFull({ width: 4, height: 4, parts: [{ x: 0, y: 0, w: 4, h: 4, data: new Uint8Array() }] }), true);
  assert.equal(isFull({ width: 4, height: 4, parts: [{ x: 0, y: 0, w: 4, h: 2, data: new Uint8Array() }] }), false);
});
