import assert from 'node:assert/strict';
import { X509Certificate, createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { connect, createServer, type TLSSocket } from 'node:tls';
import { LOCAL_RANGES, fingerprint, inRange, ipBytes, isDnsName, makeAuthority, makeServerCert, pemToDer, subjectKeyIdOf, underName } from './x509.ts';

const CA = makeAuthority({ name: 'Kiosko on test-pc', permitted: { dns: ['localhost', 'test-pc', 'test-pc.local', 'screens.example.org'], ips: [...LOCAL_RANGES, '203.0.113.7'] } });

/** A TLS handshake to a server with `cert`, trusting the authority: the error, or null when it verifies. */
async function handshake(cert: { cert: string; key: string }, host: string, ca = CA.cert): Promise<string | null> {
  const srv = createServer({ cert: cert.cert, key: cert.key }, (s) => s.end());
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const port = (srv.address() as { port: number }).port;
  try {
    return await new Promise<string | null>((ok) => {
      const s: TLSSocket = connect({ host: '127.0.0.1', port, ca, ...(isDnsName(host) ? { servername: host } : {}), checkServerIdentity: () => undefined });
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

/** A public key's point, as key identifiers hash it (04 || x || y). */
function point(key: string): Buffer {
  const j = createPublicKey(createPrivateKey(key)).export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')]);
}
/** A DER TLV at `at`: where its content starts and where it ends. */
function tlvAt(b: Buffer, at: number) {
  let n = b[at + 1]!;
  let start = at + 2;
  if (n & 0x80) {
    const k = n & 0x7f;
    n = 0;
    for (let i = 0; i < k; i++) n = n * 256 + b[start + i]!;
    start += k;
  }
  return { start, end: start + n };
}
const derLen = (n: number) => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
const derTlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
const toPem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;

/** An authority as Kiosko 0.2.24 made it: the same, but its key named by SHA-1 (RFC 5280 4.2.1.2), signed again. */
function olderAuthority() {
  const a = makeAuthority({ name: 'Kiosko on old-pc', permitted: { dns: ['localhost'], ips: [...LOCAL_RANGES] } });
  const der = pemToDer(a.cert)!;
  const now = subjectKeyIdOf(der)!;
  const sha1 = createHash('sha1').update(point(a.key)).digest();
  const outer = tlvAt(der, 0);
  const t = tlvAt(der, outer.start);
  const tbs = Buffer.from(der.subarray(outer.start, t.end));
  // Its subject key identifier and its authority key identifier (itself): the same 20 bytes, twice.
  for (let at = tbs.indexOf(now), n = 0; at >= 0; at = tbs.indexOf(now, at + 20), n++) {
    sha1.copy(tbs, at);
    assert.ok(n < 2);
  }
  const algorithm = der.subarray(t.end, tlvAt(der, t.end).end);
  const sig = sign('sha256', tbs, createPrivateKey(a.key));
  return { cert: toPem(derTlv(0x30, Buffer.concat([tbs, algorithm, derTlv(0x03, Buffer.concat([Buffer.from([0]), sig]))]))), key: a.key, sha1 };
}

test('x509: keys are named by SHA-256 (RFC 7093), and a server certificate names its authority as the authority names itself', async () => {
  const caDer = pemToDer(CA.cert)!;
  const caId = subjectKeyIdOf(caDer)!;
  assert.deepEqual(caId, createHash('sha256').update(point(CA.key)).digest().subarray(0, 20));
  const leaf = makeServerCert(CA, { dns: ['localhost'], ips: ['127.0.0.1'] });
  const leafDer = pemToDer(leaf.cert)!;
  assert.deepEqual(subjectKeyIdOf(leafDer), createHash('sha256').update(point(leaf.key)).digest().subarray(0, 20));
  // authorityKeyIdentifier [0]: the authority's own identifier.
  assert.ok(leafDer.includes(Buffer.concat([Buffer.from([0x80, 20]), caId])));

  // An authority made by Kiosko 0.2.24 (SHA-1) keeps signing certificates that chain to it.
  const old = olderAuthority();
  const oldCa = new X509Certificate(old.cert);
  assert.ok(oldCa.verify(oldCa.publicKey), 'still self-signed');
  assert.deepEqual(subjectKeyIdOf(pemToDer(old.cert)!), old.sha1);
  const fromOld = makeServerCert(old, { dns: ['localhost'], ips: ['127.0.0.1'] });
  assert.ok(pemToDer(fromOld.cert)!.includes(Buffer.concat([Buffer.from([0x80, 20]), old.sha1])));
  assert.ok(new X509Certificate(fromOld.cert).checkIssued(oldCa));
  assert.equal(await handshake(fromOld, '127.0.0.1', old.cert), null);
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
