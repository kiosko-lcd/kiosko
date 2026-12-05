import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOUCH_DEFAULTS, screenTouch } from './config/model.ts';
import { normalize } from './config/store.ts';
import { normalizeTouch } from './config/normalize.ts';
import { FrameSeqs, readTap } from './remote/screen-input.ts';
import { CONFIRM_MS, GlassRing, TAP_ECHO_MS, TAP_GAP_MS, TapGate, decideTap, describeTap, sameWidget, tileAt, toPage, widgetPoint, type FrameLook, type GlassRecord, type TapScene } from './touch.ts';
import type { ShownWidget } from './compositor.ts';

// ---------- coordinates ----------

const SHIFTLESS = { x: 0, y: 0 };

test('toPage: a point of the frame as sent, back on the page, for every turn Kiosko paints at', () => {
  const look = { width: 100, height: 50, shift: SHIFTLESS };
  // The page's top-left corner, a point near it, and one near its bottom-right, as each turn puts them on the frame.
  assert.deepEqual(toPage(10, 5, { ...look, turn: 0 }, 'frame'), { x: 10, y: 5 });
  // 90°: the page's top-left goes to the frame's top-right (the frame is 50 × 100).
  assert.deepEqual(toPage(45, 10, { ...look, turn: 90 }, 'frame'), { x: 10, y: 5 });
  assert.deepEqual(toPage(90, 45, { ...look, turn: 180 }, 'frame'), { x: 10, y: 5 });
  // 270°: the page's top-left goes to the frame's bottom-left.
  assert.deepEqual(toPage(5, 90, { ...look, turn: 270 }, 'frame'), { x: 10, y: 5 });
  // Off the frame: none (a 90° frame is 50 wide).
  assert.equal(toPage(60, 10, { ...look, turn: 90 }, 'frame'), null);
  assert.equal(toPage(-1, 10, { ...look, turn: 0 }, 'frame'), null);
  assert.equal(toPage(Number.NaN, 10, { ...look, turn: 0 }, 'frame'), null);
});

test('toPage: the anti burn-in shift is taken away; the editor\'s picture is the page, not turned', () => {
  const look = { width: 100, height: 50, turn: 90, shift: { x: 2, y: -1 } };
  // The editor's picture: the turn is not undone, only the shift.
  assert.deepEqual(toPage(10, 5, look, 'page'), { x: 8, y: 6 });
  assert.equal(toPage(100, 5, look, 'page'), null, 'the page is 100 wide');
  assert.deepEqual(toPage(45, 10, look, 'frame'), { x: 8, y: 6 });
});

test('tileAt: the tile whose rectangle has the point; none in a gap', () => {
  const tiles = [
    { id: 'a', rect: { x: 0, y: 0, w: 50, h: 50 }, shown: 'w1' },
    { id: 'b', rect: { x: 60, y: 0, w: 40, h: 50 }, shown: 'w2' },
  ];
  assert.equal(tileAt({ tiles }, { x: 49.9, y: 10 })?.id, 'a');
  assert.equal(tileAt({ tiles }, { x: 55, y: 10 }), null);
  assert.equal(tileAt({ tiles }, { x: 60, y: 49 })?.id, 'b');
});

// ---------- the frames kept ----------

const look = (o: Partial<FrameLook> = {}): FrameLook => ({ kind: 'page', page: 'p1', tiles: [], shift: SHIFTLESS, width: 100, height: 50, turn: 0, taps: 0, ...o });
const rec = (seq: number, at: number, o: Partial<FrameLook> = {}, infoAt = at): GlassRecord => ({ seq, look: look(o), handedAt: at, sentAt: at, infoAt });

test('GlassRing: the frames of the last seconds and the one before them, however old; found by number or by the editor\'s frame', () => {
  const ring = new GlassRing(2000);
  ring.push(rec(1, 0));
  ring.push(rec(2, 100_000));
  // A still page: the only frame, kept for minutes.
  ring.prune(500_000);
  assert.deepEqual(ring.records.map((r) => r.seq), [2]);
  ring.push(rec(3, 500_000));
  ring.push(rec(4, 501_000));
  ring.push(rec(5, 503_500));
  // 3 went more than 2 s ago, but 4 was on the glass then: kept.
  assert.deepEqual(ring.records.map((r) => r.seq), [4, 5]);
  assert.equal(ring.indexOf(5), 1);
  assert.equal(ring.indexOf(3), -1);
  assert.equal(ring.indexAt(501_000), 0);
  // Two frames with one number (a device that skipped an equal frame): the newest.
  ring.push(rec(5, 503_600));
  assert.equal(ring.indexOf(5), 2);
});

