/**
 * Data for widgets: shared sources and per-widget fetches, each at its own
 * pace, never blocking a frame. A change in any of them marks the screens
 * that show it as dirty (see Runtime).
 */
import { errorMessage, validate, type FetchSize, type PluginDefinition, type SourceDefinition, type WidgetDefinition } from '@kiosko/sdk';
import type { Config, WidgetInstance } from './config/model.ts';
import { parseSourceKey, sourceKeysOf, sourceOptionsOf } from './config/profiles.ts';
import { DEFAULT_TIMEOUT_MS, sourceOptionsField, sourceTimes } from './config/sources.ts';
import { CANVAS, baseContext, resolveLocale, type LogFn } from './env.ts';
import type { Registry } from './registry.ts';

const DEFAULT_FETCH_MS = 10 * 60_000;
/** After a failure, retry sooner than the normal interval but not in a loop. */
const RETRY_MS = 60_000;
/**
 * A source that reads others (`SourceDefinition.sources`) is read again this
 * long after one of them changes, so several changes close together make one
 * read; never later than `DEP_MAX_WAIT_MS` after the first of them.
 */
export const DEP_DEBOUNCE_MS = 300;
export const DEP_MAX_WAIT_MS = 1_200;
/** Its first read waits this long at most for the sources it reads to bring something. */
export const DEP_FIRST_WAIT_MS = 5_000;

/**
 * Whether plugin `reader` may read the data of source `type` (of another
 * plugin) with `SourceDefinition.sources`: only if it lists it, or its
 * plugin with `plugin/*`, in `permissions.sources`. Its own, always.
 */
export function mayReadSource(reader: Pick<PluginDefinition, 'id' | 'permissions'>, type: string): boolean {
  const pid = type.split('/')[0];
  if (pid === reader.id) return true;
  const allowed = reader.permissions?.sources ?? [];
  return allowed.includes(type) || allowed.includes(`${pid}/*`);
}

/**
 * The nodes that are on a cycle of a graph (Tarjan's strongly connected
 * components: those of more than one node, or one that reaches itself), each
 * with one cycle through it, for the message.
 */
export function cyclicNodes(nodes: readonly string[], next: (n: string) => readonly string[]): Map<string, string[]> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out = new Map<string, string[]>();
  let i = 0;
  const strong = (v: string) => {
    index.set(v, i);
    low.set(v, i++);
    stack.push(v);
    on.add(v);
    for (const w of next(v)) {
      if (!index.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const comp: string[] = [];
    let w: string;
    do {
      w = stack.pop()!;
      on.delete(w);
      comp.push(w);
    } while (w !== v);
    if (comp.length === 1 && !next(v).includes(v)) return;
    const inComp = new Set(comp);
    for (const n of comp) {
      // One way round, from n back to n, inside the component.
      const path = [n];
      const seen = new Set([n]);
      let at = n;
      for (;;) {
        const step = next(at).find((x) => inComp.has(x) && (x === n || !seen.has(x)));
        if (!step) break;
        path.push(step);
        if (step === n) break;
        seen.add(step);
        at = step;
      }
      out.set(n, path);
    }
  };
  for (const n of nodes) if (!index.has(n)) strong(n);
  return out;
}

/**
 * A signal for one read or fetch: aborted with `parent`, or after `ms` with a
 * TimeoutError. `done()` clears the timer once the work settles.
 */
export function deadline(parent: AbortSignal, ms: number): { signal: AbortSignal; timedOut: () => boolean; done: () => void } {
  const ctrl = new AbortController();
  const follow = () => ctrl.abort(parent.reason);
  if (parent.aborted) follow();
  else parent.addEventListener('abort', follow, { once: true });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    ctrl.abort(Object.assign(new Error(timedOutMsg(ms)), { name: 'TimeoutError' }));
  }, ms);
  (timer as { unref?: () => void }).unref?.();
  return {
    signal: ctrl.signal,
    timedOut: () => late && !parent.aborted,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', follow);
    },
  };
}

