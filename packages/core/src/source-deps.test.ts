import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineSource, defineWidget, t } from '@kiosko/sdk';
import { normalize } from './config/normalize.ts';
import { DEP_DEBOUNCE_MS, SourceHub, cyclicNodes, mayReadSource } from './data.ts';
import { Registry } from './registry.ts';

process.env.KIOSKO_QUIET = '1';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const flush = () => sleep(5);

type Emit = (d: unknown) => void;

/** Sources the tests drive by hand (`emit`), sources derived from them, and what each read saw. */
function setup() {
  const emits = new Map<string, Emit>();
  const seen: { key: string; sources: Record<string, unknown> | undefined }[] = [];
  const hand = (id: string, o: { profiles?: boolean } = {}) =>
    defineSource({
      id,
      name: id,
      ...(o.profiles ? { profiles: true, options: t.object({ tag: t.string({ default: 'default' }) }) } : {}),
      watch: (ctx, emit) => {
        emits.set(`${id}${ctx.profile ? `#${ctx.profile}` : ''}`, emit);
        return () => emits.delete(`${id}${ctx.profile ? `#${ctx.profile}` : ''}`);
      },
    });
  const derived = (id: string, sources: string[], o: { profiles?: boolean } = {}) =>
    defineSource({
      id,
      name: id,
      sources,
      ...(o.profiles ? { profiles: true } : {}),
      intervalMs: 3_600_000,
      read: async (ctx) => {
        seen.push({ key: `${id}${ctx.profile ? `#${ctx.profile}` : ''}`, sources: ctx.sources ? { ...ctx.sources } : undefined });
        return { from: ctx.sources };
      },
    });
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 'cal',
      name: 'Calendar',
      version: '1.0.0',
      sources: [hand('events', { profiles: true }), hand('plain')],
    }),
  );
  reg.add(
    definePlugin({
      id: 'trip',
      name: 'Trip',
      version: '1.0.0',
      permissions: { sources: ['cal/events', 'cal/plain'] },
      sources: [
        hand('travel'),
        derived('leave', ['cal/events', 'trip/travel'], { profiles: true }),
        derived('plainer', ['cal/plain']),
        // Two levels: it reads `leave`, which reads the calendar and the travel time.
        derived('alarm', ['trip/leave']),
      ],
    }),
  );
  reg.add(
    definePlugin({
      id: 'nosy',
      name: 'Nosy',
      version: '1.0.0',
      // It reads the calendar without saying so.
      sources: [derived('peek', ['cal/events', 'nosy/own']), hand('own')],
    }),
  );
  reg.add(
    definePlugin({
      id: 'loop',
      name: 'Loop',
      version: '1.0.0',
      permissions: { sources: ['loop2/*'] },
      sources: [derived('a', ['loop2/b'])],
    }),
  );
  reg.add(
    definePlugin({
      id: 'loop2',
      name: 'Loop 2',
      version: '1.0.0',
      permissions: { sources: ['loop/a'] },
      sources: [derived('b', ['loop/a']), derived('c', ['loop2/b'])],
    }),
  );
  const logs: string[] = [];
  const changes: string[] = [];
  const hub = new SourceHub(reg, (scope, m) => logs.push(`${scope}: ${m}`), (k) => changes.push(k));
  return { reg, hub, emits, seen, logs, changes };
}

const cfg = normalize({ sourceProfiles: { 'cal/events': { work: { name: 'Work', options: { tag: 'work' } } }, 'trip/leave': { work: { name: 'Work', options: {} } } } });
const running = (hub: SourceHub) => hub.running().map((r) => r.key).sort();

test('source deps: a derived source keeps its dependencies running, transitively, and lets go of them when nobody needs it', () => {
  const { hub } = setup();
  hub.retain(new Set(['trip/alarm']), cfg);
  assert.deepEqual(running(hub), ['cal/events', 'trip/alarm', 'trip/leave', 'trip/travel']);
  hub.retain(new Set(['trip/leave']), cfg);
  assert.deepEqual(running(hub), ['cal/events', 'trip/leave', 'trip/travel'], 'only what leave needs');
  hub.retain(new Set(['cal/events']), cfg);
  assert.deepEqual(running(hub), ['cal/events'], 'a dependency asked for itself stays');
  hub.retain(new Set(), cfg);
  assert.deepEqual(running(hub), []);
  hub.stop();
});

test('source deps: the derived source gets their latest data in ctx.sources, and is read again soon after one changes', async () => {
  const { hub, emits, seen, changes } = setup();
  hub.retain(new Set(['trip/leave']), cfg);
  // Its first read waits for what it reads to bring something.
  hub.tick(cfg, Date.now());
  await flush();
  assert.equal(seen.length, 0, 'not read before its dependencies have data');
  emits.get('events')!({ next: 'standup' });
  emits.get('travel')!({ minutes: 20 });
  hub.tick(cfg, Date.now());
  await flush();
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0]!.sources, { 'cal/events': { next: 'standup' }, 'trip/travel': { minutes: 20 } });
  assert.ok(changes.includes('trip/leave'));
  // Two changes close together: one read, a little later, with both.
  emits.get('travel')!({ minutes: 25 });
  hub.tick(cfg, Date.now());
  await flush();
  emits.get('travel')!({ minutes: 30 });
  hub.tick(cfg, Date.now());
  await flush();
  assert.equal(seen.length, 1, 'debounced: not at once');
  await sleep(DEP_DEBOUNCE_MS + 50);
  hub.tick(cfg, Date.now());
  await flush();
  assert.equal(seen.length, 2, 'one read for both changes');
  assert.deepEqual(seen[1]!.sources?.['trip/travel'], { minutes: 30 });
  // The same data again wakes nothing.
  emits.get('travel')!({ minutes: 30 });
  await sleep(DEP_DEBOUNCE_MS + 50);
  hub.tick(cfg, Date.now());
  await flush();
  assert.equal(seen.length, 2);
  hub.stop();
});

