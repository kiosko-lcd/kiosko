/**
 * Helpers for plugin tests (Node only: they paint with @napi-rs/canvas).
 *
 *   import { renderWidget, checkPlugin } from '@kiosko/sdk/testing';
 *
 *   const r = renderWidget(forecast, { size: { w: 600, h: 300 }, locale: 'es' });
 *   assert.deepEqual(r.texts.slice(0, 2), ['13°', 'Parcialmente nublado']);
 *   assert.equal(r.outside, 0);
 *
 *   assert.deepEqual(checkPlugin(plugin), []);   // every widget, several sizes, themes and languages
 *
 *   const r = await tapWidget(forecast, { fx: 0.9, fy: 0.5 });   // a tap on its right side
 *   assert.deepEqual(r, { view: 'week' });
 *   renderWidget(forecast, { view: 'week' });                     // painted with that view
 *
 * A widget is painted the way Kiosko paints it (same context, same drawing
 * kit, the panel's own fonts), with its `demo` data unless given other, and
 * every text it draws through the kit is collected in order. It is painted
 * with a margin around its box, so what it draws outside (which the panel
 * would clip) is counted.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { createBaseContext } from './context.ts';
import type { TimeFormat } from './format.ts';
import type { Alert, Box, PluginDefinition, RenderContext, SourceDefinition, StateContext, TapResult, WidgetDefinition } from './plugin.ts';
import { validate } from './schema.ts';
import { FONT_FAMILIES, THEMES, themeById, type Theme, type ThemeFonts } from './theme.ts';
import { DEFAULT_WORKDAY } from './workday.ts';

/** The files Kiosko paints the theme's families with (core's fonts.ts): DejaVu Sans Condensed and Sans Mono. */
const PANEL_FONT_FILES: [family: keyof ThemeFonts, file: string][] = [
  ['sans', 'DejaVuSansCondensed.ttf'],
  ['sansBold', 'DejaVuSansCondensed-Bold.ttf'],
  ['mono', 'DejaVuSansMono.ttf'],
  ['monoBold', 'DejaVuSansMono-Bold.ttf'],
];

/** Where Linux systems keep DejaVu, for when `dejavu-fonts-ttf` is not installed. */
const SYSTEM_DEJAVU = ['/usr/share/fonts/truetype/dejavu', '/usr/share/fonts/TTF', '/usr/share/fonts/dejavu', '/usr/share/fonts/dejavu-sans-fonts', '/usr/share/fonts/dejavu-sans-mono-fonts'];

/** Folders that may hold the panel's fonts: `dejavu-fonts-ttf` next to this SDK or to the project being tested, then the system's. */
function fontDirs(): string[] {
  const dirs: string[] = [];
  for (const from of [import.meta.url, join(process.cwd(), 'package.json')]) {
    try {
      dirs.push(join(dirname(createRequire(from).resolve('dejavu-fonts-ttf/package.json')), 'ttf'));
    } catch {
      /* not installed there */
    }
  }
  return [...dirs, ...SYSTEM_DEJAVU];
}

let panelFonts: boolean | undefined;

/**
 * Registers the panel's own fonts under the theme's families (`KioskoSans`,
 * `KioskoSansBold`, `KioskoMono`, `KioskoMonoBold`), as Kiosko does when it
 * starts, so a test paints with the letters the panel shows, the same on
 * Linux, macOS and Windows. They come from `dejavu-fonts-ttf` (Kiosko's own
 * dependency: add it to a plugin's devDependencies), else from the system's
 * DejaVu. `renderWidget`, `checkPlugin` and `checkTaps` call it; call it
 * yourself before painting with `theme.fonts` on a canvas of your own.
 * Families already registered (by Kiosko, in its own process) are left as
 * they are. False when the fonts were not found: then each system paints
 * with its default font (Arial on macOS and Windows), and a warning says so
 * once.
 */
