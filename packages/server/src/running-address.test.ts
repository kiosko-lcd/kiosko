import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropRunningInfo, pickPort, portFree, readRunningInfo, runningInfoPath, runningPort, servesConfig, writeRunningInfo } from './running-address.ts';

const listen = (port = 0): Promise<{ port: number; close: () => Promise<void> }> =>
  new Promise((ok) => {
    const s = createServer();
    s.listen(port, '127.0.0.1', () => ok({ port: (s.address() as AddressInfo).port, close: () => new Promise((c) => s.close(() => c())) }));
  });

test('pickPort: the port wanted when free, else the next free one, else none', async () => {
  const taken = new Set([7420, 7421]);
  const free = async (_h: string, p: number) => !taken.has(p);
  assert.deepEqual(await pickPort('127.0.0.1', 7419, { free }), { port: 7419, moved: false });
  assert.deepEqual(await pickPort('127.0.0.1', 7420, { free }), { port: 7422, moved: true });
  assert.equal(await pickPort('127.0.0.1', 7420, { free, tries: 2 }), null);
  assert.equal(await pickPort('127.0.0.1', 65535, { free: async () => false }), null, 'never past 65535');
});

test('portFree: a port another program listens on is not free, and asking lets it go again', async () => {
  const other = await listen();
  try {
    assert.equal(await portFree('127.0.0.1', other.port), false);
    const picked = await pickPort('127.0.0.1', other.port);
    assert.ok(picked && picked.moved && picked.port > other.port, `moved past ${other.port}: ${JSON.stringify(picked)}`);
    // The check took nothing: the port it picked can be listened on.
    const mine = await listen(picked!.port);
    await mine.close();
  } finally {
    await other.close();
  }
});

test('the running file: written owner-only, read while its process lives, removed only by it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-running-'));
  const config = join(dir, 'config.json');
  try {
    assert.equal(readRunningInfo(config), null);
    assert.equal(runningPort(config), null);
    writeRunningInfo(config, { pid: process.pid, host: '127.0.0.1', port: 7421, version: '0.0.0', since: 1 });
    assert.equal(runningPort(config), 7421);
    if (process.platform !== 'win32') assert.equal(statSync(runningInfoPath(config)).mode & 0o077, 0, 'nobody else reads it');
    // Another start's file is not this process's to remove.
    dropRunningInfo(config, process.pid + 1);
    assert.equal(runningPort(config), 7421);
    dropRunningInfo(config);
    assert.equal(runningPort(config), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the running file of a process that is gone (a crash, a power cut), or a broken one, is not believed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-running-'));
  const config = join(dir, 'config.json');
  try {
    writeRunningInfo(config, { pid: 4_000_000, host: '127.0.0.1', port: 7421, version: '0.0.0', since: 1 });
    assert.equal(readRunningInfo(config, { alive: () => false }), null);
    assert.equal(readRunningInfo(config, { alive: () => true })?.port, 7421);
    for (const bad of ['{', '{"pid":1,"host":"h","port":70000,"version":"v","since":1}', '{"pid":-1,"host":"h","port":7420,"version":"v","since":1}', 'null']) {
      writeFileSync(runningInfoPath(config), bad);
      assert.equal(readRunningInfo(config, { alive: () => true }), null, bad);
    }
    assert.ok(readFileSync(runningInfoPath(config), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('servesConfig: only the Kiosko that proves it runs with this config, not whatever answers on the port', async () => {
  const { createServer: http } = await import('node:http');
  const { answerProof } = await import('./proving-server.test-helper.ts');
  const { writeRunningKey } = await import('./running-proof.ts');
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-running-'));
  const config = join(dir, 'config.json');
  const key = writeRunningKey(config);
  let holds = key;
  const s = http((req, res) => {
    if (req.url === '/api/version') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"version":"9"}');
    if (req.url === '/api/running/proof') return void answerProof(req, res, holds);
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
  try {
    assert.equal(await servesConfig(url, config), true);
    holds = 'C'.repeat(43);
    assert.equal(await servesConfig(url, config), false, 'another key: another Kiosko (or another user\'s program)');
    assert.equal(await servesConfig('http://127.0.0.1:1/', config), false);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
