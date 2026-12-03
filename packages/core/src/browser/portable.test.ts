import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { vectors } from '../remote/vectors.ts';
import { SessionKem, SpakeA } from '../remote/crypto.ts';
import { aeadOpen, aeadSeal, authMac, fromHex, hkdf, hmac, kemEncaps, open, LABEL_AUTH_D, LABEL_AUTH_K, plain, poly1305, readPlain, seal, sessionKeys, sha256, spakeRespond, toHex } from './portable.ts';

const SIZES = [0, 1, 15, 16, 17, 55, 56, 63, 64, 65, 127, 128, 1000, 4095, 100_003];

test('portable sha256, hmac, hkdf: as Node computes them', () => {
  for (const n of SIZES) {
    const m = randomBytes(n);
    assert.equal(toHex(sha256(m)), createHash('sha256').update(m).digest('hex'), `sha256 of ${n} bytes`);
    const k = randomBytes(n % 100);
    assert.equal(toHex(hmac(k, m)), createHmac('sha256', k).update(m).digest('hex'), `hmac of ${n} bytes`);
  }
  const long = randomBytes(150);
  assert.equal(toHex(hmac(long, long)), createHmac('sha256', long).update(long).digest('hex'));
  for (const len of [16, 32, 64, 100]) {
    const ikm = randomBytes(32), salt = randomBytes(len % 3 ? 64 : 0);
    assert.equal(toHex(hkdf(ikm, salt, 'KSv1 session', len)), Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('KSv1 session'), len)).toString('hex'));
  }
});

test('portable ChaCha20-Poly1305: as Node seals, and refuses anything changed', () => {
  for (const n of SIZES) {
    const key = randomBytes(32), nonce = randomBytes(12), aad = randomBytes(n % 7), pt = randomBytes(n);
    const c = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    c.setAAD(aad, { plaintextLength: n });
    const node = Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
    const mine = aeadSeal(key, nonce, pt, aad);
    assert.equal(toHex(mine), node.toString('hex'), `${n} bytes`);
    assert.deepEqual(Buffer.from(aeadOpen(key, nonce, mine, aad)!), pt);
    if (n) {
      const bad = mine.slice();
      bad[n >> 1]! ^= 1;
      assert.equal(aeadOpen(key, nonce, bad, aad), null);
    }
    const badTag = mine.slice();
    badTag[badTag.length - 1]! ^= 0x80;
    assert.equal(aeadOpen(key, nonce, badTag, aad), null);
  }
});

/** Poly1305 as RFC 8439 §2.5 writes it, in BigInts: each part zero-padded to 16 bytes, as the AEAD does. */
function polyRef(key: Uint8Array, parts: Uint8Array[]): string {
  const le = (b: Uint8Array) => b.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
  const r = le(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const p = (1n << 130n) - 5n;
  let acc = 0n;
  for (const m of parts) for (let o = 0; o < m.length; o += 16) {
    const block = new Uint8Array(16);
    block.set(m.subarray(o, o + 16));
    acc = ((acc + le(block) + (1n << 128n)) * r) % p;
  }
  let tag = (acc + le(key.subarray(16))) & ((1n << 128n) - 1n);
  return Array.from({ length: 16 }, () => {
    const b = Number(tag & 0xffn);
    tag >>= 8n;
    return b.toString(16).padStart(2, '0');
  }).join('');
}

test('portable Poly1305: as the RFC computes it, limbs at their largest too', () => {
  const ff = (n: number) => new Uint8Array(n).fill(0xff);
  const cases: [Uint8Array, Uint8Array[]][] = [
    [ff(32), [ff(16)]],
    [ff(32), [ff(1000)]],
    [ff(32), [ff(13), ff(64), new Uint8Array(16)]],
    [new Uint8Array(32), [ff(48)]],
  ];
  for (let i = 0; i < 300; i++) cases.push([randomBytes(32), [randomBytes(i % 37), randomBytes(i * 7), randomBytes(16)]]);
  for (const [key, parts] of cases) assert.equal(toHex(poly1305(key, parts)), polyRef(key, parts), `${parts.map((x) => x.length)}`);
});

test('portable protocol 2 pairing and session: the firmware vectors, byte for byte', () => {
  const v = vectors();
  const b = spakeRespond(v.UID!, v.CODE!, fromHex(v.V2_X!), fromHex(v.V2_EK!), { y: BigInt('0x' + v.Y_SCALAR), m: fromHex(v.V2_KEM_M!) });
  assert.equal(toHex(b.Y), v.V2_Y);
  assert.equal(toHex(b.ct), v.V2_CT);
  assert.equal(toHex(b.cA), v.V2_CA);
  assert.equal(toHex(b.cB), v.V2_CB);
  assert.equal(toHex(b.key), v.V2_PAIR_KEY);
  const nk = fromHex(v.V2_NK!), nd = fromHex(v.V2_ND!), ek = fromHex(v.V2_SESSION_EK!);
  assert.equal(toHex(authMac(b.key, LABEL_AUTH_K, nk, nd, v.UID!, ek)), v.V2_AUTH_K);
  const { ct, ss } = kemEncaps(ek, fromHex(v.V2_SESSION_M!));
  assert.equal(toHex(ct), v.V2_SESSION_CT);
  assert.equal(toHex(authMac(b.key, LABEL_AUTH_D, nk, nd, v.UID!, ek, ct)), v.V2_AUTH_D);
  const s = sessionKeys(b.key, ss, nk, nd, ek, ct, 'screen');
  const m0 = open(s.rx, fromHex(v.V2_K2D_0!));
  assert.deepEqual([m0.type, new TextDecoder().decode(m0.payload)], [0x15, '{}']);
  assert.equal(toHex(seal(s.tx, 0x13, new TextEncoder().encode('{"id":"desk"}'))), v.V2_D2K_0);
  // Replayed: the sequence moved on.
  assert.throws(() => open(s.rx, fromHex(v.V2_K2D_0!)));
});

test('portable pairing against Kiosko’s half: the same key with the right code only', () => {
  const uid = 'b0b0b0b0b0b0';
  const a = new SpakeA(uid, '424242');
  const b = spakeRespond(uid, '424242', new Uint8Array(a.X), new Uint8Array(a.ek!));
  const ka = a.finish(Buffer.from(b.Y), b.ct);
  assert.equal(ka.key.toString('hex'), toHex(b.key));
  assert.equal(ka.cB.toString('hex'), toHex(b.cB));
  const a2 = new SpakeA(uid, '424242');
  const wrong = spakeRespond(uid, '424243', new Uint8Array(a2.X), new Uint8Array(a2.ek!));
  assert.notEqual(a2.finish(Buffer.from(wrong.Y), wrong.ct).cB.toString('hex'), toHex(wrong.cB));
});

test('portable session ML-KEM: answers Kiosko’s key with the secret Kiosko decapsulates', () => {
  const kem = new SessionKem();
  const { ct, ss } = kemEncaps(new Uint8Array(kem.ek));
  assert.equal(kem.secret(ct).toString('hex'), toHex(ss));
  assert.throws(() => kemEncaps(new Uint8Array(100)));
});

test('plain messages: written and read back, anything else is not one', () => {
  const m = plain(0x02, { uid: 'x', w: 3 });
  assert.deepEqual(readPlain(m), { type: 2, json: { uid: 'x', w: 3 } });
  assert.equal(readPlain(m.subarray(0, m.length - 1)), null);
  assert.equal(readPlain(new Uint8Array([0, 0, 0, 2, 1, 0x5b])), null);
});