test('TapGate: taps closer than 150 ms count once, and no more than 4 a second', () => {
  const g = new TapGate();
  assert.equal(g.admit(1000), 'ok');
  assert.equal(g.admit(1000 + TAP_GAP_MS - 1), 'debounce');
  assert.equal(g.admit(1200), 'ok');
  assert.equal(g.admit(1400), 'ok');
  assert.equal(g.admit(1600), 'ok');
  assert.equal(g.admit(1800), 'rate', 'a fifth within the second');
  assert.equal(g.admit(2250), 'ok', 'a second later, again');
});

// ---------- what a tap does ----------

const TILES = [
  { id: 'stack', rect: { x: 0, y: 0, w: 50, h: 50 }, shown: 'w1', pool: ['w1', 'w2', 'w3'] },
  { id: 'one', rect: { x: 50, y: 0, w: 50, h: 50 }, shown: 'solo' },
];

/** A scene where the frames are `records`, the touched one the last unless said, settled long ago unless said. */
function scene(records: GlassRecord[], o: Partial<TapScene> = {}): TapScene {
  return { records, index: records.length - 1, glassAt: (r) => r.sentAt ?? r.handedAt, touch: { ...TOUCH_DEFAULTS }, now: 100_000, alert: null, interlude: null, confirm: null, pages: ['p1', 'p2', 'p3'], ...o };
}
const tapAt = (x: number, y: number, downAt = 100_000) => ({ x, y, space: 'frame' as const, downAt });

test('decideTap: a widget of a stack goes to the next; a lone widget, or the background, to the next page', () => {
  const s = scene([rec(1, 0, { tiles: TILES })]);
  assert.deepEqual(decideTap(tapAt(10, 10), s), { do: 'stack', tile: 'stack', from: 'w1', to: 'w2', back: false, x: 10, y: 10 });
  assert.deepEqual(decideTap(tapAt(60, 10), s), { do: 'page', from: 'p1', to: 'p2', back: false, tile: 'one', x: 60, y: 10 });
  // The last widget goes round to the first; the last page too.
  const last = scene([rec(1, 0, { page: 'p3', tiles: [{ ...TILES[0]!, shown: 'w3' }] })]);
  assert.equal((decideTap(tapAt(10, 10), last) as { to: string }).to, 'w1');
  assert.equal((decideTap(tapAt(90, 40), last) as { to: string }).to, 'p1');
  // One page only: nothing.
  assert.deepEqual(decideTap(tapAt(60, 10), scene([rec(1, 0, { tiles: TILES })], { pages: ['p1'] })), { do: 'ignore', why: 'onePage', x: 60, y: 10 });
});

test('decideTap: in order, an alert goes first, then waking, then an interlude, then the tile', () => {
  const alert = { id: 'smoke', critical: false, dismissible: true };
  assert.deepEqual(decideTap(tapAt(10, 10), scene([rec(1, 0, { kind: 'alert', alert })], { alert })), { do: 'alert', alert: 'smoke', dismiss: true, x: 10, y: 10 });
  // Asleep: awake, and nothing else (the tile under the finger is not touched).
  assert.equal(decideTap(tapAt(10, 10), scene([rec(1, 0, { kind: 'sleep', tiles: TILES })])).do, 'wake');
  // Dimmed for the night: the same, on a page.
  assert.equal(decideTap({ ...tapAt(10, 10), dimmed: true }, scene([rec(1, 0, { tiles: TILES })])).do, 'wake');
  // An alert goes before the night.
  assert.equal(decideTap({ ...tapAt(10, 10), dimmed: true }, scene([rec(1, 0, { kind: 'alert', alert })], { alert })).do, 'alert');
  const interlude = { type: 'fun/fish', play: false };
  assert.equal(decideTap(tapAt(10, 10), scene([rec(1, 0, { kind: 'interlude', interlude })], { interlude })).do, 'interlude');
  // One being played from the Play page is the player's.
  const played = { type: 'fun/doom', play: true };
  assert.deepEqual(decideTap(tapAt(10, 10), scene([rec(1, 0, { kind: 'interlude', interlude: played })], { interlude: played })), { do: 'ignore', why: 'playing', x: 10, y: 10 });
  // Kiosko's own card and boot animation: nothing.
  assert.equal((decideTap(tapAt(10, 10), scene([rec(1, 0, { kind: 'interlude', interlude: { type: 'kiosko/welcome', play: false } })])) as { why: string }).why, 'welcome');
  // Black, switched off or no page: nothing to do.
  assert.equal((decideTap(tapAt(10, 10), scene([rec(1, 0, { kind: 'black', page: null })])) as { why: string }).why, 'black');
});