export function registerPanelFonts(): boolean {
  if (panelFonts !== undefined) return panelFonts;
  const dirs = fontDirs();
  const files = PANEL_FONT_FILES.map(([key, file]) => [FONT_FAMILIES[key], dirs.map((d) => join(d, file)).find((p) => existsSync(p))] as const);
  let added = 0;
  for (const [family, path] of files) if (path && !GlobalFonts.has(family) && GlobalFonts.registerFromPath(path, family)) added++;
  panelFonts = files.every(([family]) => GlobalFonts.has(family));
  // What was measured before under these names, with another font, no longer holds.
  if (added) kit.clearTextCache();
  if (!panelFonts) {
    process.emitWarning("the panel's fonts (DejaVu Sans Condensed and Mono) were not found, so widgets are painted with this system's default font and what fits differs from the panel and between systems: add dejavu-fonts-ttf to the devDependencies", 'KioskoTestingWarning');
  }
  return panelFonts;
}

export interface RenderOptions {
  /** The instance's options (validated against the widget's schema, defaults filled in). Default: the demo's, if any. */
  options?: Record<string, unknown>;
  /** The widget's own data. Default: its demo data. */
  data?: unknown;
  /** Data of its sources, by type. Default: its demo's. */
  sources?: Record<string, unknown>;
  /** The box it paints in. Default: its preferred size, else 480×300. */
  size?: { w: number; h: number };
  locale?: string;
  /** A theme or its id (`midnight`, `paper`…). Default: the first. */
  theme?: string | Theme;
  now?: number;
  timeFormat?: TimeFormat;
  /** Painted for the editor's preview rather than the panel. */
  preview?: boolean;
  /** Use the widget's `demo` for what isn't given. Default true. */
  demo?: boolean;
  /** The view a tap chose (`ctx.view`). Default: none, the normal one. */
  view?: unknown;
  /** The screen takes taps (`ctx.touch`). Default false. */
  touch?: boolean;
}

export interface RenderResult {
  /** Every text drawn with `kit.drawTracked`, in order. */
  texts: string[];
  /** The picture: the box with `margin` pixels around it. */
  canvas: Canvas;
  /** Where the box is on `canvas`. */
  box: Box;
  margin: number;
  /** Pixels painted outside the box (the panel would cut them off). */
  outside: number;
  /** How long `render` took. */
  ms: number;
  /** What `render` threw, if it did. */
  error?: string;
  /** The box alone, as PNG. */
  png(): Buffer;
}

const MARGIN = 24;

function resolve(w: WidgetDefinition<any, any>, o: RenderOptions) {
  const now = o.now ?? Date.UTC(2026, 10, 5, 9, 42);
  const locale = o.locale ?? 'en';
  const demoOpts = w.options ? (validate(w.options, {}).value as Record<string, unknown>) : {};
  const demo = o.demo === false ? undefined : w.demo?.({ options: demoOpts as never, now, locale });
  const options = w.options ? (validate(w.options, o.options ?? demo?.options ?? {}).value as Record<string, unknown>) : {};
  const data = 'data' in o ? o.data : demo?.data;
  const sources = o.sources ?? demo?.sources ?? {};
  return { now, locale, options, data, sources };
}

/** Paints a widget alone and says what it drew. Never throws: a failing `render` is reported in `error`. */
export function renderWidget(w: WidgetDefinition<any, any>, o: RenderOptions = {}): RenderResult {
  return paint(w, o);
}

/**
 * `renderWidget`, painting on `reuse` when given (a canvas of the same size,
 * cleared and its state reset first) instead of a new one. The native memory
 * of a canvas is only given back when its finalizer runs, and finalizers don't
 * run while the code that made them keeps the event loop busy: a check that
 * paints hundreds of times in a row would hold every canvas it made.
 */
