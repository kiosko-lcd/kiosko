/**
 * The stand-in of an isolated plugin: a definition Kiosko registers and
 * drives like any other, whose every hook is answered by the plugin's
 * process (host.ts, child.ts). It runs in the main thread (data, alerts,
 * choices) and in the screens' threads (deciding and painting), there over
 * a MessagePort the main thread relays.
 *
 * Asynchronous hooks (`fetch`, `read`, `watch`, an interlude's `prepare` and
 * `draw`) are requests. The synchronous ones can't wait for an answer, so
 * they are answered from what the process said last, asked again in the
 * background whenever what they decide from changes (or every few seconds):
 *
 * - `visible`, `empty`, `urgent`, `idle`, `redraw`, `alerts`, a source's
 *   `alerts` and `choices`, an interlude's `skip`: one request answers them
 *   all; until it is answered, the defaults (shown, not empty…). Alerts
 *   instead keep the last ones answered for that widget or source: with
 *   none for a moment, Kiosko would take an alert for gone and forget it
 *   was seen.
 * - `render`: the process paints the widget at the tile's size, on a canvas
 *   of its own, and sends its pixels (as a screen's thread sends frames);
 *   here they are drawn into the tile. Until they come, the tile shows the
 *   last picture of the widget at that size (or nothing), and asks to be
 *   painted again in a quarter of a second, through its `redraw`.
 * - Widget animations (`animation`) and playable interludes (`input`) are
 *   not offered while isolated: the first would need a request per frame
 *   before playing, the second a channel per button.
 */
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import type { Alert, Choice, InterludeDefinition, JobDefinition, PluginDefinition, Redraw, SourceDefinition, WidgetDefinition } from '@kiosko/sdk';
import type { MessagePort } from 'node:worker_threads';
import { pack, unpack } from '../threads/clone.ts';
import type { Caller, Calls, ContextConfig, Op, Picture, PluginDescriptor, StateAnswer, Wire } from './protocol.ts';
import { TAP_TIMEOUT_MS } from '../touch.ts';
import { SOURCE_PROFILE } from '../config/profiles.ts';

/** How long what a synchronous hook last answered is used before it is asked again (in the background). */
export const ANSWER_TTL_MS = 5_000;
/** How soon a tile waiting for its picture is painted again. */
export const WAITING_REDRAW_MS = 250;
/** How often a watch that reads other sources (`ctx.sources`, read live) looks for new data of theirs to send. */
export const WATCH_SOURCES_MS = 1_000;

/** The process' number for a value it returned: sent back instead of the value. */
const refs = new WeakMap<object, number>();

/** Marks `value` as the one the process numbered `ref` (a screen's thread does it with the data it is sent). */
export function tagIsolated(value: unknown, ref: number): void {
  if (value !== null && typeof value === 'object') refs.set(value, ref);
}

/** The process' number for `value`, if it came from one. */
export function isolatedRef(value: unknown): number | undefined {
  return value !== null && typeof value === 'object' ? refs.get(value) : undefined;
}

const take = (packed: unknown, ref?: number): unknown => {
  const v = unpack(packed, new Map());
  if (ref !== undefined) tagIsolated(v, ref);
  return v;
};

/** A value to send: by reference when the process gave it, else packed (and nothing when it can't travel). */
function wire(v: unknown, byValue = false): Wire {
  const ref = byValue ? undefined : isolatedRef(v);
  if (ref !== undefined) return { ref };
  try {
    return { value: pack(v) };
  } catch {
    return { value: undefined };
  }
}
const wires = (o: Record<string, unknown>, byValue = false) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, wire(v, byValue)]));

/** Object identities, for keys: the same data is the same number. */
const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'u';
  let id = ids.get(v);
  if (id === undefined) ids.set(v, (id = ++nextId));
  return `#${id}`;
};
const sourcesKey = (s: Record<string, unknown>) => Object.keys(s).sort().map((k) => `${k}=${idOf(s[k])}`).join(',');