test('decideTap: alerts that ignore taps, that can\'t be dismissed, and a critical one that takes two taps', () => {
  const alert = { id: 'fire', critical: true, dismissible: true };
  const frames = [rec(1, 0, { kind: 'alert', alert })];
  assert.deepEqual(decideTap(tapAt(1, 1), scene(frames, { alert })), { do: 'alert', alert: 'fire', dismiss: false, x: 1, y: 1 });
  assert.deepEqual(decideTap(tapAt(1, 1), scene(frames, { alert, confirm: { alert: 'fire', until: 100_000 + CONFIRM_MS } })), { do: 'alert', alert: 'fire', dismiss: true, x: 1, y: 1 });
  // Too late for the second: it asks again.
  assert.equal((decideTap(tapAt(1, 1), scene(frames, { alert, confirm: { alert: 'fire', until: 99_999 } })) as { dismiss: boolean }).dismiss, false);
  const stuck = { id: 'leak', critical: false, dismissible: false };
  assert.equal((decideTap(tapAt(1, 1), scene([rec(1, 0, { kind: 'alert', alert: stuck })], { alert: stuck })) as { why: string }).why, 'notDismissible');
  const none = scene([rec(1, 0, { kind: 'alert', alert })], { alert, touch: { ...TOUCH_DEFAULTS, alerts: 'none' } });
  assert.equal((decideTap(tapAt(1, 1), none) as { why: string }).why, 'alertsOff');
});

test('decideTap: the change window: an alert that just came is not dismissed, nor one that came after the finger went down', () => {
  const alert = { id: 'smoke', critical: false, dismissible: true };
  // On the glass 300 ms before the finger: not read yet.
  const fresh = [rec(1, 99_000, { tiles: TILES }), rec(2, 99_700, { kind: 'alert', alert })];
  assert.equal((decideTap(tapAt(1, 1), scene(fresh, { alert })) as { why: string }).why, 'settle');
  // 0.8 s: read.
  assert.equal(decideTap(tapAt(1, 1), scene([rec(1, 99_000, { tiles: TILES }), rec(2, 99_200, { kind: 'alert', alert })], { alert })).do, 'alert');
  // The finger went down on the page; the alert came on the way.
  const after = [rec(1, 90_000, { tiles: TILES }), rec(2, 99_950, { kind: 'alert', alert })];
  assert.equal((decideTap(tapAt(10, 10), scene(after, { alert, index: 0 })) as { why: string }).why, 'settle');
  // Another alert over it since: nothing.
  const other = { id: 'leak', critical: false, dismissible: true };
  assert.equal((decideTap(tapAt(1, 1), scene([rec(1, 0, { kind: 'alert', alert })], { alert: other })) as { why: string }).why, 'settle');
  // settleMs 0: no window.
  assert.equal(decideTap(tapAt(1, 1), scene(fresh, { alert, touch: { ...TOUCH_DEFAULTS, settleMs: 0 } })).do, 'alert');
});