function paint(w: WidgetDefinition<any, any>, o: RenderOptions, reuse?: Canvas): RenderResult {
  registerPanelFonts();
  const { now, locale, options, data, sources } = resolve(w, o);
  const size = o.size ?? w.size?.preferred ?? { w: 480, h: 300 };
  const theme = typeof o.theme === 'object' ? o.theme : themeById(o.theme);
  const texts: string[] = [];
  const spy = { ...kit, drawTracked: (...a: Parameters<typeof kit.drawTracked>) => (texts.push(a[1]), kit.drawTracked(...a)) };
  const fits = reuse && reuse.width === size.w + 2 * MARGIN && reuse.height === size.h + 2 * MARGIN;
  const canvas = fits ? reuse : createCanvas(size.w + 2 * MARGIN, size.h + 2 * MARGIN);
  const g = canvas.getContext('2d');
  // Transparent again, with no transform, clip or style left by the paint before.
  if (fits) g.reset();
  const box: Box = { x: MARGIN, y: MARGIN, w: size.w, h: size.h };
  const ctx: RenderContext<any, any> = {
    ...createBaseContext({ now, locale, ...(o.timeFormat ? { timeFormat: o.timeFormat } : {}) }),
    options,
    data,
    sources,
    working: true,
    box,
    theme,
    fonts: theme.fonts,
    kit: spy,
    canvas: { createCanvas, loadImage },
    preview: !!o.preview,
    ...(o.view !== undefined ? { view: o.view } : {}),
    ...(o.touch ? { touch: true } : {}),
  };
  const t0 = performance.now();
  let error: string | undefined;
  try {
    w.render(g, ctx);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const ms = performance.now() - t0;
  const px = g.getImageData(0, 0, canvas.width, canvas.height).data;
  let outside = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) continue;
      if (px[(y * canvas.width + x) * 4 + 3]! > 24) outside++;
    }
  }
  return {
    texts,
    canvas,
    box,
    margin: MARGIN,
    outside,
    ms,
    ...(error !== undefined ? { error } : {}),
    png() {
      const out = createCanvas(box.w, box.h);
      out.getContext('2d').drawImage(canvas, -box.x, -box.y);
      return out.toBuffer('image/png');
    },
  };
}

/** Asks a widget's `urgent`, `idle`, `empty` or `visible` with the same inputs `renderWidget` would use. */
export function widgetState(w: WidgetDefinition<any, any>, hook: 'urgent' | 'idle' | 'empty' | 'visible', o: RenderOptions = {}): boolean | undefined {
  const fn = w[hook];
  if (!fn) return undefined;
  const { now, options, data, sources } = resolve(w, o);
  const ctx: StateContext<any, any> = { options, data, sources, now, working: true, workday: DEFAULT_WORKDAY, ...(o.view !== undefined ? { view: o.view } : {}) };
  return fn(ctx);
}

/** What else `tapWidget` takes. */
export interface TapOptions {
  /** How long what it showed had been on the glass (`ctx.event.changedMs`). Default 60 000. */
  changedMs?: number;
  /** Its `ctx.dataDir`, where a tap keeps what it changed (a timer started, a point scored). Default `''`: none. */
  dataDir?: string;
  /** Its `ctx.cacheDir`. Default: `dataDir`. */
  cacheDir?: string;
}

/**
 * Taps a widget the way Kiosko does (its `tap`, with the same inputs
 * `renderWidget` would paint it with) and returns its answer; `undefined`
 * when it has no `tap` or answers nothing. The point is in its box, at
 * `{ x, y }` (the coordinates `render` paints in; the box starts at
 * `MARGIN`, as in `renderWidget`'s `box`) or as fractions `{ fx, fy }`.
 * `changedMs`: how long what it showed had been on the glass (default a
 * minute). Throws what the widget's `tap` throws.
 */
