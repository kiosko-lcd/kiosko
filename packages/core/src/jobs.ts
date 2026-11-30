/**
 * The plugins' background jobs (`PluginDefinition.jobs`): work done on a
 * schedule even if no widget shows it (sync a calendar to disk, prune a
 * cache). They are the opposite of "nothing runs while nobody looks", so:
 *
 *   - **opt-in**: every job is off until the user turns it on in Settings →
 *     Plugins (`plugins.jobs["plugin/job"]: true`); a plugin can't turn its
 *     own on, and a disabled plugin's jobs don't run;
 *   - **visible**: the editor shows each one's last run, result and next run;
 *   - **cheap**: never more often than once a minute, one run at a time, a
 *     timeout with an AbortSignal, and later and later retries on failure.
 *
 * They run here, on the main thread's event loop (between frames), never
 * in a screen's thread, and not in demo mode.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { errorMessage, type JobDefinition, type Localized } from '@kiosko/sdk';
import type { Config } from './config/model.ts';
import { deadline } from './data.ts';
import { baseContext, resolveLocale, type LogFn } from './env.ts';
import { logStamp } from './log-time.ts';
import type { Registry } from './registry.ts';

/** The shortest `everyMs`: a job asking for less runs once a minute. */
export const MIN_JOB_EVERY_MS = 60_000;
/** Default `timeoutMs` of a run. */
export const JOB_TIMEOUT_MS = 2 * 60_000;
/** A job turned on (or Kiosko started) waits this long for its first run, unless it ran recently: the boot stays light. */
export const JOB_FIRST_DELAY_MS = 30_000;
/** Retries after failures: 1 min, 2, 4… up to 6 h. */
export const JOB_BACKOFF_MS = 60_000;
export const JOB_BACKOFF_MAX_MS = 6 * 3_600_000;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The valid `HH:MM` times of `at`, as minutes of the day, sorted. */
export function dailyTimes(at: readonly string[] | undefined): number[] {
  const out = new Set<number>();
  for (const s of at ?? []) {
    const m = TIME.exec(typeof s === 'string' ? s : '');
    if (m) out.add(Number(m[1]) * 60 + Number(m[2]));
  }
  return [...out].sort((a, b) => a - b);
}

/** The first of `times` (minutes of the day, local time) after `after`, or null without any. */
export function nextDaily(times: readonly number[], after: number): number | null {
  if (!times.length) return null;
  const day = new Date(after);
  for (let d = 0; d < 3; d++) {
    for (const t of times) {
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + d, Math.floor(t / 60), t % 60, 0, 0).getTime();
      if (at > after) return at;
    }
  }
  return null;
}

/** Why a job can't be scheduled (no `everyMs` nor valid `at`, or no `run`), or null. */
export function jobProblem(def: JobDefinition): string | null {
  if (typeof def.run !== 'function') return 'it has no run()';
  const every = typeof def.everyMs === 'number' && def.everyMs > 0;
  const bad = (def.at ?? []).filter((s) => !TIME.test(String(s)));
  if (bad.length) return `at: ${bad.map((s) => JSON.stringify(s)).join(', ')} is not a time HH:MM`;
  if (!every && !dailyTimes(def.at).length) return 'it says neither everyMs nor at, so it would never run';
  return null;
}

/** The job's own period, clamped to `MIN_JOB_EVERY_MS`, or null with only `at`. */
const everyOf = (def: JobDefinition): number | null => (typeof def.everyMs === 'number' && def.everyMs > 0 ? Math.max(MIN_JOB_EVERY_MS, def.everyMs) : null);

/** When it runs next after a run that ended well at `now`. */
function scheduledAfter(def: JobDefinition, now: number): number {
  const every = everyOf(def);
  const daily = nextDaily(dailyTimes(def.at), now);
  return Math.min(every !== null ? now + every : Number.POSITIVE_INFINITY, daily ?? Number.POSITIVE_INFINITY);
}

/** The wait after `failures` failures in a row (1 min, 2, 4… up to 6 h). */
export function backoffMs(failures: number): number {
  return Math.min(JOB_BACKOFF_MAX_MS, JOB_BACKOFF_MS * 2 ** Math.max(0, failures - 1));
}

