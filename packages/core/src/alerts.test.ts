import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { FONT_FAMILIES } from '@kiosko/sdk';
import * as kit from '@loksly/lcd-canvas-kit';
import { ALERT_ICONS, FLASH_MS, MAX_FRAME_AREA, alertIntensity, alertStepMs, fitTitle, frameWidth, iconFor, paintAlert } from './alert-paint.ts';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AlertBoard, AlertError, FORGET_MS, MAX_REMEMBERED, TEST_ALERT_MS, closedHere, parseAlert } from './alerts.ts';
import { ALERT_CLOSE_MS, inQuietHours } from './config/model.ts';
import { normalizeAlerts } from './config/normalize.ts';
import { registerFonts } from './fonts.ts';

const at = (hh: number, mm = 0) => new Date(2026, 10, 21, hh, mm).getTime();
const NOW = at(12);
const screen = (id: string, alerts?: object) => ({ id, name: id, ...(alerts ? { alerts } : {}) }) as never;

test('alerts: what is kept of one, and what is refused', () => {
  const a = parseAlert({ id: 'smoke', level: 'critical', title: { en: 'Smoke', es: 'Humo' }, text: '  kitchen\n sensor ', ttlMs: 60_000 }, NOW, 'es-ES');
  assert.deepEqual(a, { id: 'smoke', level: 'critical', title: 'Humo', text: 'kitchen sensor', expiresAt: NOW + 60_000, dismissible: true });
  assert.equal(parseAlert({ id: 'x', level: 'info', title: 'T', expiresAt: 5, ttlMs: 9, dismissible: false, icon: ' flame ' }, NOW, 'en').expiresAt, 5);
  assert.equal(parseAlert({ id: 'x', level: 'info', title: 'T', icon: ' flame ' }, NOW, 'en').icon, 'flame');
  assert.equal(parseAlert({ id: 'x', level: 'info', title: 'x'.repeat(500) }, NOW, 'en').title.length, 120);
  for (const bad of [null, 'x', {}, { id: 'x', level: 'loud', title: 'T' }, { id: 'x', level: 'info' }, { id: '', level: 'info', title: 'T' }]) {
    assert.throws(() => parseAlert(bad, NOW, 'en'), AlertError);
  }
});

test('alerts: who published it and the instruction are kept when given, as text, and checked when posted', () => {
  const a = parseAlert({ id: 'tsunami', level: 'critical', title: 'Tsunami', source: { en: 'NWS', es: 'NWS (EE. UU.)' }, detail: '  Move away from\n the coast ' }, NOW, 'es');
  assert.equal(a.source, 'NWS (EE. UU.)');
  assert.equal(a.detail, 'Move away from the coast');
  // Optional: an alert without them is as before.
  assert.deepEqual(Object.keys(parseAlert({ id: 'x', level: 'info', title: 'T', source: '  ', detail: '' }, NOW, 'en')).sort(), ['dismissible', 'expiresAt', 'id', 'level', 'text', 'title']);
  assert.equal(parseAlert({ id: 'x', level: 'info', title: 'T', source: 'x'.repeat(100), detail: 'y'.repeat(500) }, NOW, 'en').source!.length, 40);
  assert.equal(parseAlert({ id: 'x', level: 'info', title: 'T', detail: 'y'.repeat(500) }, NOW, 'en').detail!.length, 240);
  // A plugin's of the wrong type loses the field, not the alert.
  assert.equal(parseAlert({ id: 'x', level: 'info', title: 'T', source: 42 }, NOW, 'en').source, undefined);
  const b = new AlertBoard();
  assert.equal(b.post({ id: 'q', level: 'warn', title: 'Quake', source: 'IGN', detail: 'Stay outside' }, NOW, 'en').source, 'IGN');
  for (const bad of [{ source: 42 }, { detail: ['a'] }, { source: { es: 'sin en' } }]) {
    assert.throws(() => b.post({ id: 'q', level: 'warn', title: 'Quake', ...bad }, NOW, 'en'), (err: AlertError) => err.code === 'badAlert' && /source|detail/.test(err.message));
  }
});

