import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalize, Registry, Runtime } from '@kiosko/core';
import { startServer } from './server.ts';
import { portOf } from './listening.test-helper.ts';

process.env.KIOSKO_QUIET = '1';

const page = (id: string) => ({ id, name: id.toUpperCase(), grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [] });

test('the tap API: a click on a screen\'s live picture taps it there, and says what it did; the state says it too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-touch-'));
  const rt = new Runtime(new Registry(), normalize({ screens: [{ id: 'desk', name: 'Desk', width: 64, height: 32, pixelShift: { enabled: false }, device: { driver: 'virtual' }, pages: [page('a'), page('b')] }] }));
  rt.start();
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath: join(dir, 'config.json'), webDir: dir, version: '0', checkUpdates: false, homeassistant: false });
  const base = `http://127.0.0.1:${await portOf(srv.server)}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-kiosko': '1', authorization: `Bearer ${srv.auth.session()}` }) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  try {
    const until = async (cond: () => boolean) => {
      for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(cond());
    };
    await until(() => !!rt.lastFrame('desk'));
    // Long enough on the glass: not a change of a moment ago.
    await new Promise((r) => setTimeout(r, 800));
    assert.equal((await call('POST', '/api/screens/desk/tap', { x: 1, y: 1 }, {})).status, 403, 'it changes what is shown: X-Kiosko');
    assert.equal((await call('POST', '/api/screens/nope/tap', { x: 1, y: 1 })).status, 404);
    const bad = await call('POST', '/api/screens/desk/tap', { x: 'left', y: 1 });
    assert.deepEqual([bad.status, bad.body.code], [400, 'badTap']);
    const from = rt.lastFrame('desk')!;
    const r = await call('POST', '/api/screens/desk/tap', { x: 10, y: 10, frame: from.at });
    assert.equal(r.status, 200);
    assert.equal(r.body.outcome.result, 'page');
    assert.equal(r.body.outcome.from, from.pageId);
    assert.notEqual(r.body.outcome.to, from.pageId);
    assert.deepEqual([r.body.outcome.x, r.body.outcome.y], [10, 10]);
    await until(() => rt.lastFrame('desk')?.pageId === r.body.outcome.to);
    const st = (await call('GET', '/api/state')).body.status.screens.find((s: { id: string }) => s.id === 'desk');
    assert.deepEqual(st.touch.input, [], 'a virtual screen has no touch of its own');
    assert.equal(st.touch.last.result, 'page');
    // Off the picture: nothing.
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await call('POST', '/api/screens/desk/tap', { x: 500, y: 10 })).body.outcome.why, 'outside');
  } finally {
    srv.close();
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
