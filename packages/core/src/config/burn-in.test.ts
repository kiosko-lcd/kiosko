import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BURN_IN, burnInRisk, fixBurnIn } from './burn-in.ts';
import { normalize } from './normalize.ts';
import type { Screen } from './model.ts';

const tile = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h, widgets: [{ id: `w-${id}`, type: 'core/clock' }] });
const grid = { cols: 12, rows: 6, gap: 6, padding: 6 };
/** A screen with these pages (tile boxes) and pixel shift. */
function screen(pages: { tiles: ReturnType<typeof tile>[]; durationMs?: number; enabled?: boolean }[], pixelShift = { enabled: true, amplitude: 2, periodMs: 480_000 }, extra: Record<string, unknown> = {}): Screen {
  const raw = { screens: [{ id: 's', name: 'S', width: 960, height: 480, device: { driver: 'file', path: '/tmp/x.jpg' }, pixelShift, pages: pages.map((p, i) => ({ id: `p${i}`, name: `P${i}`, grid, ...p })), ...extra }] };
  return normalize(raw).screens[0]!;
}
const asym = [tile('a', 0, 0, 6, 6), tile('b', 6, 0, 2, 6), tile('c', 8, 0, 4, 6)];

test('burn-in: one still layout with the default 2 px shift is a risk, with both fixes', () => {
  const r = burnInRisk(screen([{ tiles: asym }]));
  assert.deepEqual(r, { stillMs: null, shift: 'weak', fixes: ['mirror', 'shift'] });
  assert.equal(burnInRisk(screen([{ tiles: asym }], { enabled: false, amplitude: 2, periodMs: 480_000 }))?.shift, 'off');
});

test('burn-in: no risk when the screen is off, empty, shifts enough, or its layout changes often', () => {
  assert.equal(burnInRisk(screen([{ tiles: asym }], undefined, { enabled: false })), null, 'off');
  assert.equal(burnInRisk(screen([{ tiles: [] }])), null, 'nothing drawn');
  assert.equal(burnInRisk(screen([{ tiles: asym }], { enabled: true, amplitude: BURN_IN.shiftPx, periodMs: 120_000 })), null, 'shift big enough');
  const other = [tile('d', 0, 0, 12, 3), tile('e', 0, 3, 12, 3)];
  assert.equal(burnInRisk(screen([{ tiles: asym, durationMs: 60_000 }, { tiles: other, durationMs: 60_000 }])), null, 'two layouts taking turns');
});

test('burn-in: pages with the same layout count as one; a long turn is a risk', () => {
  // Two pages, same boxes, different widgets: the edges never move.
  assert.equal(burnInRisk(screen([{ tiles: asym, durationMs: 30_000 }, { tiles: asym.map((t) => ({ ...t, id: `${t.id}2`, widgets: [{ id: `w2-${t.id}`, type: 'core/date' }] })), durationMs: 30_000 }]))?.stillMs, null);
  // Two layouts, one of them on for an hour.
  const other = [tile('d', 0, 0, 12, 3), tile('e', 0, 3, 12, 3)];
  const r = burnInRisk(screen([{ tiles: asym, durationMs: 3_600_000 }, { tiles: other, durationMs: 30_000 }]));
  assert.equal(r?.stillMs, 3_600_000);
  assert.deepEqual(r?.fixes, ['shift'], 'a mirrored page only for a screen of one page');
  // Same layout three times in a row around the loop's end: the run adds up.
  const r2 = burnInRisk(screen([{ tiles: asym, durationMs: 300_000 }, { tiles: other, durationMs: 30_000 }, { tiles: asym, durationMs: 300_000 }, { tiles: asym, durationMs: 300_000 }]));
  assert.equal(r2?.stillMs, 900_000);
  // A disabled page doesn't take turns.
  assert.equal(burnInRisk(screen([{ tiles: asym }, { tiles: other, enabled: false }]))?.stillMs, null);
});

test('burn-in: a symmetric layout gets no mirrored page, only the shift', () => {
  const sym = [tile('a', 0, 0, 12, 3), tile('b', 0, 3, 6, 3), tile('c', 6, 3, 6, 3)];
  assert.deepEqual(burnInRisk(screen([{ tiles: sym }]))?.fixes, ['shift']);
});

test('burn-in: each fix takes the risk away', () => {
  const s = screen([{ tiles: asym }]);
  fixBurnIn(s, 'mirror');
  assert.equal(s.pages.length, 2);
  assert.deepEqual(s.pages.map((p) => p.durationMs), [BURN_IN.turnMs, BURN_IN.turnMs]);
  assert.deepEqual(s.pages[1]!.tiles.map((t) => [t.x, t.w]), [[6, 6], [4, 2], [0, 4]], 'mirrored left to right');
  const ids = s.pages.flatMap((p) => [p.id, ...p.tiles.flatMap((t) => [t.id, ...t.widgets.map((w) => w.id)])]);
  assert.equal(new Set(ids).size, ids.length, 'new ids for the copy');
  assert.equal(burnInRisk(s), null);
  const t = screen([{ tiles: asym }]);
  fixBurnIn(t, 'shift');
  assert.deepEqual(t.pixelShift, BURN_IN.shift);
  assert.equal(burnInRisk(t), null);
});