test('alerts: posted ones, their order, ack, snooze, expiry and removal', () => {
  const b = new AlertBoard();
  b.post({ id: 'door', level: 'info', title: 'Doorbell', ttlMs: 30_000 }, NOW, 'en');
  b.post({ id: 'ci', level: 'warn', title: 'CI broken' }, NOW + 1, 'en');
  b.post({ id: 'smoke', level: 'critical', title: 'Smoke', dismissible: false }, NOW + 2, 'en');
  b.post({ id: 'leak', level: 'warn', title: 'Leak' }, NOW + 3, 'en');
  // Highest level first, then the newest.
  assert.deepEqual(b.list(NOW + 10).map((a) => a.id), ['smoke', 'leak', 'ci', 'door']);
  assert.throws(() => b.post({ id: 'a/b', level: 'info', title: 'T' }, NOW, 'en'), /letters, digits/);
  assert.throws(() => b.post({ id: 'z', level: 'info', title: 'T', screens: ['nope'] }, NOW, 'en', ['s1']), /none of those screens/);
  // Without an id, one is made.
  assert.match(b.post({ level: 'info', title: 'Anonymous' }, NOW, 'en').id, /^alert-/);

  assert.equal(b.ack('smoke'), 'notDismissible');
  assert.equal(b.snooze('smoke', 60_000, NOW), 'notDismissible');
  assert.equal(b.ack('nope'), 'unknown');
  assert.equal(b.ack('ci'), 'ok');
  assert.equal(b.snooze('leak', 5 * 60_000, NOW), 'ok');
  const listed = b.list(NOW + 10);
  assert.ok(!listed.some((a) => a.id === 'ci'));
  assert.equal(listed.find((a) => a.id === 'leak')!.snoozedUntil, NOW + 5 * 60_000);
  // Snoozed: not on the screens; back afterwards.
  assert.equal(b.forScreen(screen('s1', { minLevel: 'warn' }), NOW + 10)!.top.id, 'smoke');
  assert.equal(b.forScreen(screen('s1', { minLevel: 'warn' }), NOW + 10)!.more, 0);
  b.prune(NOW + 5 * 60_000 + 1);
  assert.equal(b.list(NOW + 5 * 60_000 + 1).find((a) => a.id === 'leak')!.snoozedUntil, undefined);
  // The doorbell's ttl ran out.
  b.prune(NOW + 31_000);
  assert.ok(!b.list(NOW + 31_000).some((a) => a.id === 'door'));
  assert.equal(b.remove('smoke'), true);
  assert.equal(b.remove('smoke'), false);
  // Ack all: only the dismissible ones.
  b.post({ id: 'stays', level: 'critical', title: 'Stays', dismissible: false }, NOW, 'en');
  assert.equal(b.ackAll(NOW + 40_000), 2);
  assert.deepEqual(b.list(NOW + 40_000).map((a) => a.id), ['stays']);
});

test('alerts: a plugin\'s stay seen while it returns them, and come back with a new id', () => {
  const b = new AlertBoard();
  const sync = (ids: string[], now: number) => b.sync(ids.map((id) => ({ alert: { id, level: 'warn', title: id, ttlMs: 60_000 }, origin: 'widget', from: 'ci/pipeline' })), now, 'en');
  sync(['p1'], NOW);
  sync(['p1'], NOW + 5000);
  const [a] = b.list(NOW + 5000);
  assert.equal(a!.id, 'ci/pipeline:p1');
  // Since and ttl count from when it was first returned.
  assert.equal(a!.since, NOW);
  assert.equal(a!.expiresAt, NOW + 60_000);
  assert.equal(b.ack('ci/pipeline:p1'), 'ok');
  sync(['p1'], NOW + 6000);
  assert.deepEqual(b.list(NOW + 6000), []);
  // Gone and back within a day (a sensor out of range for a while): still seen, as old as it was.
  sync([], NOW + 7000);
  sync(['p1'], NOW + 8000);
  assert.deepEqual(b.list(NOW + 8000), []);
  // Not returned for a day: forgotten, and the next time it is a new alert.
  sync([], NOW + 9000);
  sync([], NOW + 9000 + FORGET_MS);
  sync(['p1'], NOW + 10_000 + FORGET_MS);
  assert.equal(b.list(NOW + 10_000 + FORGET_MS).length, 1);
  assert.equal(b.list(NOW + 10_000 + FORGET_MS)[0]!.since, NOW + 10_000 + FORGET_MS);
  // Two instances returning the same id are one alert; a bad one is skipped, with a word in the log.
  const logged: string[] = [];
  const c = new AlertBoard((m) => logged.push(m));
  c.sync([
    { alert: { id: 'x', level: 'info', title: 'X' }, origin: 'widget', from: 'w/a' },
    { alert: { id: 'x', level: 'info', title: 'X' }, origin: 'widget', from: 'w/a' },
    { alert: { id: 'y', level: 'nope' } as never, origin: 'source', from: 's/b' },
  ], NOW, 'en');
  assert.equal(c.list(NOW).length, 1);
  assert.match(logged[0]!, /^s\/b: alert ignored: level/);
});

