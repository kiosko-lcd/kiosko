import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ScreensTls, TlsProblem, loadFiles } from './screens-tls.ts';
import { makeAuthority, makeServerCert } from './tls/x509.ts';

const CA = makeAuthority({ name: 'IT department', permitted: { dns: [], ips: [] } });
const issue = (o: { dns?: string[]; ips?: string[]; days?: number; now?: Date } = {}) => makeServerCert(CA, { dns: o.dns ?? ['screens.example.org'], ips: o.ips ?? ['192.168.1.20'], ...(o.days ? { days: o.days } : {}), ...(o.now ? { now: o.now } : {}) });

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-tls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name: string, text: string | Buffer) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };
  return { dir, put };
}

const problem = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof TlsProblem, String(err));
    return err.code;
  }
  assert.fail('no problem');
};

test('your certificate: PEM files, a PEM with both, and what goes wrong with them, said plainly', (t) => {
  const f = folder(t);
  const c = issue();
  const cert = f.put('cert.pem', c.cert + CA.cert);
  const key = f.put('key.pem', c.key);
  const ok = loadFiles({ mode: 'files', cert, key });
  assert.equal(ok.x.checkHost('screens.example.org'), 'screens.example.org');
  // One file with both.
  assert.ok(loadFiles({ mode: 'files', cert: f.put('both.pem', c.cert + c.key) }).x);

  assert.equal(problem(() => loadFiles({ mode: 'files' })), 'noCert');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert: join(f.dir, 'missing.pem'), key })), 'unreadable');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert, key: join(f.dir, 'missing.key') })), 'unreadable');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert: key, key })), 'notCert');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert })), 'noKey');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert, key: f.put('other.key', issue().key) })), 'mismatch');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert: f.put('junk.bin', Buffer.from([1, 2, 3])), key })), 'invalid');

  // An encrypted key: with its passphrase, without it, with a wrong one.
  const locked = f.put('locked.key', createPrivateKey(c.key).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open sesame' }) as string);
  assert.ok(loadFiles({ mode: 'files', cert, key: locked, passphrase: 'open sesame' }).x);
  assert.equal(problem(() => loadFiles({ mode: 'files', cert, key: locked })), 'passphrase');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert, key: locked, passphrase: 'nope' })), 'passphrase');
  // The older PEM encryption (Proc-Type: 4,ENCRYPTED), without its passphrase: said before OpenSSL
  // would ask for it on a terminal.
  const old = f.put('old.key', createPrivateKey(c.key).export({ type: 'sec1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open sesame' }) as string);
  assert.match(readFileSync(old, 'utf8'), /Proc-Type: 4,ENCRYPTED/);
  assert.equal(problem(() => loadFiles({ mode: 'files', cert, key: old })), 'passphrase');
  assert.ok(loadFiles({ mode: 'files', cert, key: old, passphrase: 'open sesame' }).x);
});

test('your certificate: a PKCS#12 bundle (.pfx) with its passphrase', { skip: !hasOpenssl() && 'no openssl here to make a .pfx' }, (t) => {
  const f = folder(t);
  const c = issue();
  const cert = f.put('c.pem', c.cert);
  const key = f.put('c.key', c.key);
  const pfx = join(f.dir, 'bundle.pfx');
  execFileSync('openssl', ['pkcs12', '-export', '-in', cert, '-inkey', key, '-out', pfx, '-passout', 'pass:secret']);
  const ok = loadFiles({ mode: 'files', cert: pfx, passphrase: 'secret' });
  assert.equal(ok.x.checkIP('192.168.1.20'), '192.168.1.20');
  assert.equal(problem(() => loadFiles({ mode: 'files', cert: pfx, passphrase: 'wrong' })), 'passphrase');
});

