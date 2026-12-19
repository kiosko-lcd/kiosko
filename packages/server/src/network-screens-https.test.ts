/**
 * The network-screens server over HTTPS (docs/browser-screens.md, "HTTPS"): Kiosko's own
 * certificate or the user's, nothing served in plain http, a viewer pairing over wss.
 */
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import * as tlsModule from 'node:tls';
import type { TLSSocket } from 'node:tls';
import { Registry, Runtime, normalize, type Config } from '@kiosko/core';
import core, { pushes } from '@kiosko/plugin-core';
import { ViewerClient, type KeyStore, type ViewerState, type WsLike } from '../../web/src/viewer/client.ts';
import { startServer } from './server.ts';
import { freePort, portOf } from './listening.test-helper.ts';
import { starterConfig } from './starter.ts';
import { makeAuthority, makeServerCert } from './tls/x509.ts';

process.env.KIOSKO_QUIET = '1';

const until = async (what: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await what())) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
};

class MemStore implements KeyStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

/** A Kiosko whose folder (and so its own certificates) is a temporary one. */
async function kiosko(t: TestContext, tls: NonNullable<Config['networkScreens']>['tls']) {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-https-'));
  mkdirSync(join(dir, 'viewer'));
  writeFileSync(join(dir, 'viewer', 'index.html'), '<!doctype html><title>viewer</title>');
  writeFileSync(join(dir, 'viewer', 'viewer.js'), 'console.log(1)');
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>editor</title>');
  const reg = new Registry();
  reg.add(core);
  const port = await freePort();
  const cfg = normalize({ ...starterConfig(reg, { locale: 'en' }), networkScreens: { enabled: true, host: '127.0.0.1', port, ...(tls ? { tls } : {}) } });
  const rt = new Runtime(reg, cfg);
  rt.browsers.setOptions({ waitMs: 300, maxWaitMs: 2000 });
  const configPath = join(dir, 'config.json');
  writeFileSync(configPath, JSON.stringify(cfg));
  const srv = startServer({ runtime: rt, host: '127.0.0.1', port: 0, configPath, webDir: dir, home: dir, version: '0', checkUpdates: false, homeassistant: false, tlsCheckMs: 100 });
  const editor = await portOf(srv.server);
  rt.start();
  const viewers: ViewerClient[] = [];
  t.after(async () => {
    for (const v of viewers) v.stop();
    srv.close();
    rt.stop();
    await srv.networkScreensReady();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${editor}${path}`, { method, headers: { 'content-type': 'application/json', 'x-kiosko': '1', authorization: `Bearer ${srv.auth.session()}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, headers: r.headers, body: (type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer())) as any };
  };
  const setTls = async (next: NonNullable<Config['networkScreens']>['tls']) => {
    const cur = (await call('GET', '/api/state')).body;
    const c = structuredClone(cur.config);
    c.networkScreens.tls = next;
    assert.equal((await call('PUT', '/api/config', { config: c, baseRev: cur.rev })).status, 200);
    await srv.networkScreensReady();
  };
  const viewer = (store = new MemStore()) => {
    const v = { store, states: [] as ViewerState[], frames: 0, client: null as unknown as ViewerClient };
    v.client = new ViewerClient({
      url: `wss://127.0.0.1:${port}/ws`,
      store,
      WebSocket: WebSocket as unknown as new (url: string) => WsLike,
      id: 'Wall tablet',
      size: () => ({ w: 1280, h: 800 }),
      onState: (s) => v.states.push(s),
      onFrame: (_n, _img, done) => {
        v.frames++;
        done(true, 3);
      },
      retryMs: 50,
      maxRetryMs: 200,
    });
    viewers.push(v.client);
    v.client.start();
    return v;
  };
  return { rt, srv, call, setTls, viewer, port, dir };
}

