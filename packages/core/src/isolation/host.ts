/**
 * An isolated plugin seen from Kiosko: its process (child.ts), started with
 * Node's permission model (support.ts), and the requests to it.
 *
 * - It is started again when it stops on its own (a crash, the memory cap),
 *   after 1 s, then 2, 4… up to a minute between tries; a minute running
 *   well starts the count again. Its watches are set up again.
 * - It sleeps when nothing uses it (`IDLE_SLEEP_MS`): no request waiting,
 *   no watch, none for that long. Its process is stopped and its
 *   description kept; the next request (a fetch, a hook's question, a job,
 *   a screen's thread) starts it again and waits for it. Not a crash: no
 *   wait, no count.
 * - Its memory is capped: V8's heap by `--max-old-space-size`, and the whole
 *   process by its resident size, checked every 2 s (it is stopped, and
 *   started again, when it goes over).
 * - `close` stops it (the plugin unloaded, Kiosko stopping). It also ends on
 *   its own when Kiosko does, however Kiosko ends: its IPC channel closes.
 * - It gets only the environment variables of the system (HOME, PATH,
 *   LANG…) and those its permissions name (`env`), not the user's tokens.
 */
import { execFile, fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { makeDirSync } from '../pseudo-fs.ts';
import { readFile } from 'node:fs/promises';
import type { MessagePort } from 'node:worker_threads';
import type { Permissions } from '@kiosko/sdk';
import { permissionArgs, type IsolationDirs, type IsolationGrant, type IsolationSupport } from './support.ts';
import type { Caller, Calls, ContextConfig, FromProcess, Op, PluginDescriptor, ToProcess } from './protocol.ts';

/**
 * How long an isolated plugin's process may go unused (no request waiting,
 * no watch set up, no request) before it is stopped, asleep, until the next
 * request: a plugin nothing on the panels uses, whose job runs once an hour,
 * holds no memory meanwhile. A widget on a panel asks its process every few
 * seconds (stub.ts `ANSWER_TTL_MS`), so it stays up; starting one costs
 * about 0.6 s.
 */
export const IDLE_SLEEP_MS = 2 * 60_000;

/** The default entry of a plugin's process: core's own (compiled or not). */
export function defaultProcessEntry(): URL {
  return ['./process-main.js', './process-main.ts'].map((f) => new URL(f, import.meta.url)).find((u) => existsSync(u)) ?? new URL('./process-main.ts', import.meta.url);
}

/** The memory cap of a plugin that declares none, in MB: what the process holds idle (Node, the canvas, the SDK: 140 to 200 MB) and some room. */
export const DEFAULT_MEMORY_MB = 256;

export interface HostOptions {
  id: string;
  /** The plugin's folder and its entry file. */
  folder: string;
  entry: string;
  /** What it declares before its code runs (its kiosko-manifest.json); its definition's, once it has run, win. */
  permissions?: Permissions;
  dirs: Omit<IsolationDirs, 'plugin'>;
  support: IsolationSupport;
  cfg: ContextConfig;
  /** The process' entry (see `defaultProcessEntry`). */
  processEntry?: URL;
  /** The cap of its memory, in MB (V8's heap gets three quarters). Default 256; `createIsolator` sets it from what the plugin declares (`isolationMemoryMb`). */
  memoryMb?: number;
  /** The environment to pick its variables from. Default: Kiosko's. */
  env?: NodeJS.ProcessEnv;
  /** Its home folder, for `~` in what it declares. Default: the user's. */
  home?: string;
  log?: (message: string) => void;
  /** Called when its process is started again (crash, memory): what a stand-in caches is stale. */
  onRestart?: () => void;
  /** First wait before starting it again, in ms (tests shorten it). Default 1000. */
  backoffMs?: number;
  /** How long unused before its process sleeps, in ms (tests shorten it); 0: never. Default `IDLE_SLEEP_MS`. */
  idleMs?: number;
}

/** `asleep`: nothing used it for a while (`IDLE_SLEEP_MS`); its process is stopped until the next request starts it again. */
export type IsolationState = 'starting' | 'running' | 'asleep' | 'restarting' | 'failed' | 'closed';

export interface IsolationStatus {
  state: IsolationState;
  pid: number | null;
  /** Resident memory and V8 heap, in bytes, as it last said. */
  rss: number;
  heap: number;
  restarts: number;
  lastError: string | null;
  grant: IsolationGrant | null;
  /** When its current process started (epoch ms). */
  since: number | null;
  /** Its memory cap, in MB. */
  capMb: number;
}

/** System variables every process may see: where home is, the search path, the language, the temp folder. */
const SYSTEM_ENV = /^(MALLOC_[A-Z_]+|GLIBC_TUNABLES|KIOSKO_MALLOC|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|PATH|Path|PATHEXT|ComSpec|COMSPEC|SystemRoot|SYSTEMROOT|windir|WINDIR|SystemDrive|ProgramFiles|ProgramFiles\(x86\)|ProgramData|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|USER|USERNAME|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|XDG_[A-Z_]+|NODE_ENV|NO_COLOR|FORCE_COLOR|KIOSKO_HOME|KIOSKO_QUIET|KIOSKO_SANDBOX[A-Z_]*)$/;

/** The variables its process gets: the system's and the ones it declares. */
export function environmentFor(perms: Permissions | undefined, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const named = new Set(perms?.env ?? []);
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && (SYSTEM_ENV.test(k) || named.has(k))) out[k] = v;
  return out;
}

