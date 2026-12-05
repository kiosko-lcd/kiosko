import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { GridSpec } from '../layout/grid.ts';
import { validateConfig } from './check.ts';
import { plugins } from './fixtures.test.ts';
import { validateJson } from './jsonschema.ts';
import { CONFIG_SCHEMA_ID, type Config, type InterludeSlot, type NetworkScreens, type NetworkScreensTls, type Page, type Screen, type Tile, type WidgetInstance } from './model.ts';
import { normalize } from './normalize.ts';
import { configSchema } from './schema.ts';
import { saveConfig } from './store.ts';

type S = Record<string, any>;
const schema = configSchema(plugins) as S;
const keysOf = (s: S) => Object.keys(s.properties).sort();
const branch = (union: S, tag: string) => union.oneOf.find((b: S) => (b.properties.type ?? b.properties.driver).const === tag);

// The keys of each type, checked by the compiler: adding a field to model.ts
// without listing it here fails `npm run check`; the test below then fails
// until the schema describes it too.
const CONFIG_KEYS = { $schema: 1, version: 1, locale: 1, timeFormat: 1, risesIn: 1, theme: 1, themeSchedule: 1, location: 1, workday: 1, sources: 1, plugins: 1, screens: 1, server: 1, homeassistant: 1, networkScreens: 1, push: 1, threads: 1, setup: 1, bootAnimation: 1, sourceProfiles: 1 } satisfies Record<keyof Config, 1>;
const SCREEN_KEYS = { id: 1, name: 1, enabled: 1, width: 1, height: 1, rotate: 1, device: 1, pages: 1, pinnedPage: 1, interludes: 1, pixelShift: 1, sleepWhenIdle: 1, jpegQuality: 1, maxBytes: 1, maxFps: 1, readingDistance: 1, textScale: 1, diagonalIn: 1, alerts: 1, touch: 1, sound: 1, thread: 1, context: 1, theme: 1, themeSchedule: 1, dither: 1 } satisfies Record<keyof Screen, 1>;
const PAGE_KEYS = { id: 1, name: 1, enabled: 1, durationMs: 1, when: 1, grid: 1, gravity: 1, background: 1, tiles: 1, showWhen: 1, inRotation: 1 } satisfies Record<keyof Page, 1>;
const TILE_KEYS = { id: 1, x: 1, y: 1, w: 1, h: 1, locked: 1, widgets: 1, rotateMs: 1, chrome: 1 } satisfies Record<keyof Tile, 1>;
const WIDGET_KEYS = { id: 1, type: 1, title: 1, options: 1, intervalMs: 1, when: 1, disabled: 1, zoom: 1, takeOver: 1, hideWhenEmpty: 1, profile: 1 } satisfies Record<keyof WidgetInstance, 1>;
const INTERLUDE_KEYS = { id: 1, type: 1, enabled: 1, everyMs: 1, maxSeconds: 1, options: 1 } satisfies Record<keyof InterludeSlot, 1>;
const GRID_KEYS = { cols: 1, rows: 1, gap: 1, padding: 1 } satisfies Record<keyof GridSpec, 1>;
const NET_KEYS = { enabled: 1, host: 1, port: 1, tls: 1, pushes: 1 } satisfies Record<keyof NetworkScreens, 1>;
const TLS_KEYS = { mode: 1, cert: 1, key: 1, passphrase: 1, names: 1, redirect: 1 } satisfies Record<keyof NetworkScreensTls, 1>;

