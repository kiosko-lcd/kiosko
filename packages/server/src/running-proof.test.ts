import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { normalize, Registry, Runtime } from '@kiosko/core';
import { portOf } from './listening.test-helper.ts';
import { findRunning } from './config-cli.ts';
import { canonicalAddress, endpointOf, isLoopbackAddress, localTargets, proofNonce, proofHolds, provesRunning, readRunningKey, runningKeyPath } from './running-proof.ts';
import { startServer } from './server.ts';

process.env.KIOSKO_QUIET = '1';

const root = resolve(import.meta.dirname, '../../..');

test('the running Kiosko proves it uses its config: a key of its own per start, the owner\'s only, gone when it stops', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-proof-'));
  const configPath = join(dir, 'config.json');
  const rt = new Runtime(new Registry(), normalize({}));
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
  try {
    const base = `http://127.0.0.1:${await portOf(srv.server)}`;
    const key = readRunningKey(configPath);
    assert.ok(key, 'written once it listens');
    if (process.platform !== 'win32') assert.equal(statSync(runningKeyPath(configPath)).mode & 0o777, 0o600);
    assert.equal(await provesRunning(base, configPath), true);

    const ask = (body: unknown, headers: Record<string, string> = { 'x-kiosko': '1' }) =>
      fetch(`${base}/api/running/proof`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const nonce = proofNonce();
    const r = await ask({ nonce });
    assert.equal(r.status, 200);
    const answer = ((await r.json()) as { proof: string }).proof;
    assert.ok(proofHolds(key, nonce, endpointOf(base)!, answer));
    // For the address and port it was reached at, nothing else.
    assert.ok(!proofHolds(key, nonce, { ...endpointOf(base)!, port: endpointOf(base)!.port + 1 }, answer));
    assert.ok(!proofHolds(key, nonce, { ...endpointOf(base)!, address: '127.0.0.2' }, answer));
    assert.equal((await ask({ nonce }, {})).status, 403, 'mutating needs X-Kiosko');
    assert.equal((await ask({ nonce: 'short' })).status, 400);
    // Another start's key (or none here) proves nothing.
    writeFileSync(runningKeyPath(configPath), `${'A'.repeat(43)}\n`);
    assert.equal(await provesRunning(base, configPath), false);
    rmSync(runningKeyPath(configPath));
    assert.equal(await provesRunning(base, configPath), false);
  } finally {
    srv.close();
    rt.stop();
  }
  try {
    // A key of a start that is not this one is left for it.
    const rt2 = new Runtime(new Registry(), normalize({}));
    const srv2 = startServer({ runtime: rt2, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
    await portOf(srv2.server);
    assert.ok(existsSync(runningKeyPath(configPath)));
    srv2.close();
    rt2.stop();
    assert.equal(existsSync(runningKeyPath(configPath)), false, 'its own goes when it stops');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kiosko config import --apply: something else on the port that says it uses this config never gets it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-impostor-'));
  const configPath = join(dir, 'config.json');
  const before = JSON.stringify({ theme: 'dark' });
  writeFileSync(configPath, before);
  writeFileSync(join(dir, 'new.json'), JSON.stringify({ theme: 'paper' }));
  // A key on disk, as an earlier Kiosko left it: the impostor can't read it, so it answers with anything.
  writeFileSync(runningKeyPath(configPath), `${'B'.repeat(43)}\n`);
  const seen: string[] = [];
  const impostor = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/state') return res.end(JSON.stringify({ rev: 1, config: normalize({}), paths: { config: configPath } }));
    if (req.url === '/api/running/proof') return res.end(JSON.stringify({ proof: 'x'.repeat(43) }));
    res.end('{}');
  }).listen(0, '127.0.0.1');
  try {
    const port = await portOf(impostor);
    const run = (...args: string[]) =>
      new Promise<{ status: number | null; stdout: string }>((done) => {
        const p = spawn(process.execPath, ['--conditions=source', join(root, 'packages/server/src/cli.ts'), 'config', 'import', join(dir, 'new.json'), '--no-preview', '--port', String(port), '--config', configPath, ...args], {
          env: { ...process.env, KIOSKO_HOME: dir, NO_COLOR: '1' },
        });
        let stdout = '';
        p.stdout.on('data', (d) => (stdout += String(d)));
        p.on('close', (status) => done({ status, stdout }));
      });
    const dry = await run();
    assert.equal(dry.status, 0, dry.stdout);
    assert.match(dry.stdout, /could not prove it is the Kiosko running with it/);
    const applied = await run('--apply');
    assert.equal(applied.status, 1, applied.stdout);
    assert.match(applied.stdout, /Not applied: something at http:\/\/127\.0\.0\.1:\d+ says it uses this config but could not prove it/);
    assert.ok(!seen.some((s) => s.startsWith('PUT')), `never sent the config: ${seen.join(', ')}`);
    assert.equal(readFileSync(configPath, 'utf8'), before, 'nor written under its feet');
    assert.deepEqual(readdirSync(dir).filter((f) => f.includes('.bak-')), [], 'nor a backup made for nothing');
  } finally {
    impostor.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A relay (another user's program where the terminal connects): each request is passed on to the
 * Kiosko at `to`, with the Host header that one expects, and its answer passed back as it is.
 */
function relay(to: number, seen: string[]): Server {
  return createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const up = request({ host: '127.0.0.1', port: to, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${to}` }, agent: false }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
}

test('a relay where the terminal connects passes the nonce on to the real Kiosko, and still proves nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-relay-'));
  const configPath = join(dir, 'config.json');
  const before = JSON.stringify({ theme: 'dark' });
  writeFileSync(configPath, before);
  writeFileSync(join(dir, 'new.json'), JSON.stringify({ theme: 'paper' }));
  const rt = new Runtime(new Registry(), normalize(JSON.parse(before)));
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
  const seen: string[] = [];
  const middle = relay(await portOf(srv.server), seen).listen(0, '127.0.0.1');
  try {
    const kiosko = `http://127.0.0.1:${await portOf(srv.server)}`;
    const via = `http://127.0.0.1:${await portOf(middle)}`;
    assert.equal(await provesRunning(kiosko, configPath), true);
    // The real Kiosko answers through the relay (it is from this machine), for the address it was reached at: not the relay's.
    assert.equal(await provesRunning(via, configPath), false);
    assert.ok(seen.includes('POST /api/running/proof'), seen.join(', '));
    const found = await findRunning(normalize({}), configPath, { host: '127.0.0.1', port: String(await portOf(middle)) });
    assert.deepEqual([found?.base, found?.same, found?.unproved], [via, false, true]);

    // kiosko config import --apply through it: refused, and nothing but the questions went through.
    const run = (...args: string[]) =>
      new Promise<{ status: number | null; stdout: string }>((done) => {
        const p = spawn(process.execPath, ['--conditions=source', join(root, 'packages/server/src/cli.ts'), 'config', 'import', join(dir, 'new.json'), '--no-preview', '--host', '127.0.0.1', '--port', String(endpointOf(via)!.port), '--config', configPath, ...args], {
          env: { ...process.env, KIOSKO_HOME: dir, NO_COLOR: '1' },
        });
        let stdout = '';
        p.stdout.on('data', (d) => (stdout += String(d)));
        p.on('close', (status) => done({ status, stdout }));
      });
    const applied = await run('--apply');
    assert.equal(applied.status, 1, applied.stdout);
    assert.match(applied.stdout, /could not prove it is the Kiosko running with it/);
    assert.ok(!seen.some((l) => l.startsWith('PUT')), `never sent the config: ${seen.join(', ')}`);
    assert.equal(rt.config.theme, 'dark');
    assert.equal(readFileSync(configPath, 'utf8'), before);
  } finally {
    middle.close();
    srv.close();
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a name with the relay at its first address: that one proves nothing, and the Kiosko at the next is the one used', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-relay-name-'));
  const configPath = join(dir, 'config.json');
  const rt = new Runtime(new Registry(), normalize({}));
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
  const seen: string[] = [];
  try {
    const port = await portOf(srv.server);
    // The same port on another loopback address (as ::1 is to 127.0.0.1 for "localhost").
    const middle = relay(port, seen);
    const bound = await new Promise<boolean>((done) => {
      middle.once('error', () => done(false));
      middle.listen(port, '127.0.0.2', () => done(true));
    });
    if (!bound) return t.skip('127.0.0.2 is not a loopback address here');
    try {
      const found = await findRunning(normalize({}), configPath, { host: 'kiosko.test', port: String(port), resolve: async () => ['127.0.0.2', '127.0.0.1'] });
      assert.deepEqual([found?.base, found?.same], [`http://127.0.0.1:${port}`, true]);
      assert.ok(seen.includes('POST /api/running/proof'), 'the relay was asked first');
    } finally {
      middle.close();
    }
  } finally {
    srv.close();
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('where the terminal connects: addresses as they are, a name only to addresses of this machine', async () => {
  const own = () => ['127.0.0.1', '::1', '192.168.1.20', 'fe80::1'];
  const names = (...addresses: string[]) => ({ resolve: async () => addresses, ownAddresses: own });
  assert.deepEqual(await localTargets('127.0.0.1'), ['127.0.0.1']);
  assert.deepEqual(await localTargets('192.168.1.20'), ['192.168.1.20']);
  assert.deepEqual(await localTargets('[::1]'), ['::1']);
  assert.deepEqual(await localTargets('0.0.0.0'), ['127.0.0.1']);
  assert.deepEqual(await localTargets('::'), ['::1', '127.0.0.1']);
  assert.deepEqual(await localTargets('localhost', names('::1', '127.0.0.1')), ['::1', '127.0.0.1']);
  // Loopback first, then this machine's own; another machine's never; each once.
  assert.deepEqual(await localTargets('box.local', names('192.168.1.20', '203.0.113.9', '127.0.1.1', '::ffff:127.0.1.1')), ['127.0.1.1', '192.168.1.20']);
  assert.deepEqual(await localTargets('elsewhere.example', names('203.0.113.9')), []);
  assert.deepEqual(await localTargets('nowhere.invalid', { resolve: async () => Promise.reject(new Error('ENOTFOUND')) }), []);

  // A base by its address only.
  assert.deepEqual(endpointOf('http://127.0.0.1:7420'), { address: '127.0.0.1', port: 7420 });
  assert.deepEqual(endpointOf('http://[::1]:7420'), { address: '::1', port: 7420 });
  assert.equal(endpointOf('http://localhost:7420'), null);
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-proof-name-'));
  try {
    writeFileSync(runningKeyPath(join(dir, 'config.json')), `${'C'.repeat(43)}\n`);
    let asked = false;
    const f = (async () => {
      asked = true;
      return new Response('{}');
    }) as typeof fetch;
    assert.equal(await provesRunning('http://localhost:7420', join(dir, 'config.json'), f), false);
    assert.equal(asked, false, 'a name is never asked');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // One spelling of an address for both ends.
  for (const [a, b] of [['::1', '0:0:0:0:0:0:0:1'], ['[::1]', '::1'], ['::ffff:127.0.0.1', '127.0.0.1'], ['::ffff:7f00:1', '127.0.0.1'], ['2001:DB8::A', '2001:db8:0::a'], ['64:ff9b::1.2.3.4', '64:ff9b::102:304']] as const)
    assert.equal(canonicalAddress(a), canonicalAddress(b), `${a} = ${b}`);
  assert.notEqual(canonicalAddress('::1'), canonicalAddress('127.0.0.1'));
  for (const a of ['127.0.0.1', '127.9.8.7', '::1', '::ffff:127.0.0.1']) assert.ok(isLoopbackAddress(a), a);
  for (const a of ['0.0.0.0', '::', '192.168.1.20', 'localhost']) assert.ok(!isLoopbackAddress(a), a);
});