/** Node flags of Kiosko's own that its children need too (how to load TypeScript sources in development). */
function inheritedFlags(): string[] {
  return process.execArgv.filter((a) => /^--(conditions|experimental-strip-types|experimental-transform-types|no-experimental-strip-types|experimental-default-type)(=|$)/.test(a) || a === '-C');
}

/**
 * A process' resident memory in bytes, read from outside it, or null where it can't be (Windows, where
 * isolation isn't offered yet). A plugin stuck in a loop that allocates can't say how much it holds: its
 * own reports come from its event loop, which the loop blocks, so Kiosko measures it itself.
 */
export async function residentBytes(pid: number, platform: NodeJS.Platform = process.platform): Promise<number | null> {
  if (platform === 'linux') {
    try {
      const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(await readFile(`/proc/${pid}/status`, 'utf8'));
      return m ? Number(m[1]) * 1024 : null;
    } catch {
      return null;
    }
  }
  if (platform === 'darwin' || platform === 'freebsd' || platform === 'openbsd') {
    return new Promise((resolve) => {
      execFile('ps', ['-o', 'rss=', '-p', String(pid)], { timeout: 2000 }, (err, out) => {
        const kb = Number(String(out).trim());
        resolve(err || !Number.isFinite(kb) || kb <= 0 ? null : kb * 1024);
      });
    });
  }
  return null;
}

/** How often Kiosko measures an isolated plugin's memory from outside (a file read on Linux, `ps` elsewhere). */
export const MEMORY_WATCH_MS = process.platform === 'linux' ? 250 : 1000;

/** Every process started here, to stop them all when Kiosko exits. */
const running = new Set<ChildProcess>();
let exitHooked = false;
function track(c: ChildProcess): void {
  running.add(c);
  c.once('exit', () => running.delete(c));
  if (exitHooked) return;
  exitHooked = true;
  process.once('exit', () => {
    for (const p of running) p.kill('SIGKILL');
  });
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout | null;
}

export class IsolatedPlugin implements Caller {
  readonly id: string;
  private o: HostOptions;
  private child: ChildProcess | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 0;
  private emits = new Map<number, (ref: number, value: unknown) => void>();
  /** Watches to set up again when the process is started again. */
  private watches = new Map<number, Calls['watch']['args']>();
  private st: IsolationStatus = { state: 'starting', pid: null, rss: 0, heap: 0, restarts: 0, lastError: null, grant: null, since: null, capMb: DEFAULT_MEMORY_MB };
  private failures = 0;
  private timer: NodeJS.Timeout | null = null;
  private ready: Promise<PluginDescriptor> | null = null;
  private permissions: Permissions | undefined;
  descriptor: PluginDescriptor | null = null;
  private ports = new Set<MessagePort>();
  /** How long unused before it sleeps (0: never), when it was last used, and the timer that looks. */
  private readonly idleMs: number;
  private lastUse = 0;
  private idleTimer: NodeJS.Timeout | null = null;
  /** Woken from its sleep, not ready yet: requests wait for it (instead of being refused, as while it starts again). */
  private waking = false;
  private wakers: { resolve: () => void; reject: (e: Error) => void }[] = [];

