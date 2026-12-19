import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalize, Registry, Runtime } from '@kiosko/core';
import { CODE_TRIES, editorAuth, editorKeyPath, mintTicket, signRequest, TICKET_TTL_MS } from './auth.ts';
import { editorLink } from './editor-link.ts';
import { readRunningKey } from './running-proof.ts';
import { startServer } from './server.ts';
import { signedFetch } from './signed-fetch.ts';
import { portOf } from './listening.test-helper.ts';

process.env.KIOSKO_QUIET = '1';

const page = { id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [] };
const ALERTS_TOKEN = 'alerts-token-0123456789abcdef';
const PUSH_TOKEN = 'push-token-0123456789abcdef';

async function kiosko() {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-auth-'));
  const configPath = join(dir, 'config.json');
  const rt = new Runtime(new Registry(), normalize({ screens: [{ id: 'desk', name: 'Desk', width: 64, height: 32, device: { driver: 'virtual' }, pages: [page] }], push: { hooks: [{ name: 'ha', token: ALERTS_TOKEN, alerts: true }, { name: 'garage', token: PUSH_TOKEN }] } }));
  rt.start();
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, home: dir, version: '0', checkUpdates: false, homeassistant: false });
  const port = await portOf(srv.server);
  const base = `http://127.0.0.1:${port}`;
  const call = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => fetch(base + path, { ...init, headers: { 'x-kiosko': '1', ...(init.headers ?? {}) } });
  return {
    dir, configPath, rt, srv, port, base, call,
    close: () => {
      srv.close();
      rt.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('the API answers nobody without a session or a signature: the open doors are few and named', async () => {
  const k = await kiosko();
  try {
    // A program of another user can still send X-Kiosko: it gets nothing, read or write.
    for (const [method, path] of [['GET', '/api/state'], ['GET', '/api/events'], ['GET', '/api/logs'], ['GET', '/api/report'], ['GET', '/api/alerts'], ['GET', '/api/screens/desk/frame.jpg'], ['GET', '/api/screens/export?id=desk'], ['GET', '/api/store'], ['GET', '/api/devices/usb'], ['PUT', '/api/config'], ['POST', '/api/plugins/install'], ['POST', '/api/alerts']] as const) {
      const r = await k.call(path, { method, ...(method === 'GET' ? {} : { body: '{}' }) });
      assert.equal(r.status, 401, `${method} ${path}`);
    }
    // Open: what answers here, the terminal's proof, getting a session, the network screens' public certificate.
    assert.equal((await k.call('/api/version')).status, 200);
    assert.notEqual((await k.call('/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"credential":"x"}' })).status, 404);
    // The editor key: the owner's only.
    if (process.platform !== 'win32') assert.equal(statSync(editorKeyPath(k.configPath)).mode & 0o077, 0);
  } finally {
    k.close();
  }
});

test('a ticket from the terminal: one use, for a session that works; then refreshes, signs out', async () => {
  const k = await kiosko();
  try {
    const key = readRunningKey(k.configPath)!;
    assert.ok(key, 'the running key is written once it listens');
    const link = editorLink(`${k.base}/#/screens`, k.configPath);
    const m = /#t=([^/&]+)\/screens$/.exec(link);
    assert.ok(m, link);
    const redeem = (credential: string) => k.call('/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential }) });
    const ok = await redeem(decodeURIComponent(m[1]!));
    assert.equal(ok.status, 200);
    const got = (await ok.json()) as { session: string; media: string };
    assert.equal((await redeem(decodeURIComponent(m[1]!))).status, 401, 'one use');
    const bearer = { authorization: `Bearer ${got.session}` };
    const state = await k.call('/api/state', { headers: bearer });
    assert.equal(state.status, 200);
    assert.ok((await state.json() as { config: unknown }).config);
    // The events stream with the session (the editor reads it with fetch).
    const ac = new AbortController();
    const ev = await k.call('/api/events', { headers: bearer, signal: ac.signal });
    assert.equal(ev.status, 200);
    ac.abort();
    // The media token: pictures and exports, nothing else.
    assert.notEqual((await k.call(`/api/screens/desk/frame.jpg?k=${encodeURIComponent(got.media)}`)).status, 401);
    assert.equal((await k.call(`/api/state?k=${encodeURIComponent(got.media)}`)).status, 401, 'not the state');
    assert.equal((await k.call('/api/state', { headers: { authorization: `Bearer ${got.media}` } })).status, 401, 'not as a session');
    // A ticket for another port, or expired, or tampered with: no.
    assert.equal((await redeem(mintTicket(key, k.port + 1))).status, 401);
    assert.equal((await redeem(mintTicket(key, k.port, Date.now() - TICKET_TTL_MS - 1000))).status, 401);
    assert.equal((await redeem(`${mintTicket(key, k.port).slice(0, -2)}AA`)).status, 401);
    assert.equal((await redeem(mintTicket('E'.repeat(43), k.port))).status, 401, 'another start\'s key');
    // Sign out everywhere: the session ends.
    assert.equal((await k.call('/api/auth/sign-out', { method: 'POST', headers: bearer })).status, 200);
    assert.equal((await k.call('/api/state', { headers: bearer })).status, 401);
  } finally {
    k.close();
  }
});

test('the terminal signs each request: bound to the address it reaches, never replayed', async () => {
  const k = await kiosko();
  try {
    assert.equal((await signedFetch(k.configPath, k.base, '/api/state')).status, 200);
    const key = readRunningKey(k.configPath)!;
    const sig = signRequest(key, 'GET', '/api/state', { address: '127.0.0.1', port: k.port });
    assert.equal((await k.call('/api/state', { headers: { authorization: sig } })).status, 200);
    assert.equal((await k.call('/api/state', { headers: { authorization: sig } })).status, 401, 'a nonce once');
    assert.equal((await k.call('/api/logs', { headers: { authorization: signRequest(key, 'GET', '/api/state', { address: '127.0.0.1', port: k.port }) } })).status, 401, 'for its path only');
    assert.equal((await k.call('/api/state', { headers: { authorization: signRequest(key, 'GET', '/api/state', { address: '127.0.0.2', port: k.port }) } })).status, 401, 'for the address it reached');
    assert.equal((await k.call('/api/state', { headers: { authorization: signRequest(key, 'GET', '/api/state', { address: '127.0.0.1', port: k.port }, Date.now() - 10 * 60_000) } })).status, 401, 'not an old one');
    // A code for an editor that asks: from the terminal, never from a session.
    const code = (await (await signedFetch(k.configPath, k.base, '/api/auth/code', { method: 'POST' })).json()) as { code: string };
    assert.match(code.code, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const s = await k.call('/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential: code.code.toLowerCase() }) });
    assert.equal(s.status, 200, 'typed in lowercase works too');
    const session = ((await s.json()) as { session: string }).session;
    assert.equal((await k.call('/api/auth/code', { method: 'POST', headers: { authorization: `Bearer ${session}` } })).status, 403);
  } finally {
    k.close();
  }
});

test('a push name that may post alerts: its token works for /api/alerts and nothing else; another push token does not', async () => {
  const k = await kiosko();
  try {
    const ha = { authorization: `Bearer ${ALERTS_TOKEN}`, 'content-type': 'application/json' };
    assert.equal((await k.call('/api/alerts', { method: 'POST', headers: ha, body: JSON.stringify({ id: 'smoke', level: 'critical', title: 'Smoke' }) })).status, 200);
    assert.equal((await k.call('/api/alerts', { headers: ha })).status, 200);
    assert.equal((await k.call('/api/alerts/smoke', { method: 'DELETE', headers: ha })).status, 200);
    assert.equal((await k.call('/api/state', { headers: ha })).status, 401, 'not the rest of the API');
    assert.equal((await k.call('/api/alerts', { method: 'POST', headers: { ...ha, authorization: `Bearer ${PUSH_TOKEN}` }, body: '{"title":"x","level":"info"}' })).status, 401, 'a push name without alerts');
    // Its pushes still work as before.
    assert.equal((await fetch(`${k.base}/api/push/garage`, { method: 'POST', headers: { authorization: `Bearer ${PUSH_TOKEN}` }, body: '{"value":1}' })).status, 200);
  } finally {
    k.close();
  }
});

test('codes: a wrong guess costs every open code a try, and they expire', () => {
  let now = 1_000_000;
  const auth = editorAuth({ runningKey: () => 'F'.repeat(43), editorKey: () => 'G'.repeat(43), port: () => 7420, now: () => now });
  const { code } = auth.newCode();
  for (let i = 0; i < CODE_TRIES; i++) assert.equal(auth.redeem('ZZZZ-ZZZZ'), null);
  assert.equal(auth.redeem(code), null, 'burnt by the wrong guesses');
  const fresh = auth.newCode();
  now += 6 * 60_000;
  assert.equal(auth.redeem(fresh.code), null, 'expired');
  // Too many wrong tries in a minute: even a right ticket waits.
  const many = editorAuth({ runningKey: () => 'F'.repeat(43), editorKey: () => 'G'.repeat(43), port: () => 7420, now: () => now });
  for (let i = 0; i < 25; i++) many.redeem('nope');
  assert.equal(many.throttled(), true);
  assert.equal(many.redeem(mintTicket('F'.repeat(43), 7420, now)), null);
  now += 61_000;
  assert.ok(many.redeem(mintTicket('F'.repeat(43), 7420, now)));
});

test('sessions: bound to the port, renewed once a day of use, ended by a new editor key', () => {
  let now = 5_000_000;
  let editorKey = 'H'.repeat(43);
  const a = editorAuth({ runningKey: () => null, editorKey: () => editorKey, port: () => 7420, now: () => now });
  const b = editorAuth({ runningKey: () => null, editorKey: () => editorKey, port: () => 7421, now: () => now });
  const s = a.session();
  const req = (token: string) => ({ headers: { authorization: `Bearer ${token}` }, socket: {}, method: 'GET' }) as never;
  assert.equal(a.check(req(s), '/api/state')?.kind, 'session');
  assert.equal(b.check(req(s), '/api/state'), null, 'another port (another user\'s Kiosko, another instance)');
  now += 2 * 24 * 3600_000;
  const p = a.check(req(s), '/api/state');
  assert.ok(p?.kind === 'session' && p.renew, 'renewed after a day');
  now += 6 * 24 * 3600_000;
  assert.equal(a.check(req(s), '/api/state'), null, 'the old one expired');
  assert.equal(a.check(req((p as { renew: string }).renew), '/api/state')?.kind, 'session', 'the renewed one works');
  editorKey = 'J'.repeat(43);
  assert.equal(a.check(req((p as { renew: string }).renew), '/api/state'), null, 'signed out');
});
