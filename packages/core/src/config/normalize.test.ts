import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { validateConfig } from './check.ts';
import { plugins } from './fixtures.test.ts';
import { CONFIG_VERSION } from './model.ts';
import { KNOWN_KEYS, normalize } from './normalize.ts';
import { configSchema } from './schema.ts';
import { loadConfig, saveConfig } from './store.ts';

type S = Record<string, any>;

/** A config that goes through every object `normalize` rebuilds, with values to fix in most of them. */
const rich = () => ({
  version: 1,
  theme: 'paper',
  themeSchedule: [{ at: ' sunrise ', theme: 'paper' }, { at: 7 }],
  plugins: { disabled: ['x'], jobs: { 'demo/tidy': true, 'demo/off': false }, isolate: { demo: true, 'Bad Id': true } },
  homeassistant: { enabled: true, broker: ' mqtt://ha.lan ', password: 'p', nodeId: 'Desk PC' },
  networkScreens: { enabled: true, port: 99999, tls: { mode: 'files', cert: ' /c.pem ', names: ['A.lan', 'a.lan'] }, pushes: 'yes' },
  push: { hooks: [{ name: ' Garage ', token: ' t0ken-0123456789abcdef ' }, { name: 'bad name' }] },
  sourceProfiles: { 'demo/remote': { work: { name: ' ', options: { host: 'w' } } } },
  screens: [
    {
      id: 'desk',
      width: 480,
      height: 480,
      pinnedPage: '',
      theme: ' ink ',
      dither: 'atkinson',
      textScale: 9,
      maxBytes: 1234.6,
      context: { minMs: 5000.4, holdMs: -1 },
      alerts: { minLevel: 'warn', quiet: { start: '23:00', end: '06:30' }, closeAfterMs: 1000 },
      touch: { mode: 'all', holdMs: 10 },
      sound: { on: true, volume: 133 },
      thread: 'auto',
      pages: [
        {
          id: 'home',
          durationMs: 60000,
          when: 'work',
          inRotation: true,
          showWhen: [{ label: ' Coding ', priority: 2.4, app: ' code ', time: { start: '09:00', end: '17:00', days: [1, 1, 2, 9] } }, { label: 'nothing to check' }],
          tiles: [{ id: 't', x: 1, y: 2, w: 3, h: 4, locked: false, widgets: [{ type: 'demo/clock', title: 'Clock', zoom: 1.25 }], chrome: 'bare' }],
        },
      ],
      interludes: [{ type: 'demo/blink', everyMs: 60000, options: { color: '#fff' } }],
    },
  ],
});

test('normalize: a config with nothing unknown in it comes out exactly as it always did, key order included', () => {
  const { workday, ...out } = normalize(rich());
  assert.deepEqual(workday, normalize({}).workday);
  const expected = {
    version: 1,
    locale: 'auto',
    timeFormat: 'auto',
    risesIn: 'auto',
    theme: 'paper',
    sources: {},
    plugins: { disabled: ['x'], jobs: { 'demo/tidy': true }, isolate: { demo: true } },
    screens: [
      {
        id: 'desk',
        name: 'Screen 1',
        enabled: true,
        width: 480,
        height: 480,
        rotate: 0,
        device: { driver: 'virtual' },
        pages: [
          {
            id: 'home',
            name: 'Page 1',
            enabled: true,
            durationMs: 60000,
            when: 'work',
            showWhen: [{ label: 'Coding', priority: 2, app: 'code', time: { start: '09:00', end: '17:00', days: [1, 2] } }],
            inRotation: true,
            grid: { cols: 6, rows: 6, gap: 10, padding: 10 },
            gravity: 'none',
            background: {},
            tiles: [{ id: 't', x: 1, y: 2, w: 3, h: 4, widgets: [{ type: 'demo/clock', title: 'Clock', zoom: 1.25, id: 'w-1-1-1-1', options: {} }], rotateMs: 30000, chrome: 'bare' }],
          },
        ],
        context: { minMs: 5000 },
        interludes: [{ id: 'interlude-1', type: 'demo/blink', enabled: true, everyMs: 60000, maxSeconds: 30, options: { color: '#fff' } }],
        pixelShift: { enabled: true, amplitude: 2, periodMs: 480000 },
        sleepWhenIdle: false,
        jpegQuality: 90,
        maxBytes: 1235,
        maxFps: 12,
        theme: 'ink',
        dither: 'atkinson',
        textScale: 2,
        alerts: { minLevel: 'warn', quiet: { start: '23:00', end: '06:30' }, closeAfterMs: 60000 },
        touch: { mode: 'all', holdMs: 1000 },
        sound: { on: true, volume: 100 },
      },
    ],
    server: { host: '127.0.0.1', port: 7420 },
    homeassistant: { enabled: true, broker: 'mqtt://ha.lan', password: 'p', discoveryPrefix: 'homeassistant', nodeId: 'desk_pc' },
    networkScreens: { enabled: true, host: '0.0.0.0', port: 7429, tls: { mode: 'files', cert: '/c.pem', names: ['a.lan'] } },
    push: { hooks: [{ name: 'garage', token: 't0ken-0123456789abcdef' }] },
    sourceProfiles: { 'demo/remote': { work: { name: 'work', options: { host: 'w' } } } },
    themeSchedule: [{ at: 'sunrise', theme: 'paper' }],
  };
  // As a string: the file saved is the same, byte for byte.
  assert.equal(JSON.stringify(out), JSON.stringify(expected));
});