test('decideTap: the change window: a page or a stack that turned by itself comes back; an alert gone or a screen awake leaves it alone', () => {
  // The rotation went from p1 to p2 400 ms before the finger: back to p1.
  const turned = [rec(1, 90_000, { page: 'p1', tiles: TILES }), rec(2, 99_600, { page: 'p2', tiles: TILES })];
  assert.deepEqual(decideTap(tapAt(10, 10), scene(turned)), { do: 'page', from: 'p2', to: 'p1', back: true, x: 10, y: 10 });
  // The stack of the tapped tile turned: that tile goes back; the other tile turning doesn't matter.
  const stack = [rec(1, 90_000, { tiles: TILES }), rec(2, 99_500, { tiles: [{ ...TILES[0]!, shown: 'w2' }, TILES[1]!] })];
  assert.deepEqual(decideTap(tapAt(10, 10), scene(stack)), { do: 'stack', tile: 'stack', from: 'w2', to: 'w1', back: true, x: 10, y: 10 });
  assert.equal(decideTap(tapAt(60, 10), scene(stack)).do, 'page');
  // An alert went, an interlude ended, the screen woke by itself: nothing on what is left.
  for (const before of [{ kind: 'alert' as const, alert: { id: 'a', critical: false, dismissible: true } }, { kind: 'interlude' as const, interlude: { type: 'x/y', play: false } }, { kind: 'sleep' as const }]) {
    const frames = [rec(1, 90_000, before), rec(2, 99_800, { tiles: TILES })];
    assert.equal((decideTap(tapAt(10, 10), scene(frames)) as { why: string }).why, 'settle', before.kind);
  }
  // Long enough ago (0.7 s): it acts on what is there.
  assert.equal((decideTap(tapAt(60, 10), scene([rec(1, 90_000, { page: 'p1', tiles: TILES }), rec(2, 99_200, { page: 'p2', tiles: TILES })])) as { to: string }).to, 'p3');
});

test('decideTap: a change a tap made is not "by itself": the next tap acts on what it brought', () => {
  const frames = [rec(1, 90_000, { page: 'p1', tiles: TILES, taps: 0 }), rec(2, 99_900, { page: 'p2', tiles: TILES, taps: 1 })];
  assert.equal((decideTap(tapAt(60, 10), scene(frames)) as { to: string }).to, 'p3');
  // The same with a widget a tap chose.
  const stack = [rec(1, 90_000, { tiles: TILES, taps: 2 }), rec(2, 99_900, { tiles: [{ ...TILES[0]!, shown: 'w2' }, TILES[1]!], taps: 3 })];
  assert.equal((decideTap(tapAt(10, 10), scene(stack)) as { to: string }).to, 'w3');
});

test('decideTap: when each frame reached the glass is its ACK, not when it was handed over', () => {
  // Handed 2 s before, but on the glass (ACKed) only 300 ms before the finger.
  const frames = [rec(1, 90_000, { page: 'p1', tiles: TILES }), rec(2, 98_000, { page: 'p2', tiles: TILES })];
  const ack = new Map([[2, 99_700]]);
  assert.equal((decideTap(tapAt(10, 10), scene(frames, { glassAt: (r) => ack.get(r.seq) ?? r.handedAt })) as { back: boolean }).back, true);
});

test('decideTap: a frame no longer kept, none at all, a point off the frame', () => {
  assert.equal((decideTap(tapAt(1, 1), scene([rec(1, 0)], { index: -1 })) as { why: string }).why, 'late');
  assert.equal((decideTap(tapAt(1, 1), scene([], { index: -1 })) as { why: string }).why, 'noFrame');
  assert.deepEqual(decideTap(tapAt(100, 1), scene([rec(1, 0)])), { do: 'ignore', why: 'outside' });
});

test('decideTap: on a turned panel, the tile is found where the page has it', () => {
  // A page 100 × 50 painted at 270° (a 50 × 100 frame): the tile "one" (right half of the page) is at the top of the frame.
  const frames = [rec(1, 0, { tiles: TILES, turn: 270 })];
  assert.equal((decideTap(tapAt(25, 10), scene(frames)) as { tile?: string }).tile, 'one');
  assert.equal((decideTap(tapAt(25, 90), scene(frames)) as { tile?: string }).tile, 'stack');
});

test('describeTap: a line for the log', () => {
  assert.equal(describeTap({ result: 'page', at: 1000, x: 3, y: 4, to: 'p2', until: 61_000 }), 'tap at 3,4: page p2 for 60 s');
  assert.equal(describeTap({ result: 'ignored', why: 'settle', at: 0 }), 'tap ignored: settle');
});

// ---------- which frame a screen names ----------