const timedOutMsg = (ms: number) => `timed out after ${ms < 1000 ? `${ms} ms` : `${Math.round(ms / 1000)} s`}`;

/**
 * Identities for objects JSON can't see into: a decoded image stringifies as
 * `{}`, so every new picture looked like the old one and was never shown.
 * Such objects (anything but plain objects and arrays, after `toJSON`) compare
 * by identity instead.
 */
const opaqueIds = new WeakMap<object, number>();
let nextOpaqueId = 0;
const opaque = (_key: string, v: unknown): unknown => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const proto = Object.getPrototypeOf(v);
  if (proto === Object.prototype || proto === null) return v;
  let id = opaqueIds.get(v);
  if (id === undefined) opaqueIds.set(v, (id = ++nextOpaqueId));
  return `\u0000opaque#${id}`;
};

export const same = (a: unknown, b: unknown) => {
  if (a === b) return true;
  try {
    return JSON.stringify(a, opaque) === JSON.stringify(b, opaque);
  } catch {
    return false;
  }
};

interface SourceState {
  /** What it runs under: the type for the default profile, `type#profile` for another (see config/profiles.ts). */
  key: string;
  type: string;
  /** Its profile, or null for the default one. */
  profile: string | null;
  def: SourceDefinition<any, any>;
  /** Its options as written, to restart it when they change. */
  optionsKey: string;
  /** Validated options, Kiosko's `intervalMs` and `timeoutMs` included. */
  options: Record<string, unknown>;
  intervalMs: number;
  timeoutMs: number;
  data: unknown;
  nextAt: number;
  inflight: boolean;
  stop?: () => void;
  abort: AbortController;
  error?: string;
  updatedAt?: number;
  /** The sources it reads (`SourceDefinition.sources`), by type, and the key each runs under (the same profile, where it has it). */
  deps: [type: string, key: string][];
  /** Sources it asks for that its plugin didn't declare in `permissions.sources`: not given. */
  denied: string[];
  /** When it started, for how long its first read waits for its dependencies. */
  startedAt: number;
  /** A dependency changed while it was reading: read again when it settles. */
  wakeAfter?: boolean;
  /** The first dependency change not yet read, for `DEP_MAX_WAIT_MS`. */
  wokenAt?: number | undefined;
  /** When to read again because a dependency changed (besides `nextAt`). */
  wakeAt?: number | undefined;
}

/** How a source key is doing, for the editor (`status().sources`). */
export interface SourceStatus {
  type: string;
  key: string;
  profile: string | null;
  ok: boolean;
  error: string | null;
  /** For the editor to say `error` in the user's language. */
  code?: string;
  params?: Record<string, string>;
  updatedAt: number | null;
  intervalMs?: number;
  /** The source keys it reads (`SourceDefinition.sources`). */
  reads?: string[];
  /** Sources it asks for that its plugin may not read (see `mayReadSource`). */
  denied?: string[];
}

/**
 * The shared sources that run, one per source key: a source's default
 * profile runs under its type (`news/deck`), every other profile under a key
 * of its own (`news/deck#tech`), with its own options, data, interval and
 * errors (see config/profiles.ts).
 */
export class SourceHub {
  private states = new Map<string, SourceState>();
  private readonly registry: Registry;
  private readonly log: LogFn;
  private readonly onChange: (type: string) => void;
  constructor(registry: Registry, log: LogFn, onChange: (type: string) => void) {
    this.registry = registry;
    this.log = log;
    this.onChange = onChange;
  }

  /** Source keys refused because they read each other in a circle, with the circle. */
  private cycles = new Map<string, string[]>();
  /** What was said in the log, so it is said once (denied reads, cycles). */
  private told = new Set<string>();