/** A request that sends data by reference, and once more by value if the process no longer has it (it was started again). */
async function withData<K extends Op>(caller: Caller, op: K, make: (byValue: boolean) => Calls[K]['args'], o?: { signal?: AbortSignal; timeoutMs?: number }): Promise<Calls[K]['result']> {
  try {
    return await caller.call(op, make(false), o);
  } catch (err) {
    if ((err as { code?: string }).code !== 'STALE_REF') throw err;
    return caller.call(op, make(true), o);
  }
}

/**
 * Answers kept by key, asked again in the background once older than `ttl`.
 * A `slot` groups the keys of one thing whose data changes (a source with
 * its options, a widget with its options): `latest(slot)` is its newest
 * answer, for the while new data waits for its own.
 */
class Answers<T> {
  private readonly map = new Map<string, { value?: T; at: number; asking: boolean }>();
  private readonly latestBySlot = new Map<string, { value: T; asked: number }>();
  private asked = 0;
  private readonly ttl: number;
  private readonly max: number;
  constructor(ttl = ANSWER_TTL_MS, max = 512) {
    this.ttl = ttl;
    this.max = max;
  }

  /** What was answered for `key` (maybe old), asking for it when it is missing or old. */
  get(key: string, ask: () => Promise<T>, onAnswer?: () => void, slot?: string): T | undefined {
    let e = this.map.get(key);
    const now = Date.now();
    if (!e) {
      e = { at: 0, asking: false };
      this.map.set(key, e);
      while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
    }
    if (!e.asking && now - e.at >= this.ttl) {
      e.asking = true;
      const entry = e;
      const asked = ++this.asked;
      ask().then(
        (v) => {
          entry.value = v;
          entry.at = Date.now();
          entry.asking = false;
          // An answer for older data that comes late doesn't replace a newer one.
          if (slot !== undefined && asked > (this.latestBySlot.get(slot)?.asked ?? 0)) {
            this.latestBySlot.delete(slot);
            this.latestBySlot.set(slot, { value: v, asked });
            while (this.latestBySlot.size > this.max) this.latestBySlot.delete(this.latestBySlot.keys().next().value!);
          }
          onAnswer?.();
        },
        () => {
          entry.at = Date.now();
          entry.asking = false;
        },
      );
    }
    return e.value;
  }

  /** Whether `key` has had an answer. */
  answered(key: string): boolean {
    return this.map.get(key)?.value !== undefined;
  }

  /** The newest answer of any key of `slot`. */
  latest(slot: string): T | undefined {
    return this.latestBySlot.get(slot)?.value;
  }

  /** Everything is asked again; the newest answer of each slot stays as a stand-in until then. */
  clear(): void {
    this.map.clear();
  }
}

function canvasOf(p: Picture): Canvas {
  const c = createCanvas(Math.max(1, p.w), Math.max(1, p.h));
  const g = c.getContext('2d');
  const img = g.createImageData(c.width, c.height);
  img.data.set(p.pixels.subarray(0, img.data.length));
  g.putImageData(img, 0, 0);
  return c;
}

const stepOf = (r: Redraw | undefined): number => (!r || r === 'never' ? 0 : r === 'second' ? 1000 : r === 'minute' ? 60_000 : Math.max(250, r.everyMs));

export interface StubOptions {
  log?: (message: string) => void;
  /** The context config (language, clock, week, place) its pictures are painted with. */
  cfg?: () => Partial<ContextConfig>;
}

