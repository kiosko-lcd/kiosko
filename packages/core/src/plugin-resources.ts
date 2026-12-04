/**
 * What a plugin costs to run, measured (plugin point 26): `kiosko plugins
 * check --resources` paints each widget for a while of simulated time and
 * says how much memory it holds once settled and how long its paints take,
 * next to what the plugin declares (`resources`).
 *
 * Each measurement runs in a process of its own (the CLI starts one per
 * widget, and one with all of them together for the plugin's figure), with
 * malloc set as `kiosko start` sets it, so what one leaves behind doesn't
 * count for the next. In that process:
 *
 *   1. what Kiosko holds anyway is set up first and not counted: the canvas
 *      library, the drawing kit and the fonts, warmed by a paint, and the
 *      canvas each widget paints into (on a panel, that is Kiosko's frame);
 *   2. the plugin is imported (its code and whatever it loads with it);
 *   3. each widget is painted with its sample data (`demo`, and its
 *      sources' `demo`) once a simulated second for `seconds` (half an hour
 *      unless told), playing its animations as it asks for them (every
 *      20 s, as `animationGap` does by default), the event loop let run
 *      between paints so that what the canvas library frees is freed;
 *   4. after a few garbage collections, the resident memory above step 1 is
 *      what it adds: the import and what its widgets keep. It is also
 *      settled halfway, and what it grew in the second half says whether it
 *      keeps growing (a cache with no bound).
 *
 * Its sample data, not yours: a widget that shows what it fetches (a photo
 * library, a long feed) can hold more with real data. The figure is a floor
 * to round up from, not a promise.
 */
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { DEFAULT_WORKDAY, createBaseContext, themeById, validate, type AnimationPlan, type PluginDefinition, type RenderContext, type WidgetDefinition } from '@kiosko/sdk';
import { CANVAS } from './env.ts';
import { registerFonts } from './fonts.ts';
import { exposeGc } from './gc.ts';

export { exposeGc };

/**
 * How long a measurement paints for unless told, in simulated seconds: half
 * an hour. Five minutes was too short: widgets that keep a history or a
 * cache were still filling it (the vitals plugin held 2 MB after five
 * minutes, and 13 after half an hour with nothing more in its last
 * quarter of an hour), while Kiosko's own part, painting and its fonts,
 * stays flat (a widget that only fills its box or writes the time holds
 * under 1 MB either way).
 */
export const MEASURE_SECONDS = 1800;

/** What painting one widget (or all of a plugin's together) cost. */
export interface PaintCost {
  /** `plugin/widget`, or `plugin` for all its widgets together. */
  type: string;
  /** Resident memory it added once settled (its import and what its widgets keep), in MB. */
  memoryMb: number;
  /** Of that, its import alone. */
  loadMb: number;
  /** The most it held while painting, in MB above the same start. */
  peakMb: number;
  /** V8's heap it added once settled, in MB (part of `memoryMb`). */
  heapMb: number;
  /** What it added in the second half of the time, settled: well over nothing, its caches were still filling (measure longer). */
  growthMb: number;
  paints: number;
  /** Frames of animations painted (part of `paints`). */
  animationFrames: number;
  /** The first paint (it pays for compiling code and caching glyphs), then the others: median, 95th percentile, slowest. */
  firstMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  /** What a paint threw, the first time. */
  error?: string;
}

export interface MeasureOptions {
  /** Simulated seconds to paint for (`MEASURE_SECONDS` unless told). */
  seconds?: number;
  locale?: string;
  theme?: string;
  /** Runs V8's garbage collector (`--expose-gc`); without one the figures are noisier. */
  gc?: (() => void) | undefined;
  /** When the simulated time starts (default: a fixed weekday morning, as the SDK's tests). */
  now?: number;
}

const MB = 1048576;
const ANIMATION_EVERY_S = 20;
/** No animation is painted for longer than this many frames (a widget that asks for an endless one). */
const MAX_ANIMATION_FRAMES = 600;

