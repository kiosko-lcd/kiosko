import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LocalAuthority } from './local-ca.ts';

function setup(t: TestContext, o: { host?: string; addresses?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-ca-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { host: o.host ?? 'desk-pc', addresses: o.addresses ?? ['127.0.0.1', '::1', '192.168.1.20', 'fe80::1'], now: Date.now() };
  const make = () => new LocalAuthority({ dir: join(dir, 'tls'), hostname: () => env.host, addresses: () => env.addresses, now: () => env.now });
  return { dir: join(dir, 'tls'), env, make };
}

const names = (pem: string) => new X509Certificate(pem).subjectAltName ?? '';

test('local authority: made once, kept across restarts; its key and the server key readable by their owner only', (t) => {
  const s = setup(t);
  const a = s.make().ensure();
  assert.match(names(a.cert), /DNS:localhost/);
  assert.match(names(a.cert), /DNS:desk-pc\b/);
  assert.match(names(a.cert), /DNS:desk-pc\.local/);
  assert.match(names(a.cert), /IP Address:192\.168\.1\.20/);
  assert.match(names(a.cert), /IP Address:127\.0\.0\.1/);
  assert.doesNotMatch(names(a.cert), /FE80/i, 'no link-local address: a browser can\'t use one without its zone');
  assert.deepEqual(a.uncovered, []);
  const leaf = new X509Certificate(a.cert);
  assert.ok(leaf.checkIssued(new X509Certificate(a.ca)));
  if (process.platform !== 'win32') {
    for (const f of ['ca.key', 'screens.key']) assert.equal(statSync(join(s.dir, f)).mode & 0o777, 0o600, f);
  }
  // A new Kiosko (a restart): the same authority and the same certificate.
  const b = s.make().ensure();
  assert.equal(b.ca, a.ca);
  assert.equal(b.cert, a.cert);
  assert.equal(b.caCreated, a.caCreated);
});

test('local authority: a new address or name gets a new server certificate from the same authority', (t) => {
  const s = setup(t);
  const a = s.make().ensure();
  s.env.addresses = [...s.env.addresses, '10.0.5.9'];
  const b = s.make().ensure();
  assert.equal(b.ca, a.ca, 'devices that installed it keep trusting it');
  assert.notEqual(b.cert, a.cert);
  assert.match(names(b.cert), /10\.0\.5\.9/);
  // A name given when the authority was made is covered; one given later is not (the authority is fenced to what it was made for).
  const c = s.make().ensure(['screens.lan']);
  assert.equal(c.ca, a.ca);
  assert.deepEqual(c.uncovered, ['screens.lan']);
  assert.doesNotMatch(names(c.cert), /screens\.lan/);
  // A new authority covers it: devices must install that one.
  const d = s.make().renewAuthority(['screens.lan']);
  assert.notEqual(d.ca, a.ca);
  assert.deepEqual(d.uncovered, []);
  assert.match(names(d.cert), /DNS:screens\.lan/);
  assert.ok(new X509Certificate(d.cert).checkIssued(new X509Certificate(d.ca)));
  assert.match(readFileSync(join(s.dir, 'ca.json'), 'utf8'), /screens\.lan/);
});

test('local authority: a public address it had when made is covered; a new public one is not', (t) => {
  const s = setup(t, { addresses: ['127.0.0.1', '203.0.113.7'] });
  assert.deepEqual(s.make().ensure().uncovered, []);
  s.env.addresses = ['127.0.0.1', '203.0.113.7', '198.51.100.4', '172.16.9.9'];
  const r = s.make().ensure();
  assert.deepEqual(r.uncovered, ['198.51.100.4']);
  assert.match(names(r.cert), /172\.16\.9\.9/, 'any private address is');
});

test('local authority: the server certificate is made again before it ends, the authority before its own end', (t) => {
  const s = setup(t);
  const day = 86_400_000;
  const start = s.env.now;
  const a = s.make().ensure();
  s.env.now = start + 360 * day;
  assert.equal(s.make().ensure().cert, a.cert, '37 days left: kept');
  s.env.now = start + 370 * day;
  const b = s.make().ensure();
  assert.equal(b.ca, a.ca);
  assert.notEqual(b.cert, a.cert, '27 days left of its 397: made again');
  s.env.now = start + 3610 * day;
  assert.equal(s.make().ensure().ca, a.ca, 'the authority, 40 days left: kept');
  s.env.now = start + 3630 * day;
  const c = s.make().ensure();
  assert.notEqual(c.ca, a.ca, 'a new authority, 20 days before its 10 years are up');
  assert.ok(new X509Certificate(c.cert).checkIssued(new X509Certificate(c.ca)));
});

test('local authority: a missing or broken file makes it again', (t) => {
  const s = setup(t);
  const a = s.make().ensure();
  rmSync(join(s.dir, 'screens.key'));
  const b = s.make().ensure();
  assert.equal(b.ca, a.ca);
  assert.notEqual(b.cert, a.cert);
  rmSync(join(s.dir, 'ca.key'));
  const c = s.make().ensure();
  assert.notEqual(c.ca, a.ca);
});

test('local authority: a host name a certificate can\'t carry is left out', (t) => {
  const s = setup(t, { host: 'My_PC' });
  const a = s.make().ensure();
  assert.doesNotMatch(names(a.cert), /my_pc/i);
  assert.match(names(a.cert), /DNS:localhost/);
});