/** Every field set, none to its default: normalize must give it back unchanged. */
const FULL: Config = {
  $schema: CONFIG_SCHEMA_ID,
  version: 1,
  locale: 'en',
  timeFormat: '12h',
  risesIn: 'red',
  theme: 'paper',
  themeSchedule: [{ at: 'sunrise-15', theme: 'paper' }, { at: '20:30', theme: 'midnight' }],
  location: { latitude: 40.4, longitude: -3.7, name: 'Madrid' },
  workday: { days: [1, 2, 3, 4], start: '08:00', end: '15:30', hours: 7, holidays: ['2026-12-25'], byDay: { '4': { end: '14:00', hours: 6 } } },
  sources: { 'demo/remote': { host: 'example.org', intervalMs: 120_000, timeoutMs: 20_000 }, 'demo/warnings': { background: true } },
  sourceProfiles: { 'demo/remote': { work: { name: 'Work', options: { host: 'work.example.org' } } } },
  plugins: { disabled: ['demo'] },
  server: { host: '127.0.0.1', port: 7421 },
  homeassistant: { enabled: true, broker: 'mqtt://ha.local:1883', username: 'kiosko', password: 's3cret', discoveryPrefix: 'ha', nodeId: 'desk' },
  networkScreens: { enabled: true, host: '192.168.1.5', port: 7430, tls: { mode: 'files', cert: '/etc/kiosko/screens.pem', key: '/etc/kiosko/screens.key', passphrase: 'open sesame', names: ['screens.example.lan'], redirect: true }, pushes: true },
  threads: 'never',
  setup: 'done',
  bootAnimation: false,
  screens: [
    {
      id: 's1',
      name: 'Main',
      enabled: false,
      width: 1280,
      height: 480,
      rotate: 180,
      device: { driver: 'trcc', url: 'http://127.0.0.1:8099', tokenFile: '~/token', deviceKey: 'k1', serial: 'ABC', keepalive: false },
      sound: { on: true, volume: 40 },
      pages: [
        {
          id: 'p1',
          name: 'Home',
          enabled: false,
          durationMs: 60_000,
          when: 'work',
          showWhen: [
            { label: 'Game open', priority: 5, app: 'steam*, obs*' },
            { source: 'demo/remote', profile: 'work', path: 'items[0].price', op: 'gt', value: 0.2, time: { start: '18:00', end: '08:00', days: [1, 5] }, urgent: true },
          ],
          inRotation: true,
          grid: { cols: 16, rows: 6, gap: 8, padding: 8 },
          gravity: 'left',
          background: { color: '#101010', image: '/tmp/bg.png' },
          tiles: [{ id: 't1', x: 1, y: 1, w: 6, h: 3, locked: true, rotateMs: 20_000, chrome: 'card', widgets: [
            { id: 'w1', type: 'demo/clock', title: 'Clock', options: { format: '12h' }, intervalMs: 60_000, when: 'off', disabled: true, zoom: 1.2 },
            { id: 'w2', type: 'demo/list', options: { rows: 4, layout: 'detailed', projects: ['acme/*', '!*-old'] }, zoom: 0.8, takeOver: true, hideWhenEmpty: false },
            { id: 'w3', type: 'demo/feed', options: {}, profile: 'work' },
          ] }],
        },
      ],
      pinnedPage: 'p1',
      context: { minMs: 5_000, holdMs: 0 },
      interludes: [{ id: 'i1', type: 'demo/blink', enabled: false, everyMs: 30 * 60_000, maxSeconds: 20, options: { color: '#ff0000' } }],
      pixelShift: { enabled: false, amplitude: 1, periodMs: 60_000 },
      sleepWhenIdle: true,
      jpegQuality: 80,
      maxBytes: 300_000,
      maxFps: 10,
      alerts: { minLevel: 'warn', quiet: { start: '22:30', end: '07:00' } },
      theme: 'graphite',
      themeSchedule: [{ at: 'sunset+30', theme: 'aurora' }, { at: '07:00', theme: 'graphite' }],
      thread: 'always',
    },
  ],
};

test('config schema: identity, tagged unions and plugin options', () => {
  assert.equal(schema.$id, CONFIG_SCHEMA_ID);
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  const clock = branch(schema.$defs.widget, 'demo/clock');
  assert.equal(clock.title, 'Clock (demo/clock)');
  assert.match(clock.description, /A clock\. Needs a tile of at least 200×100 px, looks best around 400×200 px\./);
  assert.deepEqual(clock['x-size'], { min: { w: 200, h: 100 }, preferred: { w: 400, h: 200 } });
  assert.deepEqual(clock.properties.options.properties.format.enum, ['24h', '12h']);
  assert.equal(clock.additionalProperties, false);
  const feed = branch(schema.$defs.widget, 'demo/feed');
  assert.deepEqual(feed['x-sources'], ['demo/remote']);
  assert.equal(feed.properties.options.properties.cmd['x-risk'], 'exec');
  assert.equal(feed.properties.options.properties.token['x-secret'], true);
  assert.match(feed.properties.options.properties.token.description, /leave it empty/);
  const remote = schema.properties.sources.properties['demo/remote'];
  assert.match(remote.description, /Used by demo\/feed/);
  assert.equal(remote.properties.urls.items['x-risk'], 'network');
  assert.equal(branch(schema.$defs.interlude, 'demo/blink').properties.options.properties.color.type, 'string');
  assert.equal(branch(schema.$defs.device, 'trcc').properties.url['x-risk'], 'network');
});