/** A GET over HTTPS trusting `ca` (none: trusting nothing, the certificate is only read). */
function get(port: number, path: string, ca?: string) {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: Buffer; peer: X509Certificate | null; authorized: boolean }>((ok, fail) => {
    const req = httpsRequest({ host: '127.0.0.1', port, path, ...(ca ? { ca } : { rejectUnauthorized: false }), agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const sock = res.socket as TLSSocket;
        const raw = sock.getPeerCertificate?.()?.raw;
        ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), peer: raw ? new X509Certificate(raw) : null, authorized: sock.authorized });
      });
    });
    req.on('error', fail);
    req.end();
  });
}

/** Plain http to the port: what comes back before it closes. */
function plain(port: number, request: string) {
  return new Promise<string>((ok) => {
    const s = connect({ host: '127.0.0.1', port }, () => s.write(request));
    let got = '';
    s.on('data', (d) => (got += d));
    s.on('close', () => ok(got));
    s.on('error', () => ok(got));
  });
}

const GET = (host: string) => `GET /some/where?x=1 HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`;

test('HTTPS with Kiosko\'s own certificate: the viewer over TLS, the authority to install, nothing in plain http', async (t) => {
  const k = await kiosko(t, { mode: 'self-signed' });
  await k.srv.networkScreensReady();
  const st = (await k.call('GET', '/api/browser')).body;
  assert.equal(st.listening, true, st.error);
  assert.equal(st.secure, true);
  assert.deepEqual(st.urls, [`https://127.0.0.1:${k.port}/`]);
  assert.equal(st.tls.mode, 'self-signed');
  assert.deepEqual(st.tls.uncovered, []);
  assert.equal(st.tls.problem, null);
  // The authority, from the editor: a CA certificate the server's chains to.
  const caRes = await k.call('GET', '/api/browser/ca.crt');
  assert.equal(caRes.status, 200);
  assert.equal(caRes.headers.get('content-type'), 'application/x-x509-ca-cert');
  const ca = new X509Certificate(caRes.body as Buffer);
  assert.equal(ca.ca, true);
  assert.equal(st.tls.authority.fingerprint, ca.fingerprint256);
  // The viewer over TLS, trusted with that authority, for 127.0.0.1.
  const home = await get(k.port, '/', ca.toString());
  assert.equal(home.status, 200);
  assert.equal(home.authorized, true);
  assert.match(home.body.toString(), /viewer/);
  assert.ok(home.peer!.checkIssued(ca));
  assert.equal(home.headers['strict-transport-security'], undefined, 'no HSTS: it would make a certificate warning impossible to get past');
  // The same authority from the screens server itself, for a device to install.
  const fromScreens = await get(k.port, '/ca.crt', ca.toString());
  assert.equal(fromScreens.status, 200);
  assert.deepEqual(fromScreens.body, caRes.body);
  // Without trusting it, a client refuses the certificate (and the server notes it).
  await assert.rejects(get(k.port, '/', makeAuthority({ name: 'x', permitted: { dns: [], ips: [] } }).cert));
  await until(async () => (await k.call('GET', '/api/browser')).body.tls.refused?.count >= 1);
  // Plain http: closed without a byte (no redirect asked for).
  assert.equal(await plain(k.port, GET(`127.0.0.1:${k.port}`)), '');
  // The editor's API and files are still not there.
  assert.equal((await get(k.port, '/api/state', ca.toString())).status, 404);
});

/** A TLS handshake to the port trusting `ca`, offering only `groups` (null: Node's own list): the group it agreed on, or the error. */
function keyExchange(port: number, ca: string, groups: string | null) {
  return new Promise<{ group?: string; error?: string }>((ok) => {
    const s = tlsModule.connect({ host: '127.0.0.1', port, ca, ...(groups ? { ecdhCurve: groups } : {}) });
    s.once('secureConnect', () => {
      const info = s.getEphemeralKeyInfo() as { name?: string };
      s.destroy();
      ok({ group: info.name });
    });
    s.once('error', (e) => ok({ error: e.message }));
  });
}

