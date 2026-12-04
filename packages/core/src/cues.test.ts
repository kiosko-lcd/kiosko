// Sounds on screens (cues.ts): which cues and alerts each screen plays, and when.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineWidget, speechLang, type SoundCue } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import { CUE_MAX_AGE_MS, CueBoard, MAX_CUES_AT_ONCE, alertCueFor, cueFor, mayPlay, parseCue, screenSound } from './cues.ts';
import type { Device, DeviceCue, DeviceStatus } from './devices.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';

process.env.KIOSKO_QUIET = '1';

test('sound: the language a browser speaks for Kiosko’s', () => {
  assert.equal(speechLang('zh-Hant'), 'zh-TW');
  assert.equal(speechLang('zh-HK'), 'zh-HK');
  assert.equal(speechLang('zh-Hans'), 'zh-CN');
  assert.equal(speechLang('es'), 'es');
  assert.equal(speechLang('de-AT'), 'de-AT');
});

test('sound: a widget’s cue is taken only whole (an id; a chime Kiosko knows; a sentence that is text)', () => {
  assert.deepEqual(parseCue({ id: ' a-1 ', at: 5, chime: 'ding', say: 'Hola' }), { id: 'a-1', at: 5, chime: 'ding', say: 'Hola' });
  assert.deepEqual(parseCue({ id: 'b', chime: null, say: { en: 'Hi', es: 'Hola' } }), { id: 'b', chime: null, say: { en: 'Hi', es: 'Hola' } });
  for (const bad of [null, 'x', [], {}, { id: '' }, { id: 'x'.repeat(121) }, { id: 'c', chime: 'siren' }, { id: 'd', say: 42 }, { id: 'e', say: { es: 'sin en' } }]) assert.equal(parseCue(bad), null, JSON.stringify(bad));
  // A stray `at` is ignored, not fatal.
  assert.deepEqual(parseCue({ id: 'f', at: 'ayer' }), { id: 'f' });
});

test('sound: what a screen is told, in Kiosko’s language and at its volume', () => {
  assert.deepEqual(cueFor({ id: 'x' }, 'es', 70), { chime: 'dingdong', say: null, lang: 'es', volume: 70 });
  assert.deepEqual(cueFor({ id: 'x', chime: null, say: { en: 'Ticket A 42,\n room 3', es: 'Turno A 42,\n consulta 3' } }, 'es', 40), { chime: null, say: 'Turno A 42, consulta 3', lang: 'es', volume: 40 });
  assert.deepEqual(cueFor({ id: 'x', say: { en: 'Ticket', 'zh-Hant': '號碼' } }, 'zh-Hant', 50), { chime: 'dingdong', say: '號碼', lang: 'zh-TW', volume: 50 });
  assert.equal(cueFor({ id: 'x', chime: null }, 'en', 70), null, 'nothing to play');
  assert.equal(cueFor({ id: 'x', say: 'a'.repeat(500) }, 'en', 70)!.say!.length, 200);
  // An alert: its level's chime, and its title only if it speaks.
  assert.deepEqual(alertCueFor({ level: 'critical', title: 'Fire', sound: 'speak' }, 'en', 90), { chime: 'ding', say: 'Fire', lang: 'en', volume: 90 });
  assert.deepEqual(alertCueFor({ level: 'info', title: 'Post', sound: 'chime' }, 'de', 90), { chime: 'soft', say: null, lang: 'de', volume: 90 });
});

test('sound: a screen plays only with its sound on, and not in its quiet hours nor switched off (a critical alert does)', () => {
  const at = (h: number) => new Date(2026, 11, 3, h, 0).getTime();
  const quiet = { start: '22:00', end: '07:00' };
  assert.deepEqual(screenSound({}), { on: false, volume: 70 });
  assert.equal(mayPlay({}, at(12)), false, 'off by default');
  assert.equal(mayPlay({ sound: { on: true, volume: 50 } }, at(12)), true);
  assert.equal(mayPlay({ sound: { on: true, volume: 50 }, alerts: { minLevel: 'info', quiet } }, at(23)), false, 'quiet hours');
  assert.equal(mayPlay({ sound: { on: true, volume: 50 }, alerts: { minLevel: 'info', quiet } }, at(23), { critical: true }), true);
  assert.equal(mayPlay({ sound: { on: true, volume: 50 } }, at(12), { off: true }), false, 'switched off');
  assert.equal(mayPlay({ sound: { on: false, volume: 50 } }, at(12), { critical: true }), false, 'a critical one neither, with the sound off');
});