test('config schema stays in sync with the types and with normalize', () => {
  const d = schema.$defs;
  const keys = (o: object) => Object.keys(o).sort();
  assert.deepEqual(keysOf(schema), keys(CONFIG_KEYS));
  assert.deepEqual(keysOf(d.screen), keys(SCREEN_KEYS));
  assert.deepEqual(keysOf(d.page), keys(PAGE_KEYS));
  assert.deepEqual(keysOf(d.tile), keys(TILE_KEYS));
  assert.deepEqual(keysOf(branch(d.widget, 'demo/list')), keys(WIDGET_KEYS).filter((k) => k !== 'profile'));
  // The switches only where the widget has the hooks behind them; the profile only where it reads a source that has profiles.
  assert.deepEqual(keysOf(branch(d.widget, 'demo/clock')), keys(WIDGET_KEYS).filter((k) => k !== 'takeOver' && k !== 'profile'));
  assert.deepEqual(keysOf(branch(d.widget, 'demo/feed')), keys(WIDGET_KEYS).filter((k) => k !== 'takeOver'));
  assert.deepEqual(keysOf(branch(d.interlude, 'demo/blink')), keys(INTERLUDE_KEYS));
  assert.deepEqual(keysOf(d.grid), keys(GRID_KEYS));
  assert.deepEqual(keysOf(schema.properties.networkScreens), keys(NET_KEYS));
  assert.deepEqual(keysOf(schema.properties.networkScreens.properties.tls), keys(TLS_KEYS));
  // Every described field survives normalize, and normalize adds nothing undescribed.
  assert.deepEqual(validateJson(schema, FULL), []);
  assert.deepEqual(normalize(FULL), FULL);
  // What normalize makes of nothing, or of a sparse hand-written file, is valid too.
  assert.deepEqual(validateJson(schema, normalize({})), []);
  const sparse = { screens: [{ pages: [{ tiles: [{ widgets: [{ type: 'demo/clock' }] }] }], interludes: [{ type: 'demo/blink' }] }] };
  assert.deepEqual(validateJson(schema, sparse), []);
  assert.deepEqual(validateJson(schema, normalize(sparse)), []);
});

test('normalize: a screen\'s sound (off at 70 % unless it says), and pushes from the network only when asked', () => {
  const sound = (raw: unknown) => normalize({ screens: [{ id: 's', sound: raw }] } as never).screens[0]!.sound;
  assert.equal(sound(undefined), undefined);
  assert.equal(sound('loud'), undefined);
  assert.deepEqual(sound({}), { on: false, volume: 70 });
  assert.deepEqual(sound({ on: true, volume: 133.4 }), { on: true, volume: 100 });
  assert.deepEqual(sound({ on: 'yes', volume: -3 }), { on: false, volume: 0 });
  const pushes = (raw: unknown) => normalize({ networkScreens: { enabled: true, pushes: raw } as never }).networkScreens?.pushes;
  assert.equal(pushes(true), true);
  for (const no of [undefined, false, 'true', 1]) assert.equal(pushes(no), undefined, String(no));
  // Taking pushes from the network is a risk `kiosko config import` lists before applying.
  assert.equal((configSchema(plugins) as S).properties.networkScreens.properties.pushes['x-risk'], 'network');
});

