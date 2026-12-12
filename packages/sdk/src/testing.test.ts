import { test } from 'node:test';
import { existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { definePlugin, defineSource, defineWidget } from './plugin.ts';
import { t } from './schema.ts';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { checkPlugin, checkPluginAsync, checkTaps, registerPanelFonts, renderWidget, sourceAlerts, tapWidget, widgetAlerts, widgetState } from './testing.ts';
import { FONT_FAMILIES } from './theme.ts';

const good = defineWidget({
  id: 'good',
  name: 'Good',
  size: { min: { w: 120, h: 60 }, preferred: { w: 300, h: 120 } },
  options: t.object({ who: t.string({ default: 'world' }) }),
  urgent: ({ data }) => data === 'now',
  render(g, { box, options, data, theme, kit, t: tr }) {
    kit.drawTracked(g, `${tr({ en: 'Hello', es: 'Hola' })}, ${options.who}`, box.x, box.y + 20, { size: 16, family: theme.fonts.sans, color: theme.colors.ink });
    if (data) kit.drawTracked(g, String(data), box.x, box.y + 40, { size: 12, family: theme.fonts.sans, color: theme.colors.inkDim });
  },
  demo: () => ({ data: 'later', options: { who: 'panel' } }),
});

const sloppy = defineWidget({
  id: 'sloppy',
  name: 'Sloppy',
  render(g, { box }) {
    g.fillStyle = '#fff';
    g.fillRect(box.x - 10, box.y, 20, 20);
  },
  demo: () => ({}),
});

const broken = defineWidget({ id: 'broken', name: 'Broken', render() { throw new Error('no data'); } });
const blank = defineWidget({ id: 'blank', name: 'Blank', render() {} });

test('renderWidget: texts in order, demo options and data, language, and nothing outside the box', () => {
  const r = renderWidget(good, { size: { w: 300, h: 120 } });
  assert.deepEqual(r.texts, ['Hello, panel', 'later']);
  assert.equal(r.outside, 0);
  assert.equal(r.error, undefined);
  assert.ok(r.png().length > 100);
  assert.deepEqual(renderWidget(good, { locale: 'es', options: { who: 'mundo' }, data: undefined }).texts, ['Hola, mundo']);
  assert.deepEqual(renderWidget(good, { demo: false }).texts, ['Hello, world']);
});

test('renderWidget: what is painted outside the box is counted; a throw is reported, not thrown', () => {
  const r = renderWidget(sloppy, { size: { w: 100, h: 50 } });
  assert.equal(r.outside, 10 * 20);
  assert.equal(renderWidget(broken).error, 'no data');
});

test('widgetState asks urgent, idle, empty and visible with the same inputs', () => {
  assert.equal(widgetState(good, 'urgent'), false);
  assert.equal(widgetState(good, 'urgent', { data: 'now' }), true);
  assert.equal(widgetState(good, 'idle'), undefined);
});

test('widgetAlerts asks alerts with the same inputs; none without the hook', () => {
  const smoke = defineWidget<any, { smoke: boolean }>({ id: 'smoke', name: 'Smoke', render: () => undefined, alerts: ({ data }) => (data?.smoke ? [{ id: 'k', level: 'critical', title: 'Smoke' }] : []) });
  assert.deepEqual(widgetAlerts(smoke, { data: { smoke: true } }), [{ id: 'k', level: 'critical', title: 'Smoke' }]);
  assert.deepEqual(widgetAlerts(smoke, { data: { smoke: false } }), []);
  assert.deepEqual(widgetAlerts(good), []);
});

test('sourceAlerts asks a source\'s alerts with its options, its demo data unless given other; none without the hook', () => {
  const quakes = defineSource({
    id: 'quakes',
    name: 'Quakes',
    options: t.object({ minMag: t.number({ default: 5 }) }),
    background: true,
    demo: () => ({ mag: 6.1 }),
    alerts: ({ data, options, now }) => (data && data.mag >= options.minMag ? [{ id: `q-${now}`, level: 'warn', title: `M${data.mag}`, source: 'IGN', detail: 'Stay away from the coast' }] : []),
  });
  assert.deepEqual(sourceAlerts(quakes, { now: 7 }), [{ id: 'q-7', level: 'warn', title: 'M6.1', source: 'IGN', detail: 'Stay away from the coast' }]);
  assert.deepEqual(sourceAlerts(quakes, { data: { mag: 4 } }), []);
  assert.equal(sourceAlerts(quakes, { data: { mag: 4 }, options: { minMag: 3 } }).length, 1);
  assert.deepEqual(sourceAlerts(quakes, { demo: false }), []);
  assert.deepEqual(sourceAlerts(defineSource({ id: 'plain', name: 'Plain', read: async () => 1 })), []);
});

test('checkPlugin: a clean plugin passes; it names what throws, spills over or shows nothing', () => {
  assert.deepEqual(checkPlugin(definePlugin({ id: 'ok', name: 'Ok', version: '1.0.0', widgets: [good] }), { themes: ['midnight'] }), []);
  const issues = checkPlugin(definePlugin({ id: 'bad', name: 'Bad', version: '1.0.0', widgets: [sloppy, broken, blank] }), { themes: ['midnight'], locales: ['en'] });
  const by = (type: string) => issues.filter((i) => i.type === type).map((i) => i.problem);
  assert.ok(by('bad/sloppy').every((p) => /outside its box/.test(p)));
  assert.ok(by('bad/broken').every((p) => p === 'render threw: no data'));
  assert.deepEqual(by('bad/blank'), ['painted nothing with its demo data (add a `demo`)']);
});

test('checkPluginAsync finds the same as checkPlugin, in the same order', async () => {
  for (const plugin of [definePlugin({ id: 'ok', name: 'Ok', version: '1.0.0', widgets: [good] }), definePlugin({ id: 'bad', name: 'Bad', version: '1.0.0', widgets: [sloppy, broken, blank] })]) {
    const o = { themes: ['midnight', 'paper'], locales: ['en', 'es'] };
    assert.deepEqual(await checkPluginAsync(plugin, o), checkPlugin(plugin, o));
  }
});

test('checkPlugin paints each size on one canvas, with nothing left from the paint before', async () => {
  // Shifts without restoring (a second paint on the same state would land 10 px further), and spills over only in Spanish.
  const shifty = defineWidget({
    id: 'shifty',
    name: 'Shifty',
    size: { min: { w: 100, h: 50 }, preferred: { w: 200, h: 100 } },
    render(g, { box, locale }) {
      g.translate(10, 0);
      g.fillStyle = '#fff';
      g.fillRect(box.x, box.y, box.w - 10, box.h);
      if (locale === 'es') g.fillRect(box.x - 15, box.y, 5, 5);
    },
  });
  const plugin = definePlugin({ id: 'p', name: 'P', version: '1.0.0', widgets: [shifty] });
  const o = { themes: ['midnight', 'paper'], locales: ['en', 'es', 'de'] };
  for (const issues of [checkPlugin(plugin, o), await checkPluginAsync(plugin, o)]) {
    assert.equal(issues.length, 4 * 2, 'four sizes in two themes, in Spanish only');
    assert.ok(issues.every((i) => i.where.endsWith(' es') && /painted \d+ px outside its box/.test(i.problem)), JSON.stringify(issues));
  }
});

// ---------- taps (touch T2) ----------

const days = defineWidget({
  id: 'days',
  name: 'Days',
  size: { min: { w: 120, h: 60 }, preferred: { w: 300, h: 120 } },
  // Three columns; a tap on one shows that day, on the same again back to the summary.
  tap: ({ event, view }) => {
    const day = Math.min(2, Math.floor(event.fx * 3));
    return { view: view === day ? null : day };
  },
  render(g, { box, view, theme, kit, touch }) {
    kit.drawTracked(g, typeof view === 'number' ? `day ${view}` : 'summary', box.x, box.y + 20, { size: 16, family: theme.fonts.sans, color: theme.colors.ink });
    if (touch) kit.drawTracked(g, 'tap a day', box.x, box.y + 40, { size: 12, family: theme.fonts.sans, color: theme.colors.inkDim });
  },
});

test('tapWidget: a tap where asked, in its box or as fractions of it; renderWidget paints a view and the touch hint', async () => {
  assert.deepEqual(await tapWidget(days, { fx: 0.9, fy: 0.5 }), { view: 2 });
  assert.deepEqual(await tapWidget(days, { fx: 0.9, fy: 0.5 }, { view: 2 }), { view: null });
  // In the box's own coordinates (it starts at the margin, as renderWidget's `box`).
  const box = renderWidget(days).box;
  assert.deepEqual(await tapWidget(days, { x: box.x + 10, y: box.y + 10 }), { view: 0 });
  assert.deepEqual(renderWidget(days, { view: 1 }).texts, ['day 1']);
  assert.deepEqual(renderWidget(days, { touch: true }).texts, ['summary', 'tap a day']);
  // No `tap`: nothing to ask.
  assert.equal(await tapWidget(good, { fx: 0.5, fy: 0.5 }), undefined);
});

test('checkTaps: a tap that throws, a view that is not small plain JSON or that its render can\'t paint, an act with nothing to act on', async () => {
  assert.deepEqual(await checkTaps(definePlugin({ id: 'ok', name: 'Ok', version: '1', widgets: [days, good] })), []);
  const bad = definePlugin({
    id: 'bad',
    name: 'Bad',
    version: '1',
    widgets: [
      defineWidget({ id: 'throws', name: 'T', tap: () => { throw new Error('no'); }, render: () => undefined }),
      defineWidget({ id: 'huge', name: 'H', tap: () => ({ view: 'x'.repeat(5000) }), render: () => undefined }),
      defineWidget({ id: 'odd', name: 'O', tap: () => ({ view: { at: new Date(0) } }), render: () => undefined }),
      defineWidget({ id: 'cant', name: 'C', tap: () => ({ view: 1 }), render: (_g, { view }) => { if (view) throw new Error('no view'); } }),
      defineWidget({ id: 'acts', name: 'A', tapActs: true, tap: () => undefined, render: () => undefined }),
    ],
  });
  const problems = (await checkTaps(bad)).map((i) => `${i.type}: ${i.problem}`);
  const has = (re: RegExp) => assert.ok(problems.some((p) => re.test(p)), `${re}: ${problems.join(' | ')}`);
  has(/^bad\/throws: tap threw: no$/);
  has(/^bad\/huge: tap returned a view of 5002 bytes/);
  has(/^bad\/odd: tap returned a view that is not plain JSON$/);
  has(/^bad\/cant: render threw with the view its tap chose: no view$/);
  has(/^bad\/acts: tapActs, but its taps act on nothing: the plugin declares no network, programs, files or devices, and they wrote nothing in its data folder/);
  // With the network declared, an act is fine; so with files or devices (a relay on USB).
  const acts = defineWidget({ id: 'acts', name: 'A', tapActs: true, tap: () => undefined, render: () => undefined });
  for (const permissions of [{ network: ['user'] }, { exec: ['pactl'] }, { files: ['user'] }, { devices: ['usb'] }]) {
    assert.deepEqual(await checkTaps(definePlugin({ id: 'net', name: 'N', version: '1', permissions, widgets: [acts] })), [], JSON.stringify(permissions));
  }
});

test('checkTaps: a tap that keeps what it changed in its data folder (a timer, a counter, every screen) acts on that; one asking first is tapped again', async () => {
  const dirs: string[] = [];
  // Started with one tap: written at once.
  const timer = defineWidget({
    id: 'timer',
    name: 'T',
    tapActs: true,
    tap: ({ dataDir }) => {
      dirs.push(dataDir);
      writeFileSync(join(dataDir, 'timers.json'), '{}');
    },
    render: () => undefined,
  });
  // Reset with two: the first asks ("Tap again"), the second, with that view, writes.
  const days = defineWidget({
    id: 'days',
    name: 'D',
    tapActs: true,
    tap: ({ dataDir, view }) => {
      if (view !== 'confirm') return { view: 'confirm' };
      writeFileSync(join(dataDir, 'days.json'), '{}');
      return { view: null };
    },
    render: () => undefined,
  });
  // Neither the cache folder nor the working directory count.
  const cached = defineWidget({ id: 'cached', name: 'C', tapActs: true, tap: ({ cacheDir }) => void writeFileSync(join(cacheDir, 'x'), ''), render: () => undefined });
  const problems = (await checkTaps(definePlugin({ id: 'keep', name: 'K', version: '1', permissions: {}, widgets: [timer, days, cached] }))).map((i) => `${i.type}: ${i.problem}`);
  assert.deepEqual(problems, ['keep/cached: tapActs, but its taps act on nothing: the plugin declares no network, programs, files or devices, and they wrote nothing in its data folder (dataDir)']);
  // A folder of its own, new for the check and gone after.
  assert.ok(dirs.length > 0 && dirs.every((d) => d === dirs[0] && d.startsWith(tmpdir()) && !existsSync(d)), dirs.join(' '));
  // A second tap that throws is said too.
  const twice = defineWidget({ id: 'twice', name: 'W', tap: ({ view }) => { if (view) throw new Error('again?'); return { view: 1 }; }, render: () => undefined });
  assert.deepEqual((await checkTaps(definePlugin({ id: 'tw', name: 'W', version: '1', widgets: [twice] }))).map((i) => i.problem), ['tap threw with the view its tap chose: again?']);
  // Tapped before its data came (Kiosko just started): `data` is undefined.
  const early = defineWidget({ id: 'early', name: 'E', demo: () => ({ data: { n: 1 } }), tap: ({ data }) => ({ view: (data as { n: number }).n }), render: () => undefined });
  assert.deepEqual((await checkTaps(definePlugin({ id: 'ea', name: 'E', version: '1', widgets: [early] }))).map((i) => `${i.where}: ${i.problem.replace(/:.*/, '')}`), ['240x150 at 0.5,0.5, no data yet: tap threw']);
});

test('widgets are painted with the panel\'s own fonts, the same on every system', () => {
  // Kiosko paints the theme's families with DejaVu Sans Condensed and Sans Mono (`dejavu-fonts-ttf`).
  const ttf = join(dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json')), 'ttf');
  const files = { 'Check Condensed': 'DejaVuSansCondensed.ttf', 'Check Condensed Bold': 'DejaVuSansCondensed-Bold.ttf', 'Check Mono': 'DejaVuSansMono.ttf' };
  for (const [family, file] of Object.entries(files)) assert.ok(existsSync(join(ttf, file)) && GlobalFonts.registerFromPath(join(ttf, file), family), file);
  const measured: string[] = [];
  const probe = defineWidget({
    id: 'probe',
    name: 'Probe',
    render(g, { theme }) {
      for (const family of [theme.fonts.sans, theme.fonts.sansBold, theme.fonts.mono]) {
        g.font = `40px "${family}"`;
        measured.push(g.measureText('Tap to undo, Jedes Jahr').width.toFixed(3));
      }
    },
  });
  renderWidget(probe);
  assert.equal(registerPanelFonts(), true);
  for (const f of Object.values(FONT_FAMILIES)) assert.ok(GlobalFonts.has(f), f);
  const g = createCanvas(1, 1).getContext('2d');
  const same = Object.keys(files).map((family) => ((g.font = `40px "${family}"`), g.measureText('Tap to undo, Jedes Jahr').width.toFixed(3)));
  assert.deepEqual(measured, same);
});