test('alerts: each screen\'s threshold, quiet hours and switched-off screens let only critical through; tests always show', () => {
  const b = new AlertBoard();
  b.post({ id: 'i', level: 'info', title: 'I' }, NOW, 'en');
  b.post({ id: 'w', level: 'warn', title: 'W' }, NOW, 'en');
  const night = { start: '22:00', end: '07:00' };
  assert.deepEqual(b.forScreen(screen('s'), NOW), { top: b.list(NOW)[0], more: 1 });
  assert.equal(b.forScreen(screen('s', { minLevel: 'warn' }), NOW)!.more, 0);
  assert.equal(b.forScreen(screen('s', { minLevel: 'critical' }), NOW), null);
  assert.equal(b.forScreen(screen('s', { minLevel: 'off' }), NOW), null);
  assert.equal(b.forScreen(screen('s', { minLevel: 'info', quiet: night }), at(23)), null);
  assert.equal(b.forScreen(screen('s'), NOW, true), null);
  b.post({ id: 'c', level: 'critical', title: 'C' }, NOW, 'en');
  assert.equal(b.forScreen(screen('s', { minLevel: 'info', quiet: night }), at(3))!.top.id, 'c');
  assert.equal(b.forScreen(screen('s'), NOW, true)!.top.id, 'c');
  assert.equal(b.forScreen(screen('s', { minLevel: 'off' }), NOW), null);
  // Only on the screens it names.
  b.post({ id: 'hall', level: 'critical', title: 'Door', screens: ['hall'] }, NOW + 1, 'en', ['hall', 'desk']);
  assert.equal(b.forScreen(screen('hall'), NOW + 1)!.top.id, 'hall');
  assert.equal(b.forScreen(screen('desk'), NOW + 1)!.top.id, 'c');
  // A test, on its screen only, whatever its settings, for a while.
  b.test({ id: 'desk', name: 'Desk' }, 'info', NOW, { title: 'Test', text: '' });
  assert.equal(b.forScreen(screen('desk', { minLevel: 'off' }), NOW)!.top.id, 'test:desk');
  assert.equal(b.forScreen(screen('hall', { minLevel: 'off' }), NOW), null);
  assert.equal(b.forScreen(screen('desk', { minLevel: 'off' }), NOW + TEST_ALERT_MS), null);
});

test('quiet hours: within a day and across midnight, start in and end out', () => {
  const day = { start: '13:00', end: '15:30' };
  assert.equal(inQuietHours(day, at(13)), true);
  assert.equal(inQuietHours(day, at(15, 29)), true);
  assert.equal(inQuietHours(day, at(15, 30)), false);
  const night = { start: '22:00', end: '07:00' };
  assert.equal(inQuietHours(night, at(23)), true);
  assert.equal(inQuietHours(night, at(6, 59)), true);
  assert.equal(inQuietHours(night, at(7)), false);
  assert.equal(inQuietHours(night, at(12)), false);
  assert.equal(inQuietHours(undefined, at(23)), false);
  assert.equal(inQuietHours({ start: '08:00', end: '08:00' }, at(8)), false);
});

test('alert flashing stays within WCAG 2.3.1: at most 3 flashes a second, then a slow pulse; the frame stays small', () => {
  for (const fps of [1, 2, 4, 12, 30]) {
    const step = alertStepMs(fps);
    assert.ok(step >= 1000 / Math.max(1, fps) && step >= 500, `step ${step} at ${fps} fps`);
    for (const level of ['info', 'warn', 'critical'] as const) {
      // Big changes of the frame's brightness (> 10%) in every second of the first half minute: a flash is two of them.
      for (let s = 0; s < 30_000; s += 250) {
        let changes = 0;
        for (let t = s + 10; t < s + 1000; t += 10) if (Math.abs(alertIntensity(level, t, step) - alertIntensity(level, t - 10, step)) > 0.1) changes++;
        assert.ok(changes / 2 <= 3, `${level} at ${fps} fps: ${changes} changes in a second`);
      }
    }
  }
  // Warn and critical flash first; info never does.
  assert.equal(alertIntensity('critical', 0, 500), 1);
  assert.ok(alertIntensity('critical', 500, 500) < 0.3);
  assert.ok(alertIntensity('info', 500, 500) > 0.7);
  // Then they only pulse, never darker than about half.
  for (let t = FLASH_MS; t < FLASH_MS + 20_000; t += 500) assert.ok(alertIntensity('critical', t, 500) >= 0.55);
  for (const [w, h] of [[1920, 462], [480, 480], [320, 240], [640, 172], [320, 960]] as const) {
    const b = frameWidth(w, h);
    assert.ok(b >= 2 && (2 * b * (w + h) - 4 * b * b) / (w * h) <= MAX_FRAME_AREA, `${w}×${h}: ${b}`);
  }
});