test('sound: each cue id plays once per screen; old ones, and those already there at the first ask, never', () => {
  const b = new CueBoard();
  const now = 1_000_000;
  // The first ask: cues without `at` were already there; a fresh one with `at` plays.
  assert.deepEqual(b.take('s', [{ id: 'old' }, { id: 'fresh', at: now - 1000 }, { id: 'stale', at: now - CUE_MAX_AGE_MS - 1 }], now).map((c) => c.id), ['fresh']);
  // The same again: nothing new. A new one without `at`: it plays now.
  assert.deepEqual(b.take('s', [{ id: 'old' }, { id: 'fresh', at: now - 1000 }, { id: 'new' }], now + 500).map((c) => c.id), ['new']);
  // Another screen keeps its own.
  assert.deepEqual(b.take('t', [{ id: 'fresh', at: now - 1000 }], now).map((c) => c.id), ['fresh']);
  // Not played (paused, the sound off): remembered all the same, never played later.
  assert.deepEqual(b.take('s', [{ id: 'quiet', at: now }], now + 600, false), []);
  assert.deepEqual(b.take('s', [{ id: 'quiet', at: now }], now + 700), []);
  // Many at once: the last few.
  const many = Array.from({ length: 6 }, (_, i) => ({ id: `m${i}`, at: now }));
  assert.deepEqual(b.take('s', many, now + 800).map((c) => c.id), many.slice(-MAX_CUES_AT_ONCE).map((c) => c.id));
  // A day without them: forgotten; a screen gone: all.
  b.prune(now + 25 * 3600_000, new Set(['s']));
  assert.deepEqual(b.take('t', [{ id: 'x' }], now + 25 * 3600_000), [], 't is gone: its first ask again');
});

test('sound: an alert sounds when it takes a screen over, new; not again, not an old one', () => {
  const b = new CueBoard();
  const now = 5_000_000;
  const a = { id: 'door', since: now - 1000, sound: 'speak' as const };
  assert.equal(b.top('s', a, now), a);
  assert.equal(b.top('s', a, now + 1000), null, 'still on top');
  assert.equal(b.top('s', null, now + 2000), null);
  assert.equal(b.top('s', { ...a, id: 'old', since: now - CUE_MAX_AGE_MS - 1 }, now), null, 'first seen long ago');
  assert.equal(b.top('s', { id: 'silent', since: now }, now), null, 'no sound');
});

// ---- through the runtime -------------------------------------------------------------------------

/** What the waiting room's board returns, set by each test. */
let given: SoundCue[] = [];
const plugin = definePlugin({
  id: 'wr',
  name: 'Waiting room (test)',
  version: '1.0.0',
  widgets: [defineWidget({ id: 'board', name: 'Board', cues: () => given, render: () => undefined })],
});

/** A screen with a speaker: what it was told to play. */
class Speaker implements Device {
  status: DeviceStatus = { driver: 'browser', ok: true, message: 'fake', framesSent: 0, lastSentAt: null };
  heard: DeviceCue[] = [];
  plays = true;
  async send(): Promise<void> {}
  close(): void {}
  cue(c: DeviceCue): boolean {
    if (!this.plays) return false;
    this.heard.push(c);
    return true;
  }
}

class SoundRuntime extends Runtime {
  speaker = new Speaker();
  override openDevice(): Device {
    return this.speaker;
  }
}