test('HTTPS: the key exchange is post-quantum (X25519MLKEM768) for a client that offers it, classic for one that doesn\'t', async (t) => {
  const k = await kiosko(t, { mode: 'self-signed' });
  await k.srv.networkScreensReady();
  const ca = new X509Certificate((await k.call('GET', '/api/browser/ca.crt')).body as Buffer).toString();
  const pq = await keyExchange(k.port, ca, null);
  assert.equal(pq.error, undefined);
  // Node 22 agrees on it with the same OpenSSL but doesn't say which group it was.
  if (!pq.group) return t.skip('this Node does not say which group a handshake agreed on');
  // What a browser of today offers first, and Node's own list: what was recorded can't be opened later by breaking X25519.
  assert.equal(pq.group, 'X25519MLKEM768');
  assert.deepEqual(await keyExchange(k.port, ca, 'X25519MLKEM768'), { group: 'X25519MLKEM768' });
  // An older browser: still served, with X25519 or P-256.
  assert.deepEqual(await keyExchange(k.port, ca, 'X25519'), { group: 'X25519' });
  assert.deepEqual(await keyExchange(k.port, ca, 'P-256'), { group: 'prime256v1' });
});

test('HTTPS: plain http gets a redirect when asked for, and nothing else', async (t) => {
  const k = await kiosko(t, { mode: 'self-signed', redirect: true });
  await k.srv.networkScreensReady();
  const r = await plain(k.port, GET(`127.0.0.1:${k.port}`));
  assert.match(r, /^HTTP\/1\.1 307/);
  assert.match(r, new RegExp(`\\r\\nlocation: https://127\\.0\\.0\\.1:${k.port}/some/where\\?x=1\\r\\n`, 'i'));
  assert.match(r, /cache-control: no-store/i, 'not remembered: turning HTTPS off later must not leave browsers stuck');
  assert.doesNotMatch(r, /viewer|<html/i);
  // A name it is asked by is kept; a broken Host header gives the address it came in on.
  assert.match(await plain(k.port, GET(`desk-pc.local:${k.port}`)), new RegExp(`location: https://desk-pc\\.local:${k.port}/`, 'i'));
  assert.match(await plain(k.port, GET('bad host!')), new RegExp(`location: https://127\\.0\\.0\\.1:${k.port}/`, 'i'));
  // An old page's WebSocket in plain http: refused.
  const ws = await plain(k.port, `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${k.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${Buffer.alloc(16, 1).toString('base64')}\r\n\r\n`);
  assert.match(ws, /^HTTP\/1\.1 400/);
  // Over TLS it is the viewer.
  assert.equal((await get(k.port, '/')).status, 200);
});

