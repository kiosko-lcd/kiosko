import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_MESSAGE_CHARS, canReach, isPending, mayWait, sendMessage, waitForMessage, withdrawMessage } from './messages.ts';

function folder(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'messages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'messages');
}
const until = async (f: () => boolean) => {
  for (let i = 0; !f(); i++) {
    if (i > 500) throw new Error('it never came');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('messages: one gets to the session that waits, once, and nothing is left', async (t) => {
  const dir = folder(t);
  assert.equal(sendMessage('s1', 'hola', dir), false, 'nobody waits');
  const w = waitForMessage('s1', dir, 5000, 10);
  assert.ok(canReach('s1', dir) && !canReach('s2', dir));
  if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(sendMessage('s2', 'hola', dir), false);
  assert.equal(sendMessage('s1', '  ', dir), false);
  assert.equal(sendMessage('s1', ` sigue‮${'x'.repeat(5000)}`, dir), true);
  const got = (await w)!;
  assert.ok(got.startsWith('sigue\\u{202e}') && got.length === MAX_MESSAGE_CHARS);
  assert.deepEqual(readdirSync(dir), []);
  assert.ok(!canReach('s1', dir));
});

test('messages: one is delivered or withdrawn, not both; a second one waits its turn', async (t) => {
  const dir = folder(t);
  const w = waitForMessage('s1', dir, 5000, 200);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(sendMessage('s1', 'one', dir) && isPending('s1', dir));
  assert.equal(sendMessage('s1', 'two', dir), false);
  assert.equal(withdrawMessage('s1', dir), true);
  assert.ok(!isPending('s1', dir));
  assert.ok(sendMessage('s1', 'three', dir));
  assert.equal(await w, 'three');
  assert.equal(withdrawMessage('s1', dir), false);
});

test('messages: a later hook of the session takes over; one that is dead reaches nobody, nor its message the next', async (t) => {
  const dir = folder(t);
  const first = waitForMessage('s1', dir, 5000, 10);
  const second = waitForMessage('s1', dir, 5000, 10);
  assert.equal(await first, null);
  assert.ok(canReach('s1', dir), 'the first one does not take the second away');
  sendMessage('s1', 'go', dir);
  assert.equal(await second, 'go');
  writeFileSync(join(dir, 's1.here.json'), JSON.stringify({ pid: 2 ** 30, token: 'x' }));
  assert.ok(!canReach('s1', dir));
  writeFileSync(join(dir, 's1.message.json'), JSON.stringify({ message: 'old' }));
  assert.equal(await waitForMessage('s1', dir, 60, 10), null);
  assert.equal(await waitForMessage('../x', dir, 60, 10), null);
  assert.equal(sendMessage('../x', 'go', dir), false);
});

test('mayWait: where it would hang a script, never; in the apps, only if asked for', () => {
  assert.equal(mayWait('cli'), true);
  assert.equal(mayWait('sdk-cli', true), false);
  assert.equal(mayWait('claude-desktop'), false);
  assert.equal(mayWait('claude-desktop', true), true);
  assert.equal(mayWait('something-new', true), false);
});

test('agent-sessions-hook --wait: ends with 2 and the message on stderr; at once where it may not wait', { skip: process.platform === 'win32' }, async (t) => {
  const dir = folder(t);
  const run = (entry: string, event = 'Stop') => {
    const p = spawn(process.execPath, ['--conditions=source', fileURLToPath(new URL('./cli.ts', import.meta.url)), '--wait', '20'], { env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: entry, AGENT_SESSIONS_DIR: join(dir, '..', 'sessions') } });
    let err = '';
    let out = '';
    p.stderr.on('data', (d) => (err += d));
    p.stdout.on('data', (d) => (out += d));
    p.stdin.end(JSON.stringify({ session_id: 's1', cwd: '/w/repo', hook_event_name: event }));
    return { p, done: new Promise<{ code: number | null; out: string; err: string }>((r) => p.on('close', (code) => r({ code, out, err }))) };
  };
  assert.deepEqual(await run('sdk-cli').done, { code: 0, out: '', err: '' });
  assert.deepEqual(await run('cli', 'PostToolUse').done, { code: 0, out: '', err: '' });
  let h = run('cli');
  await until(() => canReach('s1', dir));
  sendMessage('s1', 'corre los tests', dir);
  const { code, out, err } = await h.done;
  assert.ok(code === 2 && out === '' && err.endsWith(':\ncorre los tests'));
  h = run('cli', 'SessionStart');
  await until(() => canReach('s1', dir));
  h.p.kill('SIGTERM');
  assert.equal((await h.done).code, 0);
  assert.ok(!existsSync(join(dir, 's1.here.json')));
});