  /**
   * The sources a source key reads (`SourceDefinition.sources`), as the keys
   * they run under (the same profile where they accept it, else the default
   * one), and those its plugin may not read (see `mayReadSource`).
   */
  private depsOf(cfg: Config, key: string): { deps: [string, string][]; denied: string[] } {
    const { type, profile } = parseSourceKey(key);
    const def = this.registry.source(type);
    if (!def?.sources?.length) return { deps: [], denied: [] };
    const reader = this.registry.plugin(type.split('/')[0]!)?.def;
    const allowed = def.sources.filter((t) => !reader || mayReadSource(reader, t));
    const denied = def.sources.filter((t) => !allowed.includes(t));
    return { deps: sourceKeysOf(cfg, allowed, profile, (x) => this.registry.source(x)).filter(([t]) => !!this.registry.source(t)), denied };
  }

  /**
   * Keeps exactly the source keys in `wanted` running (with current options),
   * and the sources they read (`SourceDefinition.sources`), and theirs: a
   * source nobody needs any more lets go of its dependencies too. Sources
   * that read each other in a circle are not started (see `failed`).
   */
  retain(wanted: Set<string>, cfg: Config): void {
    // Every key reachable from `wanted` through what each reads.
    const graph = new Map<string, { deps: [string, string][]; denied: string[] }>();
    const queue = [...wanted];
    while (queue.length) {
      const key = queue.shift()!;
      if (graph.has(key)) continue;
      const d = this.depsOf(cfg, key);
      graph.set(key, d);
      for (const [, k] of d.deps) if (!graph.has(k)) queue.push(k);
    }
    this.cycles = cyclicNodes([...graph.keys()], (k) => (graph.get(k)?.deps ?? []).map(([, x]) => x));
    for (const [key, cycle] of this.cycles) this.tell(key, `cycle:${cycle.join('>')}`, `not started: it reads sources that read it back (${cycle.join(' → ')})`);
    // What stays: from `wanted`, never through a source on a circle.
    const keep = new Set<string>();
    const walk = [...wanted];
    while (walk.length) {
      const key = walk.shift()!;
      if (keep.has(key) || this.cycles.has(key)) continue;
      keep.add(key);
      for (const [, k] of graph.get(key)?.deps ?? []) walk.push(k);
    }
    for (const [key, st] of this.states) {
      if (!keep.has(key) || this.optionsKey(cfg, key) !== st.optionsKey) {
        st.stop?.();
        st.abort.abort();
        this.states.delete(key);
      }
    }
    for (const key of keep) {
      const { deps, denied } = graph.get(key)!;
      for (const t of denied) this.tell(key, `denied:${t}`, `reads ${t} of another plugin, which its plugin doesn't declare in permissions.sources: not given`);
      const running = this.states.get(key);
      if (running) {
        running.deps = deps;
        running.denied = denied;
        continue;
      }
      const { type, profile } = parseSourceKey(key);
      const def = this.registry.source(type);
      if (!def) continue;
      const field = sourceOptionsField(def);
      const options = field ? (validate(field, sourceOptionsOf(cfg, key)).value as Record<string, unknown>) : {};
      const { intervalMs, timeoutMs } = sourceTimes(def, options);
      const st: SourceState = { key, type, profile, def, optionsKey: this.optionsKey(cfg, key), options, intervalMs, timeoutMs, data: undefined, nextAt: 0, inflight: false, abort: new AbortController(), deps, denied, startedAt: Date.now() };
      this.states.set(key, st);
      if (def.watch) {
        try {
          st.stop = def.watch(this.ctx(cfg, st, st.abort.signal, true), (data) => this.set(st, data));
        } catch (err) {
          st.error = msg(err, cfg);
          this.log(key, `watch failed: ${st.error}`);
        }
      }
    }
  }

  /** Logs `message` for `key` once (until it stops being so). */
  private tell(key: string, what: string, message: string): void {
    const id = `${key}\u0000${what}`;
    if (this.told.has(id)) return;
    this.told.add(id);
    this.log(key, message);
  }