  constructor(o: HostOptions) {
    this.o = o;
    this.id = o.id;
    this.permissions = o.permissions;
    this.st.capMb = o.memoryMb ?? DEFAULT_MEMORY_MB;
    this.idleMs = Math.max(0, o.idleMs ?? IDLE_SLEEP_MS);
  }

  /**
   * A new memory cap (its definition declares more than its manifest said):
   * the resident size is checked against it from now on; V8's heap gets its
   * share the next time its process starts.
   */
  setMemoryMb(mb: number): void {
    this.st.capMb = mb;
  }

  status(): IsolationStatus {
    return { ...this.st, ...(this.st.grant ? { grant: { ...this.st.grant } } : {}) };
  }

  private log(m: string): void {
    this.o.log?.(m);
  }

  /** Starts it (once) and waits for its description. Rejects when its code doesn't load. */
  start(): Promise<PluginDescriptor> {
    this.ready ??= this.spawn().then(async (d) => {
      // It declares more than its manifest said: start it again with that.
      const declared = d.meta.permissions ?? {};
      if (JSON.stringify(declared) !== JSON.stringify(this.permissions ?? {})) {
        this.permissions = declared;
        this.kill();
        return this.spawn();
      }
      return d;
    });
    return this.ready;
  }

  private spawn(): Promise<PluginDescriptor> {
    // Its folders exist before it starts: what is granted is a folder, and all that is in it.
    for (const d of [this.o.dirs.data, this.o.dirs.cache]) {
      if (!d) continue;
      try {
        makeDirSync(d);
      } catch {
        /* read-only: it will say */
      }
    }
    const { args, grant } = permissionArgs(this.permissions, { plugin: this.o.folder, ...this.o.dirs }, this.o.support, this.o.home ? { home: this.o.home } : {});
    const heapMb = Math.max(32, Math.round(this.st.capMb * 0.75));
    const entry = this.o.processEntry ?? defaultProcessEntry();
    const execArgv = [...inheritedFlags(), ...args, `--max-old-space-size=${heapMb}`, '--disable-warning=SecurityWarning', '--disable-warning=ExperimentalWarning'];
    const child = fork(entry, [], { execArgv, serialization: 'advanced', stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: environmentFor(this.permissions, this.o.env ?? process.env) });
    track(child);
    this.child = child;
    this.st = { ...this.st, state: 'starting', pid: child.pid ?? null, grant, since: Date.now(), rss: 0, heap: 0 };
    const lines = (d: Buffer) => {
      for (const l of d.toString('utf8').split('\n')) if (l.trim()) this.log(l.trimEnd());
    };
    child.stdout?.on('data', lines);
    child.stderr?.on('data', lines);
    // Over its cap, whoever measured it (it, in its reports; Kiosko, from outside): stopped, and started again.
    const overCap = (rss: number) => {
      if (rss <= this.st.capMb * 1048576 || child !== this.child || child.exitCode !== null || child.signalCode !== null) return;
      this.st.lastError = `it used ${Math.round(rss / 1048576)} MB, over its cap of ${this.st.capMb} MB`;
      this.log(`stopped: ${this.st.lastError}`);
      child.kill('SIGKILL');
    };
    let measuring = false;
    const watch = setInterval(() => {
      if (measuring || !child.pid) return;
      measuring = true;
      void residentBytes(child.pid).then((rss) => {
        measuring = false;
        if (rss !== null) overCap(rss);
      });
    }, MEMORY_WATCH_MS);
    watch.unref?.();
    child.once('exit', () => clearInterval(watch));
    return new Promise<PluginDescriptor>((resolve, reject) => {
      let settled = false;
      child.on('message', (m: FromProcess) => {
        if (child !== this.child) return;
        switch (m.t) {
          case 'ready':
            this.descriptor = m.descriptor;
            this.st.state = 'running';
            this.lastUse = Date.now();
            this.armIdle();
            this.woken();
            if (!settled) {
              settled = true;
              resolve(m.descriptor);
            }
            // Its watches: those of the process before, and those asked for while it started.
            // (When this process is replaced at once, as `start` does, the next one sets them up: no need to say.)
            for (const w of this.watches.values()) void this.call('watch', w).catch((err: Error) => child === this.child && this.log(`watch ${w.type}: ${err.message}`));
            return;
          case 'failed':
            this.st.lastError = m.error;
            if (!settled) {
              settled = true;
              reject(new Error(m.error));
            }
            return;
          case 'reply': {
            const p = this.pending.get(m.id);
            if (!p) return;
            this.pending.delete(m.id);
            this.lastUse = Date.now();
            if (p.timer) clearTimeout(p.timer);
            if (m.ok) p.resolve(m.value);
            else p.reject(Object.assign(new Error(m.error), m.code ? { code: m.code } : {}));
            return;
          }
          case 'emit':
            this.emits.get(m.watch)?.(m.ref, m.value);
            return;
          case 'log':
            this.log(m.message);
            return;
          case 'mem': {
            this.st.rss = m.rss;
            this.st.heap = m.heap;
            overCap(m.rss);
            return;
          }
        }
      });
      child.on('exit', (code, signal) => {
        if (child !== this.child) return;
        this.child = null;
        const why = this.st.lastError && this.st.state !== 'running' ? this.st.lastError : `its process stopped (${signal ?? `exit code ${code}`})`;
        for (const [, p] of this.pending) {
          if (p.timer) clearTimeout(p.timer);
          p.reject(new Error(why));
        }
        this.pending.clear();
        if (!settled) {
          settled = true;
          reject(new Error(this.st.lastError ?? why));
        }
        if (this.st.state === 'closed') return;
        this.st.lastError = this.st.lastError ?? why;
        this.log(why);
        // Woken, and it stopped before it was ready: those waiting are told; it is started again as after a crash.
        this.woken(new Error(this.st.lastError));
        this.restartLater();
      });
      child.on('error', (err) => this.log(`its process: ${err.message}`));
      const init: ToProcess = { t: 'init', init: { id: this.id, entry: this.o.entry, dataDir: this.o.dirs.data, cacheDir: this.o.dirs.cache ?? this.o.dirs.data, cfg: this.o.cfg, native: grant.native, refBase: Date.now() * 1000 } };
      child.send(init);
    });
  }

