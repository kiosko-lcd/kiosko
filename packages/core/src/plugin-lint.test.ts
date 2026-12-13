import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineSource, defineWidget, listOptions, t } from '@kiosko/sdk';
import { lintOptions, lintPlugin, svgIconProblems } from './plugin-lint.ts';

const messages = (issues: { where: string; message: string }[]) => issues.map((i) => `${i.where}: ${i.message}`);

test('lintOptions: the option conventions of docs/plugins.md', () => {
  const issues = messages(lintOptions('x/w', t.object({
    holdMin: t.integer({ default: 5 }),
    staleMs: t.integer({ default: 60_000 }),
    wait: t.duration(),
    tempCrit: t.integer({ default: 90, unit: '°C' }),
    diskWarn: t.integer({ default: 85, min: 0, max: 100, unit: '%' }),
    ratio: t.number({ default: 0.8, max: 1, unit: '%' }),
    latestOnly: t.boolean(),
    seconds: t.boolean(),
    takeOver: t.boolean(),
    max: t.integer({ default: 4 }),
    url: t.string(),
    repos: t.list(t.string()),
    latitude: t.number(),
  }), 'widget'));
  const has = (path: string, re: RegExp) => assert.ok(issues.some((m) => m.startsWith(`x/w options.${path}:`) && re.test(m)), `${path} ${re}\n${issues.join('\n')}`);
  has('holdMin', /ending in Ms/);
  has('staleMs', /t\.duration/);
  has('wait', /name it …Ms/);
  has('tempCrit', /never …Crit/);
  has('diskWarn', /add diskAlert/);
  has('ratio', /integers 0–100/);
  has('latestOnly', /onlyLatest/);
  has('seconds', /showSeconds/);
  has('takeOver', /instance's switch/);
  has('max', /max<Things>/);
  has('url', /risk/);
  has('repos', /t\.filter/);
  has('latitude', /ctx\.location/);
  // A source's own refresh options are errors; the same names inside a list item are fine.
  const src = lintOptions('x/s', t.object({ intervalMs: t.duration(), servers: t.list(t.object({ timeoutMs: t.duration() })) }), 'source');
  assert.deepEqual(src.filter((i) => i.level === 'error').map((i) => i.where), ['x/s options.intervalMs']);
});

test('lintOptions: what follows the conventions passes', () => {
  assert.deepEqual(lintOptions('x/w', t.object({
    ...listOptions({ layouts: ['one-line', 'detailed'] }),
    repos: t.filter({ label: 'Repos' }),
    rotateMs: t.duration({ default: 30_000 }),
    tempWarn: t.integer({ default: 80, unit: '°C' }),
    tempAlert: t.integer({ default: 90, unit: '°C' }),
    diskWarn: t.integer({ default: 85, min: 0, max: 100, unit: '%' }),
    diskAlert: t.integer({ default: 95, min: 0, max: 100, unit: '%' }),
    showSeconds: t.boolean(),
    maxProcesses: t.integer({ default: 5 }),
    tileMin: t.integer({ default: 320, unit: 'px' }),
    url: t.string({ format: 'url', risk: 'network' }),
    token: t.string({ secret: true }),
  }), 'widget'), []);
});

test('lintOptions: a server not marked network next to a secret is warned of; a secret alone is not', () => {
  const issues = lintOptions('x/s', t.object({
    host: t.string(),
    token: t.string({ secret: true }),
    // Nested, and by names config import doesn't know as a server.
    mqtt: t.object({ broker: t.string(), password: t.string({ secret: true }) }),
    servers: t.list(t.object({ apiUrl: t.string({ risk: 'path' }), keys: t.list(t.string({ secret: true })) })),
    feeds: t.list(t.object({ feed: t.string({ format: 'url' }), key: t.string({ secret: true }) })),
    // Marked: config import checks it and lists it.
    marked: t.object({ host: t.string({ risk: 'network' }), token: t.string({ secret: true }) }),
    // A key for one fixed service: no server to change.
    fixed: t.object({ apiKey: t.string({ secret: true }), city: t.string() }),
    // The secret is the address itself (a private calendar URL).
    calendar: t.object({ url: t.string({ secret: true, format: 'url' }) }),
  }), 'source');
  const found = issues.filter((i) => /next to it goes/.test(i.message));
  assert.deepEqual(found.map((i) => i.where), ['x/s options.host', 'x/s options.mqtt.broker', 'x/s options.servers[].apiUrl', 'x/s options.feeds[].feed']);
  assert.ok(found.every((i) => i.level === 'warn'));
  assert.match(found[0]!.message, /the secret token next to it goes: mark it with `risk: 'network'`/);
  assert.match(found[2]!.message, /the secret keys next to it/);
  // One warning per field: the general "mark it with risk" one gives way.
  assert.deepEqual(issues.filter((i) => i.where === 'x/s options.host').length, 1);
  // Alone, or next to a server marked network, a secret is fine.
  assert.deepEqual(lintOptions('x/s', t.object({ apiKey: t.string({ secret: true }) }), 'source'), []);
  assert.deepEqual(lintOptions('x/s', t.object({ host: t.string({ risk: 'network' }), password: t.string({ secret: true }) }), 'source'), []);
  // `address` is a server's only as the whole name; an e-mail's or a MAC's is not.
  const addr = (o: Record<string, ReturnType<typeof t.string>>) => lintOptions('x/s', t.object({ ...o, token: t.string({ secret: true }) }), 'source').filter((i) => /next to it goes/.test(i.message)).map((i) => i.where);
  assert.deepEqual(addr({ address: t.string() }), ['x/s options.address']);
  assert.deepEqual(addr({ emailAddress: t.string(), mac_address: t.string() }), []);
});

test('lintPlugin: contract, languages, requirements, sizes and templates', () => {
  const w = defineWidget({
    id: 'card',
    name: { en: 'Card', es: 'Tarjeta' },
    size: { min: { w: 500, h: 100 }, preferred: { w: 400, h: 200 } },
    sources: ['agents/sessions', 'weather/current', 'x/feed'],
    render() {},
  });
  const s = defineSource({ id: 'feed', name: 'Feed', read: async () => 1 });
  const bg = defineSource({ id: 'bg', name: { en: 'Bg', es: 'Bg' }, background: true, options: t.object({ background: t.boolean() }), read: async () => 1 });
  const issues = messages(lintPlugin(definePlugin({
    id: 'x', name: { en: 'X', es: 'X' }, version: '1.0', widgets: [w, w], sources: [s, bg],
    optional: ['weather/current'],
    templates: [{ id: 'main', name: 'Main', wide: [{ x: 0.5, y: 0, w: 0.7, h: 1, widgets: ['card'] }] }],
  })));
  const has = (re: RegExp) => assert.ok(issues.some((m) => re.test(m)), `${re}\n${issues.join('\n')}`);
  has(/^plugin: version "1.0" is not semver/);
  has(/^plugin: say which plugin API/);
  has(/^plugin: it reads data: declare `permissions`/);
  has(/^x\/card: two widgets with the id "card"/);
  has(/^x\/card: size\.min 500×100 is bigger/);
  has(/^x\/card: no `demo`/);
  has(/^x\/card: uses agents\/sessions from another plugin/);
  assert.ok(!issues.some((m) => /uses weather\/current/.test(m)), 'optional ones are fine');
  assert.ok(!issues.some((m) => /uses x\/feed/.test(m)), 'its own are fine');
  has(/^x\/feed: "Feed" has no es \(the plugin speaks en, es\)/);
  has(/^x\/main template: tiles are fractions/);
  has(/^x\/bg: `background` without `alerts`/);
  has(/^x\/bg options\.background: running with no widget is not an option/);
});

test('lintPlugin: a complete plugin is clean', () => {
  const p = definePlugin({
    id: 'ok', name: { en: 'Ok', es: 'Ok' }, description: { en: 'Fine.', es: 'Bien.' }, version: '1.2.3', sdk: '^0.2.0', languages: ['en', 'es'],
    permissions: { network: ['api.example.com'] },
    widgets: [defineWidget({ id: 'w', name: { en: 'W', es: 'W' }, description: { en: 'A w.', es: 'Una w.' }, icon: 'square', size: { preferred: { w: 300, h: 200 } }, sources: ['ok/s'], render() {}, demo: () => ({}) })],
    sources: [defineSource({ id: 's', name: { en: 'S', es: 'S' }, description: { en: 'A s.', es: 'Una s.' }, read: async () => 1, demo: () => 1 })],
  });
  assert.deepEqual(lintPlugin(p), []);
});

test('lintPlugin: a bare zh is ambiguous, zh-Hant and zh-Hans are not', () => {
  const plugin = (name: Record<string, string> & { en: string }) => definePlugin({ id: 'z', name, description: name, version: '1.0.0', sdk: '^0.2.0' });
  assert.ok(messages(lintPlugin(plugin({ en: 'Clock', zh: '时钟' }))).some((m) => /bare `zh`/.test(m)));
  assert.ok(!messages(lintPlugin(plugin({ en: 'Clock', 'zh-Hant': '時鐘', 'zh-Hans': '时钟' }))).some((m) => /bare `zh`/.test(m)));
});

test('lintPlugin: the languages it declares, against the ones its texts use', () => {
  const plugin = (languages: string[] | undefined, name: Record<string, string> & { en: string } = { en: 'Clock', es: 'Reloj' }) =>
    messages(lintPlugin(definePlugin({ id: 'l', name, description: name, version: '1.0.0', sdk: '^0.2.0', ...(languages ? { languages } : {}) })));
  const has = (msgs: string[], re: RegExp) => assert.ok(msgs.some((m) => re.test(m)), `${re}\n${msgs.join('\n')}`);
  has(plugin(undefined), /declare the languages its texts come in: `languages: \['en', 'es'\]`/);
  assert.deepEqual(plugin(['en', 'es']), []);
  // Declared but missing from a text: said for each text.
  has(plugin(['en', 'es', 'zh-Hant']), /"Clock" has no zh-Hant/);
  // In the texts but not declared.
  has(plugin(['en'], { en: 'Clock', es: 'Reloj' }), /its texts come in es too/);
  has(plugin(['es'], { en: 'Clock', es: 'Reloj' }), /English \(`en`\)/);
  has(plugin(['en', 'es', 'zh-hant'], { en: 'Clock', es: 'Reloj', 'zh-hant': '時鐘' }), /write "zh-hant" as "zh-Hant"/);
  has(plugin(['en', 'not a tag!']), /"not a tag!" is not a language tag/);
  has(plugin(['en', 'zh'], { en: 'Clock', zh: '时钟' }), /bare `zh`/);
});

test('lintPlugin: option labels, help and choice labels need every language too', () => {
  const w = defineWidget({
    id: 'w', name: { en: 'W', fr: 'W' }, description: { en: 'A w.', fr: 'Un w.' }, icon: 'square', size: { preferred: { w: 300, h: 200 } }, render() {}, demo: () => ({}),
    options: t.object({ mode: t.enum(['a', 'b'] as const, { label: { en: 'Mode', fr: 'Mode' }, help: { en: 'How.' }, labels: { a: { en: 'A', fr: 'A' }, b: { en: 'B' } } }) }),
  });
  const msgs = messages(lintPlugin(definePlugin({ id: 'o', name: { en: 'O', fr: 'O' }, description: { en: 'O.', fr: 'O.' }, version: '1.0.0', sdk: '^0.2.0', languages: ['en', 'fr'], widgets: [w] })));
  assert.ok(msgs.some((m) => /o\/w options\.mode: "How\." has no fr/.test(m)), msgs.join('\n'));
  assert.ok(msgs.some((m) => /o\/w options\.mode: "B" has no fr/.test(m)), msgs.join('\n'));
  assert.ok(!msgs.some((m) => /"Mode" has no/.test(m)));
  const odd = messages(lintPlugin(definePlugin({ id: 'x', name: { en: 'X' }, version: '1.0.0', languages: ['en', 'xx'] })));
  assert.ok(odd.some((m) => /"xx" is not a language Intl knows/.test(m)), odd.join('\n'));
});

test('lintPlugin: what the store reads (licence, markets, pricing, support)', () => {
  const base = { id: 'x', name: 'X', version: '1.0.0', sdk: '^0.2.0', languages: ['en'], description: 'X' };
  const msgs = (extra: Record<string, unknown>) => lintPlugin({ ...base, ...extra } as never).map((i) => `${i.level}: ${i.message}`);
  assert.deepEqual(msgs({ license: 'MIT OR Apache-2.0' }), []);
  assert.deepEqual(msgs({ license: 'GPL-3.0-or-later WITH Classpath-exception-2.0' }), []);
  assert.match(msgs({ license: 'MIT/Apache-2.0' })[0]!, /^error: license .*not an SPDX identifier/);
  assert.match(msgs({ license: 'mit' })[0]!, /^warn: license: write "mit" as "MIT"/);
  assert.match(msgs({ license: 'Proprietary-1' })[0]!, /^warn: .*Proprietary-1.*"other"/);
  assert.deepEqual(msgs({ markets: { only: ['ES', 'EU'], note: 'PVPC' } }), []);
  assert.match(msgs({ markets: { only: ['Spain'] } })[0]!, /^error: markets.only: "Spain"/);
  assert.match(msgs({ markets: { without: ['QQ'] } })[0]!, /^error: markets.without: "QQ"/);
  assert.match(msgs({ pricing: { model: 'paid' } })[0]!, /^error: pricing.model "paid"/);
  assert.deepEqual(msgs({ pricing: { model: 'free' } }), []);
  assert.match(msgs({ support: { issues: 'http://x.dev' } })[0]!, /^warn: support.issues: an https/);
  assert.match(msgs({ funding: 'ko-fi' })[0]!, /^warn: funding: an https/);
});

test('lintPlugin: what it costs to run (resources), the plugin\'s and its widgets\'', () => {
  const base = { id: 'x', name: { en: 'X', es: 'X' }, version: '1.0.0', sdk: '^0.2.0', languages: ['en', 'es'], description: { en: 'X', es: 'X' } };
  // What it says of resources and texts only (a bare widget has other things to say).
  const msgs = (extra: Record<string, unknown>) => lintPlugin({ ...base, ...extra } as never).map((i) => `${i.level} ${i.where}: ${i.message}`).filter((m) => /resources|has no /.test(m));
  const widget = (resources?: unknown) => ({ id: 'w', name: { en: 'W', es: 'W' }, render() {}, ...(resources === undefined ? {} : { resources }) });
  assert.deepEqual(msgs({ resources: { memoryMb: 60, cpu: 'low', note: { en: 'Photos kept small', es: 'Fotos en pequeño' } } }), []);
  assert.deepEqual(msgs({ resources: { memoryMb: 400 }, widgets: [widget({ memoryMb: 380, cpu: 'high' })] }), []);
  assert.match(msgs({ resources: 60 })[0]!, /^error plugin: `resources`: an object/);
  assert.match(msgs({ resources: { memoryMb: '60 MB' } })[0]!, /^error plugin: resources.memoryMb "60 MB"/);
  assert.match(msgs({ resources: { memoryMb: -1 } })[0]!, /^error plugin: resources.memoryMb -1/);
  assert.match(msgs({ resources: { memoryMb: 4096 } })[0]!, /^warn plugin: resources.memoryMb 4096: over 2 GB, measured\?/);
  assert.match(msgs({ resources: { cpu: 'lots' } })[0]!, /^error plugin: resources.cpu "lots"/);
  assert.match(msgs({ resources: { memoryMb: 10, disk: 3 } })[0]!, /^warn plugin: resources.disk: Kiosko knows memoryMb, cpu and note/);
  // Its note in every language it declares, as any text.
  assert.ok(msgs({ resources: { note: { en: 'Only English' } } }).some((m) => /^warn .*has no es/.test(m)), msgs({ resources: { note: { en: 'Only English' } } }).join('\n'));
  // A widget's figure is part of its plugin's: never more, and the plugin says one too.
  assert.match(msgs({ resources: { memoryMb: 30 }, widgets: [widget({ memoryMb: 300 })] })[0]!, /^warn x\/w: resources.memoryMb 300 is more than its plugin's 30/);
  assert.match(msgs({ widgets: [widget({ memoryMb: 300 })] })[0]!, /^warn plugin: widgets say what they cost .* but the plugin doesn.t/);
  assert.match(msgs({ widgets: [widget({ cpu: 'max' })] }).join('\n'), /error x\/w: resources.cpu "max"/);
});

test('lintPlugin: an inline SVG icon with what acts in a page (scripts, handlers, links out) is warned of', () => {
  assert.deepEqual(svgIconProblems('<svg viewBox="0 0 24 24"><image href="x" onerror="alert(1)"/><script>alert(2)</script></svg>'), ['<script>', 'event handlers (on…=)', 'links out of it (href)']);
  assert.deepEqual(svgIconProblems('<svg><foreignObject><div>x</div></foreignObject><a xlink:href="https://example.com"><path d="M0 0"/></a></svg>'), ['<foreignObject>', 'links out of it (href)']);
  // Drawings, their own references and embedded pictures are fine; so is a Lucide name.
  assert.deepEqual(svgIconProblems('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><path id="a" d="M1 1"/></defs><use href="#a"/><use xlink:href=\'#a\'/><image href="data:image/png;base64,AAAA"/><path d="M0 0" stroke="currentColor"/></svg>'), []);
  assert.deepEqual(svgIconProblems('hourglass'), []);
  assert.deepEqual(svgIconProblems(undefined), []);
  const base = { id: 'x', name: 'X', version: '1.0.0', sdk: '^0.2.0', languages: ['en'], description: 'X' };
  const bad = '<svg viewBox="0 0 24 24" onload="fetch(\'/api/config\')"><path d="M0 0"/></svg>';
  const msgs = lintPlugin({ ...base, icon: bad, widgets: [{ id: 'w', name: 'W', icon: bad, render() {} }], interludes: [{ id: 'i', name: 'I', icon: 'clapperboard', prepare: async () => ({ frames: 1, draw() {} }) }] } as never)
    .filter((i) => /inline SVG/.test(i.message))
    .map((i) => `${i.level} ${i.where}: ${i.message}`);
  assert.deepEqual(msgs, [
    'warn plugin: its icon is an inline SVG with event handlers (on…=): the editor draws it as a picture, where none of that runs or loads; take it out (or use a Lucide name)',
    'warn x/w: its icon is an inline SVG with event handlers (on…=): the editor draws it as a picture, where none of that runs or loads; take it out (or use a Lucide name)',
  ]);
});