  /** What a source reads now, by type (`ctx.sources`): a copy, or (`live`, for `watch`) read on every access. */
  private depData(st: SourceState, live = false): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [type, key] of st.deps) {
      if (live) Object.defineProperty(out, type, { enumerable: true, get: () => this.data(this.states.get(st.key)?.deps.find(([t]) => t === type)?.[1] ?? key) });
      else out[type] = this.data(key);
    }
    return out;
  }

  /** Reads again soon the sources that read `key`, now that its data changed (see `DEP_DEBOUNCE_MS`). */
  private wake(key: string): void {
    const now = Date.now();
    for (const st of this.states.values()) {
      if (st.key === key || !st.def.read || !st.deps.some(([, k]) => k === key)) continue;
      if (st.inflight) {
        st.wakeAfter = true;
        continue;
      }
      // A later change within the window moves the read on (debounce), up to the cap.
      st.wokenAt ??= now;
      st.wakeAt = Math.min(now + DEP_DEBOUNCE_MS, st.wokenAt + DEP_MAX_WAIT_MS);
    }
  }

  /** A source's first read waits (up to `DEP_FIRST_WAIT_MS`) while a source it reads runs and has brought nothing yet. */
  private waitsForDeps(st: SourceState, now: number): boolean {
    if (st.updatedAt !== undefined || !st.deps.length || now - st.startedAt >= DEP_FIRST_WAIT_MS) return false;
    return st.deps.some(([, k]) => {
      const d = this.states.get(k);
      return !!d && d.data === undefined && d.error === undefined;
    });
  }

  private optionsKey(cfg: Config, key: string): string {
    return JSON.stringify(sourceOptionsOf(cfg, key));
  }

  private ctx(cfg: Config, st: SourceState, signal = st.abort.signal, live = false) {
    const [plugin] = st.type.split('/');
    return {
      ...baseContext(cfg, plugin!, st.profile ? (_scope, m) => this.log(st.key, m) : this.log, Date.now()),
      options: st.options,
      signal,
      intervalMs: st.intervalMs,
      timeoutMs: st.timeoutMs,
      ...(st.profile ? { profile: st.profile } : {}),
      ...(st.def.sources ? { sources: this.depData(st, live) } : {}),
    };
  }

  private set(st: SourceState, data: unknown): void {
    st.updatedAt = Date.now();
    const recovered = st.error !== undefined;
    st.error = undefined;
    if (same(st.data, data)) {
      // Same data, but it isn't failing any more: what is shown may change (see `failed`).
      if (recovered) this.onChange(st.key);
      return;
    }
    st.data = data;
    this.onChange(st.key);
    this.wake(st.key);
  }

  /**
   * Starts the reads that are due. A read gets its own signal, aborted after
   * the source's `timeoutMs`: the read then counts as failed, but the next
   * one waits until it settles, so a source that ignores its signal can't
   * pile up reads.
   */
  tick(cfg: Config, now: number): void {
    for (const st of this.states.values()) {
      const due = now >= st.nextAt || (st.wakeAt !== undefined && now >= st.wakeAt);
      if (!st.def.read || st.inflight || !due || this.waitsForDeps(st, now)) continue;
      st.inflight = true;
      st.wakeAfter = false;
      st.wokenAt = st.wakeAt = undefined;
      const d = deadline(st.abort.signal, st.timeoutMs);
      const fail = (err: unknown) => {
        const was = st.error !== undefined;
        st.error = d.timedOut() ? timedOutMsg(st.timeoutMs) : msg(err, cfg);
        this.log(st.key, `read failed: ${st.error}`);
        st.nextAt = Date.now() + Math.min(RETRY_MS, st.intervalMs);
        // Its widgets pass their turn while it fails (see compositor's `tileState`).
        if (!was) this.onChange(st.key);
      };
      // Report a timeout when it happens, not when (or if) the read gives up.
      d.signal.addEventListener('abort', () => d.timedOut() && fail(null), { once: true });
      let read: Promise<unknown>;
      try {
        read = Promise.resolve(st.def.read(this.ctx(cfg, st, d.signal)));
      } catch (err) {
        read = Promise.reject(err);
      }
      read
        .then((data) => {
          if (d.timedOut()) return;
          this.set(st, data);
          st.nextAt = Date.now() + st.intervalMs;
        })
        .catch((err) => {
          if (st.abort.signal.aborted || d.timedOut()) return;
          fail(err);
        })
        .finally(() => {
          d.done();
          st.inflight = false;
          // A source it reads changed meanwhile: what it just made may be stale already.
          if (st.wakeAfter) {
            st.wakeAfter = false;
            st.wakeAt = Date.now() + DEP_DEBOUNCE_MS;
          }
        });
    }
  }

  /** The latest data of a source key (a bare type: its default profile). */
  data(key: string): unknown {
    return this.states.get(key)?.data;
  }

  /** Whether a source key's last read (or its watch) failed, or it was not started for reading itself in a circle. */
  failed(key: string): boolean {
    return this.cycles.has(key) || this.states.get(key)?.error !== undefined;
  }

  /** The sources running now, with their options. */
  running(): { key: string; type: string; profile: string | null; options: Record<string, unknown> }[] {
    return [...this.states.values()].map((s) => ({ key: s.key, type: s.type, profile: s.profile, options: s.options }));
  }

  /**
   * The data a widget (or interlude) gets in `ctx.sources`, by type: of the
   * profile `profile` where the source has it, else of the default one.
   */
  pick(types: readonly string[] | undefined, cfg?: Pick<Config, 'sourceProfiles'>, profile?: string | null): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!cfg || !profile) {
      for (const t of types ?? []) out[t] = this.data(t);
      return out;
    }
    for (const [t, key] of sourceKeysOf(cfg, types, profile, (x) => this.registry.source(x))) out[t] = this.data(key);
    return out;
  }

  status(): SourceStatus[] {
    return [
      ...[...this.states.values()].map((s): SourceStatus => ({
        type: s.type,
        key: s.key,
        profile: s.profile,
        ok: !s.error,
        error: s.error ?? null,
        updatedAt: s.updatedAt ?? null,
        ...(s.def.read ? { intervalMs: s.intervalMs } : {}),
        ...(s.deps.length ? { reads: s.deps.map(([, k]) => k) } : {}),
        ...(s.denied.length ? { denied: s.denied } : {}),
      })),
      // Not running: they read each other in a circle.
      ...[...this.cycles].map(([key, cycle]): SourceStatus => ({ ...parseSourceKey(key), key, ok: false, error: `reads sources that read it back (${cycle.join(' → ')})`, code: 'sourceCycle', params: { cycle: cycle.join(' → ') }, updatedAt: null })),
    ];
  }

  stop(): void {
    for (const st of this.states.values()) {
      st.stop?.();
      st.abort.abort();
    }
    this.states.clear();
  }

  /** Stops the sources of a plugin whose code changed (reloaded, removed); the next `retain` starts them again with the new code. */
  forget(pluginId: string): void {
    for (const [key, st] of this.states) {
      if (st.type.split('/')[0] !== pluginId) continue;
      st.stop?.();
      st.abort.abort();
      this.states.delete(key);
    }
  }
}