function hasOpenssl(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

test('your certificate: replaced files are served from the next check; files that don\'t load leave the previous one', (t) => {
  const f = folder(t);
  const tls = new ScreensTls({ home: f.dir });
  const first = issue();
  const cert = f.put('cert.pem', first.cert);
  const key = f.put('key.pem', first.key);
  tls.prepare({ mode: 'files', cert, key });
  assert.equal(tls.check(), null, 'nothing changed');
  const second = issue({ dns: ['renewed.example.org'] });
  f.put('cert.pem', second.cert);
  f.put('key.pem', second.key);
  // A renewal tool may write within the same second: the time is moved so the change shows.
  utimesSync(cert, new Date(), new Date(Date.now() + 5000));
  const next = tls.check();
  assert.ok(next, 'new options');
  assert.equal(String(next.cert), second.cert);
  assert.match(tls.state()!.cert!.names.join(','), /renewed\.example\.org/);
  // A half-done renewal: a certificate whose key isn't there yet.
  f.put('cert.pem', issue().cert);
  utimesSync(cert, new Date(), new Date(Date.now() + 10_000));
  assert.equal(tls.check(), null, 'the previous one stays');
  assert.equal(tls.state()!.problem?.code, 'mismatch');
  assert.match(tls.state()!.cert!.names.join(','), /renewed\.example\.org/, 'still serving it');
  // A connection's address never reloads files.
  assert.equal(tls.check('192.168.1.20'), null);
});

test('your certificate: expired, about to expire, or not valid yet: served, with a warning', (t) => {
  const f = folder(t);
  const day = 86_400_000;
  const at = (c: { cert: string; key: string }) => {
    const tls = new ScreensTls({ home: f.dir });
    tls.prepare({ mode: 'files', cert: f.put('c.pem', c.cert), key: f.put('k.pem', c.key) });
    return tls.state()!.warnings.map((w) => w.code);
  };
  assert.deepEqual(at(issue({ now: new Date(Date.now() - 400 * day), days: 30 })), ['expired']);
  assert.deepEqual(at(issue({ now: new Date(Date.now() - 20 * day), days: 30 })), ['expiresSoon']);
  assert.deepEqual(at(issue({ now: new Date(Date.now() + 3 * day) })), ['notYet']);
  assert.deepEqual(at(issue()), []);
});

test('your certificate: which of the addresses browsers would open it at it covers', (t) => {
  const f = folder(t);
  const tls = new ScreensTls({ home: f.dir });
  const c = issue({ dns: ['screens.example.org', '*.wall.example.org', 'localhost'], ips: ['192.168.1.20'] });
  tls.prepare({ mode: 'files', cert: f.put('c.pem', c.cert), key: f.put('k.pem', c.key) });
  assert.deepEqual(tls.state(['192.168.1.20', '10.0.0.4'])!.uncovered, ['10.0.0.4']);
  assert.deepEqual(tls.dnsNames(), ['screens.example.org'], 'names to open it by: not a wildcard, not localhost');
  assert.equal(tls.authorityDer(), null, 'no authority of Kiosko\'s to hand out');
});

test('Kiosko\'s own certificate: a new address of this computer gets a certificate at its first connection', (t) => {
  const f = folder(t);
  let addresses = ['127.0.0.1', '192.168.1.20'];
  let now = Date.now();
  const tls = new ScreensTls({ home: f.dir, hostname: () => 'desk-pc', addresses: () => addresses, now: () => now });
  const first = tls.prepare({ mode: 'self-signed', names: ['screens.lan'] });
  assert.match(new X509Certificate(String(first.context.cert)).subjectAltName!, /DNS:screens\.lan.*IP Address:192\.168\.1\.20/);
  assert.ok(tls.authorityDer());
  const st = tls.state(['192.168.1.20'])!;
  assert.equal(st.mode, 'self-signed');
  assert.deepEqual(st.uncovered, []);
  assert.ok(st.authority && st.authority.fingerprint.length === 95);
  // Known address: nothing to do.
  assert.equal(tls.check('192.168.1.20'), null);
  assert.equal(tls.check('::ffff:192.168.1.20'), null);
  // DHCP gave it a new one: the first connection on it gets a certificate with it.
  addresses = ['127.0.0.1', '192.168.1.77'];
  const next = tls.check('192.168.1.77');
  assert.ok(next);
  assert.match(new X509Certificate(String(next.cert)).subjectAltName!, /192\.168\.1\.77/);
  // Not looked for again and again: once per 10 s at most.
  addresses = ['127.0.0.1', '192.168.1.78'];
  assert.equal(tls.check('192.168.1.78'), null);
  now += 11_000;
  assert.ok(tls.check('192.168.1.78'));
  // A new authority: another fingerprint.
  const before = tls.state()!.authority!.fingerprint;
  tls.renewAuthority();
  assert.notEqual(tls.state()!.authority!.fingerprint, before);
});

test('HTTPS off: no state, nothing checked', (t) => {
  const f = folder(t);
  const tls = new ScreensTls({ home: f.dir });
  assert.equal(tls.state(), null);
  assert.equal(tls.check(), null);
  assert.equal(ScreensTls.wanted({ mode: 'off' }), false);
  assert.equal(ScreensTls.wanted(undefined), false);
  assert.equal(ScreensTls.wanted({ mode: 'files' }), true);
});
