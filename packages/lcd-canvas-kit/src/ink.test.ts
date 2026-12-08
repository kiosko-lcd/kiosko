/**
 * Text kept inside its box by its ink: painted for real, with fonts whose
 * letters reach past their advance (DejaVu's "T" and "J", a serif italic),
 * and every pixel outside counted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { clearTextCache, drawClipped, drawTracked, fitSize, measureInk, measureTracked, registerFontFiles, truncate, wrapLines, type TextOpts } from './text.ts';

/** DejaVu from `dejavu-fonts-ttf` (installed with Kiosko), else the system's. */
function dejavu(file: string): string {
  try {
    const p = join(dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json')), 'ttf', file);
    if (existsSync(p)) return p;
  } catch {
    /* not installed here */
  }
  return `/usr/share/fonts/truetype/dejavu/${file}`;
}

const FONTS = {
  InkSans: dejavu('DejaVuSansCondensed.ttf'),
  InkBold: dejavu('DejaVuSansCondensed-Bold.ttf'),
  InkMono: dejavu('DejaVuSansMono.ttf'),
  InkSerif: dejavu('DejaVuSerif.ttf'),
  InkItalic: dejavu('DejaVuSerifCondensed-Italic.ttf'),
};
const ready = registerFontFiles(FONTS).length === 0;
const skip = ready ? false : 'DejaVu fonts missing';

const W = 400;
const H = 80;

/** Pixels painted (alpha over 24, as the SDK's check counts) left of `from` and right of `to`. */
function spill(g: SKRSContext2D, from: number, to: number): { left: number; right: number } {
  const px = g.getImageData(0, 0, W, H).data;
  let left = 0;
  let right = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (px[(y * W + x) * 4 + 3]! <= 24) continue;
      if (x < from) left++;
      else if (x >= to) right++;
    }
  return { left, right };
}

const fresh = () => {
  const g = createCanvas(W, H).getContext('2d');
  return g;
};

/** Texts that start or end with letters that paint past their advance in some font. */
const TEXTS = ['Tap to undo', 'Jedes Jahr', 'just', 'Ajuste', 'yesterday', 'Tt', 'fff', 'Wave', 'J', 'jr', 'T.', '0123', 'Tipp f'];
const LOOKS: TextOpts[] = [
  { size: 30, family: 'InkSans' },
  { size: 13, family: 'InkSans' },
  { size: 30, family: 'InkBold' },
  { size: 22, family: 'InkMono' },
  { size: 30, family: 'InkSerif' },
  { size: 30, family: 'InkItalic' },
  { size: 26, family: 'InkBold', smallCaps: true, tracking: 2 },
  { size: 9, family: 'InkItalic', tracking: 1 },
];

test('with ink, a text painted from x stays right of x and within the width it measures, whatever the font', { skip }, () => {
  for (const o of LOOKS)
    for (const text of TEXTS) {
      const g = fresh();
      const x = 40;
      const w = drawTracked(g, text, x, 50, { ...o, ink: true, color: '#fff' });
      assert.equal(w, measureTracked(g, text, { ...o, ink: true }), 'drawn as wide as measured');
      assert.deepEqual(spill(g, x, Math.ceil(x + w)), { left: 0, right: 0 }, `${text} ${JSON.stringify(o)}`);
    }
});

test('with ink, right-aligned ends at x and centred keeps its ink around x', { skip }, () => {
  for (const o of LOOKS)
    for (const text of TEXTS) {
      const right = fresh();
      const w = drawTracked(right, text, 300, 50, { ...o, ink: true, align: 'right', color: '#fff' });
      assert.deepEqual(spill(right, Math.floor(300 - w), 300), { left: 0, right: 0 }, `right: ${text} ${JSON.stringify(o)}`);
      const centre = fresh();
      const c = drawTracked(centre, text, 200, 50, { ...o, ink: true, align: 'center', color: '#fff' });
      assert.deepEqual(spill(centre, Math.floor(200 - c / 2), Math.ceil(200 + c / 2)), { left: 0, right: 0 }, `centre: ${text} ${JSON.stringify(o)}`);
    }
});

test('without ink some of those texts do paint outside their advance: what the option is for', { skip }, () => {
  let outside = 0;
  for (const o of LOOKS)
    for (const text of TEXTS) {
      const g = fresh();
      const w = drawTracked(g, text, 40, 50, { ...o, color: '#fff' });
      const s = spill(g, 40, Math.ceil(40 + w));
      outside += s.left + s.right;
    }
  assert.ok(outside > 0);
  // DejaVu Sans Condensed's "T" starts a pixel before its origin.
  assert.ok(measureInk(fresh(), 'Tap', { size: 30, family: 'InkSans' }).left >= 1);
});

