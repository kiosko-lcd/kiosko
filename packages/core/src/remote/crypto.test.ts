import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { G, N, decodePoint, encodePoint, mul, onCurve, pointAdd, pointNeg, scalarFrom } from './p256.ts';
import { PROTO_V1, SessionKem, SpakeA, kemAnswer, spakePoints, open, seal, sessionKeys, sessionKeys2, spakeRespond } from './crypto.ts';
import { vectorsHeader } from './vectors.ts';

test('p256: x·G and x·P agree with Node’s own ECDH', () => {
  for (let i = 0; i < 4; i++) {
    const a = createECDH('prime256v1');
    a.generateKeys();
    const x = scalarFrom(a.getPrivateKey());
    assert.equal(encodePoint(mul(x, G)).toString('hex'), a.getPublicKey('hex', 'uncompressed'));
    const b = createECDH('prime256v1');
    b.generateKeys();
    const shared = mul(x, decodePoint(b.getPublicKey()));
    assert.equal(encodePoint(shared).subarray(1, 33).toString('hex'), a.computeSecret(b.getPublicKey()).toString('hex'));
  }
});

test('p256: group laws and point checks', () => {
  const p = mul(12345n, G);
  assert.equal(mul(N, G), null);
  assert.deepEqual(pointAdd(p, pointNeg(p)), null);
  assert.deepEqual(pointAdd(p, p), mul(24690n, G));
  assert.ok(onCurve(spakePoints().M) && onCurve(spakePoints().N));
  const bad = encodePoint(p);
  bad[40] = bad[40]! ^ 1;
  assert.throws(() => decodePoint(bad), /not a point/);
});

test('spake2 (protocol 1): both halves get the same key with the right code, different ones with a wrong code', () => {
  const uid = 'a085e3ae92d0';
  const a = new SpakeA(uid, '123456', { proto: PROTO_V1 });
  assert.equal(a.ek, null);
  const b = spakeRespond(uid, '123456', a.X);
  const ka = a.finish(b.Y);
  assert.ok(ka.key.equals(b.key) && ka.cA.equals(b.cA) && ka.cB.equals(b.cB));
  assert.equal(ka.key.length, 32);
  const wrong = spakeRespond(uid, '123457', a.X);
  const kw = a.finish(wrong.Y);
  assert.ok(!kw.cB.equals(wrong.cB) && !kw.key.equals(wrong.key));
  // Another screen (uid) with the same code: no match either.
  const other = spakeRespond('ffffffffffff', '123456', a.X);
  assert.ok(!a.finish(other.Y).cB.equals(other.cB));
});

test('protocol 2 pairing: SPAKE2 and ML-KEM give one key with the right code only, and any change to the exchange is caught', () => {
  const uid = 'a085e3ae92d0';
  const a = new SpakeA(uid, '123456');
  assert.equal(a.ek?.length, 1184);
  const b = spakeRespond(uid, '123456', a.X, { ek: a.ek! });
  assert.equal(b.ct?.length, 1088);
  const ka = a.finish(b.Y, b.ct!);
  assert.ok(ka.key.equals(b.key) && ka.cA.equals(b.cA) && ka.cB.equals(b.cB));
  // Not protocol 1's key for the same points: the ML-KEM secret is in it.
  assert.ok(!spakeRespond(uid, '123456', a.X).key.equals(b.key));
  // A wrong code.
  const a2 = new SpakeA(uid, '123456');
  const wrong = spakeRespond(uid, '123457', a2.X, { ek: a2.ek! });
  assert.ok(!a2.finish(wrong.Y, wrong.ct!).cB.equals(wrong.cB));
  // The right code, but the ciphertext changed on the way (or another one put in): the confirmations don't match.
  const a3 = new SpakeA(uid, '123456');
  const b3 = spakeRespond(uid, '123456', a3.X, { ek: a3.ek! });
  const ct = Buffer.from(b3.ct!);
  ct[100] = ct[100]! ^ 1;
  assert.ok(!a3.finish(b3.Y, ct).cB.equals(b3.cB));
  const a4 = new SpakeA(uid, '123456');
  const other = new SpakeA(uid, '123456');
  // The screen answered another ML-KEM key than Kiosko's (swapped on the way).
  const b4 = spakeRespond(uid, '123456', a4.X, { ek: other.ek! });
  assert.ok(!a4.finish(b4.Y, b4.ct!).cB.equals(b4.cB));
  assert.throws(() => a4.finish(b4.Y));
  assert.throws(() => spakeRespond(uid, '123456', a4.X, { ek: a4.ek!.subarray(1) }));
});

