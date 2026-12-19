/**
 * Every change of the config goes through `commitConfig`: the server's
 * routes, the CLI's commands. A listener hears each one with who made it,
 * and the server's own listener does what each route did before: the
 * runtime takes the config, and the editors get the same `config` event.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { Registry, Runtime, commitConfig, normalize, onConfigCommit, type ConfigCommitter } from '@kiosko/core';
import { defineJob, definePlugin } from '@kiosko/sdk';
import { configCommand } from './config-cli.ts';
import { freePort, portOf } from './listening.test-helper.ts';
import { startServer } from './server.ts';

process.env.KIOSKO_QUIET = '1';

const plugin = definePlugin({
  id: 'probe-commit',
  name: 'Probe',
  version: '1.0.0',
  requires: ['jobs'],
  jobs: [defineJob({ id: 'tidy', name: 'Tidy', everyMs: 3_600_000, run: async () => 'ok' })],
});

const until = async (what: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** The server-sent events of the editor's stream, as they come. */
async function events(url: string, signal: AbortSignal, session: string): Promise<{ event: string; data: any }[]> {
  const got: { event: string; data: any }[] = [];
  const r = await fetch(url, { signal, headers: { authorization: `Bearer ${session}` } });
  void (async () => {
    let buf = '';
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        buf += Buffer.from(chunk).toString('utf8');
        let at: number;
        while ((at = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, at);
          buf = buf.slice(at + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) got.push({ event, data: JSON.parse(data) });
        }
      }
    } catch {
      /* aborted */
    }
  })();
  await until(() => got.some((e) => e.event === 'hello'));
  return got;
}