test('alert icons: known names are drawn, a character or two as text, the rest by level', () => {
  assert.deepEqual(iconFor({ icon: 'flame', level: 'warn' }), { path: 'flame' });
  assert.deepEqual(iconFor({ icon: '震', level: 'critical' }), { glyph: '震' });
  assert.deepEqual(iconFor({ icon: 'unknown-name', level: 'critical' }), { path: 'octagon-alert' });
  assert.deepEqual(iconFor({ level: 'info' }), { path: 'info' });
  assert.ok(Object.keys(ALERT_ICONS).length >= 15);
});

test('an alert is painted over the whole panel: the frame in the level\'s colour, the rest dark', () => {
  const c = createCanvas(640, 160);
  const g = c.getContext('2d');
  const top = { id: 'x', level: 'critical' as const, title: 'Smoke in the kitchen', text: 'Ceiling sensor', origin: 'api' as const, since: NOW, expiresAt: null, dismissible: true };
  paintAlert(g, 640, 160, { top, more: 2 }, { intensity: 1, fonts: FONT_FAMILIES, minPx: 14, sinceText: '12:00' });
  const px = (x: number, y: number) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)];
  assert.deepEqual(px(1, 1), [0xef, 0x44, 0x44]);
  assert.deepEqual(px(320, 2), [0xef, 0x44, 0x44]);
  const inside = px(60, 150 - frameWidth(640, 160));
  assert.ok(inside[0]! < 60 && inside[1]! < 30, `dark inside: ${inside}`);
  // Dimmed, the frame is far from the full red.
  paintAlert(g, 640, 160, { top, more: 0 }, { intensity: 0.15, fonts: FONT_FAMILIES, minPx: 14 });
  assert.ok(px(1, 1)[0]! < 0x60);
});

/** The lines `paint` draws (character by character, see the kit's drawTracked), with their colour. */
function drawnLines(w: number, h: number, paint: (g: ReturnType<ReturnType<typeof createCanvas>['getContext']>) => void): { text: string; color: string }[] {
  const g = createCanvas(w, h).getContext('2d');
  const lines: { text: string; color: string; y: number }[] = [];
  const fill = g.fillText.bind(g);
  g.fillText = (ch: string, x: number, y: number) => {
    const last = lines.at(-1);
    if (last && last.y === y && last.color === g.fillStyle) last.text += ch;
    else lines.push({ text: ch, color: String(g.fillStyle), y });
    fill(ch, x, y);
  };
  paint(g);
  return lines.map(({ text, color }) => ({ text, color }));
}