/** The interval a widget asks for after a fetch (`intervalOf`), or its `intervalMs`. */
function ownInterval(st: FetchState, data: unknown): number {
  let ms: number | undefined;
  try {
    ms = st.def.intervalOf!({ options: st.options, data });
  } catch {
    ms = undefined;
  }
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.max(MIN_FETCH_MS, ms) : (st.def.intervalMs ?? DEFAULT_FETCH_MS);
}

interface FetchState {
  /** The widget instances that show it: the same widget with the same options fetches once for all. */
  ids: Set<string>;
  type: string;
  def: WidgetDefinition<any, any>;
  key: string;
  /** The source profile it reads (`WidgetInstance.profile`). */
  profile: string | undefined;
  options: Record<string, unknown>;
  data: unknown;
  nextAt: number;
  inflight: boolean;
  intervalMs: number;
  /** The interval the user set on the instance, if any: it wins over the widget's own. */
  userIntervalMs: number | undefined;
  timeoutMs: number;
  abort: AbortController;
  error?: string;
  updatedAt?: number;
  /** With `fetchSize`: the tile's, once a screen has laid it out (part of the key). */
  size?: FetchSize;
}

/** Shortest interval a widget may ask for with `intervalOf`. */
const MIN_FETCH_MS = 5_000;