test('source deps: sources that read each other in a circle are refused with a clear error, and nothing of them runs', () => {
  const { hub, logs } = setup();
  hub.retain(new Set(['loop2/c', 'trip/travel']), cfg);
  assert.deepEqual(running(hub), ['loop2/c', 'trip/travel'], 'the circle a ↔ b does not start; c, which only reads it, does');
  const st = hub.status();
  const a = st.find((s) => s.key === 'loop/a')!;
  assert.equal(a.ok, false);
  assert.equal(a.code, 'sourceCycle');
  assert.match(a.error!, /loop\/a → loop2\/b → loop\/a/);
  assert.ok(hub.failed('loop2/b'), 'its widgets see it failing');
  assert.ok(logs.some((l) => /^loop\/a: not started: it reads sources that read it back \(loop\/a → loop2\/b → loop\/a\)/.test(l)), logs.join('\n'));
  hub.stop();
});

test('source deps: a circle inside one plugin is refused when it loads', () => {
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 'self',
      name: 'Self',
      version: '1.0.0',
      sources: [
        { id: 'x', name: 'x', sources: ['self/y'], read: async () => 1 },
        { id: 'y', name: 'y', sources: ['self/x'], read: async () => 2 },
      ],
    }),
  );
  assert.equal(reg.plugin('self'), undefined);
  assert.equal(reg.refused[0]?.code, 'cycle');
  assert.match(reg.refused[0]!.reason, /self\/x → self\/y → self\/x/);
});

test('cyclicNodes: finds every node on a circle, and only those', () => {
  const g: Record<string, string[]> = { a: ['b'], b: ['c'], c: ['a'], d: ['a'], e: ['e'], f: [] };
  const got = cyclicNodes(Object.keys(g), (n) => g[n] ?? []);
  assert.deepEqual([...got.keys()].sort(), ['a', 'b', 'c', 'e']);
  assert.deepEqual(got.get('b'), ['b', 'c', 'a', 'b']);
  assert.deepEqual(got.get('e'), ['e', 'e']);
});

test('source deps: a dependency reads the same profile when it has profiles, the default one otherwise', async () => {
  const { hub, emits, seen } = setup();
  hub.retain(new Set(['trip/leave#work']), cfg);
  assert.deepEqual(running(hub), ['cal/events#work', 'trip/leave#work', 'trip/travel'], 'the calendar under the same profile; the travel time (no profiles) the default one');
  emits.get('events#work')!({ next: 'work meeting' });
  emits.get('travel')!({ minutes: 9 });
  hub.tick(cfg, Date.now());
  await flush();
  assert.deepEqual(seen.at(-1), { key: 'leave#work', sources: { 'cal/events': { next: 'work meeting' }, 'trip/travel': { minutes: 9 } } });
  hub.stop();
});

test('source deps: a profile the dependency lacks falls back to its default one', () => {
  const { hub } = setup();
  const c = normalize({ sourceProfiles: { 'trip/leave': { home: { name: 'Home', options: {} } } } });
  hub.retain(new Set(['trip/leave#home']), c);
  assert.deepEqual(running(hub), ['cal/events', 'trip/leave#home', 'trip/travel']);
  hub.stop();
});

