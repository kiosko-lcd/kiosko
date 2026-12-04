/**
 * An isolated plugin's process (host.ts starts it with Node's permission
 * model, see support.ts): loads the canvas and the fonts, turns native
 * addons off, imports the plugin and answers Kiosko's requests over IPC.
 * Everything the plugin does happens here: reading its sources, fetching,
 * deciding from its data (`visible`, `alerts`…) and painting, whose pixels
 * go back to Kiosko, which puts them on the panel.
 *
 * It ends when Kiosko does: the IPC channel closing (Kiosko stopped, or
 * died) ends this process, so none is left behind.
 */
import { makeDirSync } from '../pseudo-fs.ts';
import Module, { createRequire, syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { Graphics, InterludePlayer, PluginDefinition, RenderContext, SourceDefinition, WidgetDefinition } from '@kiosko/sdk';
import type { Calls, ContextConfig, FromProcess, Op, PluginDescriptor, ProcessInit, ToProcess, Wire } from './protocol.ts';

/** An error's text; for one of the permission model, what it was refused (`/home/ana/.ssh/id_rsa`). */
const errorText = (err: unknown) => {
  if (!(err instanceof Error)) return String(err);
  const e = err as Error & { code?: string; resource?: string; permission?: string };
  return e.code === 'ERR_ACCESS_DENIED' && e.resource ? `${e.message} (${e.permission ?? 'access'}: ${e.resource})` : e.message;
};

/**
 * `existsSync` of a path it may not read throws under the permission model;
 * everywhere else it never throws. Here it says `false` instead, so code that
 * looks for optional files (fonts, a config) behaves as where they're missing.
 */
function quietExists(): void {
  const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
  const exists = fs.existsSync;
  fs.existsSync = (p) => {
    try {
      return exists(p);
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_ACCESS_DENIED') return false;
      throw err;
    }
  };
  syncBuiltinESMExports();
}

/** Refuses to load a native addon once the canvas is loaded (unless the plugin declares `native`). */
function lockAddons(): void {
  const deny = () => {
    const e = new Error('an isolated plugin may not load native addons (declare `devices: ["native"]` and turn isolation off)') as Error & { code: string };
    e.code = 'ERR_ACCESS_DENIED';
    throw e;
  };
  Object.defineProperty(process, 'dlopen', { value: deny, writable: false, configurable: false });
  const ext = (Module as unknown as { _extensions: Record<string, unknown> })._extensions;
  ext['.node'] = deny;
  Object.freeze(ext);
}

/** Copies what isn't a function, deeply (the parts of a definition that are data). */
function plain(v: unknown, depth = 0): unknown {
  if (typeof v === 'function' || typeof v === 'symbol' || depth > 40) return undefined;
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    const p = plain(x, depth + 1);
    if (p !== undefined) out[k] = p;
  }
  return out;
}

