import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineSource, defineWidget, t } from '@kiosko/sdk';
import { declaredLanguages, incompatibility, languagesOf, packageMeta, pluginManifest, riskyOptions } from './plugin-meta.ts';

test('packageMeta: id, plugin API range (kiosko.sdk, else the peer dependency) and npm os', () => {
  assert.deepEqual(packageMeta({ name: 'kiosko-plugin-gpu', version: '1.2.0', kiosko: { sdk: '^0.2.0' }, os: ['linux', 'win32'] }), { name: 'kiosko-plugin-gpu', version: '1.2.0', id: 'gpu', sdk: '^0.2.0', platforms: ['linux', 'win32'] });
  assert.equal(packageMeta({ name: '@acme/kiosko-plugin-x', peerDependencies: { '@kiosko/sdk': '>=0.2' } }).sdk, '>=0.2');
  assert.equal(packageMeta({ name: '@acme/kiosko-plugin-x' }).id, 'x');
  assert.equal(packageMeta({ name: 'whatever', kiosko: { id: 'calls' } }).id, 'calls');
  assert.deepEqual(packageMeta({ os: ['!win32'] }).platforms, ['linux', 'darwin']);
});

test('incompatibility: the plugin API and the operating system', () => {
  const env = { sdk: '0.2.1', platform: 'linux' };
  assert.equal(incompatibility({}, env), null);
  assert.equal(incompatibility({ sdk: '^0.2.0', platforms: ['linux'] }, env), null);
  assert.equal(incompatibility({ sdk: '^0.3.0' }, env), 'written for the plugin API ^0.3.0; this Kiosko has 0.2.1');
  assert.equal(incompatibility({ platforms: ['darwin', 'win32'] }, env), 'works on macOS, Windows, not on Linux');
});

const source = defineSource({
  id: 'feed',
  name: { en: 'Feed', es: 'Fuente' },
  options: t.object({
    url: t.string({ risk: 'network', label: { en: 'URL', es: 'URL', zh: '网址' } }),
    token: t.string({ secret: true }),
    endpoints: t.list(t.object({ host: t.string({ risk: 'network' }), cmd: t.string({ risk: 'exec' }) })),
    files: t.list(t.string({ format: 'path' }), { risk: 'path' }),
  }),
  intervalMs: 60_000,
  read: async () => 1,
});
const widget = defineWidget({
  id: 'card',
  name: { en: 'Card', es: 'Tarjeta' },
  icon: 'square',
  category: 'dev',
  tags: ['git', 'ci'],
  size: { min: { w: 200, h: 100 }, preferred: { w: 400, h: 200 } },
  sources: ['demo/feed'],
  options: t.object({ rows: t.integer({ default: 3 }) }),
  urgent: () => false,
  render() {},
});
const plugin = definePlugin({
  id: 'demo',
  name: { en: 'Demo', es: 'Demo' },
  version: '1.4.0',
  description: { en: 'A demo.', es: 'Una demo.' },
  sdk: '^0.2.0',
  permissions: { network: ['user'], exec: ['git'] },
  requires: ['agents/sessions'],
  platforms: ['linux', 'darwin'],
  widgets: [widget],
  sources: [source],
  templates: [{ id: 'main', name: 'Main', wide: [{ x: 0, y: 0, w: 1, h: 1, widgets: ['card', ['core/clock', {}]] }] }],
});

test('riskyOptions: values that run, connect or read, and secrets, with their path', () => {
  assert.deepEqual(riskyOptions(source.options), [
    { path: 'url', risk: ['network'], secret: false },
    { path: 'token', risk: [], secret: true },
    { path: 'endpoints[].host', risk: ['network'], secret: false },
    { path: 'endpoints[].cmd', risk: ['exec'], secret: false },
    { path: 'files', risk: ['path'], secret: false },
  ]);
});

test('languagesOf: every language its texts come in, English first', () => {
  assert.deepEqual(languagesOf(plugin), ['en', 'es', 'zh']);
  assert.deepEqual(languagesOf(definePlugin({ id: 'x', name: 'X', version: '1.0.0' })), ['en']);
});

test('pluginManifest: what a store needs, without running anything', () => {
  const m = pluginManifest(plugin, {
    screenshots: { card: 'docs/card.png' },
    pkg: { name: 'kiosko-plugin-demo', author: { name: 'Ana' }, license: 'MIT', homepage: 'https://x.dev', repository: { type: 'git', url: 'git+https://github.com/ana/kiosko-plugin-demo.git' } },
  });
  assert.equal(m.manifest, 1);
  assert.equal(m.package, 'kiosko-plugin-demo');
  assert.equal(m.author, 'Ana');
  assert.equal(m.license, 'MIT');
  assert.equal(m.repository, 'https://github.com/ana/kiosko-plugin-demo.git');
  assert.equal(m.sdk, '^0.2.0');
  assert.deepEqual(m.platforms, ['linux', 'darwin']);
  assert.deepEqual(m.categories, ['dev']);
  assert.deepEqual(m.tags, ['git', 'ci']);
  assert.deepEqual(m.permissions, { network: ['user'], exec: ['git'] });
  assert.equal(m.riskyOptions.length, 5);
  assert.equal(m.riskyOptions[0]!.path, 'demo/feed: url');
  assert.deepEqual(m.requires, [{ type: 'agents/sessions', plugin: 'agents' }]);
  const w = m.widgets[0]!;
  assert.equal(w.type, 'demo/card');
  assert.equal(w.screenshot, 'docs/card.png');
  assert.deepEqual(w.size.preferred, { w: 400, h: 200 });
  assert.equal(w.urgent, true);
  assert.equal(w.animated, false);
  assert.equal((w.options as { properties: Record<string, unknown> }).properties.rows !== undefined, true);
  assert.deepEqual(m.sources[0], { type: 'demo/feed', name: { en: 'Feed', es: 'Fuente' }, polled: true, intervalMs: 60_000, options: m.sources[0]!.options });
  assert.deepEqual(m.templates, [{ id: 'main', name: 'Main', widgets: ['demo/card', 'core/clock'], layouts: ['wide'] }]);
  // Plain data: it goes to disk as JSON with nothing lost but undefined hints.
  const json = JSON.stringify(m);
  assert.equal(JSON.stringify(JSON.parse(json)), json);
  assert.ok(!/function|=>/.test(json));
});

