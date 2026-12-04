import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceConfig, Screen } from '@kiosko/core/model';
import { copyName, duplicateScreen, freshIds, moveScreen } from '../src/views/screens-edit.ts';

/** Ids as a counter makes them: `screen-1`, `page-2`… so a test can tell old from new. */
const counter = () => {
  let n = 0;
  return (prefix: string) => `${prefix}-${++n}`;
};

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

/** Every id a screen has: its own, its pages', tiles', widgets' and interludes'. */
const idsOf = (s: Screen) => [s.id, ...s.pages.flatMap((p) => [p.id, ...p.tiles.flatMap((t) => [t.id, ...t.widgets.map((w) => w.id)])]), ...(s.interludes ?? []).map((i) => i.id)];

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

test('new ids: the screen, its pages, tiles, widgets and interludes; the pinned page follows its page', () => {
  const s = screen();
  const copy = freshIds(s, counter());
  const before = idsOf(s);
  const after = idsOf(copy);
  assert.equal(after.length, before.length);
  assert.equal(new Set(after).size, after.length, 'no id twice');
  assert.ok(after.every((id) => !before.includes(id)), `an old id is left: ${after.filter((id) => before.includes(id))}`);
  assert.equal(copy.pinnedPage, copy.pages[1]!.id);
  assert.match(copy.id, /^screen-/);
  assert.match(copy.pages[0]!.tiles[0]!.widgets[0]!.id, /^w-/);
  // A deep copy: the original keeps its ids, and changing the copy leaves it alone.
  assert.deepEqual(idsOf(s), before);
  copy.pages[0]!.tiles[0]!.widgets[0]!.options.format = 'h:mm';
  assert.equal(s.pages[0]!.tiles[0]!.widgets[0]!.options.format, 'HH:mm');
  // What isn't an id is the same.
  assert.equal(copy.pages[0]!.tiles[0]!.w, 6);
  assert.equal(copy.interludes[0]!.type, 'cats/parade');
});

test('new ids: a screen without interludes or a pinned page', () => {
  const s = screen();
  delete (s as Partial<Screen>).interludes;
  delete s.pinnedPage;
  const copy = freshIds(s, counter());
  assert.equal(copy.pinnedPage, undefined);
  assert.equal(copy.interludes, undefined);
});

test('duplicate: the same pages and settings, new ids, its own name', () => {
  const s = screen();
  const { screen: copy, connection } = duplicateScreen(s, 'Trofeo (copy)', counter());
  assert.equal(copy.name, 'Trofeo (copy)');
  assert.equal(connection, null);
  assert.deepEqual(copy.device, { driver: 'virtual' });
  assert.equal(copy.pages.length, 2);
  assert.equal(copy.pages[1]!.name, 'B');
  assert.equal(copy.maxFps, s.maxFps);
  assert.ok(idsOf(copy).every((id) => !idsOf(s).includes(id)));
});

test('duplicate: a paired screen leaves its key and uid (and its panel) behind; the copy is virtual', () => {
  const paired: DeviceConfig[] = [
    { driver: 'remote', uid: 'esp-uid', id: 'KIO-7F3A', key: 'secret-key', pq: true, host: '192.168.1.40' },
    { driver: 'browser', uid: 'tab-uid', id: 'TAB-1', key: 'secret-key-2' },
    { driver: 'usb', serial: 'ABC123' },
    { driver: 'trcc', url: 'http://127.0.0.1:9000', deviceKey: 'dk' },
    { driver: 'file', dir: '/run/panel' },
  ];
  for (const device of paired) {
    const s = screen(device);
    const { screen: copy, connection } = duplicateScreen(s, 'Copy', counter());
    assert.equal(connection, device.driver);
    assert.deepEqual(copy.device, { driver: 'virtual' });
    const json = JSON.stringify(copy);
    for (const secret of ['esp-uid', 'secret-key', 'tab-uid', 'secret-key-2', 'ABC123', 'dk', '/run/panel']) assert.ok(!json.includes(secret), `${device.driver}: the copy has ${secret}`);
    // The original is untouched.
    assert.deepEqual(s.device, device);
  }
});

test('copy names: the first free one, and a copy of a copy numbered after its original', () => {
  const copy = (name: string, n: number) => (n === 1 ? `${name} (copy)` : `${name} (copy ${n})`);
  assert.equal(copyName('ESP32', ['ESP32'], copy), 'ESP32 (copy)');
  assert.equal(copyName('ESP32', ['ESP32', 'ESP32 (copy)'], copy), 'ESP32 (copy 2)');
  assert.equal(copyName('ESP32', ['ESP32', 'ESP32 (copy)', 'ESP32 (copy 2)'], copy), 'ESP32 (copy 3)');
  // A gap is filled.
  assert.equal(copyName('ESP32', ['ESP32', 'ESP32 (copy 2)'], copy), 'ESP32 (copy)');
  // Copying a copy: "ESP32 (copy 2)", never "ESP32 (copy) (copy)".
  assert.equal(copyName('ESP32 (copy)', ['ESP32', 'ESP32 (copy)'], copy), 'ESP32 (copy 2)');
  assert.equal(copyName('ESP32 (copy 2)', ['ESP32', 'ESP32 (copy)', 'ESP32 (copy 2)'], copy), 'ESP32 (copy 3)');
  assert.equal(copyName('ESP32 (copy 5)', ['ESP32', 'ESP32 (copy 5)'], copy), 'ESP32 (copy)');
  // A name that only looks like a copy (its original isn't there) is a name like any other.
  assert.equal(copyName('Panel (copy)', ['Panel (copy)'], copy), 'Panel (copy) (copy)');
  // In another language's words.
  const es = (name: string, n: number) => (n === 1 ? `${name} (copia)` : `${name} (copia ${n})`);
  assert.equal(copyName('Salón (copia)', ['Salón', 'Salón (copia)'], es), 'Salón (copia 2)');
});