test('source deps: another plugin\'s data is only given when its plugin declares it in permissions.sources', async () => {
  const { hub, emits, seen, logs } = setup();
  hub.retain(new Set(['nosy/peek']), cfg);
  assert.deepEqual(running(hub), ['nosy/own', 'nosy/peek'], 'the undeclared calendar is not even started for it');
  emits.get('own')!({ mine: true });
  hub.tick(cfg, Date.now());
  await flush();
  assert.deepEqual(seen.at(-1)?.sources, { 'nosy/own': { mine: true } }, 'no cal/events in ctx.sources');
  assert.deepEqual(hub.status().find((s) => s.key === 'nosy/peek')?.denied, ['cal/events']);
  assert.ok(logs.some((l) => l.includes('nosy/peek: reads cal/events of another plugin, which its plugin doesn\'t declare in permissions.sources')));
  hub.stop();
});

test('mayReadSource: its own sources, the exact types it declares, or a whole plugin with plugin/*', () => {
  assert.ok(mayReadSource({ id: 'a' }, 'a/x'));
  assert.ok(!mayReadSource({ id: 'a' }, 'b/x'));
  assert.ok(mayReadSource({ id: 'a', permissions: { sources: ['b/x'] } }, 'b/x'));
  assert.ok(!mayReadSource({ id: 'a', permissions: { sources: ['b/x'] } }, 'b/y'));
  assert.ok(mayReadSource({ id: 'a', permissions: { sources: ['b/*'] } }, 'b/y'));
});

test('source deps: a source without `sources` gets no ctx.sources, as before', async () => {
  const seen: unknown[] = [];
  const reg = new Registry();
  reg.add(definePlugin({ id: 'old', name: 'Old', version: '1.0.0', sources: [{ id: 's', name: 's', read: async (ctx) => (seen.push('sources' in ctx), 1) }] }));
  const hub = new SourceHub(reg, () => undefined, () => undefined);
  hub.retain(new Set(['old/s']), cfg);
  hub.tick(cfg, Date.now());
  await flush();
  assert.deepEqual(seen, [false]);
  hub.stop();
});

test('source deps: a watch-based derived source reads its dependencies live', async () => {
  let ctxSources: Record<string, unknown> | undefined;
  const reg = new Registry();
  let emit: Emit | undefined;
  reg.add(
    definePlugin({
      id: 'w',
      name: 'W',
      version: '1.0.0',
      sources: [
        { id: 'base', name: 'base', watch: (_ctx, e) => ((emit = e), () => undefined) },
        { id: 'top', name: 'top', sources: ['w/base'], watch: (ctx) => ((ctxSources = ctx.sources), () => undefined) },
      ],
      widgets: [defineWidget({ id: 'x', name: 'x', sources: ['w/top'], render() {} })],
    }),
  );
  const hub = new SourceHub(reg, () => undefined, () => undefined);
  hub.retain(new Set(['w/top']), cfg);
  assert.equal(ctxSources?.['w/base'], undefined);
  emit!({ v: 2 });
  assert.deepEqual(ctxSources?.['w/base'], { v: 2 });
  hub.stop();
});

test('lint: reading another plugin\'s source needs permissions.sources; reading itself, or a missing own source, is an error', async () => {
  const { lintPlugin } = await import('./plugin-lint.ts');
  const msgs = lintPlugin(
    definePlugin({
      id: 'l',
      name: 'L',
      version: '1.0.0',
      requires: ['source-deps', 'cal/events'],
      sources: [
        { id: 'a', name: 'A', description: 'x', sources: ['cal/events'], read: async () => 1, demo: () => 1 },
        { id: 'b', name: 'B', description: 'x', sources: ['l/b', 'l/gone'], read: async () => 1, demo: () => 1 },
      ],
    }),
  ).map((i) => `${i.level} ${i.where}: ${i.message}`);
  assert.ok(msgs.some((m) => m.startsWith('error l/a: reads cal/events of another plugin: declare it in `permissions.sources`')), msgs.join('\n'));
  assert.ok(msgs.includes('error l/b: it reads itself in `sources`'));
  assert.ok(msgs.includes("error l/b: reads l/gone, which this plugin doesn't have"));
  const fine = lintPlugin(definePlugin({ id: 'm', name: 'M', version: '1.0.0', requires: ['source-deps', 'cal/events'], permissions: { sources: ['cal/*'] }, sources: [{ id: 'a', name: 'A', description: 'x', sources: ['cal/events'], read: async () => 1, demo: () => 1 }] }));
  assert.ok(!fine.some((i) => i.where === 'm/a' && /sources|requires/.test(i.message)), JSON.stringify(fine));
});