  private restartLater(): void {
    const ranMs = this.st.since ? Date.now() - this.st.since : 0;
    if (ranMs > 60_000) this.failures = 0;
    const wait = Math.min(60_000, (this.o.backoffMs ?? 1000) * 2 ** this.failures);
    this.failures++;
    this.st.state = 'restarting';
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.st.state === 'closed') return;
      this.st.restarts++;
      this.st.lastError = null;
      this.spawn().then(
        () => this.o.onRestart?.(),
        (err: Error) => {
          this.st.lastError = err.message;
          // Its code doesn't load any more: it stays down, the reason on the Plugins page.
          if (this.st.state !== 'closed' && !this.child) this.st.state = 'failed';
        },
      );
    }, wait);
    this.timer.unref?.();
  }

  call<K extends Op>(op: K, args: Calls[K]['args'], o: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Calls[K]['result']> {
    // A new language or place, a watch let go: not a use (they keep nothing going).
    if (op !== 'config' && op !== 'unwatch') this.lastUse = Date.now();
    const child = this.child;
    const down = !child || !child.connected || this.st.state !== 'running';
    // Watches are kept here whatever the state of its process, so that each process, once ready, sets them all
    // up (see 'ready'). One asked for while it starts (as at boot) or is started again is set up then, not lost.
    const gone = this.st.state === 'closed' || this.st.state === 'failed';
    if (op === 'watch' && !gone) this.watches.set((args as Calls['watch']['args']).watch, args as Calls['watch']['args']);
    if (op === 'unwatch') this.watches.delete((args as Calls['unwatch']['args']).watch);
    if (op === 'watchSources') {
      // What a watch reads of other sources now: what it is set up again with, too.
      const a = args as Calls['watchSources']['args'];
      const w = this.watches.get(a.watch);
      if (w) this.watches.set(a.watch, { ...w, sources: a.sources });
    }
    if (this.st.state === 'asleep' || this.waking) {
      // Kept for when it is up: a watch is set up then (see 'ready'), its process starts with the config it has now (`setConfig`).
      if (op === 'watch' || op === 'unwatch' || op === 'watchSources' || op === 'config') {
        if (op === 'watch') void this.wake().catch(() => undefined);
        return Promise.resolve(true as Calls[K]['result']);
      }
      return this.afterWake(o, (left) => this.call(op, args, { ...o, timeoutMs: left }));
    }
    if (down) {
      // A watch kept for when it is ready, or one stopped with the process it was in: nothing more to do.
      if (!gone && (op === 'watch' || op === 'unwatch')) return Promise.resolve(true as Calls[K]['result']);
      return Promise.reject(new Error(`${this.id} is ${this.st.state === 'restarting' ? 'being started again' : this.st.state}${this.st.lastError ? ` (${this.st.lastError})` : ''}`));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timeoutMs = o.timeoutMs ?? 30_000;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.id}: no answer to ${op} in ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      if (o.signal) {
        if (o.signal.aborted) {
          clearTimeout(timer);
          this.pending.delete(id);
          return reject(o.signal.reason instanceof Error ? o.signal.reason : new Error('aborted'));
        }
        o.signal.addEventListener('abort', () => {
          if (this.child === child && child.connected) child.send({ t: 'abort', id } satisfies ToProcess);
        }, { once: true });
      }
      child.send({ t: 'call', id, op, args } satisfies ToProcess);
    });
  }

  /** Looks, `delay` from now, whether its process can sleep (see `checkIdle`). */
  private armIdle(delay = this.idleMs): void {
    if (!this.idleMs || this.idleTimer || this.st.state === 'closed') return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.checkIdle();
    }, Math.max(0, delay));
    this.idleTimer.unref?.();
  }

  /** Asleep when nothing uses it: no request waiting for an answer, no watch set up, none for `idleMs`. */
  private checkIdle(): void {
    // Starting, started again, asleep, closed: 'ready' looks again.
    if (this.st.state !== 'running' || !this.child) return;
    if (this.pending.size || this.watches.size) return this.armIdle();
    const left = this.lastUse + this.idleMs - Date.now();
    if (left > 0) return this.armIdle(left);
    this.sleep();
  }

  /** Stops its process, keeping its description and its watches' list (none): the next request wakes it. */
  private sleep(): void {
    const c = this.child;
    if (!c) return;
    // Gone from here first: its exit is not a crash (see 'exit').
    this.child = null;
    this.st = { ...this.st, state: 'asleep', pid: null, rss: 0, heap: 0, since: null };
    this.log(`asleep: unused for ${Math.round(this.idleMs / 1000)} s; started again when something needs it`);
    stopProcess(c);
  }

  /** Starts its process again after it slept; resolves once it is ready (or rejects when it can't start). */
  private wake(): Promise<void> {
    const ready = new Promise<void>((resolve, reject) => this.wakers.push({ resolve, reject }));
    if (this.st.state === 'asleep') {
      this.waking = true;
      this.log('woken: something needs it');
      // Its failure to start is said where its process ends ('exit'): those waiting are told there.
      this.spawn().catch(() => undefined);
    }
    return ready;
  }

  /** Those waiting for it to wake: it is ready, or it couldn't start (`err`). */
  private woken(err?: Error): void {
    this.waking = false;
    for (const w of this.wakers.splice(0)) {
      if (err) w.reject(err);
      else w.resolve();
    }
  }

  /** `then` once it is awake, within the request's own time and abort; `left`: the time still left for it. */
  private afterWake<T>(o: { signal?: AbortSignal; timeoutMs?: number }, then: (left: number) => Promise<T>): Promise<T> {
    const timeoutMs = o.timeoutMs ?? 30_000;
    const t0 = Date.now();
    return new Promise<T>((resolve, reject) => {
      const reason = () => (o.signal?.reason instanceof Error ? o.signal.reason : new Error('aborted'));
      if (o.signal?.aborted) return reject(reason());
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const onAbort = () => finish(() => reject(reason()));
      const timer = setTimeout(() => finish(() => reject(new Error(`${this.id}: not started again in ${Math.round(timeoutMs / 1000)} s`))), timeoutMs);
      timer.unref?.();
      o.signal?.addEventListener('abort', onAbort, { once: true });
      this.wake().then(
        () => finish(() => then(Math.max(1000, timeoutMs - (Date.now() - t0))).then(resolve, reject)),
        (err: Error) => finish(() => reject(err)),
      );
    });
  }

  onEmit(watch: number, fn: (ref: number, value: unknown) => void): () => void {
    this.emits.set(watch, fn);
    return () => this.emits.delete(watch);
  }

  /** Answers a screen's thread's stand-in over `port` (see stub.ts `portCaller`). */
  connect(port: MessagePort): void {
    this.ports.add(port);
    const aborts = new Map<number, AbortController>();
    port.on('message', (m: { id: number; op?: Op; args?: unknown; abort?: boolean; timeoutMs?: number }) => {
      if (m.abort) {
        aborts.get(m.id)?.abort();
        return;
      }
      const ac = new AbortController();
      aborts.set(m.id, ac);
      this.call(m.op!, m.args as never, { signal: ac.signal, ...(m.timeoutMs ? { timeoutMs: m.timeoutMs } : {}) }).then(
        (value) => port.postMessage({ id: m.id, ok: true, value }),
        (err: Error & { code?: string }) => port.postMessage({ id: m.id, ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) }),
      ).finally(() => aborts.delete(m.id));
    });
    port.on('close', () => this.ports.delete(port));
  }

  /** Tells its process of a new language, place or working week. */
  setConfig(cfg: ContextConfig): void {
    this.o = { ...this.o, cfg };
    if (this.st.state === 'running') void this.call('config', { cfg }).catch(() => undefined);
  }

  private kill(): void {
    const c = this.child;
    this.child = null;
    for (const [, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error(`${this.id} is being started again`));
    }
    this.pending.clear();
    if (c && c.exitCode === null) c.kill('SIGKILL');
  }

  /** Starts its process again now, with what it is let do now (not a failure: no wait). */
  private respawn(): void {
    if (this.st.state === 'closed' || this.st.state === 'failed') return;
    this.kill();
    this.spawn().then(
      () => this.o.onRestart?.(),
      (err: Error) => {
        this.st.lastError = err.message;
      },
    );
  }

  /** The paths its options hold (`files: ["user"]`): it is started again when they change. */
  setUserPaths(list: string[]): void {
    const now = this.o.dirs.userPaths ?? [];
    if (JSON.stringify(now) === JSON.stringify(list)) return;
    this.o = { ...this.o, dirs: { ...this.o.dirs, userPaths: list } };
    if (this.child) this.respawn();
  }

  private closers: (() => void)[] = [];
  /** Called once it is closed. */
  onClose(fn: () => void): void {
    this.closers.push(fn);
  }

  /** Stops its process for good. */
  close(): void {
    if (this.st.state === 'closed') return;
    this.st.state = 'closed';
    for (const fn of this.closers.splice(0)) fn();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.woken(new Error(`${this.id} was unloaded`));
    for (const [, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error(`${this.id} was unloaded`));
    }
    this.pending.clear();
    for (const port of this.ports) port.close();
    this.ports.clear();
    const c = this.child;
    this.child = null;
    if (c) stopProcess(c);
  }
}

/** Stops a plugin's process: asked first (its IPC channel closed, it ends with it), killed if it doesn't go. */
function stopProcess(c: ChildProcess): void {
  if (c.exitCode !== null || c.signalCode !== null) return;
  if (c.connected) c.disconnect();
  const t = setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 1000);
  t.unref?.();
  c.once('exit', () => clearTimeout(t));
}