export async function tapWidget(w: WidgetDefinition<any, any>, at: { x: number; y: number } | { fx: number; fy: number }, o: RenderOptions & TapOptions = {}): Promise<TapResult | undefined> {
  if (!w.tap) return undefined;
  const { now, locale, options, data, sources } = resolve(w, o);
  const size = o.size ?? w.size?.preferred ?? { w: 480, h: 300 };
  const box: Box = { x: MARGIN, y: MARGIN, w: size.w, h: size.h };
  const x = 'fx' in at ? box.x + at.fx * box.w : at.x;
  const y = 'fy' in at ? box.y + at.fy * box.h : at.y;
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const answer = await w.tap({
    ...createBaseContext({ now, locale, ...(o.timeFormat ? { timeFormat: o.timeFormat } : {}), ...(o.dataDir !== undefined ? { dataDir: o.dataDir } : {}), ...(o.cacheDir !== undefined ? { cacheDir: o.cacheDir } : {}) }),
    options,
    data,
    sources,
    working: true,
    ...(o.view !== undefined ? { view: o.view } : {}),
    event: { kind: 'tap', x, y, fx: clamp01((x - box.x) / box.w), fy: clamp01((y - box.y) / box.h), at: now, changedMs: o.changedMs ?? 60_000 },
    box,
    signal: new AbortController().signal,
    canvas: { createCanvas, loadImage },
  });
  return answer && typeof answer === 'object' ? answer : undefined;
}

/** Asks a widget's `alerts` with the same inputs `renderWidget` would use; `[]` when it has none. */
export function widgetAlerts(w: WidgetDefinition<any, any>, o: RenderOptions = {}): Alert[] {
  if (!w.alerts) return [];
  const { now, options, data, sources } = resolve(w, o);
  return w.alerts({ options, data, sources, now, working: true, workday: DEFAULT_WORKDAY });
}

export interface SourceAlertOptions {
  /** The source's options (validated against its schema, defaults filled in). */
  options?: Record<string, unknown>;
  /** Its latest data. Default: its `demo` data. */
  data?: unknown;
  now?: number;
  /** For its `demo`. */
  locale?: string;
  /** Use the source's `demo` when `data` isn't given. Default true. */
  demo?: boolean;
}

/**
 * Asks a source's `alerts` the way Kiosko does: its options validated with
 * their defaults, its demo data unless given other; `[]` when it has none.
 */
export function sourceAlerts(s: SourceDefinition<any, any>, o: SourceAlertOptions = {}): Alert[] {
  if (!s.alerts) return [];
  const now = o.now ?? Date.UTC(2026, 10, 5, 9, 42);
  const options = s.options ? (validate(s.options, o.options ?? {}).value as Record<string, unknown>) : {};
  const data = 'data' in o ? o.data : o.demo === false ? undefined : s.demo?.({ now, locale: o.locale ?? 'en' });
  return s.alerts({ data, options, now });
}

export interface PluginIssue {
  /** `plugin/widget`. */
  type: string;
  /** `600x300 midnight es`. */
  where: string;
  problem: string;
}

/** What `checkPlugin` and `checkPluginAsync` take. */
export interface CheckPluginOptions {
  locales?: string[];
  themes?: string[];
  slowMs?: number;
  extraSizes?: { w: number; h: number }[];
}

/**
 * Paints every widget of a plugin with its demo data at its minimum and
 * preferred sizes and a wide and a tall one, in every theme and in each
 * language given (by default the ones the plugin declares), and lists what went wrong: a `render` that throws, one
 * that paints nothing, paints outside its box, or takes longer than
 * `slowMs` (Kiosko warns at 50 ms). An empty list is a pass.
 *
 * A widget with `tap` is also tapped in the middle and the corners of its
 * box at its minimum and preferred sizes (see `checkTaps`, which is async:
 * run it as well).
 *
 * It paints hundreds of times without letting the event loop run, so the
 * canvases a widget makes for itself pile up until it ends (their memory is
 * freed by finalizers that wait for the loop): for a plugin with heavy
 * widgets, use `checkPluginAsync`, which finds the same and lets them go.
 */
