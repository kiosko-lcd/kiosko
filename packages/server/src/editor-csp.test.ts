import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Registry, Runtime, normalize } from '@kiosko/core';
import { editorCsp, startServer } from './server.ts';
import { portOf } from './listening.test-helper.ts';
import { StoreCatalog } from './store.ts';

process.env.KIOSKO_QUIET = '1';

/** A policy's directives, by name. */
const directives = (csp: string): Map<string, string[]> => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([name, ...values]) => [name!, values]));

test('the editor\'s server: a Content-Security-Policy on its page, its files, the reception page and the API', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-editor-csp-'));
  const web = join(dir, 'web');
  mkdirSync(join(web, 'assets'), { recursive: true });
  mkdirSync(join(web, 'call'), { recursive: true });
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>Kiosko</title><div id="app"></div><script type="module" src="/assets/app.js"></script>');
  writeFileSync(join(web, 'assets/app.js'), 'export {};');
  writeFileSync(join(web, 'call/index.html'), '<!doctype html><title>Kiosko</title><script src="/call/call.js" defer></script>');
  const rt = new Runtime(new Registry(), normalize({ screens: [] }));
  const store = new StoreCatalog({ cacheDir: join(dir, 'store'), url: 'https://store.example/store/v1/', snapshot: () => null, fetch: (async () => { throw new Error('offline'); }) as never });
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath: join(dir, 'config.json'), webDir: web, version: '0', checkUpdates: false, homeassistant: false, networkScreens: false, store });
  t.after(() => {
    srv.close();
    rt.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${await portOf(srv.server)}`;

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="app"/);
  const csp = page.headers.get('content-security-policy') ?? '';
  const d = directives(csp);
  // Its own scripts only: nothing inline, nothing eval'd, no other origin.
  assert.deepEqual(d.get('script-src'), ["'self'"]);
  assert.deepEqual(d.get('default-src'), ["'none'"]);
  assert.deepEqual(d.get('object-src'), ["'none'"]);
  assert.deepEqual(d.get('base-uri'), ["'none'"]);
  assert.deepEqual(d.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(d.get('form-action'), ["'self'"]);
  // The store's pictures and clips come from its site; the setup's place search is the only other place it fetches.
  assert.deepEqual(d.get('img-src'), ["'self'", 'blob:', 'data:', 'https://store.example']);
  assert.deepEqual(d.get('media-src'), ["'self'", 'https://store.example']);
  assert.deepEqual(d.get('connect-src'), ["'self'", 'https://geocoding-api.open-meteo.com']);
  assert.doesNotMatch(csp, /unsafe-eval|\*/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');

  // The same policy on everything it answers: the script, a route of the editor, the reception page, the API.
  for (const path of ['/assets/app.js', '/screens/x', '/call/', '/api/version']) {
    const r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get('content-security-policy'), csp, path);
    await r.arrayBuffer();
  }
});

test('the editor\'s policy: a store that is not a web address adds no origin', () => {
  for (const url of ['not an address', 'file:///srv/store/']) {
    const d = directives(editorCsp(url));
    assert.deepEqual(d.get('img-src'), ["'self'", 'blob:', 'data:'], url);
    assert.deepEqual(d.get('media-src'), ["'self'"], url);
  }
  assert.deepEqual(directives(editorCsp('http://127.0.0.1:8080/store/v1/')).get('img-src'), ["'self'", 'blob:', 'data:', 'http://127.0.0.1:8080']);
});