test('FrameSeqs: a message\'s number names the newest frame it carried; when a frame showed, by its ACK or a later one\'s', () => {
  let now = 1000;
  const f = new FrameSeqs(10_000, () => now);
  assert.equal(f.hand(), 1);
  f.went(7, 1);
  now = 1100;
  f.acked(7);
  // Frames 2 and 3 handed; 2 replaced before it went: a PATCH numbered 8 carries 3.
  f.hand();
  f.hand();
  f.went(8, 3);
  now = 1300;
  f.acked(8);
  assert.equal(f.seqOf(7), 1);
  assert.equal(f.seqOf(8), 3);
  assert.equal(f.seqOf(9), null);
  assert.equal(f.shownAt(1), 1100);
  assert.equal(f.shownAt(2), 1300, 'never shown itself: when the one after it was');
  assert.equal(f.shownAt(4), null);
  // Long after, the last one is still on the glass: kept.
  now = 60_000;
  f.went(9, 4);
  assert.equal(f.seqOf(8), 3);
  assert.equal(f.seqOf(7), null);
});

test('readTap: a tap as a screen sends it, checked; junk and frames not sent lately are left out', () => {
  const seqOf = (n: number) => (n === 5 ? 42 : null);
  assert.deepEqual(readTap({ k: 'tap', x: 10.5, y: 3, n: 5, age: 120.4 }, seqOf), { kind: 'tap', x: 10.5, y: 3, seq: 42, age: 120 });
  assert.equal(readTap({ k: 'tap', x: 1, y: 1, n: 6, age: 0 }, seqOf), null, 'a frame not sent lately');
  for (const bad of [null, [], 'tap', { k: 'press', x: 1, y: 1, n: 5 }, { k: 'tap', x: -1, y: 1, n: 5 }, { k: 'tap', x: 1, y: 'a', n: 5 }, { k: 'tap', x: 1, y: 1, n: 5.5 }, { k: 'tap', x: 1, y: 1, n: -1 }, { k: 'tap', x: 1e9, y: 1, n: 5 }, { k: 'tap', x: 1, y: 1 }]) assert.equal(readTap(bad, seqOf), null, JSON.stringify(bad));
  assert.equal(readTap({ k: 'tap', x: 1, y: 1, n: 5, age: 1e9 }, seqOf)?.age, 60_000, 'age kept within a minute');
  assert.equal(readTap({ k: 'tap', x: 1, y: 1, n: 5 }, seqOf)?.age, 0);
});

// ---------- the config ----------

test('screen.touch: only what is right is kept, within bounds; the defaults fill the rest', () => {
  assert.deepEqual(normalizeTouch({ mode: 'all', holdMs: 10, wakeMs: 5_000.4, settleMs: 9_000, alerts: 'none', feedback: false, junk: 1 }), { touch: { mode: 'all', holdMs: 1000, wakeMs: 5000, settleMs: 3000, alerts: 'none', feedback: false, junk: 1 } }, 'a key it does not know is kept as written');
  assert.deepEqual(normalizeTouch({ mode: 'maybe', holdMs: 'x' }), {});
  assert.deepEqual(normalizeTouch(null), {});
  const s = normalize({ screens: [{ id: 's', touch: { settleMs: 0 } }] }).screens[0]!;
  assert.deepEqual(s.touch, { settleMs: 0 });
  assert.deepEqual(screenTouch(s), { ...TOUCH_DEFAULTS, settleMs: 0 });
  assert.equal(screenTouch({}).mode, 'navigate');
  assert.equal(normalize({ screens: [{ id: 's' }] }).screens[0]!.touch, undefined, 'no touch written unless set');
});

// ---------- T2: the widget under the finger ----------

/**
 * A card 100 × 50 at the page's origin: a 10 px padding all round and a
 * 10 px title, so the widget fills x 10–90, y 20–40 of the page; zoomed 2×,
 * its box (what `render` paints in) is half that.
 */
const widget = (o: Partial<ShownWidget> = {}): ShownWidget => ({
  instance: 'w1',
  type: 't/w',
  box: { x: 10, y: 20, w: 40, h: 10 },
  outer: { x: 10, y: 20, w: 80, h: 20 },
  zoom: 2,
  tap: true,
  acts: false,
  options: {},
  data: undefined,
  sources: {},
  view: undefined,
  ...o,
});
const card = (w: Partial<ShownWidget> = {}, more: object = {}) => [{ id: 'card', rect: { x: 0, y: 0, w: 100, h: 50 }, shown: 'w1', widget: widget(w), ...more }];