/** A definition for `d` whose hooks are answered by `caller`'s process. */
export function stubPlugin(d: PluginDescriptor, caller: Caller, o: StubOptions = {}): PluginDefinition & { isolated: true; clearAnswers(): void } {
  const log = o.log ?? (() => undefined);
  const states = new Answers<StateAnswer>();
  const misc = new Answers<unknown>();
  const clearers: (() => void)[] = [() => states.clear(), () => misc.clear()];

  const widgets = d.widgets.map((wd): WidgetDefinition<any, any> => {
    const w = wd.plain as unknown as WidgetDefinition<any, any>;
    const type = w.id;
    const intervals = new WeakMap<object, number>();
    const pictures = new Map<string, { canvas: Canvas; error?: string }>();
    const lastAt = new Map<string, Canvas>();
    const painted = new Set<string>();
    const asking = new Set<string>();
    clearers.push(() => {
      pictures.clear();
      painted.clear();
    });
    let demo: unknown;
    let demoMade = false;
    let look = '';
    // The view a tap chose is part of the state: the hooks may answer otherwise, and it is painted.
    const stateKey = (st: { options: unknown; data: unknown; sources: Record<string, unknown>; working: boolean; view?: unknown }) => `${JSON.stringify(st.options)}|${idOf(st.data)}|${sourcesKey(st.sources)}|${st.working}|${JSON.stringify(st.view ?? null)}`;
    type St = { options: any; data: unknown; sources: Record<string, unknown>; now: number; working: boolean; workday: import('@kiosko/sdk').Workday; location?: import('@kiosko/sdk').Location | undefined; view?: unknown };
    const slotOf = (st: St) => `${type}|${JSON.stringify(st.options)}`;
    const stateOf = (st: St): StateAnswer | undefined =>
      states.get(
        `${type}|${stateKey(st)}`,
        () => withData(caller, 'state', (byValue) => ({ type, options: st.options as Record<string, unknown>, data: wire(st.data, byValue), sources: wires(st.sources, byValue), now: st.now, working: st.working, workday: st.workday, ...(st.location ? { location: st.location } : {}), ...(st.view !== undefined ? { view: st.view } : {}) })),
        undefined,
        slotOf(st),
      );
    const realRedraw = (st: St): Redraw => (wd.hooks.redraw ? (stateOf(st)?.redraw ?? 'never') : (wd.redraw ?? 'never'));
    const def: WidgetDefinition<any, any> = {
      ...w,
      // Offered as the widget would; painted by its process (see `render`).
      animation: undefined,
      animationEnded: undefined,
      ...(wd.hooks.fetch
        ? {
            fetch: async (ctx) => {
              const r = await withData(caller, 'fetch', (byValue) => ({ type, options: ctx.options as Record<string, unknown>, sources: wires(ctx.sources, byValue), timeoutMs: ctx.timeoutMs, now: ctx.now, ...(ctx.size ? { size: ctx.size } : {}) }), { signal: ctx.signal, timeoutMs: ctx.timeoutMs + 5_000 });
              const data = take(r.value, r.ref);
              if (r.intervalMs !== undefined && data !== null && typeof data === 'object') intervals.set(data, r.intervalMs);
              return data;
            },
          }
        : { fetch: undefined }),
      intervalOf: wd.hooks.intervalOf ? ({ data }) => (data !== null && typeof data === 'object' ? intervals.get(data) : undefined) : undefined,
      visible: wd.hooks.visible ? (st) => stateOf(st)?.visible ?? true : undefined,
      empty: wd.hooks.empty ? (st) => stateOf(st)?.empty ?? false : undefined,
      urgent: wd.hooks.urgent ? (st) => stateOf(st)?.urgent ?? false : undefined,
      idle: wd.hooks.idle ? (st) => stateOf(st)?.idle ?? false : undefined,
      // New data's alerts, until they come, are the last ones: none for a moment would lose what was seen.
      alerts: wd.hooks.alerts ? (st) => ((stateOf(st) ?? states.latest(slotOf(st)))?.alerts ?? []) as Alert[] : undefined,
      // While its picture for this state hasn't come, painted again soon.
      // `look`: the theme and language of the last paint. A state painted in another theme (a switch by the
      // time of day) waits for its picture again, so even a widget that never redraws gets the new one.
      redraw: (st) => (painted.has(`${stateKey(st)}|${look}`) ? realRedraw(st) : { everyMs: WAITING_REDRAW_MS }),
      // A tap is asked of its process, in the coordinates its pictures are painted in (its box at 0,0).
      tap: wd.hooks.tap
        ? (ctx) => {
            const cfg = o.cfg?.() ?? {};
            return withData(
              caller,
              'tap',
              (byValue) => ({
                type,
                options: ctx.options as Record<string, unknown>,
                data: wire(ctx.data, byValue),
                sources: wires(ctx.sources, byValue),
                now: ctx.now,
                working: ctx.working,
                workday: ctx.workday,
                ...(ctx.location ? { location: ctx.location } : {}),
                ...(ctx.view !== undefined ? { view: ctx.view } : {}),
                event: { ...ctx.event, x: ctx.event.x - ctx.box.x, y: ctx.event.y - ctx.box.y },
                box: { w: ctx.box.w, h: ctx.box.h },
                timeoutMs: TAP_TIMEOUT_MS,
                cfg: { workday: ctx.workday, ...cfg, locale: ctx.locale, ...(ctx.location ? { location: ctx.location } : {}) },
              }),
              { signal: ctx.signal, timeoutMs: TAP_TIMEOUT_MS + 1_000 },
            );
          }
        : undefined,
      demo: wd.hooks.demo
        ? () => {
            if (!demoMade) {
              demoMade = true;
              try {
                demo = wd.demo === undefined ? undefined : take(wd.demo);
              } catch {
                demo = undefined;
              }
            }
            return (demo ?? {}) as ReturnType<NonNullable<WidgetDefinition['demo']>>;
          }
        : undefined,
      render: (g, ctx) => {
        const t = g.getTransform();
        const scale = Math.hypot(t.a, t.b) || 1;
        const pw = Math.max(1, Math.round(ctx.box.w * scale));
        const ph = Math.max(1, Math.round(ctx.box.h * scale));
        look = `${ctx.theme.id}|${ctx.locale}|${ctx.theme.colors.up}`;
        const state = `${stateKey(ctx)}|${look}`;
        const step = stepOf(realRedraw(ctx));
        const slot = step ? Math.floor(ctx.now / step) : 0;
        const size = `${pw}x${ph}@${scale.toFixed(3)}`;
        const key = `${state}|${size}|${slot}|${ctx.preview}|${!!ctx.touch}`;
        // What is shown until its picture comes: the last one of the same options, size and source
        // profile. Another profile's would be its data on this tile (two UPS, two sheets).
        const profile = (ctx as { [SOURCE_PROFILE]?: string | null })[SOURCE_PROFILE] ?? '';
        const at = `${JSON.stringify(ctx.options)}|${size}|${ctx.preview}|${profile}`;
        const hit = pictures.get(key);
        const pic = hit?.canvas ?? lastAt.get(at);
        if (pic) g.drawImage(pic, ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
        if (hit?.error) throw new Error(hit.error);
        if (hit || asking.has(key)) return;
        asking.add(key);
        const cfg = o.cfg?.() ?? {};
        withData(caller, 'paint', (byValue) => ({
          type,
          w: pw,
          h: ph,
          scale,
          box: { w: ctx.box.w, h: ctx.box.h },
          options: ctx.options as Record<string, unknown>,
          data: wire(ctx.data, byValue),
          sources: wires(ctx.sources, byValue),
          now: ctx.now,
          working: ctx.working,
          workday: ctx.workday,
          ...(ctx.location ? { location: ctx.location } : {}),
          theme: ctx.theme,
          preview: ctx.preview,
          ...(ctx.view !== undefined ? { view: ctx.view } : {}),
          ...(ctx.touch ? { touch: true } : {}),
          cfg: { workday: ctx.workday, ...cfg, locale: ctx.locale, ...(ctx.location ? { location: ctx.location } : {}) },
        })).then(
          (p) => {
            const canvas = canvasOf(p);
            pictures.set(key, { canvas, ...(p.error ? { error: p.error } : {}) });
            while (pictures.size > 32) pictures.delete(pictures.keys().next().value!);
            lastAt.set(at, canvas);
            while (lastAt.size > 32) lastAt.delete(lastAt.keys().next().value!);
            painted.add(state);
            while (painted.size > 256) painted.delete(painted.values().next().value!);
            asking.delete(key);
          },
          (err: Error) => {
            asking.delete(key);
            log(`${type}: paint: ${err.message}`);
            // Still nothing to show: marked painted so the tile stops asking every quarter second; the next change asks again.
            painted.add(state);
          },
        );
      },
    };
    return def;
  });

  let nextWatch = Math.floor(Math.random() * 1e6) * 1000;
  const sources = d.sources.map((sd): SourceDefinition<any, any> => {
    const s = sd.plain as unknown as SourceDefinition<any, any>;
    const type = s.id;
    let demo: unknown;
    let demoMade = false;
    return {
      ...s,
      // What it reads of other sources (`ctx.sources`, 66) goes along, by reference when the process gave it.
      read: sd.hooks.read
        ? async (ctx) => {
            const r = await withData(caller, 'read', (byValue) => ({ type, options: ctx.options as Record<string, unknown>, ...(ctx.profile ? { profile: ctx.profile } : {}), intervalMs: ctx.intervalMs, timeoutMs: ctx.timeoutMs, now: ctx.now, ...(ctx.sources ? { sources: wires(ctx.sources, byValue) } : {}) }), { signal: ctx.signal, timeoutMs: ctx.timeoutMs + 5_000 });
            return take(r.value, r.ref);
          }
        : undefined,
      watch: sd.hooks.watch
        ? (ctx, emit) => {
            const watch = ++nextWatch;
            const off = caller.onEmit?.(watch, (ref, value) => emit(take(value, ref))) ?? (() => undefined);
            // By value: the host sets a watch up again after a restart with these same arguments.
            const sent = new Map<string, unknown>();
            const snapshot = () => {
              const out: Record<string, unknown> = {};
              for (const k of Object.keys(ctx.sources ?? {})) {
                out[k] = ctx.sources![k];
                sent.set(k, out[k]);
              }
              return out;
            };
            caller.call('watch', { watch, type, options: ctx.options as Record<string, unknown>, ...(ctx.profile ? { profile: ctx.profile } : {}), intervalMs: ctx.intervalMs, timeoutMs: ctx.timeoutMs, ...(ctx.sources ? { sources: wires(snapshot(), true) } : {}) }).catch((err: Error) => log(`${type}: watch: ${err.message}`));
            // `ctx.sources` is read live here; its process gets what changed, every second.
            let timer: NodeJS.Timeout | null = null;
            if (ctx.sources) {
              const resend = () => sent.clear();
              clearers.push(resend);
              timer = setInterval(() => {
                const keys = Object.keys(ctx.sources ?? {});
                if (keys.length === sent.size && keys.every((k) => sent.has(k) && sent.get(k) === ctx.sources![k])) return;
                caller.call('watchSources', { watch, sources: wires(snapshot(), true) }).catch(() => sent.clear());
              }, WATCH_SOURCES_MS);
              timer.unref?.();
            }
            return () => {
              off();
              if (timer) clearInterval(timer);
              caller.call('unwatch', { watch }).catch(() => undefined);
            };
          }
        : undefined,
      // Each read is new data: until its alerts come, the last read's (none for a moment would lose what was seen).
      alerts: sd.hooks.alerts
        ? ({ data, options, now }) => {
            const slot = `alerts|${type}|${JSON.stringify(options)}`;
            return (misc.get(`${slot}|${idOf(data)}`, () => withData(caller, 'sourceAlerts', (byValue) => ({ type, options: options as Record<string, unknown>, data: wire(data, byValue), now })), undefined, slot) ?? misc.latest(slot) ?? []) as Alert[];
          }
        : undefined,
      choices: sd.choices.length
        ? Object.fromEntries(sd.choices.map((list) => [list, (data: unknown, ctx: { locale: string }) => (misc.get(`choices|${type}|${list}|${idOf(data)}|${ctx.locale}`, () => withData(caller, 'choices', (byValue) => ({ type, list, data: wire(data, byValue), locale: ctx.locale }))) ?? []) as Choice[]]))
        : undefined,
      demo: sd.hooks.demo
        ? () => {
            if (!demoMade) {
              demoMade = true;
              try {
                demo = sd.demo === undefined ? undefined : take(sd.demo);
              } catch {
                demo = undefined;
              }
            }
            return demo;
          }
        : undefined,
    };
  });

  const interludes = d.interludes.map((idd): InterludeDefinition<any> => {
    const i = idd.plain as unknown as InterludeDefinition<any>;
    const type = i.id;
    return {
      ...i,
      input: false,
      skip: idd.hooks.skip ? ({ sources, now, options }) => !!misc.get(`skip|${type}|${JSON.stringify(options)}|${sourcesKey(sources)}`, () => withData(caller, 'skip', (byValue) => ({ type, options: options as Record<string, unknown>, sources: wires(sources, byValue), now }))) : undefined,
      prepare: async (ctx) => {
        const cfg = o.cfg?.() ?? {};
        const r = await withData(caller, 'prepare', (byValue) => ({ type, options: ctx.options as Record<string, unknown>, width: ctx.width, height: ctx.height, seed: ctx.seed, theme: ctx.theme, sources: wires(ctx.sources, byValue), now: ctx.now, cfg: { workday: ctx.workday, ...cfg, locale: ctx.locale } }), { timeoutMs: 120_000 });
        if (!r) return null;
        return {
          frames: r.frames,
          draw: async (g, n) => {
            const p = await caller.call('draw', { player: r.player, i: n });
            g.drawImage(canvasOf(p), 0, 0);
          },
        };
      },
    };
  });

  // Background jobs (67): run in its process, with the timeout and the abort Kiosko gives the run (jobs.ts).
  const jobs = (d.jobs ?? []).map((jd): JobDefinition => {
    const j = jd.plain as unknown as JobDefinition;
    return {
      ...j,
      run: async (ctx) => {
        const out = await caller.call('job', { type: j.id, now: ctx.now, timeoutMs: ctx.timeoutMs, ...(ctx.lastSuccessAt !== undefined ? { lastSuccessAt: ctx.lastSuccessAt } : {}) }, { signal: ctx.signal, timeoutMs: ctx.timeoutMs + 5_000 });
        return out as Awaited<ReturnType<JobDefinition['run']>>;
      },
    };
  });

  // Screens it brings (68) are never driven through a stand-in: such a plugin runs in Kiosko's process (index.ts).
  const { permissions, devices: _devices, ...meta } = d.meta;
  return {
    ...meta,
    ...(permissions ? { permissions } : {}),
    widgets,
    sources,
    interludes,
    ...(jobs.length ? { jobs } : {}),
    isolated: true,
    clearAnswers: () => {
      for (const c of clearers) c();
    },
  };
}

/** A caller over a MessagePort, for a screen's thread (the main thread relays: `IsolatedPlugin.connect`). */
export function portCaller(port: MessagePort): Caller {
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let next = 0;
  port.on('message', (m: { id: number; ok: boolean; value?: unknown; error?: string; code?: string }) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.value);
    else p.reject(Object.assign(new Error(m.error), m.code ? { code: m.code } : {}));
  });
  port.unref?.();
  return {
    call(op, args, o = {}) {
      const id = ++next;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        o.signal?.addEventListener('abort', () => port.postMessage({ id, abort: true }), { once: true });
        port.postMessage({ id, op, args, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
      });
    },
  };
}