export async function runPluginProcess(): Promise<void> {
  const send = (m: FromProcess) => {
    if (process.connected) process.send!(m);
  };
  // Kiosko gone: so is this process.
  process.on('disconnect', () => process.exit(0));
  const init = await new Promise<ProcessInit>((resolve) => {
    const once = (m: ToProcess) => {
      if (m.t !== 'init') return;
      process.off('message', once);
      resolve(m.init);
    };
    process.on('message', once);
  });

  let pack: (v: unknown) => unknown;
  let unpack: (v: unknown, pictures: Map<number, never>) => unknown;
  let def: PluginDefinition;
  let cfg: ContextConfig = init.cfg;
  quietExists();
  // Kiosko's own modules, loaded before the plugin's code.
  const canvas = await import('@napi-rs/canvas');
  // Images shrunk to the size they are shown at: in this thread (the permission model refuses worker threads),
  // each full-size one collected once shrunk.
  const { loadImageScaled, collectAfterShrinking } = await import('../scaled-images.ts');
  collectAfterShrinking((await import('../gc.ts')).exposeGc());
  const fonts = await import('../fonts.ts');
  const kit = await import('@loksly/lcd-canvas-kit');
  const sdk = await import('@kiosko/sdk');
  const clone = await import('../threads/clone.ts');
  const { installSdkResolver } = await import('../sdk-resolver.ts');
  pack = clone.pack;
  unpack = clone.unpack as typeof unpack;
  try {
    fonts.registerFonts();
  } catch (err) {
    send({ t: 'log', message: `fonts: ${errorText(err)}` });
  }
  if (!init.native) lockAddons();
  installSdkResolver();
  for (const d of [init.dataDir, init.cacheDir]) {
    try {
      makeDirSync(d);
    } catch {
      /* it gets the path anyway */
    }
  }
  try {
    const mod = (await import(pathToFileURL(init.entry).href)) as { default?: PluginDefinition };
    if (!mod.default || typeof mod.default !== 'object') throw new Error('the module has no default export (use `export default definePlugin({...})`)');
    def = mod.default;
  } catch (err) {
    send({ t: 'failed', error: errorText(err) });
    process.exit(1);
  }

  const CANVAS = { createCanvas: canvas.createCanvas, loadImage: canvas.loadImage, loadImageScaled };
  const log = (message: string) => send({ t: 'log', message });
  const base = (now: number, over: Partial<ContextConfig> = {}) => {
    const c = { ...cfg, ...over };
    const b = sdk.createBaseContext({ now, locale: c.locale, ...(c.timeFormat ? { timeFormat: c.timeFormat as never } : {}), workday: c.workday, ...(c.location ? { location: c.location } : {}), log });
    return { ...b, dataDir: init.dataDir, cacheDir: init.cacheDir };
  };

  // What this process returned, by number, so Kiosko can send it back by reference (its pictures stay
  // the same objects, and nothing is copied twice). The last few of each kind are kept.
  const refs = new Map<number, unknown>();
  // Numbered from where Kiosko says, so a number of a process before this one is never taken for one of this.
  let nextRef = init.refBase;
  const KEEP = 256;
  const keep = (v: unknown): number => {
    const ref = ++nextRef;
    refs.set(ref, v);
    if (refs.size > KEEP) refs.delete(refs.keys().next().value!);
    return ref;
  };
  const pictures = new Map<number, never>();
  const take = (w: Wire): unknown => {
    if ('ref' in w) {
      if (!refs.has(w.ref)) throw Object.assign(new Error('stale reference'), { code: 'STALE_REF' });
      return refs.get(w.ref);
    }
    return unpack(w.value, pictures);
  };
  const takeAll = (ws: Record<string, Wire>) => Object.fromEntries(Object.entries(ws).map(([k, w]) => [k, take(w)]));

  const widget = (id: string) => {
    const w = def.widgets?.find((x) => x.id === id);
    if (!w) throw new Error(`no widget ${id}`);
    return w as WidgetDefinition<any, any>;
  };
  const source = (id: string) => {
    const s = def.sources?.find((x) => x.id === id);
    if (!s) throw new Error(`no source ${id}`);
    return s as SourceDefinition<any, any>;
  };
  const interlude = (id: string) => {
    const i = def.interludes?.find((x) => x.id === id);
    if (!i) throw new Error(`no interlude ${id}`);
    return i;
  };

  const job = (id: string) => {
    const j = def.jobs?.find((x) => x.id === id);
    if (!j) throw new Error(`no job ${id}`);
    return j;
  };

  const controllers = new Map<number, AbortController>();
  const watches = new Map<number, () => void>();
  /** The `ctx.sources` of each watch, updated in place when Kiosko sends what they read now. */
  const watchSources = new Map<number, Record<string, unknown>>();
  /** Jobs running now: one run at a time, even when Kiosko gave up waiting for the last (see jobs.ts). */
  const jobsRunning = new Set<string>();
  const players = new Map<number, InterludePlayer>();
  let nextPlayer = 0;

  const picture = (c: import('@napi-rs/canvas').Canvas, ms: number, error?: string) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return { w: c.width, h: c.height, pixels: new Uint8Array(d.buffer, d.byteOffset, d.byteLength), ms, ...(error ? { error } : {}) };
  };

  const handlers: { [K in Op]: (a: Calls[K]['args'], id: number) => Promise<Calls[K]['result']> | Calls[K]['result'] } = {
    async fetch(a, id) {
      const w = widget(a.type);
      const ac = new AbortController();
      controllers.set(id, ac);
      try {
        const data = await w.fetch!({ ...base(a.now), options: a.options, canvas: CANVAS, signal: ac.signal, timeoutMs: a.timeoutMs, sources: takeAll(a.sources), ...(a.size ? { size: a.size } : {}) });
        let intervalMs: number | undefined;
        if (w.intervalOf) {
          try {
            intervalMs = w.intervalOf({ options: a.options, data });
          } catch {
            intervalMs = undefined;
          }
        }
        return { ref: keep(data), value: pack(data), ...(intervalMs !== undefined ? { intervalMs } : {}) };
      } finally {
        controllers.delete(id);
      }
    },
    async read(a, id) {
      const s = source(a.type);
      const ac = new AbortController();
      controllers.set(id, ac);
      try {
        const data = await s.read!({ ...base(a.now), options: a.options, signal: ac.signal, intervalMs: a.intervalMs, timeoutMs: a.timeoutMs, ...(a.profile ? { profile: a.profile } : {}), ...(a.sources ? { sources: takeAll(a.sources) } : {}) });
        return { ref: keep(data), value: pack(data) };
      } finally {
        controllers.delete(id);
      }
    },
    watch(a) {
      const s = source(a.type);
      const ac = new AbortController();
      const live = a.sources ? takeAll(a.sources) : null;
      if (live) watchSources.set(a.watch, live);
      const stop = s.watch!({ ...base(Date.now()), options: a.options, signal: ac.signal, intervalMs: a.intervalMs, timeoutMs: a.timeoutMs, ...(a.profile ? { profile: a.profile } : {}), ...(live ? { sources: live } : {}) }, (data) => {
        try {
          send({ t: 'emit', watch: a.watch, ref: keep(data), value: pack(data) });
        } catch (err) {
          log(`${a.type}: its data can't leave the process: ${errorText(err)}`);
        }
      });
      watches.set(a.watch, () => {
        ac.abort();
        stop?.();
      });
      return true;
    },
    unwatch(a) {
      watches.get(a.watch)?.();
      watches.delete(a.watch);
      watchSources.delete(a.watch);
      return true;
    },
    watchSources(a) {
      const live = watchSources.get(a.watch);
      if (!live) return true;
      const now = takeAll(a.sources);
      for (const k of Object.keys(live)) if (!(k in now)) delete live[k];
      Object.assign(live, now);
      return true;
    },
    async job(a, id) {
      const j = job(a.type);
      if (jobsRunning.has(a.type)) throw new Error('its last run has not ended yet');
      const ac = new AbortController();
      controllers.set(id, ac);
      jobsRunning.add(a.type);
      try {
        const out = await j.run({ ...base(a.now), signal: ac.signal, timeoutMs: a.timeoutMs, ...(a.lastSuccessAt !== undefined ? { lastSuccessAt: a.lastSuccessAt } : {}) });
        return plain(out);
      } finally {
        controllers.delete(id);
        jobsRunning.delete(a.type);
      }
    },
    state(a) {
      const w = widget(a.type);
      const st = { options: a.options, data: take(a.data), sources: takeAll(a.sources), now: a.now, working: a.working, workday: a.workday, ...(a.location ? { location: a.location } : {}), ...(a.view !== undefined ? { view: a.view } : {}) };
      const out: Calls['state']['result'] = {};
      const errors: Record<string, string> = {};
      for (const k of ['visible', 'empty', 'urgent', 'idle'] as const) {
        const fn = w[k];
        if (!fn) continue;
        try {
          out[k] = !!fn(st);
        } catch (err) {
          errors[k] = errorText(err);
        }
      }
      if (typeof w.redraw === 'function') {
        try {
          out.redraw = (w.redraw as (s: typeof st) => NonNullable<typeof out.redraw>)(st);
        } catch (err) {
          errors.redraw = errorText(err);
        }
      }
      if (w.alerts) {
        try {
          out.alerts = plain(w.alerts(st)) as never;
        } catch (err) {
          errors.alerts = errorText(err);
        }
      }
      if (Object.keys(errors).length) out.errors = errors;
      return out;
    },
    sourceAlerts(a) {
      return plain(source(a.type).alerts!({ data: take(a.data), options: a.options, now: a.now })) as never;
    },
    choices(a) {
      const fn = source(a.type).choices?.[a.list];
      if (!fn) return [];
      return plain(fn(take(a.data), { locale: a.locale, t: (x) => sdk.localize(x, a.locale) })) as never;
    },
    skip(a) {
      const i = interlude(a.type);
      return !!i.skip?.({ sources: takeAll(a.sources), now: a.now, options: a.options });
    },
    paint(a) {
      const w = widget(a.type);
      fonts.setFontLocale(a.cfg.locale);
      const c = canvas.createCanvas(Math.max(1, a.w), Math.max(1, a.h));
      const g = c.getContext('2d') as unknown as Graphics;
      g.scale(a.scale, a.scale);
      const ctx: RenderContext<any, any> = {
        ...base(a.now, a.cfg),
        options: a.options,
        data: take(a.data),
        sources: takeAll(a.sources),
        now: a.now,
        working: a.working,
        workday: a.workday,
        ...(a.location ? { location: a.location } : {}),
        box: { x: 0, y: 0, w: a.box.w, h: a.box.h },
        theme: a.theme,
        fonts: a.theme.fonts,
        kit,
        canvas: CANVAS,
        preview: a.preview,
        ...(a.view !== undefined ? { view: a.view } : {}),
        ...(a.touch ? { touch: true } : {}),
      };
      const t0 = performance.now();
      try {
        w.render(g, ctx);
        return picture(c, performance.now() - t0);
      } catch (err) {
        return picture(c, performance.now() - t0, errorText(err));
      }
    },
    async tap(a, id) {
      const w = widget(a.type);
      if (!w.tap) return { pass: true };
      const ac = new AbortController();
      controllers.set(id, ac);
      try {
        const answer = await w.tap({
          ...base(a.now, a.cfg),
          options: a.options,
          data: take(a.data),
          sources: takeAll(a.sources),
          now: a.now,
          working: a.working,
          workday: a.workday,
          ...(a.location ? { location: a.location } : {}),
          ...(a.view !== undefined ? { view: a.view } : {}),
          event: a.event,
          box: { x: 0, y: 0, w: a.box.w, h: a.box.h },
          signal: ac.signal,
          canvas: CANVAS,
        });
        return (answer && typeof answer === 'object' ? plain(answer) : {}) as Calls['tap']['result'];
      } finally {
        controllers.delete(id);
      }
    },
    async prepare(a) {
      const i = interlude(a.type);
      const player = await i.prepare({ ...base(a.now, a.cfg), options: a.options, width: a.width, height: a.height, seed: a.seed, theme: a.theme, canvas: CANVAS, sources: takeAll(a.sources) });
      if (!player) return null;
      const id = ++nextPlayer;
      players.set(id, player);
      // An old player nobody released (Kiosko restarted the screen): only the last few are kept.
      while (players.size > 4) players.delete(players.keys().next().value!);
      (player as InterludePlayer & { size?: { w: number; h: number } }).size = { w: a.width, h: a.height };
      return { player: id, frames: Number.isFinite(player.frames) ? player.frames : 1e9 };
    },
    async draw(a) {
      const p = players.get(a.player) as (InterludePlayer & { size?: { w: number; h: number } }) | undefined;
      if (!p) throw new Error('that interlude is not playing here any more');
      const c = canvas.createCanvas(p.size?.w ?? 1, p.size?.h ?? 1);
      const t0 = performance.now();
      await p.draw(c.getContext('2d') as unknown as Graphics, a.i);
      return picture(c, performance.now() - t0);
    },
    release(a) {
      players.delete(a.player);
      return true;
    },
    config(a) {
      cfg = a.cfg;
      return true;
    },
  };

  process.on('message', (m: ToProcess) => {
    if (m.t === 'abort') {
      controllers.get(m.id)?.abort();
      return;
    }
    if (m.t !== 'call') return;
    void (async () => {
      try {
        const fn = handlers[m.op] as (a: unknown, id: number) => unknown;
        if (!fn) throw new Error(`unknown request ${m.op}`);
        const value = await fn(m.args, m.id);
        send({ t: 'reply', id: m.id, ok: true, value });
      } catch (err) {
        send({ t: 'reply', id: m.id, ok: false, error: errorText(err), ...((err as { code?: string }).code ? { code: (err as { code: string }).code } : {}) });
      }
    })();
  });

  const describe = (): PluginDescriptor => {
    const { widgets = [], sources = [], interludes = [], jobs = [], ...meta } = def;
    const defaults = (f: unknown) => (f ? sdk.defaultsOf(f as never) : {});
    const demoOf = (fn: () => unknown) => {
      try {
        return pack(fn());
      } catch {
        return undefined;
      }
    };
    return {
      meta: plain(meta) as PluginDescriptor['meta'],
      widgets: widgets.map((w) => ({
        // Options are data (fields of the SDK's schema): copied as they are.
        plain: plain(w) as Record<string, unknown>,
        hooks: { fetch: !!w.fetch, intervalOf: !!w.intervalOf, redraw: typeof w.redraw === 'function', visible: !!w.visible, urgent: !!w.urgent, alerts: !!w.alerts, empty: !!w.empty, idle: !!w.idle, demo: !!w.demo, animation: !!w.animation, tap: typeof w.tap === 'function' },
        ...(w.redraw !== undefined && typeof w.redraw !== 'function' ? { redraw: w.redraw } : {}),
        ...(w.demo ? { demo: demoOf(() => w.demo!({ options: defaults(w.options) as never, now: Date.now(), locale: cfg.locale })) } : {}),
      })),
      sources: sources.map((s) => ({
        plain: plain(s) as Record<string, unknown>,
        hooks: { read: !!s.read, watch: !!s.watch, alerts: !!s.alerts, demo: !!s.demo },
        choices: Object.keys(s.choices ?? {}),
        ...(s.demo ? { demo: demoOf(() => s.demo!({ now: Date.now(), locale: cfg.locale })) } : {}),
      })),
      interludes: interludes.map((i) => ({ plain: plain(i) as Record<string, unknown>, hooks: { skip: !!i.skip } })),
      jobs: jobs.map((j) => ({ plain: plain(j) as Record<string, unknown> })),
    };
  };
  send({ t: 'ready', descriptor: describe() });

  // How much it holds, for Kiosko's memory cap and the Plugins page.
  const mem = () => {
    const m = process.memoryUsage();
    send({ t: 'mem', rss: m.rss, heap: m.heapUsed + m.external });
  };
  mem();
  setInterval(mem, 2000).unref();
}
