import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { defineJob, definePlugin, type JobDefinition } from '@kiosko/sdk';
import { normalize } from './config/normalize.ts';
import { JOB_BACKOFF_MS, JOB_FIRST_DELAY_MS, JobHost, MIN_JOB_EVERY_MS, backoffMs, dailyTimes, jobProblem, nextDaily } from './jobs.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';

process.env.KIOSKO_QUIET = '1';

/** Lets the promises settle (setImmediate is not faked). */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

const MIN = 60_000;

/** A registry with one plugin and its jobs; `runs` counts each job's runs. */
function setup(jobs: JobDefinition[], o: { stateFile?: string } = {}) {
  const reg = new Registry();
  reg.add(definePlugin({ id: 'p', name: 'P', version: '1.0.0', jobs }));
  const logs: string[] = [];
  const host = new JobHost(reg, (s, m) => logs.push(`${s}: ${m}`), o);
  return { reg, host, logs };
}

const on = (...types: string[]) => normalize({ locale: 'en', plugins: { disabled: [], jobs: Object.fromEntries(types.map((t) => [t, true])) } });

test('jobs: off by default; turned on, they run; a disabled plugin\'s don\'t', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 10, 29, 12) });
  let runs = 0;
  const { host, reg } = setup([defineJob({ id: 'sync', name: 'Sync', everyMs: 10 * MIN, run: async () => void runs++ })]);
  const off = normalize({});
  host.retain(off);
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(30 * MIN);
    host.tick(off);
    await settle();
  }
  assert.equal(runs, 0, 'never, while the user hasn\'t turned it on');
  assert.deepEqual(host.status(off), [{ type: 'p/sync', plugin: 'p', enabled: false, running: false, nextAt: null, lastRun: null, lastSuccessAt: null, failures: 0, problem: null }]);
  const cfg = on('p/sync');
  host.retain(cfg);
  t.mock.timers.tick(JOB_FIRST_DELAY_MS);
  host.tick(cfg);
  await settle();
  assert.equal(runs, 1);
  // Its plugin switched off: it stops, and is not even listed.
  reg.setDisabled(['p']);
  host.retain(cfg);
  t.mock.timers.tick(60 * MIN);
  host.tick(cfg);
  await settle();
  assert.equal(runs, 1);
  assert.deepEqual(host.status(cfg), []);
  host.stop();
});

test('jobs: everyMs with a fake clock: the first run a little after it is turned on, then every period from the end of the last', async (t) => {
  const start = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const at: number[] = [];
  const seen: { dataDir: string; cacheDir: string; timeoutMs: number; aborted: boolean }[] = [];
  const { host } = setup([
    defineJob({
      id: 'sync',
      name: 'Sync',
      everyMs: 10 * MIN,
      run: async (ctx) => {
        at.push(Date.now() - start);
        seen.push({ dataDir: ctx.dataDir, cacheDir: ctx.cacheDir, timeoutMs: ctx.timeoutMs, aborted: ctx.signal.aborted });
        return { en: 'synced 3 events', es: 'sincronizados 3 eventos' };
      },
    }),
  ]);
  const cfg = on('p/sync');
  host.retain(cfg);
  assert.equal(host.status(cfg)[0]!.nextAt, start + JOB_FIRST_DELAY_MS);
  for (let s = 0; s <= 25 * 60; s += 5) {
    host.tick(cfg);
    await settle();
    t.mock.timers.tick(5_000);
  }
  assert.deepEqual(at, [JOB_FIRST_DELAY_MS, JOB_FIRST_DELAY_MS + 10 * MIN, JOB_FIRST_DELAY_MS + 20 * MIN]);
  // It gets the plugin's own folders, its budget and a live signal.
  assert.match(seen[0]!.dataDir, /p$/);
  assert.match(seen[0]!.cacheDir, /p$/);
  assert.equal(seen[0]!.timeoutMs, 2 * MIN);
  assert.equal(seen[0]!.aborted, false);
  const st = host.status(cfg)[0]!;
  assert.equal(st.lastRun?.ok, true);
  assert.deepEqual(st.lastRun?.summary, { en: 'synced 3 events', es: 'sincronizados 3 eventos' }, 'in every language: the editor picks its own');
  assert.equal(st.nextAt, start + JOB_FIRST_DELAY_MS + 30 * MIN);
  host.stop();
});