test('an alert\'s source goes small in the corner with the time, and its detail under the text in the level\'s colour', () => {
  const top = { id: 'x', level: 'critical' as const, title: 'Tsunami warning', text: 'NTWC · M7.8 off Portugal', source: 'NWS', detail: 'Move away from the coast and go to high ground', origin: 'source' as const, since: NOW, expiresAt: null, dismissible: true };
  const lines = drawnLines(1920, 462, (g) => paintAlert(g, 1920, 462, { top, more: 0 }, { intensity: 1, fonts: FONT_FAMILIES, minPx: 14, sinceText: '14:05' }));
  const texts = lines.map((l) => l.text.replace(/ /g, ''));
  assert.deepEqual(texts, ['NWS·14:05', 'Tsunamiwarning', 'NTWC·M7.8offPortugal', 'Moveawayfromthecoastandgotohighground']);
  const [corner, title, text, detail] = lines;
  assert.equal(title!.color, '#ffffff');
  assert.notEqual(detail!.color, text!.color, 'the instruction stands apart from the text');
  assert.notEqual(corner!.color, title!.color);
  // A long source goes over the time, cut short: the title keeps its room.
  const long = drawnLines(1920, 462, (g) => paintAlert(g, 1920, 462, { top: { ...top, source: 'Agencia Estatal de Meteorología de España' }, more: 0 }, { intensity: 1, fonts: FONT_FAMILIES, minPx: 14, sinceText: '14:05' }));
  assert.match(long[0]!.text, /^Agencia.*…$/);
  assert.equal(long[1]!.text, '14:05');
  assert.equal(long[2]!.text.replace(/ /g, ''), 'Tsunamiwarning');
  // Without them, as before: just the time.
  const plain = drawnLines(1920, 462, (g) => paintAlert(g, 1920, 462, { top: { ...top, source: undefined, detail: undefined }, more: 0 }, { intensity: 1, fonts: FONT_FAMILIES, minPx: 14, sinceText: '14:05' }));
  assert.deepEqual(plain.map((l) => l.text.replace(/ /g, '')), ['14:05', 'Tsunamiwarning', 'NTWC·M7.8offPortugal']);
});

test('a short title is drawn whole on a small panel, on two lines if it must, and a long one stays inside the box', () => {
  registerFonts();
  const board = { id: 'wip', level: 'warn' as const, icon: 'triangle-alert', text: 'Over its WIP limit · Sprint board', source: 'GitLab', origin: 'api' as const, since: NOW, expiresAt: null, dismissible: true };
  const paint = (w: number, h: number, title: string) =>
    drawnLines(w, h, (g) => paintAlert(g, w, h, { top: { ...board, title }, more: 0 }, { intensity: 1, fonts: FONT_FAMILIES, minPx: 16, sinceText: '14:05' }))
      .filter((l) => l.color === '#ffffff')
      .map((l) => l.text);
  for (const [w, h] of [[480, 320], [172, 320], [320, 240], [800, 480], [1920, 462]] as const) {
    for (const title of ['In Progress 5/3', 'Doing 7/3']) {
      const lines = paint(w, h, title);
      assert.ok(lines.length <= 2, `${w}×${h} ${title}: ${lines.join(' | ')}`);
      assert.equal(lines.join(' ').replace(/ +/g, ' '), title, `${w}×${h}: drawn whole, no ellipsis`);
    }
  }
  // A very long one is cut, never drawn past the column.
  const g = createCanvas(480, 320).getContext('2d');
  const long = 'Smoke detected in the second floor server room near rack twelve, evacuate the building now';
  const fit = fitTitle(g, long, 200, { caps: [80, 50, 36], min: 18, family: FONT_FAMILIES.sansBold });
  assert.ok(fit.lines.length <= 3 && fit.lines.at(-1)!.endsWith('…'));
  assert.equal(fit.size, 18);
  for (const line of fit.lines) assert.ok(kit.measureTracked(g, line, { size: fit.size, family: FONT_FAMILIES.sansBold }) <= 200, line);
});

test('a very long title on a small panel keeps inside the frame', () => {
  registerFonts();
  const title = 'Smoke detected in the second floor server room near rack twelve, evacuate the building now';
  for (const [w, h] of [[480, 320], [172, 320], [320, 240]] as const) {
    const g = createCanvas(w, h).getContext('2d');
    const spans: { minX: number; maxX: number; y: number }[] = [];
    const fill = g.fillText.bind(g);
    g.fillText = (ch: string, x: number, y: number) => {
      if (g.fillStyle === '#ffffff') {
        const wd = g.measureText(ch).width;
        const last = spans.at(-1);
        if (last && last.y === y) last.maxX = Math.max(last.maxX, x + wd);
        else spans.push({ minX: x, maxX: x + wd, y });
      }
      fill(ch, x, y);
    };
    paintAlert(g, w, h, { top: { id: 'x', level: 'critical', title, text: 'Floor 2', origin: 'api', since: NOW, expiresAt: null, dismissible: true }, more: 0 }, { intensity: 1, fonts: FONT_FAMILIES, minPx: 14 });
    const b = frameWidth(w, h);
    assert.ok(spans.length >= 1 && spans.length <= 3, `${w}×${h}: ${spans.length} title lines`);
    for (const s of spans) assert.ok(s.minX >= b && s.maxX <= w - b && s.y <= h - b, `${w}×${h}: line inside the frame`);
  }
});

