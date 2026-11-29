import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { ColorMode } from '@kiosko/sdk';
import { BAYER8, changedRect, encodePng, formatFits, imageSize, pack, paletteOf, quantize, strideOf, unpackToRgba, unwrapFrame, wrapFrame } from './frame-adapt.ts';

const MONO: ColorMode = { kind: 'mono' };
const GRAY4: ColorMode = { kind: 'gray', levels: 4 };
const SPECTRA6: ColorMode = { kind: 'palette', colors: ['#000000', '#FFFFFF', '#C8281E', '#E6C800', '#1E3C9B', '#28783C'] };

/** RGBA pixels of a gray picture, from rows of luma values. */
function gray(rows: number[][]): { px: Uint8ClampedArray; w: number; h: number } {
  const h = rows.length, w = rows[0]!.length;
  const px = new Uint8ClampedArray(w * h * 4);
  rows.flat().forEach((v, i) => px.set([v, v, v, 255], i * 4));
  return { px, w, h };
}
const flat = (v: number, w: number, h: number) => gray(Array.from({ length: h }, () => Array(w).fill(v)));
const rgb = (c: [number, number, number], w: number, h: number) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([...c, 255], i * 4);
  return px;
};

test('the Bayer matrix: every threshold once, the classic 2×2 order in its corner', () => {
  const sorted = [...BAYER8].map((t) => t * 64 - 0.5).sort((a, b) => a - b);
  assert.deepEqual(sorted, Array.from({ length: 64 }, (_, k) => k));
  // [[0, 2], [3, 1]] at the 8×8 scale: 0, 32, 48, 16.
  assert.deepEqual([BAYER8[0], BAYER8[1], BAYER8[8], BAYER8[9]].map((t) => t! * 64 - 0.5), [0, 32, 48, 16]);
});

test('ordered: black, white and the 4-gray lattice come out exact, with no dots', () => {
  for (const v of [0, 255]) assert.ok(quantize(flat(v, 16, 16).px, 16, 16, MONO, 'ordered').every((k) => k === (v ? 1 : 0)));
  // 85 and 170 are levels 1 and 2 of 4 grays: the ink theme's grays, never dithered.
  for (const [v, k] of [[0, 0], [85, 1], [170, 2], [255, 3]] as const) assert.ok(quantize(flat(v, 16, 16).px, 16, 16, GRAY4, 'ordered').every((x) => x === k), `gray ${v}`);
});

test('ordered: a flat gray becomes an even pattern with its share of white in every 8×8 block', () => {
  const { px, w, h } = flat(128, 16, 16);
  const out = quantize(px, w, h, MONO, 'ordered');
  for (const [bx, by] of [[0, 0], [8, 0], [0, 8], [8, 8]] as const) {
    let white = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) white += out[(by + y) * w + bx + x]!;
    assert.equal(white, 32, 'half of each block');
  }
  // The same in every block: the pattern depends on the place only (a change elsewhere doesn't move it).
  const block = (bx: number, by: number) => Array.from({ length: 64 }, (_, i) => out[(by + (i >> 3)) * w + bx + (i & 7)]);
  assert.deepEqual(block(8, 8), block(0, 0));
  // A light gray near white snaps to it (the span covers the middle of the step only).
  assert.ok(quantize(flat(245, 16, 16).px, 16, 16, MONO, 'ordered').every((k) => k === 1));
});

test('ordered: a change in one corner changes nothing elsewhere', () => {
  const a = flat(100, 32, 32);
  const b = flat(100, 32, 32);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) b.px.set([20, 20, 20, 255], (y * 32 + x) * 4);
  const qa = quantize(a.px, 32, 32, MONO, 'ordered'), qb = quantize(b.px, 32, 32, MONO, 'ordered');
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (x >= 4 || y >= 4) assert.equal(qb[y * 32 + x], qa[y * 32 + x], `${x},${y}`);
});

test('ordered: the soft rim of a letter takes the nearest level, not a column of loose dots', () => {
  // A black stroke on white with a 51 % anti-aliased edge, 16 rows down.
  const rows = Array.from({ length: 16 }, () => [255, 255, 131, 0, 0, 255, 255, 255]);
  const { px, w, h } = gray(rows);
  const out = quantize(px, w, h, MONO, 'ordered');
  // 51 %: nearer white; the same in every row (dithered, it alternated row by row).
  for (let y = 0; y < h; y++) assert.equal(out[y * w + 2], 1, 'the rim, all the way down, one colour');
  assert.ok(quantize(gray(Array.from({ length: 16 }, () => [255, 255, 100, 0, 0, 255])).px, 6, 16, MONO, 'ordered').filter((_, i) => i % 6 === 2).every((k) => k === 0));
});