test('widgetPoint: a page point in the widget\'s area, in the coordinates its render paints in (zoom undone) and as fractions; none on the title or padding', () => {
  assert.deepEqual(widgetPoint(widget(), { x: 50, y: 30 }), { x: 30, y: 25, fx: 0.5, fy: 0.5 });
  assert.deepEqual(widgetPoint(widget(), { x: 10, y: 20 }), { x: 10, y: 20, fx: 0, fy: 0 });
  assert.equal(widgetPoint(widget(), { x: 50, y: 15 }), null, 'the title');
  assert.equal(widgetPoint(widget(), { x: 5, y: 30 }), null, 'the padding');
  assert.equal(widgetPoint(widget(), { x: 95, y: 45 }), null);
});

test('decideTap T2: on the widget, its tap is asked with where and how long it had been on the glass; on the title, the tile\'s', () => {
  const s = scene([rec(1, 98_000, { tiles: card() })]);
  const d = decideTap(tapAt(50, 30), s);
  assert.equal(d.do, 'widget');
  if (d.do !== 'widget') return;
  assert.deepEqual([d.tile, d.widget.instance, d.event.x, d.event.y, d.event.fx, d.event.fy, d.event.changedMs, d.event.at], ['card', 'w1', 30, 25, 0.5, 0.5, 2000, 100_000]);
  assert.deepEqual(d.box, { x: 10, y: 20, w: 40, h: 10 });
  // On the card's title: what the tile does (alone: the next page).
  assert.equal(decideTap(tapAt(50, 15), s).do, 'page');
  // Passed on: the same.
  assert.equal(decideTap(tapAt(50, 30), s, { passed: true }).do, 'page');
  // Without `tap`: the tile's.
  assert.equal(decideTap(tapAt(50, 30), scene([rec(1, 98_000, { tiles: card({ tap: false }) })])).do, 'page');
});

/** Data and sources as a widget's frames get them: one object per value, replaced (never mutated) when it changes. */
const DATA = [{ n: 1 }, { n: 2 }, { n: 3 }] as const;
const SRC = [{ t: 'a' }, { t: 'b' }] as const;

test('sameWidget: a tap means the same on the same widget, placed and painted with the same options, view, data and sources; not on another picture of it', () => {
  const a = widget({ data: DATA[0], sources: { 'x/s': SRC[0] }, options: { name: 'tea' } });
  // Painted again (a clock ticked): new objects for its options and its sources, the same values.
  assert.deepEqual(sameWidget(a, widget({ data: DATA[0], sources: { 'x/s': SRC[0] }, options: { name: 'tea' } })), { place: true, data: true });
  assert.deepEqual(sameWidget(a, widget({ data: DATA[1], sources: { 'x/s': SRC[0] }, options: { name: 'tea' } })), { place: true, data: false }, 'new data');
  assert.deepEqual(sameWidget(a, widget({ data: DATA[0], sources: { 'x/s': SRC[1] }, options: { name: 'tea' } })), { place: true, data: false }, 'a source changed');
  assert.deepEqual(sameWidget(a, widget({ data: DATA[0], sources: {}, options: { name: 'tea' } })), { place: true, data: false }, 'a source less');
  for (const other of [{ instance: 'w2' }, { view: 'week' }, { options: { name: 'eggs' } }, { box: { x: 10, y: 20, w: 40, h: 12 } }, { outer: { x: 12, y: 20, w: 80, h: 20 } }, { zoom: 1 }]) {
    assert.deepEqual(sameWidget(a, widget({ data: DATA[0], sources: { 'x/s': SRC[0] }, options: { name: 'tea' }, ...other })), { place: false, data: false }, JSON.stringify(other));
  }
});