export function checkPlugin(p: PluginDefinition, o: CheckPluginOptions = {}): PluginIssue[] {
  const issues: PluginIssue[] = [];
  for (const _ of checking(p, o, issues));
  return issues;
}

/**
 * `checkPlugin`, the same list in the same order, letting the event loop run
 * after each paint so the memory of the canvases already painted is given
 * back as it goes (what `kiosko plugins check` uses).
 */
export async function checkPluginAsync(p: PluginDefinition, o: CheckPluginOptions = {}): Promise<PluginIssue[]> {
  const issues: PluginIssue[] = [];
  for (const _ of checking(p, o, issues)) await new Promise<void>((done) => setImmediate(done));
  return issues;
}

/** The check, one paint at a time: it stops (yields) after each size, theme and language. */
function* checking(p: PluginDefinition, o: CheckPluginOptions, issues: PluginIssue[]): Generator<void> {
  const locales = o.locales ?? (p.languages?.length ? p.languages : ['en', 'es']);
  const themes = o.themes ?? THEMES.map((t) => t.id);
  const slow = o.slowMs ?? 50;
  for (const w of p.widgets ?? []) {
    const type = `${p.id}/${w.id}`;
    const pref = w.size?.preferred ?? { w: 480, h: 300 };
    const min = w.size?.min ?? { w: Math.round(pref.w / 2), h: Math.round(pref.h / 2) };
    const sizes = [min, pref, { w: Math.max(pref.w * 2, 900), h: Math.max(min.h, 120) }, { w: Math.max(min.w, 200), h: Math.max(pref.h * 2, 500) }, ...(o.extraSizes ?? [])];
    for (const size of sizes) {
      // One canvas for every paint at this size: only the widget's own are left to the finalizers.
      let canvas: Canvas | undefined;
      for (const theme of themes) {
        for (const locale of locales) {
          const where = `${size.w}x${size.h} ${theme} ${locale}`;
          const r = paint(w, { size, theme, locale }, canvas);
          canvas = r.canvas;
          if (r.error) issues.push({ type, where, problem: `render threw: ${r.error}` });
          else if (r.outside > 0) issues.push({ type, where, problem: `painted ${r.outside} px outside its box` });
          // The first paint pays for loading fonts and compiling code; on the panel a widget paints
          // again and again. Slow means slow every time: the best of three.
          if (r.ms > slow && !r.error) {
            const ms = Math.min(r.ms, paint(w, { size, theme, locale }, canvas).ms, paint(w, { size, theme, locale }, canvas).ms);
            if (ms > slow) issues.push({ type, where, problem: `render took ${Math.round(ms)} ms` });
          }
          yield;
        }
      }
    }
    // Something must show with the demo data, at least at the preferred size.
    const r = paint(w, { size: pref });
    if (!r.error) {
      const px = r.canvas.getContext('2d').getImageData(r.box.x, r.box.y, r.box.w, r.box.h).data;
      let inked = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i]! > 24) inked++;
      if (!inked) issues.push({ type, where: `${pref.w}x${pref.h}`, problem: 'painted nothing with its demo data (add a `demo`)' });
    }
    yield;
  }
}

/** A view is small plain data (see `TapResult.view`): its JSON at most this many bytes. */
const MAX_VIEW_BYTES = 4096;

/** Plain JSON data: what survives being written as JSON and read back as it was (no dates, maps, classes, undefined, NaN). */
function isPlainJson(v: unknown): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(isPlainJson);
  if (typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === null) && Object.values(v as object).every(isPlainJson);
}

/** Permissions through which a tap can act outside the panel (see `checkTaps`). */
const ACTING: readonly (keyof NonNullable<PluginDefinition['permissions']>)[] = ['network', 'exec', 'files', 'devices'];

