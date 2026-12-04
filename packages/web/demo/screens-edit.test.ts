import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceConfig, Screen } from '@kiosko/core/model';
import { moveScreen } from '../src/views/screens-edit.ts';

/** A screen with two pages (the second pinned), two tiles with widgets, and an interlude. */
function screen(device: DeviceConfig = { driver: 'virtual' }): Screen {
  const w = (id: string) => ({ id, type: 'core/clock', options: { format: 'HH:mm' } });
  return {
    id: 'old-screen',
    name: 'Trofeo',
    enabled: true,
    width: 1920,
    height: 462,
    rotate: 0,
    device,
    pages: [
      { id: 'old-page-a', name: 'A', grid: { cols: 12, rows: 4, gap: 8, pad: 8 }, tiles: [{ id: 'old-tile-1', x: 0, y: 0, w: 6, h: 4, widgets: [w('old-w-1'), w('old-w-2')] }] },
      { id: 'old-page-b', name: 'B', grid: { cols: 12, rows: 4, gap: 8, pad: 8 }, tiles: [{ id: 'old-tile-2', x: 6, y: 0, w: 6, h: 4, widgets: [w('old-w-3')] }] },
    ],
    pinnedPage: 'old-page-b',
    interludes: [{ id: 'old-interlude', type: 'cats/parade', enabled: true, everyMs: 900_000, maxSeconds: 30, options: {} }],
    pixelShift: { enabled: true, amplitude: 2, periodMs: 480_000 },
    sleepWhenIdle: false,
    jpegQuality: 90,
    maxBytes: 0,
    maxFps: 12,
  } as unknown as Screen;
}

test('order: a screen goes to the place asked, the rest keep theirs', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const ids = (l: { id: string }[] | null) => l?.map((x) => x.id).join('');
  assert.equal(ids(moveScreen(list, 'c', 0)), 'cabd');
  assert.equal(ids(moveScreen(list, 'a', 3)), 'bcda');
  assert.equal(ids(moveScreen(list, 'b', 2)), 'acbd');
  assert.equal(ids(moveScreen(list, 'd', 2)), 'abdc');
  // Past either end: the end. Where it already is, or a screen that isn't there: nothing moves.
  assert.equal(ids(moveScreen(list, 'b', -5)), 'bacd');
  assert.equal(ids(moveScreen(list, 'b', 99)), 'acdb');
  assert.equal(moveScreen(list, 'b', 1), null);
  assert.equal(moveScreen(list, 'a', -1), null);
  assert.equal(moveScreen(list, 'z', 0), null);
  // The list given is left as it was (the store's undo keeps it).
  assert.equal(ids(list), 'abcd');
});

test('order: the screens keep everything but their place', () => {
  const list = [screen(), { ...screen(), id: 'other' }];
  const moved = moveScreen(list, 'other', 0)!;
  assert.equal(moved[0], list[1]);
  assert.equal(moved[1], list[0]);
});