test('decideTap T2: changedMs counts from the first frame with the same data and view, not from its last picture', () => {
  // Frames 1-2: data 0; 3-4: data 1 (it changed at 99 500); 4 is another picture of it (a clock ticked).
  const records = [rec(1, 90_000, { tiles: card({ data: DATA[0] }) }), rec(2, 95_000, { tiles: card({ data: DATA[0] }) }), rec(3, 99_500, { tiles: card({ data: DATA[1] }) }), rec(4, 99_900, { tiles: card({ data: DATA[1] }) })];
  const d = decideTap(tapAt(50, 30), scene(records));
  assert.equal(d.do === 'widget' && d.event.changedMs, 500);
  // A new view is a change too.
  const viewed = [rec(1, 90_000, { tiles: card() }), rec(2, 99_800, { tiles: card({ view: 'week' }) })];
  const v = decideTap(tapAt(50, 30), scene(viewed));
  assert.equal(v.do === 'widget' && v.event.changedMs, 200);
  // Painted every second, nothing else: as long as it has been there.
  const ticking = [rec(1, 90_000, { tiles: card({ data: DATA[0] }) }), ...[97_000, 98_000, 99_000].map((at, i) => rec(i + 2, at, { tiles: card({ data: DATA[0], options: {} }) }))];
  const t = decideTap(tapAt(50, 30), scene(ticking));
  assert.equal(t.do === 'widget' && t.event.changedMs, 10_000);
});

test('decideTap T2: one that acts is asked only with touch.mode all, never about what changed by itself within settleMs; a change a tap made does not count', () => {
  const acts = (records: GlassRecord[], mode: 'navigate' | 'all' = 'all') => decideTap(tapAt(50, 30), scene(records, { touch: { ...TOUCH_DEFAULTS, mode } }));
  const settled = [rec(1, 90_000, { tiles: card({ acts: true, data: DATA[0] }) })];
  assert.equal(acts(settled).do, 'widget');
  assert.equal(acts(settled, 'navigate').do, 'page', '`navigate`: the tile\'s, as if it had no tap');
  // Its data changed by itself 300 ms before the finger went down: not asked.
  const fresh = [rec(1, 90_000, { tiles: card({ acts: true, data: DATA[0] }) }), rec(2, 99_700, { tiles: card({ acts: true, data: DATA[1] }) })];
  assert.deepEqual(acts(fresh), { do: 'ignore', why: 'settle', x: 50, y: 30 });
  // Changed by a tap (the count of taps attended went up between the two frames): asked.
  const byTap = [rec(1, 90_000, { tiles: card({ acts: true, data: DATA[0] }) }), rec(2, 99_700, { tiles: card({ acts: true, data: DATA[1] }), taps: 1 })];
  assert.equal(acts(byTap).do, 'widget');
  // `settleMs: 0`: the window is off.
  assert.equal(decideTap(tapAt(50, 30), scene(fresh, { touch: { ...TOUCH_DEFAULTS, mode: 'all', settleMs: 0 } })).do, 'widget');
  // One that only shows (a view) is asked anyway: what to do with a fresh change is its own call (`changedMs`).
  assert.equal(decideTap(tapAt(50, 30), scene([rec(1, 90_000, { tiles: card({ data: DATA[0] }) }), rec(2, 99_700, { tiles: card({ data: DATA[1] }) })])).do, 'widget');
});

test('decideTap T2: a running stopwatch (painted again every second, the same data) takes every tap; one whose data or view changed by itself does not', () => {
  const all = { touch: { ...TOUCH_DEFAULTS, mode: 'all' as const } };
  // Started at 50 000; a picture a second since, each with its sources object made anew, the same timer in it.
  const frames = (until: number, more: Partial<ShownWidget> = {}) => Array.from({ length: 11 }, (_, i) => rec(i + 1, until - (10 - i) * 1000, { tiles: card({ acts: true, sources: { 'timer/state': SRC[0] }, ...more }) }));
  // Taps 0 to 900 ms after a second's picture: every one asked (it was 14 of 20 lost when each picture counted).
  for (let ms = 0; ms < 1000; ms += 50) {
    const d = decideTap(tapAt(50, 30, 100_000 + ms), scene(frames(100_000), all));
    assert.equal(d.do, 'widget', `${ms} ms after a picture`);
  }
  // Another screen paused it 300 ms before (its state in the sources changed, no tap here): not asked.
  const paused = [...frames(99_000), rec(12, 99_700, { tiles: card({ acts: true, sources: { 'timer/state': SRC[1] } }) })];
  assert.equal((decideTap(tapAt(50, 30), scene(paused, all)) as { why?: string }).why, 'settle');
  // Its view went back to the normal one by itself (`viewMs` over) 300 ms before: not asked.
  const viewOver = [...frames(99_000, { view: 'confirm' }), rec(12, 99_700, { tiles: card({ acts: true, sources: { 'timer/state': SRC[0] } }) })];
  assert.equal((decideTap(tapAt(50, 30), scene(viewOver, all)) as { why?: string }).why, 'settle');
});