const MIN = 60_000;
const door = (now: number, b: AlertBoard, open = true, level: 'warn' | 'critical' = 'warn') =>
  b.sync(open ? [{ alert: { id: 'door-hall@1', level, title: 'The door is open' }, origin: 'source', from: 'switchbot/devices' }] : [], now, 'en');
const DOOR = 'switchbot/devices:door-hall@1';

test('alerts: a source that comes and goes (a sensor at the edge of its range) brings its alert back neither new nor unseen', () => {
  const b = new AlertBoard();
  door(NOW, b);
  door(NOW + MIN, b, false);
  door(NOW + 2 * MIN, b);
  assert.equal(b.list(NOW + 2 * MIN)[0]!.since, NOW, 'as old as when it first came');
  assert.equal(b.ack(DOOR), 'ok');
  for (let i = 3; i < 40; i++) door(NOW + i * MIN, b, i % 2 === 0);
  assert.deepEqual(b.list(NOW + 40 * MIN), [], 'seen through every gap');
  // Snoozed, the same: the snooze outlives a gap.
  const c = new AlertBoard();
  door(NOW, c);
  assert.equal(c.snooze(DOOR, 30 * MIN, NOW), 'ok');
  door(NOW + MIN, c, false);
  door(NOW + 2 * MIN, c);
  assert.equal(c.list(NOW + 2 * MIN)[0]!.snoozedUntil, NOW + 30 * MIN);
});

test('alerts: each screen closes an info or warn alert by itself after 15 min from when it first came; critical ones stay unless it says so', () => {
  const b = new AlertBoard();
  door(NOW, b);
  const s = screen('hall');
  assert.equal(b.forScreen(s, NOW + 14 * MIN)!.top.id, DOOR);
  assert.equal(b.forScreen(s, NOW + 15 * MIN), null, 'closed on the panel');
  assert.equal(b.list(NOW + 15 * MIN).length, 1, 'still in the list (the editor, its tile)');
  // Gone and back: still closed, since it is as old as it was.
  door(NOW + 16 * MIN, b, false);
  door(NOW + 17 * MIN, b);
  assert.equal(b.forScreen(s, NOW + 17 * MIN), null);
  // A screen of its own mind: longer, or never.
  assert.equal(b.forScreen(screen('desk', { minLevel: 'info', closeAfterMs: 60 * MIN }), NOW + 17 * MIN)!.top.id, DOOR);
  assert.equal(b.forScreen(screen('desk', { minLevel: 'info', closeAfterMs: 0 }), NOW + 600 * MIN)!.top.id, DOOR);
  // Critical: until seen by default; closed when the screen asks for it.
  const c = new AlertBoard();
  door(NOW, c, true, 'critical');
  assert.equal(c.forScreen(s, NOW + 600 * MIN)!.top.level, 'critical');
  assert.equal(c.forScreen(screen('hall', { minLevel: 'info', criticalCloseAfterMs: 60 * MIN }), NOW + 60 * MIN), null);
  // Its own end, if sooner, still goes first.
  const d = new AlertBoard();
  d.sync([{ alert: { id: 'ring', level: 'info', title: 'Doorbell', ttlMs: MIN }, origin: 'source', from: 'door/bell' }], NOW, 'en');
  assert.equal(d.forScreen(s, NOW + 2 * MIN), null);
  assert.equal(d.list(NOW + 2 * MIN).length, 0);
  // Tests always show, for their 20 s.
  d.test({ id: 'hall', name: 'Hall' }, 'warn', NOW, { title: 'Test', text: '' });
  assert.equal(d.forScreen(screen('hall', { minLevel: 'info', closeAfterMs: MIN }), NOW + TEST_ALERT_MS - 1)!.top.id, 'test:hall');
  assert.equal(closedHere({ level: 'warn', since: NOW }, { closeAfterMs: ALERT_CLOSE_MS, criticalCloseAfterMs: 0 }, NOW + ALERT_CLOSE_MS), true);
});