test('the server commits every change of the config: the runtime takes it, and the editors hear of it as before', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-commit-api-'));
  const reg = new Registry();
  // Not built in: it may be moved into a process of its own.
  reg.add(plugin, 'test');
  const rt = new Runtime(reg, normalize({ locale: 'en' }));
  rt.start();
  const configPath = join(dir, 'config.json');
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
  const base = `http://127.0.0.1:${await portOf(srv.server)}`;
  const commits: ConfigCommitter[] = [];
  const off = onConfigCommit((c) => {
    if (c.path !== configPath) return;
    commits.push(c.by);
    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).plugins, JSON.parse(JSON.stringify(c.config.plugins)), 'written before it is told');
  });
  const ac = new AbortController();
  const call = async (method: string, path: string, body?: unknown, client?: string) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-kiosko': '1', authorization: `Bearer ${srv.auth.session()}`, ...(client ? { 'x-kiosko-client': client } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  try {
    const sse = await events(`${base}/api/events`, ac.signal, srv.auth.session());
    const configEvents = () => sse.filter((e) => e.event === 'config').map((e) => e.data);
    const put = async (client?: string) => {
      const st = (await call('GET', '/api/state')).body;
      assert.equal((await call('PUT', '/api/config', { config: st.config, baseRev: st.rev }, client)).status, 200);
    };
    const rev0 = (await call('GET', '/api/state')).body.rev;
    // The editor's API: from a tab, from a client that doesn't say, from `kiosko config import`.
    await put('tab-1');
    await put();
    await put('cli-import');
    // The plugin's switches.
    assert.equal((await call('POST', '/api/plugins/probe-commit/jobs/tidy/enabled', { enabled: true })).status, 200);
    assert.equal(rt.config.plugins.jobs?.['probe-commit/tidy'], true, 'the runtime has it');
    assert.equal((await call('POST', '/api/plugins/probe-commit/enabled', { enabled: false })).status, 200);
    assert.deepEqual(rt.config.plugins.disabled, ['probe-commit']);
    // Its code can't be loaded again here (no folder): refused after the commit, which stands, as before.
    assert.equal((await call('POST', '/api/plugins/probe-commit/isolate', { isolate: false })).status, 409);
    assert.deepEqual(rt.config.plugins.isolate, { 'probe-commit': false });
    // A commit from anywhere in this process, for this config: the runtime takes it too.
    commitConfig(normalize({ ...rt.config, theme: 'ink' }), { path: configPath, by: { kind: 'cli', command: 'test' } });
    assert.equal(rt.config.theme, 'ink');

    assert.deepEqual(commits, [
      { kind: 'editor', tab: 'tab-1' },
      { kind: 'editor', tab: null },
      { kind: 'cli', command: 'config import', client: 'cli-import' },
      { kind: 'plugin', id: 'probe-commit', change: 'job', job: 'tidy' },
      { kind: 'plugin', id: 'probe-commit', change: 'enabled' },
      { kind: 'plugin', id: 'probe-commit', change: 'isolate' },
      { kind: 'cli', command: 'test' },
    ]);
    // One `config` event per commit, a revision each, `by` as the editor has always read it.
    await until(() => configEvents().length === commits.length);
    assert.deepEqual(configEvents(), ['tab-1', null, 'cli-import', null, null, null, null].map((by, i) => ({ rev: rev0 + i + 1, by })));
    // The job's log line goes out before the config event, as it did.
    const kinds = sse.map((e) => (e.event === 'log' && /background job turned on/.test(JSON.stringify(e.data)) ? 'job log' : e.event === 'config' ? `config ${e.data.rev}` : e.event));
    assert.ok(kinds.indexOf('job log') >= 0 && kinds.indexOf('job log') < kinds.indexOf(`config ${rev0 + 4}`), kinds.join(', '));

    srv.close();
    // Closed: a commit of that file is no longer this server's.
    commitConfig(normalize({ ...rt.config, theme: 'paper' }), { path: configPath, by: { kind: 'cli', command: 'test' } });
    assert.equal(rt.config.theme, 'ink');
  } finally {
    off();
    ac.abort();
    srv.close();
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kiosko config import --apply commits the config, with or without a running Kiosko', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-commit-cli-'));
  const reg = new Registry();
  const configPath = join(dir, 'config.json');
  const file = join(dir, 'in.json');
  writeFileSync(file, JSON.stringify({ theme: 'paper' }));
  const commits: ConfigCommitter[] = [];
  const off = onConfigCommit((c) => resolve(c.path) === resolve(configPath) && commits.push(c.by));
  const quiet = console.log;
  console.log = () => undefined;
  const ctx = { configPath, registry: async () => reg };
  try {
    // Nothing listens where it looks for a running Kiosko: written here.
    assert.equal(await configCommand(['import', file, '--apply', '--no-preview', '--host', '127.0.0.1', '--port', String(await freePort())], ctx), 0);
    assert.deepEqual(commits, [{ kind: 'cli', command: 'config import' }]);
    assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).theme, 'paper');
    // A Kiosko running with this config: applied through it.
    const rt = new Runtime(reg, normalize(JSON.parse(readFileSync(configPath, 'utf8'))));
    const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
    try {
      const port = await portOf(srv.server);
      writeFileSync(file, JSON.stringify({ theme: 'ink' }));
      assert.equal(await configCommand(['import', file, '--apply', '--no-preview', '--host', '127.0.0.1', '--port', String(port)], ctx), 0);
      assert.deepEqual(commits.at(-1), { kind: 'cli', command: 'config import', client: 'cli-import' });
      assert.equal(rt.config.theme, 'ink');
    } finally {
      srv.close();
      rt.stop();
    }
  } finally {
    console.log = quiet;
    off();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nothing but commitConfig writes the config', () => {
  const root = resolve(import.meta.dirname, '../..');
  const sources = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = join(d, e.name);
      if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$|test-helper/.test(e.name) ? [p] : [];
    });
  const writers = ['core/src', 'server/src'].flatMap((d) => sources(join(root, d))).filter((f) => /(?<![.\w])saveConfig\(/.test(readFileSync(f, 'utf8').replace(/export function saveConfig\(/, '')));
  assert.deepEqual(writers.map((f) => relative(root, f).split(sep).join('/')), ['core/src/config/store.ts'], 'only commitConfig, in store.ts, calls saveConfig');
});