/** `rich()` with a key this version doesn't know in every object normalize rebuilds. */
function withUnknown(): S {
  const c: S = rich();
  const n = (where: string) => ({ added: where, list: [1, { deep: true }] });
  c.next = n('root');
  c.themeSchedule[0].next = n('themePoint');
  c.plugins.next = n('plugins');
  c.homeassistant.next = n('homeassistant');
  c.networkScreens.next = n('networkScreens');
  c.networkScreens.tls.next = n('tls');
  c.push.next = n('push');
  c.push.hooks[0].next = n('pushHook');
  c.sourceProfiles['demo/remote'].work.next = n('profile');
  const s = c.screens[0];
  s.next = n('screen');
  s.context.next = n('context');
  s.alerts.next = n('alerts');
  s.alerts.quiet.next = n('quiet');
  s.touch.next = n('touch');
  s.sound.next = n('sound');
  s.themeSchedule = [{ at: '07:00', theme: 'paper', next: n('screen themePoint') }];
  const p = s.pages[0];
  p.next = n('page');
  p.showWhen[0].next = n('rule');
  p.showWhen[0].time.next = n('ruleTime');
  p.tiles[0].next = n('tile');
  p.tiles[0].widgets[0].next = n('widget');
  s.interludes[0].next = n('interlude');
  return c;
}

/** Where each `next` of `withUnknown()` is, in the normalized config. */
const nextOf = (c: S): Record<string, unknown> => {
  const s = c.screens[0];
  const p = s.pages[0];
  return {
    root: c.next,
    themePoint: c.themeSchedule[0].next,
    plugins: c.plugins.next,
    homeassistant: c.homeassistant.next,
    networkScreens: c.networkScreens.next,
    tls: c.networkScreens.tls.next,
    push: c.push.next,
    pushHook: c.push.hooks[0].next,
    profile: c.sourceProfiles['demo/remote'].work.next,
    screen: s.next,
    context: s.context.next,
    alerts: s.alerts.next,
    quiet: s.alerts.quiet.next,
    touch: s.touch.next,
    sound: s.sound.next,
    'screen themePoint': s.themeSchedule[0].next,
    page: p.next,
    rule: p.showWhen[0].next,
    ruleTime: p.showWhen[0].time.next,
    tile: p.tiles[0].next,
    widget: p.tiles[0].widgets[0].next,
    interlude: s.interludes[0].next,
  };
};

test('normalize keeps the keys it does not know, at every level, and still fixes the ones it knows', () => {
  const out = normalize(withUnknown()) as S;
  for (const [where, v] of Object.entries(nextOf(out))) assert.deepEqual(v, { added: where, list: [1, { deep: true }] }, where);
  // Known fields are normalized as ever.
  assert.equal(out.homeassistant.nodeId, 'desk_pc');
  assert.equal(out.networkScreens.port, 7429);
  assert.equal(out.networkScreens.pushes, undefined);
  assert.equal(out.screens[0].sound.volume, 100);
  assert.equal(out.screens[0].pages[0].showWhen[0].priority, 2);
  assert.deepEqual(out.push.hooks.map((h: S) => h.name), ['garage']);
  // Without its unknown keys, it is exactly what a config without them gives.
  const strip = (v: unknown): unknown => (Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'next').map(([k, x]) => [k, strip(x)])) : v);
  const { themeSchedule: _, ...screen } = out.screens[0];
  const plain = normalize(rich()) as S;
  assert.deepEqual(strip({ ...out, screens: [screen] }), plain);
  // Normalizing again changes nothing.
  assert.deepEqual(normalize(out), out);
});