/**
 * When it runs next after a failure at `now`: never sooner than its period
 * (a job every hour still waits its hour), later and later while it keeps
 * failing; one only at times of day is tried again before its next time
 * when the wait is shorter.
 */
function retryAfter(def: JobDefinition, now: number, failures: number): number {
  const wait = backoffMs(failures);
  const normal = scheduledAfter(def, now);
  return everyOf(def) !== null ? Math.max(normal, now + wait) : Math.min(normal, now + wait);
}

/** What a run returned, kept as a short text by language (or nothing, when it isn't one). */
function summaryOf(out: unknown): Localized | undefined {
  const cut = (x: string) => x.slice(0, 200);
  if (typeof out === 'string') return out ? cut(out) : undefined;
  if (!out || typeof out !== 'object' || typeof (out as { en?: unknown }).en !== 'string') return undefined;
  const entries = Object.entries(out as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string').slice(0, 12);
  return Object.fromEntries(entries.map(([k, v]) => [k, cut(v)])) as Localized;
}

/** How the last run went, as kept across restarts. */
export interface JobRun {
  /** When it started and how long it took. */
  at: number;
  ms: number;
  ok: boolean;
  error?: string;
  /** It ran out of `timeoutMs`. */
  timedOut?: boolean;
  /** The line its `run` returned about what it did, in every language it came in (the editor picks its own). */
  summary?: Localized;
}

/** A job as the editor sees it (`status().jobs`). */
export interface JobStatus {
  /** `plugin/job`. */
  type: string;
  plugin: string;
  /** The user turned it on (and its plugin is on). */
  enabled: boolean;
  running: boolean;
  /** When it runs next (epoch ms); null while off. */
  nextAt: number | null;
  lastRun: JobRun | null;
  lastSuccessAt: number | null;
  /** Failures in a row (it is being retried later and later). */
  failures: number;
  /** Why it can't run at all (a schedule that never comes). */
  problem: string | null;
}

interface JobState {
  type: string;
  plugin: string;
  def: JobDefinition;
  nextAt: number;
  inflight: boolean;
  failures: number;
  abort: AbortController;
}

interface Memory {
  lastRun?: JobRun;
  lastSuccessAt?: number;
}

/** The jobs that are on, scheduled and run (see the top of this file). */
export class JobHost {
  private states = new Map<string, JobState>();
  /** By type: how each job last went, also for those off now (kept in `stateFile`). */
  private memory: Record<string, Memory> = {};
  private readonly registry: Registry;
  private readonly log: LogFn;
  private readonly stateFile: string | null;
  constructor(registry: Registry, log: LogFn, o: { stateFile?: string | null } = {}) {
    this.registry = registry;
    this.log = log;
    this.stateFile = o.stateFile ?? null;
    if (this.stateFile && existsSync(this.stateFile)) {
      try {
        const raw = JSON.parse(readFileSync(this.stateFile, 'utf8')) as unknown;
        if (raw && typeof raw === 'object') this.memory = raw as Record<string, Memory>;
      } catch {
        /* unreadable: start afresh */
      }
    }
  }

  /** Every job of the enabled plugins, with whether the user turned it on. */
  private declared(cfg: Config): { type: string; plugin: string; def: JobDefinition; on: boolean }[] {
    return this.registry
      .list()
      .filter((p) => p.enabled)
      .flatMap((p) => (p.def.jobs ?? []).map((def) => ({ type: `${p.def.id}/${def.id}`, plugin: p.def.id, def, on: cfg.plugins.jobs?.[`${p.def.id}/${def.id}`] === true })));
  }

  /** Starts the jobs turned on and stops the rest (a run going on is aborted). */
  retain(cfg: Config, now = Date.now()): void {
    const want = new Map(this.declared(cfg).filter((j) => j.on && !jobProblem(j.def)).map((j) => [j.type, j]));
    for (const [type, st] of this.states) {
      if (want.get(type)?.def === st.def) continue;
      st.abort.abort();
      this.states.delete(type);
    }
    for (const [type, j] of want) {
      if (this.states.has(type)) continue;
      this.states.set(type, { type, plugin: j.plugin, def: j.def, nextAt: this.firstRun(j.def, type, now), inflight: false, failures: 0, abort: new AbortController() });
    }
  }

  /** Its first run: when it is due by its last one, but never right at boot. */
  private firstRun(def: JobDefinition, type: string, now: number): number {
    const soonest = now + JOB_FIRST_DELAY_MS;
    const last = this.memory[type]?.lastRun?.at;
    const due = last !== undefined ? scheduledAfter(def, last) : everyOf(def) !== null ? soonest : scheduledAfter(def, now);
    return Math.max(soonest, due);
  }

  /** Starts the runs that are due, one at a time per job. */
  tick(cfg: Config, now = Date.now()): void {
    for (const st of this.states.values()) {
      if (st.inflight || now < st.nextAt) continue;
      st.inflight = true;
      const startedAt = now;
      const timeoutMs = Math.max(1_000, st.def.timeoutMs ?? JOB_TIMEOUT_MS);
      const d = deadline(st.abort.signal, timeoutMs);
      let settled = false;
      const end = (run: Omit<JobRun, 'at' | 'ms'>) => {
        if (settled) return;
        settled = true;
        const at = Date.now();
        const mem = (this.memory[st.type] ??= {});
        mem.lastRun = { at: startedAt, ms: at - startedAt, ...run };
        if (run.ok) {
          st.failures = 0;
          mem.lastSuccessAt = at;
          st.nextAt = scheduledAfter(st.def, at);
        } else {
          st.failures++;
          st.nextAt = retryAfter(st.def, at, st.failures);
          this.log(st.type, `job failed${st.failures > 1 ? ` (${st.failures} times in a row)` : ''}: ${run.error}; next try ${logStamp(st.nextAt)}`);
        }
        this.save();
      };
      // A timeout counts when it happens; the run itself may go on, and the next waits for it.
      d.signal.addEventListener('abort', () => d.timedOut() && end({ ok: false, timedOut: true, error: `timed out after ${Math.round(timeoutMs / 1000)} s` }), { once: true });
      const ctx = Object.assign(baseContext(cfg, st.plugin, this.log, now), { signal: d.signal, timeoutMs, ...(this.memory[st.type]?.lastSuccessAt ? { lastSuccessAt: this.memory[st.type]!.lastSuccessAt! } : {}) });
      let run: Promise<unknown>;
      try {
        run = Promise.resolve(st.def.run(ctx));
      } catch (err) {
        run = Promise.reject(err);
      }
      run
        .then((out) => {
          if (st.abort.signal.aborted && !d.timedOut()) return;
          const summary = summaryOf(out);
          end({ ok: true, ...(summary ? { summary } : {}) });
        })
        .catch((err: unknown) => {
          if (st.abort.signal.aborted && !d.timedOut()) return;
          end({ ok: false, error: errorMessage(err, resolveLocale(cfg)) });
        })
        .finally(() => {
          d.done();
          st.inflight = false;
        });
    }
  }

  private save(): void {
    if (!this.stateFile) return;
    try {
      mkdirSync(dirname(this.stateFile), { recursive: true });
      writeFileSync(this.stateFile, `${JSON.stringify(this.memory)}\n`);
    } catch (err) {
      this.log('jobs', `could not keep the jobs' last runs: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Every job of the enabled plugins, on or off, with how it last went and when it runs next. */
  status(cfg: Config): JobStatus[] {
    return this.declared(cfg).map(({ type, plugin, def, on }) => {
      const st = this.states.get(type);
      const mem = this.memory[type];
      return {
        type,
        plugin,
        enabled: on,
        running: !!st?.inflight,
        nextAt: st ? st.nextAt : null,
        lastRun: mem?.lastRun ?? null,
        lastSuccessAt: mem?.lastSuccessAt ?? null,
        failures: st?.failures ?? 0,
        problem: jobProblem(def),
      };
    });
  }

  stop(): void {
    for (const st of this.states.values()) st.abort.abort();
    this.states.clear();
  }

  /** Stops the jobs of a plugin whose code changed; the next `retain` starts them with the new code. */
  forget(pluginId: string): void {
    for (const [type, st] of this.states) {
      if (st.plugin !== pluginId) continue;
      st.abort.abort();
      this.states.delete(type);
    }
  }
}