test('jobs: at daily times, in local time, and everyMs never under a minute', () => {
  assert.deepEqual(dailyTimes(['15:00', '03:30', 'nope', '25:00', '03:30']), [210, 900]);
  const morning = new Date(2026, 10, 29, 2, 0).getTime();
  assert.equal(nextDaily([210, 900], morning), new Date(2026, 10, 29, 3, 30).getTime());
  assert.equal(nextDaily([210, 900], new Date(2026, 10, 29, 3, 30).getTime()), new Date(2026, 10, 29, 15, 0).getTime(), 'strictly after');
  assert.equal(nextDaily([210], new Date(2026, 10, 29, 16, 0).getTime()), new Date(2026, 10, 30, 3, 30).getTime(), 'tomorrow');
  assert.equal(nextDaily([], morning), null);
  assert.equal(jobProblem({ id: 'x', name: 'x', run: () => undefined }), 'it says neither everyMs nor at, so it would never run');
  assert.match(jobProblem({ id: 'x', name: 'x', at: ['3:30'], run: () => undefined })!, /not a time HH:MM/);
  assert.equal(jobProblem({ id: 'x', name: 'x', at: ['03:30'], run: () => undefined }), null);
});

test('jobs: an `at` job runs at its time of day', async (t) => {
  const start = new Date(2026, 10, 29, 3, 0).getTime();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const ran: number[] = [];
  const { host } = setup([defineJob({ id: 'prune', name: 'Prune', at: ['03:30'], run: () => void ran.push(Date.now()) })]);
  const cfg = on('p/prune');
  host.retain(cfg);
  assert.equal(host.status(cfg)[0]!.nextAt, new Date(2026, 10, 29, 3, 30).getTime());
  for (let m = 0; m < 26 * 60; m += 1) {
    host.tick(cfg);
    await settle();
    t.mock.timers.tick(MIN);
  }
  assert.deepEqual(ran, [new Date(2026, 10, 29, 3, 30).getTime(), new Date(2026, 10, 30, 3, 30).getTime()]);
  host.stop();
});

test('jobs: a run that outlives its timeout is aborted and counts as failed; the next never overlaps it', async (t) => {
  const start = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  let started = 0;
  let release: (() => void) | undefined;
  let signal: AbortSignal | undefined;
  const { host, logs } = setup([
    defineJob({
      id: 'stuck',
      name: 'Stuck',
      everyMs: MIN,
      timeoutMs: 10_000,
      // Ignores its signal: it ends only when the test lets it.
      run: (ctx) => {
        started++;
        signal = ctx.signal;
        return new Promise<void>((r) => (release = r));
      },
    }),
  ]);
  const cfg = on('p/stuck');
  host.retain(cfg);
  t.mock.timers.tick(JOB_FIRST_DELAY_MS);
  host.tick(cfg);
  await settle();
  assert.equal(started, 1);
  assert.equal(host.status(cfg)[0]!.running, true);
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(signal?.aborted, true, 'its signal is aborted at the timeout');
  const st = host.status(cfg)[0]!;
  assert.equal(st.lastRun?.ok, false);
  assert.equal(st.lastRun?.timedOut, true);
  assert.equal(st.failures, 1);
  assert.ok(logs.some((l) => /p\/stuck: job failed: timed out after 10 s/.test(l)));
  // Long past its next time, the first run still hasn't settled: no second one.
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(MIN);
    host.tick(cfg);
    await settle();
  }
  assert.equal(started, 1, 'never two at once');
  release!();
  await settle();
  host.tick(cfg);
  await settle();
  assert.equal(started, 2, 'once it settles, the due run starts');
  assert.equal(host.status(cfg)[0]!.lastRun?.timedOut, true, 'a late end does not overwrite the timeout');
  host.stop();
});

test('jobs: failures back off (1 min, 2, 4…), never sooner than the period, and success resets it', async (t) => {
  const start = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  assert.deepEqual([1, 2, 3, 4, 20].map(backoffMs), [JOB_BACKOFF_MS, 2 * JOB_BACKOFF_MS, 4 * JOB_BACKOFF_MS, 8 * JOB_BACKOFF_MS, 6 * 3_600_000]);
  let fail = true;
  const runs: number[] = [];
  const { host } = setup([
    defineJob({
      id: 'flaky',
      name: 'Flaky',
      everyMs: 2 * MIN,
      run: async () => {
        runs.push(Date.now() - start);
        if (fail) throw new Error('server down');
      },
    }),
  ]);
  const cfg = on('p/flaky');
  host.retain(cfg);
  for (let s = 0; s <= 60 * 60; s += 5) {
    if (runs.length === 5) fail = false;
    host.tick(cfg);
    await settle();
    t.mock.timers.tick(5_000);
  }
  const gaps = runs.slice(1).map((r, i) => r - runs[i]!);
  // Its period (2 min) while the backoff is shorter, then 4, 8 and 16 min; then, fine, its period again.
  assert.deepEqual(gaps.slice(0, 6), [2 * MIN, 2 * MIN, 4 * MIN, 8 * MIN, 16 * MIN, 2 * MIN]);
  assert.equal(host.status(cfg)[0]!.failures, 0);
  assert.equal(host.status(cfg)[0]!.lastRun?.ok, true);
  host.stop();
});

