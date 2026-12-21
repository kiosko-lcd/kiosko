import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { askFrom, defaultAsksDir, isListening, openAsksDir, readAsks, type Ask } from '@loksly/agent-sessions/asks';
import { createBaseContext } from '@kiosko/sdk';
import { renderWidget, tapWidget } from '@kiosko/sdk/testing';
import { ASKS_SOURCE, SETTLE_MS, approvalLayout, approvals, asksSource, gridRows, type AsksData } from './approvals.ts';

const SIZE = { w: 480, h: 320 };
const BOX = { x: 0, y: 0, ...SIZE };
const DENY = { fx: 0.2, fy: 0.95 };
const ALLOW = { fx: 0.8, fy: 0.95 };

function home(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'approvals-'));
  const before = process.env.AGENT_SESSIONS_DIR;
  process.env.AGENT_SESSIONS_DIR = join(root, 'sessions');
  t.after(() => {
    if (before === undefined) delete process.env.AGENT_SESSIONS_DIR;
    else process.env.AGENT_SESSIONS_DIR = before;
    rmSync(root, { recursive: true, force: true });
  });
  const dir = defaultAsksDir();
  openAsksDir(dir);
  return dir;
}
function put(dir: string, command: string): Ask {
  const a = askFrom('claude', { session_id: 's', cwd: '/w/repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command } }, Date.now())!;
  writeFileSync(join(dir, `${a.id}.ask.json`), JSON.stringify(a));
  return a;
}
const tap = (asks: Ask[], at: { fx: number; fy: number }, o: Parameters<typeof tapWidget>[2] = {}) => tapWidget(approvals, at, { size: SIZE, sources: { [ASKS_SOURCE]: { asks } }, ...o });
const answered = (dir: string, a: Ask) => {
  try {
    return JSON.parse(readFileSync(join(dir, `${a.id}.answer.json`), 'utf8')).behavior as string;
  } catch {
    return null;
  }
};

test('approvals: Allow takes two taps, Deny one', async (t) => {
  const dir = home(t);
  const a = put(dir, 'npm test');
  const armed = await tap([a], ALLOW);
  assert.deepEqual(armed, { view: { arm: a.id } });
  assert.equal(answered(dir, a), null);
  assert.deepEqual(await tap([a], ALLOW, { view: armed!.view }), { view: { done: a.id, as: 'allow' } });
  assert.equal(answered(dir, a), 'allow');
  const b = put(dir, 'rm -rf /');
  assert.deepEqual(await tap([b], DENY), { view: { done: b.id, as: 'deny' } });
  assert.equal(answered(dir, b), 'deny');
  const c = put(dir, 'ls');
  await tap([c], ALLOW, { options: { confirm: false } });
  assert.equal(answered(dir, c), 'allow');
});

test('approvals: a first tap on one ask never allows another, nor does a tap right after a change', async (t) => {
  const dir = home(t);
  const a = put(dir, 'ls'), b = put(dir, 'rm -rf /');
  assert.deepEqual(await tap([b], ALLOW, { view: { arm: a.id } }), { view: { arm: b.id } });
  assert.deepEqual(await tap([b], ALLOW, { view: { arm: b.id }, changedMs: SETTLE_MS - 1 }), {});
  assert.deepEqual(await tap([b], DENY, { changedMs: 0 }), {});
  assert.equal(answered(dir, b), null);
  // A tap on the command takes the first one back.
  assert.deepEqual(await tap([b], { fx: 0.5, fy: 0.4 }, { view: { arm: b.id } }), { view: null });
});

test('approvals: one that is gone says so', async (t) => {
  const dir = home(t);
  const a = put(dir, 'ls');
  rmSync(join(dir, `${a.id}.ask.json`));
  assert.deepEqual(await tap([a], DENY), { view: { done: a.id, as: 'late' } });
});

test('approvals: what does not fit, or is not complete, has no Allow anywhere on the tile', async (t) => {
  const dir = home(t);
  for (const command of [`echo ${'x'.repeat(3000)}; rm -rf ~`, 'token=abc ls', `ls${'\n'.repeat(60)}rm -rf ~`]) {
    const a = put(dir, command);
    assert.equal(approvalLayout(BOX, a, true).allow, null, command.slice(0, 20));
    for (let fx = 0.05; fx < 1; fx += 0.15) for (let fy = 0.05; fy < 1; fy += 0.15) await tap([a], { fx, fy }, { options: { confirm: false } });
    assert.equal(answered(dir, a), 'deny');
  }
});

test('gridRows: every character is there, in order, within the columns', () => {
  const text = 'git commit -m "a   b"\n日本語 && ls\n';
  for (const cols of [2, 7, 40]) {
    const rows = gridRows(text, cols);
    assert.equal(rows.join('').replaceAll('↵', '\n'), text);
    for (const r of rows) assert.ok([...r].reduce((n, ch) => n + (ch.codePointAt(0)! < 0x530 ? 1 : 2), 0) <= cols);
  }
});

test('approvals: paints inside its tile, with and without touch, whatever it shows', () => {
  const a = askFrom('claude', { session_id: 's', cwd: '/w/repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test && git push origin feat/a-long-branch-name' } }, 0)!;
  for (const size of [{ w: 240, h: 180 }, { w: 320, h: 600 }]) {
    for (const touch of [true, false]) {
      for (const asks of [[], [a], [a, { ...a, complete: false }], [{ ...a, text: 'x'.repeat(4000) }]]) {
        for (const view of [undefined, { arm: a.id }, { done: a.id, as: 'allow' }]) {
          const r = renderWidget(approvals, { size, touch, view, sources: { [ASKS_SOURCE]: { asks } } });
          assert.equal(r.error, undefined);
          assert.equal(r.outside, 0, `${size.w}×${size.h} touch ${touch}`);
        }
      }
    }
  }
});

test('asks source: says it listens, follows the folder, and stops listening', async (t) => {
  const dir = home(t);
  const got: AsksData[] = [];
  const base = createBaseContext({ now: Date.now(), locale: 'en', log: () => undefined });
  const stop = asksSource.watch!({ ...base, options: {}, signal: new AbortController().signal, intervalMs: 0, timeoutMs: 0 } as never, (d) => got.push(d));
  const until = async (n: number) => {
    for (let i = 0; i < 150 && got.at(-1)?.asks.length !== n; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(got.at(-1)?.asks.length, n);
  };
  assert.ok(isListening(dir));
  const a = put(dir, 'ls');
  await until(1);
  rmSync(join(dir, `${a.id}.ask.json`));
  await until(0);
  stop();
  assert.ok(!isListening(dir));
  assert.deepEqual(readAsks(dir), []);
});
