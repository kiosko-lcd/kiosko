/**
 * The stand-in's synchronous hooks, against a process that answers when the
 * test says: no real process, so the order of answers is the test's.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_WORKDAY } from '@kiosko/sdk';
import type { Caller, PluginDescriptor } from './protocol.ts';
import { stubPlugin } from './stub.ts';

interface Pending {
  op: string;
  args: unknown;
  resolve: (v: unknown) => void;
}

/** A process whose answers wait in `pending` until the test gives them. */
function slowProcess() {
  const pending: Pending[] = [];
  const caller: Caller = { call: ((op: string, args: unknown) => new Promise((resolve) => pending.push({ op, args, resolve }))) as Caller['call'] };
  /** Answers the oldest request still waiting for `op`. */
  const answer = async (op: string, value: unknown) => {
    const i = pending.findIndex((p) => p.op === op);
    assert.ok(i >= 0, `a ${op} request is waiting`);
    pending.splice(i, 1)[0]!.resolve(value);
    await new Promise((r) => setImmediate(r));
  };
  return { caller, pending, answer };
}

const descriptor = (): PluginDescriptor => ({
  meta: { id: 'probe', name: 'Probe', version: '0.0.0' } as never,
  widgets: [{ plain: { id: 'tile', name: 'Tile' }, hooks: { fetch: false, intervalOf: false, redraw: false, visible: false, urgent: false, alerts: true, empty: false, idle: false, demo: false, animation: false } }],
  sources: [{ plain: { id: 'drives', name: 'Drives' }, hooks: { read: false, watch: false, alerts: true, demo: false }, choices: [] }],
  interludes: [],
});

const alert = (id: string) => ({ id, level: 'warn', title: id });

test('a source\'s alerts, isolated: new data keeps the last answer until its own comes, so a seen alert isn\'t lost every read', async () => {
  const p = slowProcess();
  const src = stubPlugin(descriptor(), p.caller).sources!.find((s) => s.id === 'drives')!;
  const ask = (data: object) => src.alerts!({ data, options: {}, now: 0 }).map((a) => a.id);
  const first = { read: 1 };
  assert.deepEqual(ask(first), [], 'nothing answered yet');
  await p.answer('sourceAlerts', [alert('drop')]);
  assert.deepEqual(ask(first), ['drop']);
  // The next read: new data. Until the process answers for it, its last answer, not none.
  const second = { read: 2 };
  assert.deepEqual(ask(second), ['drop']);
  await p.answer('sourceAlerts', []);
  assert.deepEqual(ask(second), [], 'gone once the process says so');
  // Two reads in flight: the answer for the newer one wins, whichever comes last.
  const third = { read: 3 };
  const fourth = { read: 4 };
  ask(third);
  ask(fourth);
  assert.equal(p.pending.length, 2);
  p.pending[1]!.resolve([alert('new')]);
  await p.answer('sourceAlerts', [alert('old')]);
  assert.deepEqual(ask({ read: 5 }), ['new']);
  // Other options are another source: nothing of these.
  assert.deepEqual(src.alerts!({ data: { read: 6 }, options: { other: true }, now: 0 }), []);
});

test('a widget\'s alerts, isolated: the same with its state', async () => {
  const p = slowProcess();
  const tile = stubPlugin(descriptor(), p.caller).widgets!.find((w) => w.id === 'tile')!;
  const st = (data: object) => ({ options: { n: 1 }, data, sources: {}, now: 0, working: true, workday: DEFAULT_WORKDAY });
  const ask = (data: object) => tile.alerts!(st(data)).map((a) => a.id);
  const first = { fetch: 1 };
  assert.deepEqual(ask(first), []);
  await p.answer('state', { alerts: [alert('red')] });
  assert.deepEqual(ask(first), ['red']);
  const second = { fetch: 2 };
  assert.deepEqual(ask(second), ['red'], 'the last answer while the new one comes');
  await p.answer('state', { alerts: [] });
  assert.deepEqual(ask(second), []);
});
