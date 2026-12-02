import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { connect, createServer, type TLSSocket } from 'node:tls';
import { LOCAL_RANGES, fingerprint, inRange, ipBytes, isDnsName, makeAuthority, makeServerCert, pemToDer, underName } from './x509.ts';

const CA = makeAuthority({ name: 'Kiosko on test-pc', permitted: { dns: ['localhost', 'test-pc', 'test-pc.local', 'screens.example.org'], ips: [...LOCAL_RANGES, '203.0.113.7'] } });

/** A TLS handshake to a server with `cert`, trusting the authority: the error, or null when it verifies. */
async function handshake(cert: { cert: string; key: string }, host: string): Promise<string | null> {
  const srv = createServer({ cert: cert.cert, key: cert.key }, (s) => s.end());
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const port = (srv.address() as { port: number }).port;
  try {
    return await new Promise<string | null>((ok) => {
      const s: TLSSocket = connect({ host: '127.0.0.1', port, ca: CA.cert, ...(isDnsName(host) ? { servername: host } : {}), checkServerIdentity: () => undefined });
      s.once('secureConnect', () => {
        const err = s.authorizationError;
        s.destroy();
        ok(err ? String(err) : null);
      });
      s.once('error', (e) => ok(e.message));
    });
  } finally {
    srv.close();
  }
}

test('x509: an authority that vouches for server certificates, read back by Node', () => {
  const ca = new X509Certificate(CA.cert);
  assert.equal(ca.ca, true);
  assert.match(ca.subject, /CN=Kiosko on test-pc/);
  assert.equal(ca.subject, ca.issuer);
  assert.ok(ca.verify(ca.publicKey), 'self-signed');
  const years = (Date.parse(ca.validTo) - Date.parse(ca.validFrom)) / (365 * 86_400_000);
  assert.ok(years > 9.9 && years < 10.1, `10 years, not ${years}`);

  const leaf = makeServerCert(CA, { dns: ['localhost', 'test-pc.local'], ips: ['127.0.0.1', '192.168.1.20', '::1', 'fd12:3456::7'] });
  const x = new X509Certificate(leaf.cert);
  assert.equal(x.ca, false);
  assert.ok(x.checkIssued(ca));
  assert.ok(x.verify(ca.publicKey));
  assert.equal(x.checkIP('192.168.1.20'), '192.168.1.20');
  assert.ok(x.checkIP('::1'));
  assert.ok(x.checkIP('fd12:3456::7'));
  assert.equal(x.checkIP('192.168.1.21'), undefined);
  assert.equal(x.checkHost('test-pc.local'), 'test-pc.local');
  assert.equal(x.checkHost('other.local'), undefined);
  assert.deepEqual(x.keyUsage, ['1.3.6.1.5.5.7.3.1'], 'for TLS servers');
  // Under every browser's limit (Apple: 398 days).
  const days = (Date.parse(x.validTo) - Date.parse(x.validFrom)) / 86_400_000;
  assert.ok(days <= 398, `${days} days`);
  // Valid from a little in the past, for a device whose clock runs late.
  assert.ok(Date.parse(x.validFrom) < Date.now() - 30 * 60_000);
  assert.equal(fingerprint(x.raw), x.fingerprint256);
  assert.deepEqual(pemToDer(leaf.cert), x.raw);
});

test('x509: TLS clients trust a server certificate of the authority, and its name constraints hold', async () => {
  assert.equal(await handshake(makeServerCert(CA, { dns: ['localhost', 'screens.example.org'], ips: ['127.0.0.1', '10.1.2.3', '203.0.113.7'] }), '127.0.0.1'), null);
  // Outside what the authority may vouch for: refused by the client, even though the authority signed it.
  assert.match((await handshake(makeServerCert(CA, { dns: ['bank.example.com'], ips: [] }), 'bank.example.com')) ?? '', /PERMITTED|subtree|constraint/i);
  assert.match((await handshake(makeServerCert(CA, { dns: [], ips: ['8.8.8.8'] }), '8.8.8.8')) ?? '', /PERMITTED|subtree|constraint/i);
  // A name under a permitted one is permitted (RFC 5280: labels added to its left).
  assert.equal(await handshake(makeServerCert(CA, { dns: ['a.screens.example.org'], ips: [] }), 'a.screens.example.org'), null);
  // Another authority's certificate: not trusted.
  const other = makeAuthority({ name: 'Other', permitted: { dns: [], ips: [] } });
  assert.notEqual(await handshake(makeServerCert(other, { dns: ['localhost'], ips: ['127.0.0.1'] }), '127.0.0.1'), null);
});

test('x509: addresses, ranges and names', () => {
  assert.deepEqual([...ipBytes('192.168.1.2')!], [192, 168, 1, 2]);
  assert.equal(ipBytes('::1')!.toString('hex'), '00000000000000000000000000000001');
  assert.equal(ipBytes('fe80::1%eth0')!.toString('hex'), 'fe800000000000000000000000000001');
  assert.equal(ipBytes('2001:db8::8a2e:370:7334')!.toString('hex'), '20010db80000000000008a2e03707334');
  assert.equal(ipBytes('::ffff:10.0.0.1')!.toString('hex'), '00000000000000000000ffff0a000001');
  assert.equal(ipBytes('1:2:3:4:5:6:7:8')!.toString('hex'), '00010002000300040005000600070008');
  assert.equal(ipBytes('host.local'), null);
  assert.ok(inRange('192.168.50.10', '192.168.0.0/16'));
  assert.ok(inRange('172.20.0.1', '172.16.0.0/12'));
  assert.ok(!inRange('172.32.0.1', '172.16.0.0/12'));
  assert.ok(inRange('fd00::5', 'fc00::/7'));
  assert.ok(!inRange('192.168.1.1', 'fc00::/7'));
  assert.ok(inRange('203.0.113.7', '203.0.113.7'));
  assert.ok(!inRange('203.0.113.8', '203.0.113.7'));
  assert.ok(underName('a.b.example.org', 'example.org'));
  assert.ok(underName('example.org', 'example.org'));
  assert.ok(underName('*.example.org', 'example.org'));
  assert.ok(!underName('badexample.org', 'example.org'));
  for (const ok of ['localhost', 'pc-1', 'a.b.c', '*.screens.lan', 'xn--bcher-kva.example']) assert.ok(isDnsName(ok), ok);
  for (const bad of ['', '-a', 'a_b', 'a..b', '10.0.0.1', 'a b', '*', 'a.*.b']) assert.ok(!isDnsName(bad), bad);
});