test('jobs: an everyMs under a minute runs once a minute', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 10, 29, 12) });
  const runs: number[] = [];
  const { host } = setup([defineJob({ id: 'eager', name: 'Eager', everyMs: 1_000, run: () => void runs.push(Date.now()) })]);
  const cfg = on('p/eager');
  host.retain(cfg);
  for (let s = 0; s < JOB_FIRST_DELAY_MS / 1000 + 5 * 60; s++) {
    host.tick(cfg);
    await settle();
    t.mock.timers.tick(1_000);
  }
  assert.equal(runs.length, 5);
  assert.deepEqual(runs.slice(1).map((r, i) => r - runs[i]!), [MIN_JOB_EVERY_MS, MIN_JOB_EVERY_MS, MIN_JOB_EVERY_MS, MIN_JOB_EVERY_MS], 'once a minute, not every second');
  host.stop();
});

test('jobs: the last run is kept across restarts, and the next one follows it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-jobs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const start = Date.UTC(2026, 10, 29, 12);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const file = join(dir, 'jobs.json');
  const job = defineJob({ id: 'sync', name: 'Sync', everyMs: 60 * MIN, run: () => 'done' });
  const a = setup([job], { stateFile: file });
  const cfg = on('p/sync');
  a.host.retain(cfg);
  t.mock.timers.tick(JOB_FIRST_DELAY_MS);
  a.host.tick(cfg);
  await settle();
  a.host.stop();
  assert.ok(existsSync(file));
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))['p/sync'].lastRun.summary, 'done');
  // Kiosko restarts ten minutes later: the job waits for its hour, not runs again at once.
  t.mock.timers.tick(10 * MIN);
  const b = setup([job], { stateFile: file });
  b.host.retain(cfg);
  const st = b.host.status(cfg)[0]!;
  assert.equal(st.lastRun?.summary, 'done');
  assert.equal(st.nextAt, start + JOB_FIRST_DELAY_MS + 60 * MIN);
  b.host.stop();
});

test('jobs: the runtime runs none in demo mode, and its status lists them all for the editor', () => {
  const reg = new Registry();
  reg.add(definePlugin({ id: 'p', name: 'P', version: '1.0.0', jobs: [defineJob({ id: 'a', name: 'A', everyMs: MIN, run: () => undefined }), defineJob({ id: 'b', name: 'B', at: ['04:00'], run: () => undefined })] }));
  const rt = new Runtime(reg, on('p/a'));
  rt.apply(on('p/a'));
  const jobs = rt.status().jobs;
  assert.deepEqual(jobs.map((j) => [j.type, j.enabled, j.nextAt !== null]), [['p/a', true, true], ['p/b', false, false]]);
  rt.stop();
  const demo = new Runtime(reg, on('p/a'), { demo: true });
  demo.apply(on('p/a'));
  assert.equal(demo.status().jobs[0]!.nextAt, null, 'nothing scheduled in demo mode');
  demo.stop();
});

test('lint: a job with no schedule, a bad time or a too short period is told', async () => {
  const { lintPlugin } = await import('./plugin-lint.ts');
  const msgs = lintPlugin(
    definePlugin({
      id: 'l',
      name: 'L',
      version: '1.0.0',
      jobs: [
        defineJob({ id: 'never', name: 'Never', description: 'x', run: () => undefined }),
        defineJob({ id: 'badtime', name: 'Bad', description: 'x', at: ['3.30'], run: () => undefined }),
        defineJob({ id: 'eager', name: 'Eager', description: 'x', everyMs: 1_000, run: () => undefined }),
      ],
    }),
  ).map((i) => `${i.level} ${i.where}: ${i.message}`);
  assert.ok(msgs.includes('error l/never: it says neither everyMs nor at, so it would never run'), msgs.join('\n'));
  assert.ok(msgs.some((m) => m.startsWith('error l/badtime: at: "3.30" is not a time HH:MM')));
  assert.ok(msgs.some((m) => m.startsWith('warn l/eager: everyMs 1000: jobs run at most once a minute')));
});

test('config: plugins.jobs keeps only the jobs turned on, and a job no plugin has is warned about', async () => {
  const { checkConfig } = await import('./config/check.ts');
  assert.deepEqual(normalize({ plugins: { disabled: [], jobs: { 'p/a': true, 'p/b': false, junk: true } } }).plugins, { disabled: [], jobs: { 'p/a': true } });
  assert.deepEqual(normalize({}).plugins, { disabled: [] }, 'none: nothing written');
  const p = definePlugin({ id: 'p', name: 'P', version: '1.0.0', jobs: [defineJob({ id: 'sync', name: 'Sync', everyMs: MIN, run: () => undefined })] });
  const r = checkConfig({ plugins: { disabled: [], jobs: { 'p/sycn': true, 'p/sync': true } } }, [p]);
  assert.deepEqual(r.warnings.map((w) => w.message), ['its plugin has no job "sycn", so this does nothing (did you mean "p/sync"?)']);
});