test('alerts: one that came during the quiet hours does not take the panel over when they end, long after', () => {
  const b = new AlertBoard();
  const quiet = screen('bedroom', { minLevel: 'info', quiet: { start: '22:00', end: '07:00' } });
  const night = at(23);
  door(night, b);
  assert.equal(b.forScreen(quiet, night), null, 'quiet');
  for (let t = night; t <= at(23) + 8 * 60 * MIN; t += 5 * MIN) door(t, b);
  const morning = new Date(2026, 10, 22, 7, 1).getTime();
  assert.equal(b.forScreen(quiet, morning), null, 'closed: it came at 23:00');
  // One that comes just before the end shows its last minutes after it.
  const c = new AlertBoard();
  const late = new Date(2026, 10, 22, 6, 55).getTime();
  door(late, c);
  assert.equal(c.forScreen(quiet, new Date(2026, 10, 22, 7, 1).getTime())!.top.id, DOOR);
  // Posted from outside: the same limit, from when it was posted; posting it again shows it again.
  const d = new AlertBoard();
  d.post({ id: 'washer', level: 'info', title: 'The washer is done' }, NOW, 'en');
  assert.equal(d.forScreen(screen('k'), NOW + 15 * MIN), null);
  d.post({ id: 'washer', level: 'info', title: 'The washer is done' }, NOW + 20 * MIN, 'en');
  assert.equal(d.forScreen(screen('k'), NOW + 20 * MIN)!.top.id, 'washer');
});

test('alerts: what was seen, and since when, is kept in a file: a restart brings nothing back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-alerts-'));
  try {
    const file = join(dir, 'alerts.json');
    const b = new AlertBoard(() => undefined, { stateFile: file });
    door(NOW, b);
    b.ack(DOOR);
    b.prune(NOW + 1000);
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { alerts: Record<string, { since: number; seen?: boolean }> };
    assert.deepEqual({ since: kept.alerts[DOOR]!.since, seen: kept.alerts[DOOR]!.seen }, { since: NOW, seen: true });
    // Kiosko again: the source returns it; it is still seen.
    const again = new AlertBoard(() => undefined, { stateFile: file });
    door(NOW + 5 * MIN, again);
    assert.deepEqual(again.list(NOW + 5 * MIN), []);
    // One not seen keeps its age across the restart: closed on time, not 15 min after starting again.
    const c = new AlertBoard(() => undefined, { stateFile: file });
    c.sync([{ alert: { id: 'leak', level: 'warn', title: 'Leak' }, origin: 'source', from: 'home/leak' }], NOW, 'en');
    c.prune(NOW);
    const d = new AlertBoard(() => undefined, { stateFile: file });
    d.sync([{ alert: { id: 'leak', level: 'warn', title: 'Leak' }, origin: 'source', from: 'home/leak' }], NOW + 16 * MIN, 'en');
    assert.equal(d.list(NOW + 16 * MIN).find((a) => a.id === 'home/leak:leak')!.since, NOW);
    assert.equal(d.forScreen(screen('s'), NOW + 16 * MIN), null);
    // A broken file: start afresh, say nothing.
    writeFileSync(file, '{ not json');
    assert.doesNotThrow(() => new AlertBoard(() => undefined, { stateFile: file }));
    // Bounded: the most recently returned are kept.
    const many = new AlertBoard(() => undefined, { stateFile: file });
    many.sync(Array.from({ length: MAX_REMEMBERED + 20 }, (_, i) => ({ alert: { id: `a${i}`, level: 'info' as const, title: 'A' }, origin: 'source' as const, from: 'x/y' })), NOW, 'en');
    many.save(NOW, true);
    assert.equal(Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { alerts: object }).alerts).length, MAX_REMEMBERED);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('alerts: the screen settings for closing by themselves, normalized', () => {
  assert.deepEqual(normalizeAlerts({ minLevel: 'info' }), {});
  assert.deepEqual(normalizeAlerts({ minLevel: 'info', closeAfterMs: ALERT_CLOSE_MS }), {});
  assert.deepEqual(normalizeAlerts({ closeAfterMs: 0 }), { alerts: { minLevel: 'info', closeAfterMs: 0 } });
  assert.deepEqual(normalizeAlerts({ closeAfterMs: 1000 }), { alerts: { minLevel: 'info', closeAfterMs: MIN } }, 'at least a minute');
  assert.deepEqual(normalizeAlerts({ closeAfterMs: 1e12 }), { alerts: { minLevel: 'info', closeAfterMs: 24 * 60 * MIN } }, 'at most a day');
  assert.deepEqual(normalizeAlerts({ closeAfterMs: 'soon' }), {});
  assert.deepEqual(normalizeAlerts({ minLevel: 'warn', criticalCloseAfterMs: 30 * MIN }), { alerts: { minLevel: 'warn', criticalCloseAfterMs: 30 * MIN } });
});