/**
 * The `fetch` of widgets. Instances of the same widget with the same options
 * (and interval and profile) share one: what `fetch` gets doesn't depend on
 * the instance, so two screens showing the same news column, or the same
 * system health in three stacks, made the same requests (and ran the same
 * commands) two or three times for the same data.
 */
export class FetchHost {
  /** By fetch key (`[type, options, intervalMs, profile]`). */
  private states = new Map<string, FetchState>();
  /** Instance id → its fetch key. */
  private keyOf = new Map<string, string>();
  /** The tile sizes of the instances that fetch at them (`fetchSize`), as screens last laid them out. */
  private sizes = new Map<string, FetchSize>();
  private readonly hub: SourceHub;
  private readonly log: LogFn;
  private readonly onChange: (instanceId: string) => void;
  constructor(hub: SourceHub, log: LogFn, onChange: (instanceId: string) => void) {
    this.hub = hub;
    this.log = log;
    this.onChange = onChange;
  }

  /**
   * The tile sizes screens laid out, and whether their themes are dark
   * (`fetchSize` widgets). True when one is new or changed: then `retain`
   * again, and that instance fetches anew at its size and in its look
   * (showing what it had meanwhile).
   */
  setSizes(sizes: readonly (FetchSize & { id: string })[]): boolean {
    let changed = false;
    for (const { id, width, height, zoom, dark } of sizes) {
      const was = this.sizes.get(id);
      if (was && was.width === width && was.height === height && was.zoom === zoom && was.dark === dark) continue;
      this.sizes.set(id, { width, height, zoom, dark });
      changed = true;
    }
    return changed;
  }

  retain(instances: { inst: WidgetInstance; def: WidgetDefinition<any, any> }[]): void {
    const keyOf = new Map<string, string>();
    for (const { inst, def } of instances) {
      if (!def.fetch) continue;
      const size = def.fetchSize ? this.sizes.get(inst.id) : undefined;
      const key = JSON.stringify([inst.type, inst.options, inst.intervalMs, inst.profile ?? null, ...(size ? [size.width, size.height, size.zoom, size.dark] : [])]);
      keyOf.set(inst.id, key);
      const st = this.states.get(key);
      if (st) {
        st.ids.add(inst.id);
        continue;
      }
      // Its options changed: what it showed stays until the new fetch comes, if it is the same widget.
      const old = this.states.get(this.keyOf.get(inst.id) ?? '');
      const options = def.options ? (validate(def.options, inst.options).value as Record<string, unknown>) : {};
      this.states.set(key, { ids: new Set([inst.id]), type: inst.type, def, key, profile: inst.profile, options, data: old?.type === inst.type ? old.data : undefined, nextAt: 0, inflight: false, intervalMs: inst.intervalMs ?? def.intervalMs ?? DEFAULT_FETCH_MS, userIntervalMs: inst.intervalMs, timeoutMs: def.timeoutMs ?? DEFAULT_TIMEOUT_MS, abort: new AbortController(), ...(size ? { size } : {}) });
    }
    this.keyOf = keyOf;
    for (const id of this.sizes.keys()) if (!keyOf.has(id)) this.sizes.delete(id);
    for (const [key, st] of this.states) {
      for (const id of st.ids) if (keyOf.get(id) !== key) st.ids.delete(id);
      if (!st.ids.size) {
        st.abort.abort();
        this.states.delete(key);
      }
    }
  }