/**
 * The tap part of the check, for widgets with `tap`: tapped in the middle
 * and near each corner of its box at its minimum and preferred sizes, with
 * its demo data, and in the middle with none yet (as when Kiosko has just
 * started); each with a data folder of its own (new and empty, as Kiosko
 * gives each plugin one). A tap that chooses a view is followed by a second
 * one at the same point with it (the second tap of "tap again to reset"). A `tap`
 * that throws, a view that is not plain JSON under 4 KB, or one its `render`
 * can't paint, is listed. And a widget whose tap acts (`tapActs`) on nothing
 * Kiosko can see: a plugin that declares no network, programs, files or
 * devices, and whose taps wrote nothing in its data folder (`ctx.dataDir`,
 * where a timer or a counter keeps what every screen shows). An empty list
 * is a pass.
 */
export async function checkTaps(p: PluginDefinition, o: { locales?: string[] } = {}): Promise<PluginIssue[]> {
  const issues: PluginIssue[] = [];
  // Each problem of a widget once, where it was first seen.
  const seen = new Set<string>();
  const add = (i: PluginIssue) => {
    const k = `${i.type}|${i.problem}`;
    if (!seen.has(k)) issues.push(i), seen.add(k);
  };
  const locale = (o.locales ?? p.languages ?? ['en'])[0] ?? 'en';
  const declares = ACTING.some((k) => (p.permissions?.[k]?.length ?? 0) > 0);
  for (const w of p.widgets ?? []) {
    if (!w.tap) continue;
    const type = `${p.id}/${w.id}`;
    const pref = w.size?.preferred ?? { w: 480, h: 300 };
    const min = w.size?.min ?? { w: Math.round(pref.w / 2), h: Math.round(pref.h / 2) };
    // Folders of its own for this widget's taps, never the working directory; gone after.
    const root = mkdtempSync(join(tmpdir(), 'kiosko-check-taps-'));
    const dirs = { dataDir: join(root, 'data'), cacheDir: join(root, 'cache') };
    mkdirSync(dirs.dataDir);
    mkdirSync(dirs.cacheDir);
    try {
      for (const size of [min, pref]) {
        // With its demo data in the middle and near each corner; and in the middle with no data yet (just started, nothing kept).
        for (const [fx, fy, demo] of [[0.5, 0.5, true], [0.05, 0.05, true], [0.95, 0.05, true], [0.05, 0.95, true], [0.95, 0.95, true], [0.5, 0.5, false]] as const) {
          const where = `${size.w}x${size.h} at ${fx},${fy}${demo ? '' : ', no data yet'}`;
          const as = { size, locale, ...(demo ? {} : { demo: false }) };
          let r: TapResult | undefined;
          try {
            r = await tapWidget(w, { fx, fy }, { ...as, ...dirs });
          } catch (err) {
            add({ type, where, problem: `tap threw: ${err instanceof Error ? err.message : String(err)}` });
            continue;
          }
          if (r?.view === undefined || r.view === null) continue;
          if (!isPlainJson(r.view)) {
            add({ type, where, problem: 'tap returned a view that is not plain JSON' });
            continue;
          }
          const bytes = JSON.stringify(r.view).length;
          if (bytes > MAX_VIEW_BYTES) add({ type, where, problem: `tap returned a view of ${bytes} bytes (at most ${MAX_VIEW_BYTES})` });
          const painted = renderWidget(w, { ...as, view: r.view, touch: true });
          if (painted.error) add({ type, where, problem: `render threw with the view its tap chose: ${painted.error}` });
          else if (painted.outside > 0) add({ type, where, problem: `painted ${painted.outside} px outside its box with the view its tap chose` });
          try {
            await tapWidget(w, { fx, fy }, { ...as, view: r.view, ...dirs });
          } catch (err) {
            add({ type, where, problem: `tap threw with the view its tap chose: ${err instanceof Error ? err.message : String(err)}` });
          }
        }
      }
      if (w.tapActs && !declares && readdirSync(dirs.dataDir).length === 0) add({ type, where: '', problem: 'tapActs, but its taps act on nothing: the plugin declares no network, programs, files or devices, and they wrote nothing in its data folder (dataDir)' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  return issues;
}