test('pluginManifest: what the store reads besides (markets, support, pricing, funding, resources, pictures, previews)', () => {
  const store = definePlugin({
    id: 'tarifa',
    name: 'Tarifa',
    version: '1.0.0',
    markets: { only: ['ES'], note: { en: 'Spanish PVPC tariff', es: 'La tarifa PVPC' } },
    pricing: { model: 'free' },
    resources: { memoryMb: 30, cpu: 'low' },
    category: 'fun',
    interludes: [{ id: 'show', name: 'Show', fps: 12, preview: { poster: 'docs/show.jpg', video: 'docs/show.webm' }, prepare: async () => null }],
  });
  const m = pluginManifest(store, { pkg: { name: 'kiosko-plugin-tarifa', bugs: { url: 'https://github.com/ana/t/issues' }, homepage: 'https://ana.dev/t', funding: [{ type: 'github', url: 'https://github.com/sponsors/ana' }] } });
  assert.deepEqual(m.markets, { only: ['ES'], note: { en: 'Spanish PVPC tariff', es: 'La tarifa PVPC' } });
  assert.deepEqual(m.support, { issues: 'https://github.com/ana/t/issues', docs: 'https://ana.dev/t' });
  assert.deepEqual(m.pricing, { model: 'free' });
  assert.equal(m.funding, 'https://github.com/sponsors/ana');
  assert.deepEqual(m.resources, { memoryMb: 30, cpu: 'low' });
  // A widget's own, when it declares one.
  const heavy = pluginManifest(definePlugin({ id: 'h', name: 'H', version: '1.0.0', resources: { memoryMb: 400 }, widgets: [{ id: 'live', name: 'Live', resources: { memoryMb: 380, cpu: 'high' }, render() {} }, { id: 'light', name: 'Light', render() {} }] }));
  assert.deepEqual(heavy.widgets.map((w) => w.resources ?? null), [{ memoryMb: 380, cpu: 'high' }, null]);
  // No widgets: the plugin's own category.
  assert.deepEqual(m.categories, ['fun']);
  assert.deepEqual(m.interludes[0]!.preview, { poster: 'docs/show.jpg', video: 'docs/show.webm' });
  // Its own support wins over package.json's; a string `funding` too.
  const own = pluginManifest({ ...store, support: { issues: 'https://ana.dev/help' }, funding: 'https://ko-fi.com/ana' }, { pkg: { bugs: 'https://github.com/ana/t/issues' } });
  assert.deepEqual(own.support, { issues: 'https://ana.dev/help' });
  assert.equal(own.funding, 'https://ko-fi.com/ana');
  // Pictures by theme, language and size.
  const shots = pluginManifest(plugin, { shots: { card: [{ file: 'docs/card--dark--es--400x200.png', theme: 'dark', lang: 'es', w: 400, h: 200 }] } });
  assert.equal(shots.widgets[0]!.screenshots![0]!.lang, 'es');
  // Nothing invented when nothing is declared.
  const bare = pluginManifest(plugin);
  for (const k of ['markets', 'support', 'pricing', 'funding', 'resources'] as const) assert.equal(bare[k], undefined, k);
});

test('languages: as the plugin declares them, else package.json, else read from its texts', () => {
  assert.deepEqual(packageMeta({ kiosko: { languages: ['en', 'zh-Hant', 3] } }).languages, ['en', 'zh-Hant']);
  const declared = definePlugin({ id: 'x', name: { en: 'X', es: 'X' }, version: '1.0.0', languages: ['en', 'es', 'zh-Hant', 'zh-Hans'] });
  assert.deepEqual(declaredLanguages(declared), ['en', 'es', 'zh-Hant', 'zh-Hans']);
  assert.deepEqual(pluginManifest(declared).languages, ['en', 'es', 'zh-Hant', 'zh-Hans']);
  const silent = definePlugin({ id: 'y', name: { en: 'Y', es: 'Y' }, version: '1.0.0' });
  assert.deepEqual(declaredLanguages(silent, { languages: ['en', 'es'] }), ['en', 'es']);
  assert.deepEqual(pluginManifest(silent).languages, ['en', 'es']);
});