test('HTTPS: pushes from the network over TLS; in plain http only the redirect, and nothing kept', async (t) => {
  const k = await kiosko(t, { mode: 'self-signed', redirect: true });
  await k.srv.networkScreensReady();
  t.after(() => pushes.configure([]));
  const token = 'wr_0123456789abcdefABCDEF';
  const cur = (await k.call('GET', '/api/state')).body;
  const c = structuredClone(cur.config);
  c.networkScreens.pushes = true;
  c.push = { hooks: [{ name: 'waiting-room', token }] };
  assert.equal((await k.call('PUT', '/api/config', { config: c, baseRev: cur.rev })).status, 200);
  await k.srv.networkScreensReady();
  const body = JSON.stringify({ id: 'A-042', to: 'Room 3' });
  const status = await new Promise<number>((ok, fail) => {
    const req = httpsRequest({ host: '127.0.0.1', port: k.port, path: '/api/push/waiting-room', method: 'POST', rejectUnauthorized: false, agent: false, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, (res) => {
      res.resume();
      res.on('end', () => ok(res.statusCode ?? 0));
    });
    req.on('error', fail);
    req.end(body);
  });
  assert.equal(status, 200);
  assert.deepEqual(pushes.get('waiting-room')?.payload, { id: 'A-042', to: 'Room 3' });
  // The same push in plain http: the redirect (the client sent its token in the clear, the server took nothing).
  const later = JSON.stringify({ id: 'A-043' });
  const r = await plain(k.port, `POST /api/push/waiting-room HTTP/1.1\r\nHost: 127.0.0.1:${k.port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${later.length}\r\nConnection: close\r\n\r\n${later}`);
  assert.match(r, /^HTTP\/1\.1 307/);
  assert.deepEqual(pushes.get('waiting-room')?.payload, { id: 'A-042', to: 'Room 3' });
});

test('HTTPS with your certificate: a file that can\'t be loaded means nothing listens; fixed, it serves; renewed, it serves the new one', async (t) => {
  const it = makeAuthority({ name: 'IT department', permitted: { dns: [], ips: [] } });
  const k = await kiosko(t, { mode: 'files', cert: '/nonexistent/screens.pem', key: '/nonexistent/screens.key' });
  await k.srv.networkScreensReady();
  const st = (await k.call('GET', '/api/browser')).body;
  assert.equal(st.listening, false);
  assert.match(st.error, /cannot read the certificate file/);
  assert.equal(st.tls.problem.code, 'unreadable');
  // Never plain http instead: nothing at all on the port.
  const refused = await new Promise<boolean>((ok) => {
    const s = connect({ host: '127.0.0.1', port: k.port });
    s.once('connect', () => (s.destroy(), ok(false)));
    s.once('error', () => ok(true));
  });
  assert.ok(refused, 'nothing listens');
  // The files in place (and the config pointing at them): it starts.
  const first = makeServerCert(it, { dns: ['screens.example.org'], ips: ['127.0.0.1'] });
  const cert = join(k.dir, 'screens.pem');
  const key = join(k.dir, 'screens.key');
  writeFileSync(cert, first.cert);
  writeFileSync(key, first.key);
  await k.setTls({ mode: 'files', cert, key });
  await until(async () => (await k.call('GET', '/api/browser')).body.listening === true);
  const one = await get(k.port, '/', it.cert);
  assert.equal(one.authorized, true);
  assert.equal(one.peer!.fingerprint256, new X509Certificate(first.cert).fingerprint256);
  assert.equal((await get(k.port, '/ca.crt', it.cert)).status, 404, 'no authority of Kiosko\'s to hand out');
  assert.equal((await k.call('GET', '/api/browser/ca.crt')).status, 404);
  // Renewed in place (as certbot or the IT department's tools do): served without a restart.
  const second = makeServerCert(it, { dns: ['screens.example.org'], ips: ['127.0.0.1'] });
  writeFileSync(key, second.key);
  writeFileSync(cert, second.cert);
  await until(async () => (await get(k.port, '/', it.cert)).peer!.fingerprint256 === new X509Certificate(second.cert).fingerprint256);
  const after = (await k.call('GET', '/api/browser')).body;
  assert.equal(after.tls.cert.fingerprint, new X509Certificate(second.cert).fingerprint256);
  assert.ok(after.tls.cert.names.includes('screens.example.org'));
  // On this computer only (cable mode), the page's address is 127.0.0.1's alone: a name would lead elsewhere.
  assert.deepEqual(after.urls, [`https://127.0.0.1:${k.port}/`]);
});

test('HTTPS: switching to a certificate that can\'t be loaded stops the one served before (never the old one, never plain http)', async (t) => {
  const k = await kiosko(t, { mode: 'self-signed' });
  await k.srv.networkScreensReady();
  assert.equal((await get(k.port, '/')).status, 200);
  await k.setTls({ mode: 'files', cert: join(k.dir, 'missing.pem'), key: join(k.dir, 'missing.key') });
  const st = (await k.call('GET', '/api/browser')).body;
  assert.equal(st.listening, false);
  assert.equal(st.tls.problem.code, 'unreadable');
  const refused = await new Promise<boolean>((ok) => {
    const s = connect({ host: '127.0.0.1', port: k.port });
    s.once('connect', () => (s.destroy(), ok(false)));
    s.once('error', () => ok(true));
  });
  assert.ok(refused, 'nothing listens any more');
  // And from plain http to a broken HTTPS: the same.
  await k.setTls({ mode: 'off' });
  assert.equal((await fetch(`http://127.0.0.1:${k.port}/`)).status, 200);
  await k.setTls({ mode: 'files' });
  await assert.rejects(fetch(`http://127.0.0.1:${k.port}/`));
  assert.equal((await k.call('GET', '/api/browser')).body.tls.problem.code, 'noCert');
});

test('HTTPS: a missing certificate file that shows up later is picked up without touching the config', async (t) => {
  const it = makeAuthority({ name: 'IT department', permitted: { dns: [], ips: [] } });
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-https-later-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cert = join(dir, 'screens.pem');
  const key = join(dir, 'screens.key');
  const k = await kiosko(t, { mode: 'files', cert, key });
  await k.srv.networkScreensReady();
  assert.equal((await k.call('GET', '/api/browser')).body.listening, false);
  const c = makeServerCert(it, { dns: [], ips: ['127.0.0.1'] });
  writeFileSync(key, c.key);
  writeFileSync(cert, c.cert);
  await until(async () => (await k.call('GET', '/api/browser')).body.listening === true);
  assert.equal((await get(k.port, '/', it.cert)).authorized, true);
});

test('HTTPS: switched on and off in the config, the server listens again with or without it', async (t) => {
  const k = await kiosko(t, undefined);
  await k.srv.networkScreensReady();
  assert.equal((await fetch(`http://127.0.0.1:${k.port}/`)).status, 200);
  await k.setTls({ mode: 'self-signed' });
  assert.equal((await k.call('GET', '/api/browser')).body.secure, true);
  await assert.rejects(fetch(`http://127.0.0.1:${k.port}/`));
  assert.equal((await get(k.port, '/')).status, 200);
  // A new authority on request: served from then on.
  const before = (await k.call('GET', '/api/browser')).body.tls.authority.fingerprint;
  const renewed = await k.call('POST', '/api/browser/tls/authority');
  assert.equal(renewed.status, 200);
  assert.notEqual(renewed.body.tls.authority.fingerprint, before);
  const ca = new X509Certificate((await k.call('GET', '/api/browser/ca.crt')).body as Buffer);
  assert.equal((await get(k.port, '/', ca.toString())).authorized, true);
  await k.setTls({ mode: 'off' });
  const st = (await k.call('GET', '/api/browser')).body;
  assert.equal(st.secure, false);
  assert.equal(st.tls, null);
  assert.equal((await fetch(`http://127.0.0.1:${k.port}/`)).status, 200);
  assert.equal((await k.call('POST', '/api/browser/tls/authority')).status, 409);
});

const setDefaultCAs = (tlsModule as { setDefaultCACertificates?: (certs: string[]) => void }).setDefaultCACertificates;
const getCAs = (tlsModule as { getCACertificates?: (kind?: string) => string[] }).getCACertificates;

test('HTTPS: a viewer pairs and gets frames over wss', { skip: !setDefaultCAs && 'this Node cannot add a trusted authority for its WebSocket' }, async (t) => {
  const k = await kiosko(t, { mode: 'self-signed' });
  await k.srv.networkScreensReady();
  const ca = new X509Certificate((await k.call('GET', '/api/browser/ca.crt')).body as Buffer);
  // Node's WebSocket trusts what the default authorities are: this one too, for this test.
  const before = getCAs!('default');
  setDefaultCAs!([...before, ca.toString()]);
  t.after(() => setDefaultCAs!(before));
  const v = k.viewer();
  await until(() => v.client.state.kind === 'pairing');
  const code = (v.client.state as { code: string }).code;
  const waiting = (await k.call('GET', '/api/browser')).body.waiting;
  assert.equal(waiting.length, 1);
  const paired = await k.call('POST', '/api/browser/pair', { uid: waiting[0].uid, code });
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  await until(() => v.client.state.kind === 'live' && v.frames > 0);
});
