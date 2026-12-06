import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { normalize, Registry, Runtime } from '@kiosko/core';
import { portOf } from './listening.test-helper.ts';
import { proofNonce, proofHolds, provesRunning, readRunningKey, runningKeyPath } from './running-proof.ts';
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
    assert.ok(proofHolds(key, nonce, ((await r.json()) as { proof: string }).proof));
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