test('protocol 2 session: both sides get the keys from the pairing key and a fresh ML-KEM secret; the pairing key alone opens nothing', () => {
  const key = randomBytes(32), nk = randomBytes(32), nd = randomBytes(32);
  const kem = new SessionKem();
  const ans = kemAnswer(kem.ek);
  const ss = kem.secret(ans.ct);
  assert.ok(ss.equals(ans.ss));
  const k = sessionKeys2(key, ss, nk, nd, kem.ek, ans.ct, 'kiosko');
  const d = sessionKeys2(key, ans.ss, nk, nd, kem.ek, ans.ct, 'screen');
  const m = seal(k.tx, 0x10, Buffer.from('frame'));
  assert.equal(open(d.rx, m.subarray(0, 4), m.subarray(4)).payload.toString(), 'frame');
  // Someone with the pairing key and the nonces, without the ML-KEM secret.
  const guess = sessionKeys2(key, Buffer.alloc(32), nk, nd, kem.ek, ans.ct, 'screen');
  assert.throws(() => open(guess.rx, m.subarray(0, 4), m.subarray(4)));
  assert.throws(() => open(sessionKeys(key, nk, nd, 'screen').rx, m.subarray(0, 4), m.subarray(4)));
  // A changed ciphertext gives another secret (implicit rejection), so other keys.
  const bad = Buffer.from(ans.ct);
  bad[0] = bad[0]! ^ 1;
  assert.ok(!kem.secret(bad).equals(ss));
});

test('session: sealed messages open in order, and a replayed, reordered or tampered one does not', () => {
  const key = randomBytes(32), nk = randomBytes(32), nd = randomBytes(32);
  const k = sessionKeys(key, nk, nd, 'kiosko');
  const d = sessionKeys(key, nk, nd, 'screen');
  const m0 = seal(k.tx, 0x10, Buffer.from('frame 0'));
  const m1 = seal(k.tx, 0x10, Buffer.from('frame 1'));
  const body = (m: Buffer) => [m.subarray(0, 4), m.subarray(4)] as const;
  assert.equal(open(d.rx, ...body(m0)).payload.toString(), 'frame 0');
  // m0 again: its nonce is behind the counter now.
  assert.throws(() => open({ ...d.rx }, ...body(m0)));
  assert.equal(open(d.rx, ...body(m1)).payload.toString(), 'frame 1');
  const m2 = seal(k.tx, 0x15, Buffer.from('{}'));
  const t = Buffer.from(m2);
  t[10] = t[10]! ^ 0x40;
  assert.throws(() => open({ ...d.rx }, ...body(t)));
  // The length is authenticated too.
  const h = Buffer.from(m2.subarray(0, 4));
  h[3] = h[3]! + 1;
  assert.throws(() => open({ ...d.rx }, h, m2.subarray(4)));
  // Another session (fresh nonces) can't take a message of this one.
  const d2 = sessionKeys(key, randomBytes(32), nd, 'screen');
  assert.throws(() => open(d2.rx, ...body(m2)));
  assert.equal(open(d.rx, ...body(m2)).type, 0x15);
  // The other way round.
  const r = seal(d.tx, 0x11, Buffer.from('{"n":1}'));
  assert.equal(open(k.rx, ...body(r)).payload.toString(), '{"n":1}');
});

test('the firmware’s test vectors are up to date', () => {
  const file = join(import.meta.dirname, '../../../../firmware/esp32-screen/test/vectors.h');
  const want = vectorsHeader();
  if (process.env.UPDATE_VECTORS === '1') writeFileSync(file, want);
  assert.ok(existsSync(file), 'firmware/esp32-screen/test/vectors.h is missing: UPDATE_VECTORS=1 npm test');
  assert.equal(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), want, 'vectors.h is stale: UPDATE_VECTORS=1 npm test');
});