test('Floyd–Steinberg: a known row, and a flat gray keeps its average', () => {
  // 128 → white (err -127), 72.4 → black, 159.7 → white, 86.3 → black.
  const { px } = gray([[128, 128, 128, 128]]);
  assert.deepEqual([...quantize(px, 4, 1, MONO, 'floyd-steinberg')], [1, 0, 1, 0]);
  const f = flat(64, 64, 64);
  const out = quantize(f.px, 64, 64, MONO, 'floyd-steinberg');
  const white = out.reduce((a, k) => a + k, 0) / out.length;
  assert.ok(Math.abs(white - 64 / 255) < 0.02, `${white}`);
});

test('Atkinson drops a quarter of the error: flat areas go further towards black and white', () => {
  const f = flat(32, 64, 64);
  const fs = quantize(f.px, 64, 64, MONO, 'floyd-steinberg').reduce((a, k) => a + k, 0);
  const at = quantize(f.px, 64, 64, MONO, 'atkinson').reduce((a, k) => a + k, 0);
  assert.ok(at < fs, `${at} < ${fs}`);
  assert.ok(quantize(flat(255, 8, 8).px, 8, 8, MONO, 'atkinson').every((k) => k === 1));
});

test('none: the nearest level, as a threshold', () => {
  const { px } = gray([[0, 100, 130, 255]]);
  assert.deepEqual([...quantize(px, 4, 1, MONO, 'none')], [0, 0, 1, 1]);
  assert.deepEqual([...quantize(px, 4, 1, GRAY4, 'none')], [0, 1, 2, 3]);
});

test('transparent pixels are taken over white paper', () => {
  const px = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
  assert.deepEqual([...quantize(px, 2, 1, MONO, 'none')], [1, 0]);
});

test('a palette: its own colours exactly, a gray as black and white dots (not the green near it)', () => {
  const pal = paletteOf(SPECTRA6)!;
  pal.forEach((c, k) => assert.ok(quantize(rgb(c, 8, 8), 8, 8, SPECTRA6, 'ordered').every((x) => x === k), `colour ${k}`));
  const out = quantize(rgb([128, 128, 128], 16, 16), 16, 16, SPECTRA6, 'ordered');
  const share = (k: number) => out.filter((x) => x === k).length / out.length;
  assert.ok(share(5) < 0.35, `green ${share(5)}`);
  assert.ok(share(0) > 0 && share(1) > 0, `black ${share(0)}, white ${share(1)}`);
  const mean = [...out].reduce((a, k) => a + 0.2126 * pal[k]![0] + 0.7152 * pal[k]![1] + 0.0722 * pal[k]![2], 0) / out.length;
  assert.ok(Math.abs(mean - 128) < 25, `luma ${mean}`);
  // Error diffusion over a palette keeps the average too.
  const fs = quantize(rgb([200, 40, 30], 32, 32), 32, 32, SPECTRA6, 'floyd-steinberg');
  assert.ok(fs.filter((k) => k === 2).length / fs.length > 0.8, 'mostly the red');
});

test('which formats carry which colours', () => {
  assert.ok(formatFits('mono1', MONO) && formatFits('mono1', { kind: 'gray', levels: 2 }));
  assert.ok(!formatFits('mono1', GRAY4) && !formatFits('gray8', SPECTRA6) && !formatFits('index8', { kind: 'rgb' }));
  assert.ok(formatFits('gray8', GRAY4) && formatFits('index8', SPECTRA6) && formatFits('png', SPECTRA6) && formatFits('rgba', { kind: 'rgb' }));
});