const rss = () => process.memoryUsage.rss();
const heap = () => process.memoryUsage().heapUsed;
const tick = () => new Promise<void>((r) => setImmediate(r));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Lets what was freed be freed: a few collections, with the event loop run between them (the canvas library frees from it). */
async function settle(gc: (() => void) | undefined): Promise<void> {
  for (let i = 0; i < 4; i++) {
    gc?.();
    await tick();
    await wait(25);
  }
}

/** What Kiosko holds whatever the plugin: its fonts and the canvas library, warmed by a paint with text in every theme's fonts. */
export function warmKiosko(): void {
  registerFonts();
  const c = createCanvas(480, 300);
  const g = c.getContext('2d');
  for (const id of ['midnight', 'paper']) {
    const theme = themeById(id);
    g.fillStyle = theme.colors.bg;
    g.fillRect(0, 0, 480, 300);
    g.fillStyle = theme.colors.ink;
    for (const font of Object.values(theme.fonts)) {
      g.font = `20px ${font}`;
      g.fillText('Kiosko 0123456789 ÁÉÍ 中文', 10, 40);
    }
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

interface Painter {
  type: string;
  def: WidgetDefinition<any, any>;
  size: { w: number; h: number };
  target: Canvas;
  options: Record<string, unknown>;
  data: unknown;
  sources: Record<string, unknown>;
}

/** A widget with its sample data, as Kiosko's demo paints it: its own `demo`, and its sources' for what that leaves out. */
function painterFor(plugin: PluginDefinition, w: WidgetDefinition<any, any>, now: number, locale: string): Painter {
  const defaults = w.options ? (validate(w.options, {}).value as Record<string, unknown>) : {};
  const demo = w.demo?.({ options: defaults as never, now, locale });
  const options = w.options ? (validate(w.options, demo?.options ?? {}).value as Record<string, unknown>) : {};
  const sources: Record<string, unknown> = { ...(demo?.sources ?? {}) };
  for (const type of w.sources ?? []) {
    if (type in sources) continue;
    const [pid, sid] = type.includes('/') ? type.split('/') : [plugin.id, type];
    const s = pid === plugin.id ? plugin.sources?.find((x) => x.id === sid) : undefined;
    if (s?.demo) sources[type] = s.demo({ now, locale });
  }
  const size = w.size?.preferred ?? { w: 480, h: 300 };
  return { type: `${plugin.id}/${w.id}`, def: w, size, target: createCanvas(size.w, size.h), options, data: demo?.data, sources };
}

/**
 * Paints `widgets` (one, or all of the plugin's) of an already imported
 * plugin for `seconds` of simulated time, and measures. `start` is the
 * resident memory and heap before the plugin was imported (see the CLI);
 * without it, from now, and the import isn't counted.
 */
export async function measurePaint(plugin: PluginDefinition, widgets: readonly string[] | null, o: MeasureOptions & { start?: { rss: number; heap: number }; loaded?: { rss: number } } = {}): Promise<PaintCost> {
  const locale = o.locale ?? 'en';
  const theme = themeById(o.theme ?? 'midnight');
  const t0 = o.now ?? Date.UTC(2026, 10, 5, 9, 42);
  const seconds = Math.max(1, Math.round(o.seconds ?? MEASURE_SECONDS));
  const chosen = (plugin.widgets ?? []).filter((w) => !widgets || widgets.includes(w.id));
  const type = widgets?.length === 1 ? `${plugin.id}/${widgets[0]}` : plugin.id;
  const painters = chosen.map((w) => painterFor(plugin, w, t0, locale));
  // What they paint into is Kiosko's (on a panel, its frame): not counted.
  const frames = painters.reduce((sum, p) => sum + p.size.w * p.size.h * 4, 0);
  await settle(o.gc);
  const start = o.start ?? { rss: rss(), heap: heap() };
  const loadMb = o.loaded ? (o.loaded.rss - start.rss) / MB : 0;
  let peak = rss();
  const times: number[] = [];
  let firstMs = -1;
  let animationFrames = 0;
  let error: string | undefined;
  const base = (now: number) => createBaseContext({ now, locale, workday: DEFAULT_WORKDAY });
  const paint = (p: Painter, now: number, anim?: { plan: AnimationPlan; i: number }) => {
    const g = p.target.getContext('2d');
    g.save();
    g.fillStyle = theme.colors.bg;
    g.fillRect(0, 0, p.size.w, p.size.h);
    const ctx: RenderContext<any, any> = {
      ...base(now),
      options: p.options,
      data: p.data,
      sources: p.sources,
      working: true,
      workday: DEFAULT_WORKDAY,
      box: { x: 0, y: 0, w: p.size.w, h: p.size.h },
      theme,
      fonts: theme.fonts,
      kit,
      canvas: CANVAS,
      preview: false,
      ...(anim ? { anim: { plan: anim.plan, i: anim.i, t: anim.i / Math.max(1, anim.plan.frames - 1) }, frame: anim.i } : {}),
    };
    const t = performance.now();
    try {
      p.def.render(g, ctx);
    } catch (err) {
      error ??= `${p.type}: ${err instanceof Error ? err.message : String(err)}`;
    }
    const ms = performance.now() - t;
    g.restore();
    if (firstMs < 0) firstMs = ms;
    else times.push(ms);
  };
  let n = 0;
  const sample = async () => {
    // The event loop runs between paints, as on a panel: the canvas library frees from it.
    if (++n % 4 === 0) await tick();
    if (n % 16 === 0) peak = Math.max(peak, rss());
  };
  let rnd = 0x2f6b;
  const random = () => ((rnd = (rnd * 1103515245 + 12345) >>> 0) / 2 ** 32);
  // Settled halfway too: what it still adds in the second half says whether its caches are full.
  let mid = 0;
  for (let s = 0; s < seconds; s++) {
    if (s === Math.floor(seconds / 2)) {
      await settle(o.gc);
      mid = rss();
    }
    const now = t0 + s * 1000;
    for (const p of painters) {
      paint(p, now);
      await sample();
      if (!p.def.animation || s % ANIMATION_EVERY_S !== ANIMATION_EVERY_S - 1) continue;
      let plan: AnimationPlan | null = null;
      try {
        plan = p.def.animation({ ...base(now), options: p.options, data: p.data, sources: p.sources, working: true, workday: DEFAULT_WORKDAY, box: { x: 0, y: 0, w: p.size.w, h: p.size.h }, trigger: s === ANIMATION_EVERY_S - 1 ? 'data' : 'idle', rnd: random } as never);
      } catch (err) {
        error ??= `${p.type} animation: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (!plan || !(plan.frames >= 3)) continue;
      const count = Math.min(plan.frames, MAX_ANIMATION_FRAMES);
      for (let i = 0; i < count; i++) {
        paint(p, now + Math.round((i * 1000) / Math.max(1, plan.fps)), { plan, i });
        animationFrames++;
        await sample();
      }
    }
  }
  peak = Math.max(peak, rss());
  await settle(o.gc);
  await wait(100);
  await settle(o.gc);
  const end = rss();
  peak = Math.max(peak, end);
  const sorted = [...times].sort((a, b) => a - b);
  // Keep them alive to here: on a panel they would be.
  void painters.length;
  return {
    type,
    memoryMb: round(Math.max(0, (end - start.rss - frames) / MB)),
    loadMb: round(Math.max(0, loadMb)),
    peakMb: round(Math.max(0, (peak - start.rss - frames) / MB)),
    heapMb: round(Math.max(0, (heap() - start.heap) / MB)),
    growthMb: round((end - (mid || end)) / MB),
    paints: times.length + (firstMs >= 0 ? 1 : 0),
    animationFrames,
    firstMs: round(Math.max(0, firstMs), 2),
    p50Ms: round(percentile(sorted, 0.5), 2),
    p95Ms: round(percentile(sorted, 0.95), 2),
    maxMs: round(sorted.at(-1) ?? 0, 2),
    ...(error ? { error } : {}),
  };
}

/** A plugin that costs nothing but painting: the measuring's own cost, run before the baseline. */
const CONTROL: PluginDefinition = {
  id: 'control',
  name: 'Control',
  version: '1.0.0',
  widgets: [
    {
      id: 'fill',
      name: 'Fill',
      animation: () => ({ id: 'blink', frames: 12, fps: 12 }),
      render(g, { box, theme, now, fonts }) {
        g.fillStyle = theme.colors.surface;
        g.fillRect(box.x, box.y, box.w, box.h);
        g.fillStyle = theme.colors.ink;
        g.font = `24px ${fonts.sans}`;
        g.fillText(String(now % 100_000), box.x + 8, box.y + 32);
      },
    },
  ],
};

/**
 * One measurement, in this process (the CLI runs each in a fresh one): Kiosko
 * warmed, the plugin imported by `load`, then `widgets` painted (null: all
 * of them, for the plugin's figure).
 */
export async function measureHere(load: () => Promise<PluginDefinition>, widgets: readonly string[] | null, o: Omit<MeasureOptions, 'gc'> = {}): Promise<PaintCost> {
  const gc = exposeGc();
  warmKiosko();
  // The measuring itself first, with a widget that only fills its box: what that leaves (compiled code, V8's spaces) is not the plugin's.
  await measurePaint(CONTROL, null, { ...o, seconds: Math.min(o.seconds ?? 60, 20), gc });
  await settle(gc);
  const start = { rss: rss(), heap: heap() };
  const plugin = await load();
  await settle(gc);
  return measurePaint(plugin, widgets, { ...o, gc, start, loaded: { rss: rss() } });
}

/** How busy painting kept a core: the time spent painting over the time simulated. */
export function cpuOf(c: Pick<PaintCost, 'firstMs' | 'p50Ms' | 'paints'>, seconds: number): { busy: number; cpu: 'low' | 'medium' | 'high' } {
  const busy = (c.p50Ms * Math.max(0, c.paints - 1)) / (seconds * 1000);
  return { busy, cpu: busy < 0.02 ? 'low' : busy < 0.1 ? 'medium' : 'high' };
}

/** Whether it was still growing in the second half (its caches filling): then the figure is short, and it should be measured longer. */
export function stillGrowing(c: Pick<PaintCost, 'memoryMb' | 'growthMb'>): boolean {
  return c.growthMb > Math.max(5, 0.2 * c.memoryMb);
}

/** What a plugin declares against what was measured: a line to say, or null when the figure holds. */
export function compareDeclared(declaredMb: number | undefined, measuredMb: number): { level: 'warn' | 'info'; message: string } | null {
  const suggest = suggestMb(measuredMb);
  if (declaredMb === undefined) return { level: 'info', message: `declares no resources.memoryMb: measured ${measuredMb} MB, declare ${suggest}` };
  if (measuredMb > declaredMb * 1.25 + 5) return { level: 'warn', message: `declares ${declaredMb} MB, measured ${measuredMb} MB: raise it to ${suggest}` };
  if (declaredMb > 20 && measuredMb * 3 < declaredMb) return { level: 'info', message: `declares ${declaredMb} MB, measured only ${measuredMb} MB with its sample data (fine if real data costs more; else ${suggest})` };
  return null;
}

/** A figure to declare for what was measured: a quarter more, rounded up to 5 MB, at least 5. */
export function suggestMb(measuredMb: number): number {
  return Math.max(5, Math.ceil((measuredMb * 1.25) / 5) * 5);
}