test('normalize: the network screens\' HTTPS, as written; nothing of it, or an unknown mode, is plain http', () => {
  const net = (tls: unknown) => normalize({ networkScreens: { enabled: true, tls } as never }).networkScreens;
  assert.deepEqual(net({ mode: 'self-signed', names: [' Screens.Example.LAN ', 'screens.example.lan', ''], redirect: 'yes' })?.tls, { mode: 'self-signed', names: ['screens.example.lan'] });
  assert.deepEqual(net({ mode: 'files', cert: ' ~/c.pem ', key: '', passphrase: '' })?.tls, { mode: 'files', cert: '~/c.pem' });
  // Off, but keeping the files for later: kept.
  assert.deepEqual(net({ mode: 'off', cert: '/c.pem' })?.tls, { mode: 'off', cert: '/c.pem' });
  assert.equal(net({ mode: 'off' })?.tls, undefined);
  assert.equal(net({ mode: 'letsencrypt' })?.tls, undefined);
  assert.equal(net('https')?.tls, undefined);
  assert.equal(net(undefined)?.tls, undefined);
  // The passphrase is a secret, and the files are paths that `kiosko config import` lists before applying.
  const tls = (configSchema(plugins) as S).properties.networkScreens.properties.tls.properties;
  assert.equal(tls.passphrase['x-secret'], true);
  assert.equal(tls.cert['x-risk'], 'path');
  assert.equal(tls.key['x-risk'], 'path');
});

test('normalize: a screen\'s alert settings, left out when they are the defaults', () => {
  const alertsOf = (alerts: unknown) => normalize({ screens: [{ alerts }] }).screens[0]!.alerts;
  assert.equal(alertsOf(undefined), undefined);
  assert.equal(alertsOf({ minLevel: 'info' }), undefined);
  assert.equal(alertsOf('loud'), undefined);
  assert.deepEqual(alertsOf({ minLevel: 'critical' }), { minLevel: 'critical' });
  // A key it doesn't know (a newer Kiosko's) is kept as written.
  assert.deepEqual(alertsOf({ minLevel: 'off', extra: 1 }), { minLevel: 'off', extra: 1 });
  // An unknown level is the default; quiet hours need both ends, valid and different.
  assert.deepEqual(alertsOf({ minLevel: 'loud', quiet: { start: '23:00', end: '06:30' } }), { minLevel: 'info', quiet: { start: '23:00', end: '06:30' } });
  assert.equal(alertsOf({ quiet: { start: '23:00' } }), undefined);
  assert.equal(alertsOf({ quiet: { start: '25:00', end: '06:00' } }), undefined);
  assert.equal(alertsOf({ quiet: { start: '08:00', end: '08:00' } }), undefined);
  assert.deepEqual(validateJson(schema, normalize({ screens: [{ alerts: { minLevel: 'warn', quiet: { start: '22:00', end: '07:00' } } }] })), []);
  assert.notDeepEqual(validateJson(schema, { screens: [{ alerts: { minLevel: 'loud' } }] }), []);
});

test('normalize: the first-run setup is kept when done or skipped, dropped otherwise', () => {
  assert.equal(normalize({}).setup, undefined);
  for (const v of ['pending', 'done', 'skipped'] as const) assert.equal(normalize({ setup: v }).setup, v);
  assert.equal(normalize({ setup: 'later' }).setup, undefined);
  assert.equal(normalize({}).bootAnimation, undefined, 'the boot animation: on unless switched off');
  assert.equal(normalize({ bootAnimation: true }).bootAnimation, undefined);
  assert.equal(normalize({ bootAnimation: false }).bootAnimation, false);
  assert.notDeepEqual(validateJson(schema, { setup: 'later' }), []);
});

test('normalize: painting in threads, everywhere and per screen; `auto` and nonsense are as if left out', () => {
  assert.equal(normalize({}).threads, undefined, 'missing: auto');
  for (const mode of ['auto', 'always', 'never'] as const) assert.equal(normalize({ threads: mode }).threads, mode);
  assert.equal(normalize({ threads: 'sometimes' }).threads, undefined);
  const threadOf = (thread: unknown) => normalize({ screens: [{ thread }] }).screens[0]!.thread;
  assert.equal(threadOf('always'), 'always');
  assert.equal(threadOf('never'), 'never');
  assert.equal(threadOf('auto'), undefined, 'auto on a screen: as the config says');
  assert.equal(threadOf(true), undefined);
  assert.deepEqual(validateJson(schema, normalize({ threads: 'always', screens: [{ thread: 'never' }] })), []);
  assert.notDeepEqual(validateJson(schema, { threads: 'sometimes' }), []);
  assert.notDeepEqual(validateJson(schema, { screens: [{ thread: 'auto' }] }), [], 'a screen says always or never, or nothing');
});