test('normalize: an object whose known fields say nothing is kept when it has keys this version does not know', () => {
  const screen = normalize({
    screens: [
      {
        context: { later: 1 },
        alerts: { minLevel: 'info', later: 1 },
        touch: { later: 1 },
        pages: [{ showWhen: [{ label: 'a newer kind of rule', battery: { below: 20 } }, { label: 'nothing to check' }] }],
      },
    ],
    networkScreens: { tls: { mode: 'off', later: 1 } },
  });
  const s = screen.screens[0]!;
  assert.deepEqual(s.context, { later: 1 });
  assert.deepEqual(s.alerts, { later: 1, minLevel: 'info' });
  assert.deepEqual(s.touch, { later: 1 });
  // A rule with a condition this version doesn't know is kept (it never holds here); one with nothing at all still goes.
  assert.deepEqual(s.pages[0]!.showWhen, [{ label: 'a newer kind of rule', battery: { below: 20 } }]);
  assert.deepEqual(screen.networkScreens?.tls, { later: 1, mode: 'off' });
});

test('normalize keeps the version of a config written by a newer Kiosko', () => {
  assert.equal(CONFIG_VERSION, 1);
  assert.equal(normalize({ version: CONFIG_VERSION + 1 }).version, CONFIG_VERSION + 1);
  assert.equal(normalize({ version: 7 }).version, 7);
  for (const v of [undefined, 0, -3, CONFIG_VERSION, 1.5, '2', null]) assert.equal(normalize({ version: v }).version, CONFIG_VERSION, String(v));
});

test('a config written by a newer Kiosko loads, and saves back with everything it had', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-normalize-'));
  try {
    const file = join(dir, 'config.json');
    const newer = { ...withUnknown(), version: CONFIG_VERSION + 1 };
    saveConfig(newer as never, file);
    const loaded = loadConfig(file);
    assert.equal(loaded.error, undefined);
    saveConfig(loaded.config, file);
    const again = loadConfig(file).config as S;
    assert.equal(again.version, CONFIG_VERSION + 1);
    for (const [where, v] of Object.entries(nextOf(again))) assert.deepEqual(v, { added: where, list: [1, { deep: true }] }, where);
    // `kiosko config check` still names what this version doesn't know (it is strict), without throwing.
    const report = validateConfig(again, plugins);
    assert.ok(report.errors.some((e) => e.path === 'next'));
    assert.ok(report.errors.some((e) => e.path === 'screens[0].pages[0].tiles[0].next'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the keys normalize knows are the properties the schema gives each object', () => {
  const s = configSchema(plugins) as S;
  const d = s.$defs;
  const props = (o: S) => Object.keys(o.properties).sort();
  const blink = d.interlude.oneOf.find((b: S) => b.properties.type.const === 'demo/blink');
  const fromSchema: Record<keyof typeof KNOWN_KEYS, S> = {
    screen: d.screen,
    page: d.page,
    tile: d.tile,
    interlude: blink,
    showWhenRule: d.showWhenRule,
    ruleTime: d.showWhenRule.properties.time,
    themePoint: d.themeSchedule.items,
    context: d.screen.properties.context,
    alerts: d.screen.properties.alerts,
    quiet: d.screen.properties.alerts.properties.quiet,
    touch: d.screen.properties.touch,
    sound: d.screen.properties.sound,
    plugins: s.properties.plugins,
    homeassistant: s.properties.homeassistant,
    networkScreens: s.properties.networkScreens,
    tls: s.properties.networkScreens.properties.tls,
    push: s.properties.push,
    pushHook: s.properties.push.properties.hooks.items,
  };
  for (const [k, o] of Object.entries(fromSchema)) assert.deepEqual([...KNOWN_KEYS[k as keyof typeof KNOWN_KEYS]].sort(), props(o), k);
});

test('a config written with a BOM (Windows PowerShell 5.1, some editors) is read, not refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-bom-'));
  try {
    const file = join(dir, 'config.json');
    writeFileSync(file, `﻿${JSON.stringify({ version: 1, theme: 'paper' })}`);
    const loaded = loadConfig(file);
    assert.equal(loaded.error, undefined);
    assert.equal(loaded.config.theme, 'paper');
    // What isn't JSON is still refused.
    writeFileSync(file, '﻿{ theme: paper }');
    assert.ok(loadConfig(file).error);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