test('truncate, fitSize, drawClipped and wrapLines with ink keep the ink inside the width', { skip }, () => {
  for (const o of LOOKS)
    for (const max of [30, 55, 90, 140]) {
      const ink = { ...o, ink: true, color: '#fff' };
      for (const text of ['Tap to undo it before the timer ends', 'Jedes Jahr am selben Tag', 'yesterday, just after lunch']) {
        const cut = truncate(fresh(), text, max, ink);
        const g = fresh();
        drawTracked(g, cut, 20, 50, ink);
        assert.deepEqual(spill(g, 20, 20 + max), { left: 0, right: 0 }, `truncate ${max}: ${cut} ${JSON.stringify(o)}`);
        const clipped = fresh();
        drawClipped(clipped, text, 20 + max, 50, max, { ...ink, align: 'right' });
        assert.deepEqual(spill(clipped, 20, 20 + max), { left: 0, right: 0 }, `drawClipped right ${max}: ${JSON.stringify(o)}`);
        const size = fitSize(fresh(), text.split(' ')[0]!, max, ink, 4);
        const fitted = fresh();
        if (measureTracked(fitted, text.split(' ')[0]!, { ...ink, size }) <= max) {
          drawTracked(fitted, text.split(' ')[0]!, 20, 60, { ...ink, size });
          assert.deepEqual(spill(fitted, 20, 20 + max), { left: 0, right: 0 }, `fitSize ${max}: ${JSON.stringify(o)}`);
        }
        for (const line of wrapLines(fresh(), text, Math.max(max, 60), 4, ink)) {
          const wrapped = fresh();
          drawTracked(wrapped, line, 20, 50, ink);
          assert.deepEqual(spill(wrapped, 20, 20 + Math.max(max, 60)), { left: 0, right: 0 }, `wrapLines: ${line} ${JSON.stringify(o)}`);
        }
      }
    }
});

test('measureInk: the advance and what reaches past it, above and below the baseline', { skip }, () => {
  const g = fresh();
  const o = { size: 30, family: 'InkSans' };
  const m = measureInk(g, 'Jog', o);
  assert.equal(m.advance, measureTracked(g, 'Jog', o));
  assert.equal(m.width, m.left + m.advance + m.right);
  assert.ok(m.ascent >= 20 && m.ascent <= 30, `${m.ascent}`);
  assert.ok(m.descent >= 4 && m.descent <= 10, `the g goes under: ${m.descent}`);
  assert.equal(measureInk(g, 'ace', o).descent, 0, 'nothing under the baseline');
  assert.deepEqual(measureInk(g, '', o), { left: 0, right: 0, ascent: 0, descent: 0, advance: 0, width: 0 });
  // A space reaches nothing: a text ending in one ends where its last letter's ink does.
  assert.equal(measureInk(g, 'T ', o).right, 0);
  // Letters inside the text count too: an italic "f" between two narrow letters.
  const italic = { size: 30, family: 'InkItalic' };
  assert.ok(measureInk(g, 'if', italic).right > 0, 'the italic f hangs past its advance');
});

test('with ink, a text that paints within its advance is placed and measured as without', { skip }, () => {
  const g = fresh();
  const o = { size: 30, family: 'InkSans' };
  const m = measureInk(g, 'mono', o);
  assert.equal(m.left + m.right, 0);
  assert.equal(measureTracked(g, 'mono', { ...o, ink: true }), measureTracked(g, 'mono', o));
});

test('ink is measured once per font and character', { skip }, () => {
  const g = fresh();
  clearTextCache();
  let asked = 0;
  const measure = g.measureText.bind(g);
  (g as unknown as { measureText: typeof measure }).measureText = (t: string) => (asked++, measure(t));
  const o = { size: 21, family: 'InkSans' };
  measureInk(g, 'banana', o);
  const first = asked;
  measureInk(g, 'banana', o);
  measureTracked(g, 'banana', { ...o, ink: true });
  assert.equal(asked, first, 'nothing measured again');
  // And measuring leaves the context's alignment as it was.
  g.textAlign = 'center';
  measureInk(g, 'kiwi', o);
  drawTracked(g, 'kiwi', 10, 10, { ...o, ink: true });
  assert.equal(g.textAlign, 'center');
});