test('normalize keeps $schema and saveConfig writes it first', () => {
  assert.equal(normalize({ $schema: './mine.json' }).$schema, './mine.json');
  assert.equal(normalize({}).$schema, undefined);
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-schema-'));
  try {
    const file = join(dir, 'config.json');
    saveConfig(normalize({}), file);
    const text = readFileSync(file, 'utf8');
    assert.match(text, /^\{\n {2}"\$schema": "https:\/\/kioskolcd\.dev\/schema\/v1\/config\.json",\n {2}"version": 1,/);
    saveConfig(normalize({ $schema: './mine.json', theme: 'paper' }), file);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).$schema, './mine.json');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('normalize gives widgets without ids ids that are unique across pages', () => {
  const cfg = normalize({ screens: [{ pages: [{ tiles: [{ widgets: [{ type: 'demo/clock' }] }] }, { tiles: [{ widgets: [{ type: 'demo/clock' }] }] }] }] });
  const ids = cfg.screens[0]!.pages.map((p) => p.tiles[0]!.widgets[0]!.id);
  assert.notEqual(ids[0], ids[1]);
});

const tileWith = (widget: object, extra: object = {}) => ({ screens: [{ id: 's', pages: [{ id: 'p', tiles: [{ id: 't', x: 0, y: 0, w: 6, h: 3, widgets: [widget], ...extra }] }] }] });

test('an invalid widget option is a readable error with its JSON path', () => {
  const r = validateConfig(tileWith({ id: 'w', type: 'demo/clock', options: { format: '25h' } }), plugins);
  assert.equal(r.errors.length, 1);
  const [e] = r.errors;
  assert.equal(e!.path, 'screens[0].pages[0].tiles[0].widgets[0].options.format');
  assert.equal(e!.pointer, '/screens/0/pages/0/tiles/0/widgets/0/options/format');
  assert.equal(e!.context, 'demo/clock');
  assert.equal(e!.message, 'must be one of "24h", "12h"; got the text "25h" (did you mean "24h"?)');
  const wrongType = validateConfig(tileWith({ type: 'demo/clock', options: { seconds: 'yes' } }), plugins).errors[0]!;
  assert.equal(wrongType.message, 'must be true or false; got the text "yes"');
});

test('typos get a "did you mean", in types, properties and option names', () => {
  const type = validateConfig(tileWith({ type: 'demo/clok' }), plugins).errors;
  assert.deepEqual(
    type.map((e) => [e.path, e.message]),
    [['screens[0].pages[0].tiles[0].widgets[0].type', 'unknown type "demo/clok" (did you mean "demo/clock"?)']],
  );
  const plugin = validateConfig(tileWith({ type: 'nope/clock' }), plugins).errors[0]!;
  assert.match(plugin.message, /no installed plugin is called "nope"\. Installed: demo/);
  const prop = validateConfig({ screens: [{ pages: [{ tile: [] }] }] }, plugins).errors[0]!;
  assert.equal(prop.path, 'screens[0].pages[0].tile');
  assert.match(prop.message, /^is not a known property here \(did you mean "tiles"\?\)\. Allowed: id, name/);
  const opt = validateConfig(tileWith({ type: 'demo/clock', options: { secconds: true } }), plugins);
  assert.equal(opt.errors.length, 0);
  assert.match(opt.warnings[0]!.message, /is not an option of demo\/clock \(did you mean "seconds"\?\), so it is ignored/);
  const required = validateConfig({ screens: [{ device: { driver: 'trcc' } }] }, plugins).errors[0]!;
  assert.deepEqual([required.path, required.message, required.context], ['screens[0].device.url', 'is required but missing', 'trcc']);
});

test('what only normalize reveals: grid bounds, overlaps, repeated ids, sizes', () => {
  const cfg = {
    screens: [
      {
        width: 1920,
        height: 462,
        pinnedPage: 'nope',
        pages: [
          {
            grid: { cols: 24, rows: 6, gap: 10, padding: 10 },
            tiles: [
              { x: 20, y: 0, w: 6, h: 2, widgets: [{ id: 'a', type: 'demo/clock' }] },
              { x: 0, y: 0, w: 4, h: 4, widgets: [{ id: 'a', type: 'demo/clock' }] },
              { x: 2, y: 2, w: 1, h: 1, widgets: [{ id: 'b', type: 'demo/clock' }] },
            ],
          },
        ],
      },
    ],
  };
  const r = validateConfig(cfg, plugins);
  assert.deepEqual(
    r.errors.map((e) => e.path),
    ['screens[0].pinnedPage', 'screens[0].pages[0].tiles[0]', 'screens[0].pages[0].tiles[1].widgets[0].id'],
  );
  assert.match(r.errors[1]!.message, /does not fit the 24×6 grid: x \+ w = 26 but the grid has 24 columns/);
  assert.match(r.errors[2]!.message, /repeats the id "a" of screens\[0\]\.pages\[0\]\.tiles\[0\]\.widgets\[0\]/);
  assert.ok(r.warnings.some((w) => w.path === 'screens[0].pages[0].tiles[1]' && /overlaps screens\[0\]\.pages\[0\]\.tiles\[2\]/.test(w.message)));
  assert.ok(r.warnings.some((w) => w.path === 'screens[0].pages[0].tiles[2]' && /needs at least 200×100 px: make it at least 3×2 cells/.test(w.message)));
});

test('sources and plugins: unknown ones are warnings', () => {
  const r = validateConfig({ sources: { 'demo/remot': {}, 'demo/remote': { hots: 'x' } }, plugins: { disabled: ['dmeo'] } }, plugins);
  assert.equal(r.errors.length, 0);
  assert.deepEqual(
    r.warnings.map((w) => w.path),
    ['sources["demo/remot"]', 'sources["demo/remote"].hots', 'plugins.disabled[0]'],
  );
  assert.match(r.warnings[0]!.message, /did you mean "demo\/remote"/);
});

test('garbage never throws', () => {
  for (const raw of [null, 3, 'x', [], { screens: 'x' }, { screens: [{ pages: {} }] }, { screens: [{ pages: [{ tiles: [{ widgets: 'x' }] }] }] }]) {
    const r = validateConfig(raw, plugins);
    assert.ok(r.errors.length > 0, JSON.stringify(raw));
  }
});

test('shared settings: time format, rises in, zoom, the widget switches and source timing', () => {
  assert.deepEqual(schema.properties.timeFormat.enum, ['auto', '24h', '12h']);
  assert.equal(schema.properties.timeFormat['x-ui'].labels['24h'].es, '24 horas');
  assert.deepEqual(schema.properties.risesIn.enum, ['auto', 'green', 'red']);
  assert.equal(schema.properties.risesIn.default, 'auto');
  assert.equal(schema.properties.risesIn['x-ui'].labels.red['zh-Hant'], '紅色');
  assert.deepEqual(Object.keys(schema.properties.workday.properties), ['days', 'start', 'end', 'hours', 'holidays', 'byDay']);
  const list = branch(schema.$defs.widget, 'demo/list');
  assert.equal(list.properties.zoom.$ref, '#/$defs/zoom');
  assert.deepEqual([schema.$defs.zoom.minimum, schema.$defs.zoom.maximum, schema.$defs.zoom['x-ui'].step], [0.5, 2, 0.1]);
  assert.equal(list.properties.takeOver.default, false, 'the widget declares takeOver: false');
  assert.equal(list.properties.hideWhenEmpty.default, undefined, 'missing: the default skip (0.2.15)');
  assert.equal(list.properties.takeOver['x-ui'].label.es, 'Quedarse la tesela mientras sea urgente');
  assert.equal(list.properties.options.properties.projects['x-filter'], true);
  assert.deepEqual(list.properties.options.properties.layout.enum, ['auto', 'one-line', 'detailed']);
  // A polled source gets intervalMs (with its floor) and timeoutMs; a push-only one doesn't.
  const remote = schema.properties.sources.properties['demo/remote'];
  assert.deepEqual([remote.properties.intervalMs.default, remote.properties.intervalMs.minimum], [60_000, 30_000]);
  assert.equal(remote.properties.intervalMs['x-ui'].unit, 'ms');
  assert.equal(remote.properties.timeoutMs['x-ui'].advanced, true);
  assert.equal(schema.properties.sources.properties['demo/push'].properties, undefined);
  // Only a source that may run with no widget (background and alerts) gets the switch, first and off.
  const warnings = schema.properties.sources.properties['demo/warnings'];
  assert.deepEqual(Object.keys(warnings.properties), ['background', 'intervalMs', 'timeoutMs']);
  assert.equal(warnings.properties.background.default, false);
  assert.equal(warnings.properties.background['x-ui'].label.es, 'Vigilar avisos sin widget');
  assert.equal(remote.properties.background, undefined);
  assert.equal(schema.properties.sources.properties['demo/idle'].properties, undefined);
  assert.deepEqual(validateConfig({ sources: { 'demo/warnings': { background: 'yes' } } }, plugins).errors.map((e) => e.path), ['sources["demo/warnings"].background']);
  const r = validateConfig({ sources: { 'demo/remote': { intervalMs: 1000, timeoutMs: 5000 } } }, plugins);
  assert.deepEqual(r.warnings, []);
  assert.match(r.errors[0]!.message, /at least 30000/);
  const z = validateConfig(tileWith({ type: 'demo/clock', zoom: 3, takeOver: false }), plugins).errors.map((e) => e.path);
  assert.deepEqual(z, ['screens[0].pages[0].tiles[0].widgets[0].zoom', 'screens[0].pages[0].tiles[0].widgets[0].takeOver']);
});

test('the minimum size of a zoomed widget grows with its zoom', () => {
  const at = (zoom: number) => validateConfig({ screens: [{ width: 1920, height: 462, pages: [{ grid: { cols: 24, rows: 6, gap: 10, padding: 10 }, tiles: [{ x: 0, y: 0, w: 3, h: 2, widgets: [{ type: 'demo/clock', zoom }] }] }] }] }, plugins).warnings;
  assert.deepEqual(at(1), []);
  assert.match(at(1.5)[0]!.message, /needs at least 300×150 px at zoom 1\.5/);
});

test('theme schedules: "at" and theme ids are checked with readable errors; the sun with no location and repeated times are warnings', () => {
  const ok = validateConfig({ location: { latitude: 40.4, longitude: -3.7 }, themeSchedule: [{ at: 'sunrise-15', theme: 'paper' }, { at: '20:30', theme: 'midnight' }], screens: [{ id: 's', pages: [], themeSchedule: [{ at: 'sunset+30', theme: 'aurora' }] }] }, plugins);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings.filter((w) => w.path.includes('themeSchedule')), []);
  const bad = validateConfig({ themeSchedule: [{ at: '7:30', theme: 'paper' }, { at: 'sunset+900', theme: 'midnight' }, { at: '22:00', theme: 'midnite' }, { at: '23:00' }] }, plugins);
  const by = Object.fromEntries(bad.errors.map((e) => [e.path, e.message]));
  assert.match(by['themeSchedule[0].at']!, /a time as HH:MM \(24 h\), or "sunrise" or "sunset" with an optional offset in minutes/);
  assert.match(by['themeSchedule[1].at']!, /"sunset\+30"/);
  assert.match(by['themeSchedule[2].theme']!, /^must be one of "midnight", "graphite", .*; got the text "midnite"/);
  assert.equal(by['themeSchedule[3].theme'], 'is required but missing');
  const screen = validateConfig({ screens: [{ id: 's', pages: [], themeSchedule: [{ at: 'dusk', theme: 'paper' }] }] }, plugins);
  assert.equal(screen.errors[0]!.path, 'screens[0].themeSchedule[0].at');
  const warn = validateConfig({ themeSchedule: [{ at: 'sunset', theme: 'midnight' }, { at: '08:00', theme: 'paper' }, { at: '08:00', theme: 'graphite' }] }, plugins);
  assert.deepEqual(warn.errors, []);
  const w = Object.fromEntries(warn.warnings.map((x) => [x.path, x.message]));
  assert.match(w['themeSchedule']!, /no "location", so sunrise is taken as 07:00 and sunset as 20:00/);
  assert.match(w['themeSchedule[2].at']!, /repeats "08:00" of themeSchedule\[1\]/);
});

test('normalize: theme schedules keep their points as written, trimmed; an empty or broken one goes', () => {
  const c = normalize({ themeSchedule: [{ at: ' sunset ', theme: 'midnight' }, 'x', { at: 9 }], screens: [{ themeSchedule: [] }, { themeSchedule: [{ at: '07:00', theme: 'paper' }] }] });
  assert.deepEqual(c.themeSchedule, [{ at: 'sunset', theme: 'midnight' }]);
  assert.equal('themeSchedule' in c.screens[0]!, false);
  assert.deepEqual(c.screens[1]!.themeSchedule, [{ at: '07:00', theme: 'paper' }]);
  assert.equal('themeSchedule' in normalize({}), false);
});