test('decideTap T2: what a tap just did comes back as data a moment later (a file, a light): the next tap is asked', () => {
  const all = { touch: { ...TOUCH_DEFAULTS, mode: 'all' as const } };
  const w = (data: object) => card({ acts: true, data });
  // A tap on the scoreboard at 99 400 (attended: taps 1); its point came back as data at 99 450.
  const point = [rec(1, 90_000, { tiles: w(DATA[0]) }), rec(2, 99_410, { tiles: w(DATA[0]), taps: 1, tappedAt: 99_400 }), rec(3, 99_450, { tiles: w(DATA[1]), taps: 1, tappedAt: 99_400 })];
  assert.equal(decideTap(tapAt(50, 30), scene(point, all)).do, 'widget', 'the second point, 550 ms after the first');
  // A slow answer (a light switched through Home Assistant): its data came while the tap was still being answered (taken up at 99 300, not yet attended).
  const slow = [rec(1, 90_000, { tiles: w(DATA[0]) }), rec(2, 99_500, { tiles: w(DATA[1]), tappedAt: 99_300 }), rec(3, 99_600, { tiles: w(DATA[1]), taps: 1, tappedAt: 99_600 })];
  assert.equal(decideTap(tapAt(50, 30), scene(slow, all)).do, 'widget');
  // Data that changed long after the last tap: by itself.
  const late = [rec(1, 90_000, { tiles: w(DATA[0]), taps: 1, tappedAt: 99_700 - TAP_ECHO_MS - 1 }), rec(2, 99_700, { tiles: w(DATA[1]), taps: 1, tappedAt: 99_700 - TAP_ECHO_MS - 1 })];
  assert.equal((decideTap(tapAt(50, 30), scene(late, all)) as { why?: string }).why, 'settle');
  // Soon after a tap, but another widget came to the tile (its stack turned by itself): not the tap's doing.
  const turned = [rec(1, 90_000, { tiles: card({ acts: true, instance: 'w0' }, { shown: 'w0', pool: ['w0', 'w1'] }), taps: 1, tappedAt: 99_600 }), rec(2, 99_700, { tiles: card({ acts: true }, { shown: 'w1', pool: ['w0', 'w1'] }), taps: 1, tappedAt: 99_600 })];
  assert.deepEqual(decideTap(tapAt(50, 30), scene(turned, all)), { do: 'stack', tile: 'card', from: 'w1', to: 'w0', back: true, x: 50, y: 30 });
});

test('decideTap T2: a stack that turned by itself just before comes back first; its widget is not asked', () => {
  const two = (shown: string) => card({ instance: shown }, { shown, pool: ['w1', 'w2'] });
  const records = [rec(1, 90_000, { tiles: two('w1') }), rec(2, 99_800, { tiles: two('w2') })];
  assert.deepEqual(decideTap(tapAt(50, 30), scene(records)), { do: 'stack', tile: 'card', from: 'w2', to: 'w1', back: true, x: 50, y: 30 });
  // The page changed by itself just before, onto one whose widget acts: the page before comes back, the widget is not asked.
  const page = [rec(1, 90_000, { page: 'p2', tiles: card() }), rec(2, 99_800, { page: 'p1', tiles: card({ acts: true }) })];
  assert.deepEqual(decideTap(tapAt(50, 30), scene(page, { touch: { ...TOUCH_DEFAULTS, mode: 'all' } })), { do: 'page', from: 'p1', to: 'p2', back: true, x: 50, y: 30 });
});

test('describeTap T2: what a widget\'s answer did, in a line', () => {
  assert.equal(describeTap({ result: 'widget', at: 0, x: 5, y: 6, tile: 't', to: 'w1', view: 'set', until: 60_000 }), 'tap at 5,6 (t): w1 answered, another view for 60 s');
  assert.equal(describeTap({ result: 'widget', at: 0, to: 'w1', refresh: true }), 'tap: w1 answered, fresh data asked');
  assert.equal(describeTap({ result: 'ignored', at: 0, why: 'tapping' }), 'tap ignored: tapping');
});