test('packing: 1-bit rows padded to bytes, leftmost pixel in the high bit, 1 = white', () => {
  // 10 × 2: row 0 alternates starting white, row 1 all black but the last pixel.
  const idx = new Uint8Array([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(strideOf('mono1', 10), 2);
  assert.deepEqual([...pack(idx, 10, 2, MONO, 'mono1')], [0b10101010, 0b10000000, 0, 0b01000000]);
  assert.deepEqual([...pack(new Uint8Array([0, 1, 2, 3]), 4, 1, GRAY4, 'gray8')], [0, 85, 170, 255]);
  assert.deepEqual([...pack(new Uint8Array([2, 5]), 2, 1, SPECTRA6, 'index8')], [2, 5]);
  assert.deepEqual([...pack(new Uint8Array([2]), 1, 1, SPECTRA6, 'rgba')], [0xc8, 0x28, 0x1e, 255]);
  // And back, for the editor's picture of the frame.
  assert.deepEqual([...unpackToRgba(Buffer.from([0b10000000]), 'mono1', 2, 1, MONO)], [255, 255, 255, 255, 0, 0, 0, 255]);
});

/** The IHDR of a PNG: bit depth and colour type. */
const ihdr = (png: Buffer) => ({ depth: png[24], type: png[25], w: png.readUInt32BE(16), h: png.readUInt32BE(20) });

test('a PNG as small as the colours: 1 bit, 2-bit gray, indexed; and it decodes to the same picture', async () => {
  const w = 13, h = 5;
  const idx = Uint8Array.from({ length: w * h }, (_, i) => (i * 7) % 2);
  const mono = encodePng(idx, w, h, MONO);
  assert.deepEqual(ihdr(mono), { depth: 1, type: 0, w, h });
  const g4 = encodePng(Uint8Array.from({ length: w * h }, (_, i) => i % 4), w, h, GRAY4);
  assert.deepEqual(ihdr(g4), { depth: 2, type: 0, w, h });
  const pal = encodePng(Uint8Array.from({ length: w * h }, (_, i) => i % 6), w, h, SPECTRA6);
  assert.deepEqual(ihdr(pal), { depth: 4, type: 3, w, h });
  // 3 grays don't fall on 2-bit values: 8-bit gray.
  assert.equal(ihdr(encodePng(new Uint8Array(4), 2, 2, { kind: 'gray', levels: 3 })).depth, 8);
  for (const [png, color, src] of [[mono, MONO, idx], [g4, GRAY4, Uint8Array.from({ length: w * h }, (_, i) => i % 4)], [pal, SPECTRA6, Uint8Array.from({ length: w * h }, (_, i) => i % 6)]] as const) {
    const img = await loadImage(png);
    const c = createCanvas(w, h);
    c.getContext('2d').drawImage(img, 0, 0);
    const got = c.getContext('2d').getImageData(0, 0, w, h).data;
    const want = pack(src, w, h, color, 'rgba');
    for (let i = 0; i < w * h * 4; i++) assert.ok(Math.abs(got[i]! - want[i]!) <= 1, `pixel ${i >> 2}`);
  }
  // An 800×480 page in 1 bit is a few KB.
  assert.ok(encodePng(new Uint8Array(800 * 480).fill(1), 800, 480, MONO).length < 2000);
});

test('what changed: the box around the differences, by whole bytes in 1 bit', () => {
  const a = Buffer.alloc(4 * 3), b = Buffer.from(a);
  assert.equal(changedRect(a, b, 'gray8', 4, 3), null);
  b[1 * 4 + 2] = 9;
  b[2 * 4 + 1] = 9;
  assert.deepEqual(changedRect(a, b, 'gray8', 4, 3), { x: 1, y: 1, w: 2, h: 2 });
  const m1 = Buffer.alloc(2 * 2), m2 = Buffer.from(m1);
  m2[1 * 2 + 1] = 0b00000100; // pixel 13 of row 1, in the second byte (pixels 8-15 of a 12-wide row: clipped to 11)
  assert.deepEqual(changedRect(m1, m2, 'mono1', 12, 2), { x: 8, y: 1, w: 4, h: 1 });
  const r1 = Buffer.alloc(3 * 4), r2 = Buffer.from(r1);
  r2[2 * 4 + 3] = 1;
  assert.deepEqual(changedRect(r1, r2, 'rgba', 3, 1), { x: 2, y: 0, w: 1, h: 1 });
});

test('the frame between the runner and the device: wrapped and back, and plain pictures measured', () => {
  const data = Buffer.from([1, 2, 3]);
  const w = unwrapFrame(wrapFrame({ format: 'mono1', width: 20, height: 1, stride: 3, data }))!;
  assert.deepEqual({ ...w, data: [...w.data] }, { format: 'mono1', width: 20, height: 1, stride: 3, data: [1, 2, 3] });
  assert.equal(unwrapFrame(Buffer.from('frame-1')), null);
  const c = createCanvas(31, 17);
  assert.deepEqual(imageSize(c.toBuffer('image/png')), { width: 31, height: 17 });
  assert.deepEqual(imageSize(c.toBuffer('image/jpeg')), { width: 31, height: 17 });
  assert.equal(imageSize(Buffer.from('nope')), null);
});