  tick(cfg: Config, now: number): void {
    for (const st of this.states.values()) {
      if (st.inflight || now < st.nextAt) continue;
      st.inflight = true;
      const [plugin] = st.type.split('/');
      const d = deadline(st.abort.signal, st.timeoutMs);
      const ctx = { ...baseContext(cfg, plugin!, (_s, m) => this.log(st.type, m), now), options: st.options, canvas: CANVAS, signal: d.signal, timeoutMs: st.timeoutMs, sources: this.hub.pick(st.def.sources, cfg, st.profile), ...(st.size ? { size: { ...st.size } } : {}) };
      let run: Promise<unknown>;
      try {
        run = Promise.resolve(st.def.fetch!(ctx));
      } catch (err) {
        run = Promise.reject(err);
      }
      run
        .then((data: unknown) => {
          st.updatedAt = Date.now();
          const recovered = st.error !== undefined;
          st.error = undefined;
          if (st.userIntervalMs === undefined && st.def.intervalOf) st.intervalMs = ownInterval(st, data);
          st.nextAt = Date.now() + st.intervalMs;
          if (!same(data, st.data)) {
            st.data = data;
            for (const id of st.ids) this.onChange(id);
          } else if (recovered) for (const id of st.ids) this.onChange(id);
        })
        .catch((err: unknown) => {
          if (st.abort.signal.aborted) return;
          const was = st.error !== undefined;
          st.error = d.timedOut() ? timedOutMsg(st.timeoutMs) : msg(err, cfg);
          this.log(st.type, `fetch failed: ${st.error}`);
          st.nextAt = Date.now() + Math.min(RETRY_MS, st.intervalMs);
          // Its instances pass their turn while it fails (see compositor's `tileState`).
          if (!was) for (const id of st.ids) this.onChange(id);
        })
        .finally(() => {
          d.done();
          st.inflight = false;
        });
    }
  }

  private of(id: string): FetchState | undefined {
    const key = this.keyOf.get(id);
    return key === undefined ? undefined : this.states.get(key);
  }

  data(id: string): unknown {
    return this.of(id)?.data;
  }

  /** Whether the instance's last fetch failed. */
  failed(id: string): boolean {
    return this.of(id)?.error !== undefined;
  }

  /** Ask for fresh data on the next tick (the editor's "refresh" button). */
  refresh(id: string): void {
    const st = this.of(id);
    if (st) st.nextAt = 0;
  }

  /** One line per widget instance (those sharing a fetch say the same). */
  status() {
    return [...this.keyOf].flatMap(([id, key]) => {
      const s = this.states.get(key);
      return s ? [{ id, type: s.type, ok: !s.error, error: s.error ?? null, updatedAt: s.updatedAt ?? null }] : [];
    });
  }

  stop(): void {
    for (const st of this.states.values()) st.abort.abort();
    this.states.clear();
    this.keyOf.clear();
  }

  /** Drops the fetches of a plugin whose code changed; the next `retain` starts them again. Their last data is lost. */
  forget(pluginId: string): void {
    for (const [key, st] of this.states) {
      if (st.type.split('/')[0] !== pluginId) continue;
      st.abort.abort();
      this.states.delete(key);
      for (const id of st.ids) this.keyOf.delete(id);
    }
  }
}

/** The error to show, in the user's language when the plugin threw a PluginError. */
function msg(err: unknown, cfg: Config): string {
  return errorMessage(err, resolveLocale(cfg));
}