function setup(screen: Record<string, unknown>): SoundRuntime {
  const reg = new Registry();
  reg.add(plugin, 'test');
  const cfg = normalize({
    threads: 'never',
    locale: 'es',
    screens: [
      {
        id: 's',
        name: 's',
        width: 100,
        height: 100,
        device: { driver: 'virtual' },
        pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, widgets: [{ id: 'w', type: 'wr/board', options: {} }] }] }],
        ...screen,
      },
    ],
  });
  const rt = new SoundRuntime(reg, cfg);
  rt.apply(cfg);
  return rt;
}

test('sound through the runtime: a widget’s new cue plays on its screen, once, in Kiosko’s language and at the screen’s volume', (t) => {
  const rt = setup({ sound: { on: true, volume: 40 } });
  t.after(() => rt.stop());
  const now = Date.now();
  given = [{ id: 'A-041', at: now - 120_000, say: { en: 'Ticket A 41', es: 'Turno A 41' } }];
  rt.askAlerts(now);
  assert.deepEqual(rt.speaker.heard, [], 'there before, and old');
  given = [...given, { id: 'A-042', at: now, say: { en: 'Ticket A 42, room 3', es: 'Turno A 42, consulta 3' } }];
  rt.askAlerts(now + 100);
  assert.deepEqual(rt.speaker.heard, [{ chime: 'dingdong', say: 'Turno A 42, consulta 3', lang: 'es', volume: 40 }]);
  rt.askAlerts(now + 5000);
  assert.equal(rt.speaker.heard.length, 1, 'once');
});

test('sound through the runtime: nothing with the screen’s sound off or in its quiet hours, and nothing later either', (t) => {
  const h = new Date().getHours();
  const hh = (x: number) => `${String((x + 24) % 24).padStart(2, '0')}:00`;
  const rt = setup({ sound: { on: true, volume: 70 }, alerts: { minLevel: 'info', quiet: { start: hh(h - 1), end: hh(h + 2) } } });
  t.after(() => rt.stop());
  const now = Date.now();
  given = [];
  rt.askAlerts(now);
  given = [{ id: 'B-001', at: now }];
  rt.askAlerts(now + 10);
  assert.equal(rt.speaker.heard.length, 0, 'quiet hours');
  // The quiet hours end (the config changes): what came during them stays unplayed.
  rt.apply(normalize({ ...rt.config, screens: rt.config.screens.map((s) => ({ ...s, alerts: { minLevel: 'info' as const } })) }));
  rt.askAlerts(now + 20);
  assert.equal(rt.speaker.heard.length, 0);
  given = [...given, { id: 'B-002', at: now + 30 }];
  rt.askAlerts(now + 30);
  assert.deepEqual(rt.speaker.heard.map((c) => c.chime), ['dingdong']);

  const off = setup({});
  t.after(() => off.stop());
  given = [];
  off.askAlerts(now);
  given = [{ id: 'C-001', at: now }];
  off.askAlerts(now + 10);
  assert.deepEqual(off.speaker.heard, [], 'sound off by default');
});

test('sound through the runtime: an alert with `sound` sounds as it takes the screen over; a sound test plays whatever the setting', (t) => {
  const rt = setup({ sound: { on: true, volume: 60 } });
  t.after(() => rt.stop());
  given = [];
  rt.postAlert({ id: 'door', level: 'warn', title: 'Puerta abierta', sound: 'speak' });
  rt.refreshAlerts();
  assert.deepEqual(rt.speaker.heard, [{ chime: 'dingdong', say: 'Puerta abierta', lang: 'es', volume: 60 }]);
  rt.refreshAlerts();
  assert.equal(rt.speaker.heard.length, 1, 'once while it stays');
  rt.postAlert({ id: 'post', level: 'critical', title: 'Correo' });
  rt.refreshAlerts();
  assert.equal(rt.speaker.heard.length, 1, 'an alert without `sound` is silent');

  const quiet = setup({});
  t.after(() => quiet.stop());
  assert.equal(quiet.testSound('s'), 'ok');
  assert.deepEqual(quiet.speaker.heard, [{ chime: 'dingdong', say: 'Prueba de sonido', lang: 'es', volume: 70 }]);
  quiet.speaker.plays = false;
  assert.equal(quiet.testSound('s'), 'noViewer');
  assert.equal(quiet.testSound('nope'), 'noScreen');
});
