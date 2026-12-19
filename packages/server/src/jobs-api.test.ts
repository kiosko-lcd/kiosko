/**
 * Background jobs and capabilities as the editor sees them: the catalogue
 * lists the jobs, the status says how each is doing, a switch turns one on
 * (and is written to the config), and the state says what this Kiosko can do.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalize, Registry, Runtime } from '@kiosko/core';
import { SDK_CAPABILITIES, defineJob, definePlugin } from '@kiosko/sdk';
import { startServer } from './server.ts';
import { portOf } from './listening.test-helper.ts';

process.env.KIOSKO_QUIET = '1';

const plugin = definePlugin({
  id: 'cal',
  name: 'Calendar',
  version: '1.0.0',
  requires: ['jobs'],
  permissions: { network: ['calendar.example'], sources: ['travel/time'] },
  jobs: [defineJob({ id: 'sync', name: { en: 'Sync to disk', es: 'Copiar al disco' }, description: 'Keeps a copy for offline days.', everyMs: 3_600_000, at: ['03:30'], run: async () => 'ok' })],
});

test('jobs over the API: listed off, turned on and off by the user, with their status; the state says the capabilities', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-jobs-api-'));
  const reg = new Registry();
  reg.add(plugin);
  const rt = new Runtime(reg, normalize({ locale: 'en' }));
  rt.start();
  const configPath = join(dir, 'config.json');
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
  const port = await portOf(srv.server);
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-kiosko': '1', authorization: `Bearer ${srv.auth.session()}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  try {
    const state = (await call('GET', '/api/state')).body;
    assert.deepEqual(state.capabilities, [...SDK_CAPABILITIES]);
    const cat = state.catalog.find((p: { id: string }) => p.id === 'cal');
    assert.deepEqual(cat.jobs, [{ type: 'cal/sync', name: 'Sync to disk', description: 'Keeps a copy for offline days.', everyMs: 3_600_000, at: ['03:30'], timeoutMs: null }]);
    assert.deepEqual(cat.capabilities, ['jobs']);
    assert.deepEqual(cat.permissions.sources, ['travel/time'], 'what it reads of other plugins, for the permission list');
    assert.deepEqual(state.status.jobs.map((j: { type: string; enabled: boolean; nextAt: number | null }) => [j.type, j.enabled, j.nextAt]), [['cal/sync', false, null]], 'off by default');

    const on = await call('POST', '/api/plugins/cal/jobs/sync/enabled', { enabled: true });
    assert.equal(on.status, 200);
    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).plugins.jobs, { 'cal/sync': true }, 'kept in the config');
    const st = on.body.status.jobs[0];
    assert.equal(st.enabled, true);
    assert.ok(st.nextAt > Date.now(), 'scheduled');
    assert.equal(st.lastRun, null);

    // Switching the plugin off and on keeps the job's switch.
    await call('POST', '/api/plugins/cal/enabled', { enabled: false });
    const back = await call('POST', '/api/plugins/cal/enabled', { enabled: true });
    assert.deepEqual(back.body.config.plugins.jobs, { 'cal/sync': true });

    const off = await call('POST', '/api/plugins/cal/jobs/sync/enabled', { enabled: false });
    assert.equal(off.body.status.jobs[0].enabled, false);
    assert.equal(off.body.config.plugins.jobs, undefined, 'nothing left on: nothing written');
    assert.equal((await call('POST', '/api/plugins/cal/jobs/nope/enabled', { enabled: true })).status, 404);
  } finally {
    srv.close();
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
