/**
 * The crypto of the remote screen protocol (docs/remote-screen.md), the same
 * as firmware/esp32-screen/main/ks_proto.c: pairing by SPAKE2 (RFC 9382,
 * P-256, SHA-256) on a 6-digit code the screen shows, mutual proof of the
 * pairing key with fresh nonces, and a session sealed with ChaCha20-Poly1305
 * under an implicit sequence number per direction.
 *
 * Protocol 2 adds ML-KEM-768 (FIPS 203) to both: its secret goes into the
 * pairing key and into every session's keys, so what is recorded today can't
 * be opened by breaking P-256 later (a quantum computer). Protocol 1 (SPAKE2
 * alone) is still spoken to screens whose firmware has nothing newer.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { N, G, decodePoint, encodePoint, mul, pointAdd, pointNeg, scalarBytes, scalarFrom, type Point } from './p256.ts';
import { kemDecaps, kemEncaps, kemKeygen } from '../browser/portable.ts';

export { KEM_CT_LEN, KEM_EK_LEN } from '../browser/portable.ts';

/** The protocol this Kiosko speaks: 2, pairing and sessions with ML-KEM. */
export const PROTO = 2;
/**
 * The one before: SPAKE2 alone. Spoken only to a screen whose firmware has nothing else.
 * @deprecated Kiosko and the screen firmware drop it in their first release after
 * {@link PROTO_V1_END}: a screen still on firmware before 0.1.6 then stops connecting.
 */
export const PROTO_V1 = 1;
/** The day protocol 1's support ends (see PROTO_V1). Said in the warnings; nothing switches on it. */
export const PROTO_V1_END = '2027-02-03';
export type Proto = typeof PROTO | typeof PROTO_V1;
export const PORT = 7428;
export const NONCE_LEN = 32;
export const KEY_LEN = 32;
export const TAG_LEN = 16;
export const ID_A = 'kiosko';

/**
 * RFC 9382's M and N for P-256, decoded when first needed: core is also bundled
 * into the browser demo, where nothing Node-only may run at import.
 */
let mn: { M: Point; N: Point } | null = null;
export function spakePoints(): { M: Point; N: Point } {
  mn ??= {
    M: decodePoint(Buffer.from('02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f', 'hex')),
    N: decodePoint(Buffer.from('03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49', 'hex')),
  };
  return mn;
}

/** Protocol 1's session proofs. */
export const LABEL_AUTH_K = 'KSv1 auth kiosko';
export const LABEL_AUTH_D = 'KSv1 auth screen';
/** Protocol 2's. */
export const LABEL2_AUTH_K = 'KSv2 auth kiosko';
export const LABEL2_AUTH_D = 'KSv2 auth screen';

const hkdf = (ikm: Buffer, salt: Buffer, info: string, len: number) => Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(info), len));
const hmac = (key: Buffer, ...parts: (Buffer | string)[]) => {
  const h = createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return h.digest();
};

export function equal(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();

/** HMAC-SHA256(key, label || nk || nd || uid): protocol 1's proof of the pairing key. */
export function authMac(key: Buffer, label: string, nk: Buffer, nd: Buffer, uid: string): Buffer {
  return hmac(key, label, nk, nd, uid);
}

/**
 * Protocol 2's proof: HMAC-SHA256(key, label || nk || nd || uid || SHA256(ek) [|| SHA256(ct)]).
 * Kiosko's covers the session's ML-KEM key `ek`; the screen's, that and its ciphertext `ct`.
 */
export function authMac2(key: Buffer, label: string, nk: Buffer, nd: Buffer, uid: string, ek: Uint8Array, ct?: Uint8Array): Buffer {
  return hmac(key, label, nk, nd, uid, sha256(ek), ...(ct ? [sha256(ct)] : []));
}

/** A session's ML-KEM-768 exchange, Kiosko's side: `ek` goes out, `secret(ct)` takes the screen's answer. */
export class SessionKem {
  readonly ek: Buffer;
  private readonly dk: Uint8Array;
  constructor(seed?: Uint8Array) {
    const k = kemKeygen(seed);
    this.ek = Buffer.from(k.ek);
    this.dk = k.dk;
  }
  secret(ct: Uint8Array): Buffer {
    return Buffer.from(kemDecaps(ct, this.dk));
  }
}

/** The screen's side of a session's ML-KEM exchange (the fake screen of the tests, the browser hub's tests). */
export function kemAnswer(ek: Uint8Array, m?: Uint8Array): { ct: Buffer; ss: Buffer } {
  const r = kemEncaps(ek, m);
  return { ct: Buffer.from(r.ct), ss: Buffer.from(r.ss) };
}

/** One direction of a session: its key and the number of the next message. */
export interface Direction {
  key: Buffer;
  seq: bigint;
}
export interface Session {
  tx: Direction;
  rx: Direction;
}

/** HKDF(pairing key, nk || nd, "KSv1 session") → Kiosko→screen key, screen→Kiosko key. */
export function sessionKeys(key: Buffer, nk: Buffer, nd: Buffer, side: 'kiosko' | 'screen'): Session {
  const okm = hkdf(key, Buffer.concat([nk, nd]), 'KSv1 session', 64);
  const k2d = okm.subarray(0, 32), d2k = okm.subarray(32);
  return side === 'kiosko' ? { tx: { key: Buffer.from(k2d), seq: 0n }, rx: { key: Buffer.from(d2k), seq: 0n } } : { tx: { key: Buffer.from(d2k), seq: 0n }, rx: { key: Buffer.from(k2d), seq: 0n } };
}

/**
 * Protocol 2's: HKDF(ikm = pairing key || ML-KEM secret, salt = nk || nd || SHA256(ek) || SHA256(ct),
 * "KSv2 session") → Kiosko→screen key, screen→Kiosko key.
 */
export function sessionKeys2(key: Buffer, ss: Uint8Array, nk: Buffer, nd: Buffer, ek: Uint8Array, ct: Uint8Array, side: 'kiosko' | 'screen'): Session {
  const okm = hkdf(Buffer.concat([key, ss]), Buffer.concat([nk, nd, sha256(ek), sha256(ct)]), 'KSv2 session', 64);
  const k2d = okm.subarray(0, 32), d2k = okm.subarray(32);
  return side === 'kiosko' ? { tx: { key: Buffer.from(k2d), seq: 0n }, rx: { key: Buffer.from(d2k), seq: 0n } } : { tx: { key: Buffer.from(d2k), seq: 0n }, rx: { key: Buffer.from(k2d), seq: 0n } };
}

function nonceOf(seq: bigint): Buffer {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(seq, 4);
  return n;
}

/** A sealed message as it goes on the wire: u32 BE length, ciphertext, tag. */
export function seal(d: Direction, type: number, payload: Buffer): Buffer {
  const len = 1 + payload.length + TAG_LEN;
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32BE(len);
  const c = createCipheriv('chacha20-poly1305', d.key, nonceOf(d.seq), { authTagLength: TAG_LEN });
  c.setAAD(hdr, { plaintextLength: len - TAG_LEN });
  const out = Buffer.concat([hdr, c.update(Buffer.from([type])), c.update(payload), c.final(), c.getAuthTag()]);
  d.seq++;
  return out;
}

/** Opens a sealed body (what follows the length); throws if it was tampered with, replayed or reordered. */
export function open(d: Direction, hdr: Buffer, body: Buffer): { type: number; payload: Buffer } {
  if (body.length < TAG_LEN + 1) throw new Error('sealed message too short');
  const dc = createDecipheriv('chacha20-poly1305', d.key, nonceOf(d.seq), { authTagLength: TAG_LEN });
  dc.setAAD(hdr, { plaintextLength: body.length - TAG_LEN });
  dc.setAuthTag(body.subarray(body.length - TAG_LEN));
  const pt = Buffer.concat([dc.update(body.subarray(0, body.length - TAG_LEN)), dc.final()]);
  d.seq++;
  return { type: pt[0]!, payload: pt.subarray(1) };
}

// ---- SPAKE2 (with ML-KEM in protocol 2) ----------------------------------------------

/** w = SHA256("KSv<proto> pake w" || uid || ":" || code) mod n. */
export function spakeW(uid: string, code: string, proto: Proto = PROTO): bigint {
  const h = createHash('sha256').update(`KSv${proto} pake w`).update(uid).update(':').update(code).digest();
  return scalarFrom(h) % N;
}

function le64(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

/** RFC 9382's transcript, then (protocol 2) ML-KEM's key and ciphertext: each piece with its 8-byte little-endian length. */
export function transcript(uid: string, X: Buffer, Y: Buffer, K: Buffer, w: bigint, kem?: { ek: Uint8Array; ct: Uint8Array }): Buffer {
  const parts: Uint8Array[] = [Buffer.from(ID_A), Buffer.from(uid), X, Y, K, scalarBytes(w), ...(kem ? [kem.ek, kem.ct] : [])];
  return Buffer.concat(parts.flatMap((p) => [le64(p.length), p]));
}

export interface SpakeKeys {
  /** The pairing key both sides keep. */
  key: Buffer;
  /** Kiosko's confirmation, and the screen's. */
  cA: Buffer;
  cB: Buffer;
}

/** The key schedule. Protocol 2 (`ss`, ML-KEM's secret): IKM = SHA256(TT) || ss, labels "KSv2 …". */
export function spakeKeys(tt: Buffer, ss?: Uint8Array): SpakeKeys {
  const h = createHash('sha256').update(tt).digest();
  const v = ss ? 'KSv2' : 'KSv1';
  const ikm = ss ? Buffer.concat([h, ss]) : h;
  const kc = hkdf(ikm, Buffer.alloc(0), `${v} confirm`, 64);
  return { key: hkdf(ikm, Buffer.alloc(0), `${v} pair key`, 32), cA: hmac(kc.subarray(0, 32), tt), cB: hmac(kc.subarray(32), tt) };
}

const randomScalar = () => {
  for (;;) {
    const k = scalarFrom(randomBytes(32));
    if (k > 0n && k < N) return k;
  }
};

/**
 * Kiosko's half (A): X = x·G + w·M (and, protocol 2, an ML-KEM-768 key `ek`
 * sent with it), then the keys from the screen's Y (and ciphertext).
 * `x` and `kemSeed`: the tests' vectors only.
 */
export class SpakeA {
  readonly proto: Proto;
  readonly X: Buffer;
  /** Protocol 2: the ML-KEM key that goes with X. */
  readonly ek: Buffer | null;
  private readonly dk: Uint8Array | null;
  private readonly x: bigint;
  private readonly w: bigint;
  private readonly uid: string;
  constructor(uid: string, code: string, o: { proto?: Proto; x?: bigint; kemSeed?: Uint8Array } = {}) {
    this.proto = o.proto ?? PROTO;
    this.uid = uid;
    this.w = spakeW(uid, code, this.proto);
    this.x = o.x ?? randomScalar();
    this.X = encodePoint(pointAdd(mul(this.x, G), mul(this.w, spakePoints().M)));
    if (this.proto === PROTO) {
      const k = kemKeygen(o.kemSeed);
      this.ek = Buffer.from(k.ek);
      this.dk = k.dk;
    } else {
      this.ek = null;
      this.dk = null;
    }
  }
  /** The screen's Y, and (protocol 2) its ML-KEM ciphertext. */
  finish(Yb: Buffer, ct?: Uint8Array): SpakeKeys & { K: Buffer } {
    const Y = decodePoint(Yb);
    const K = mul(this.x, pointAdd(Y, pointNeg(mul(this.w, spakePoints().N))));
    if (!K) throw new Error('bad Y');
    const Kb = encodePoint(K);
    if (!this.dk || !this.ek) return { ...spakeKeys(transcript(this.uid, this.X, encodePoint(Y), Kb, this.w)), K: Kb };
    if (!ct) throw new Error('no ML-KEM ciphertext');
    const ss = kemDecaps(ct, this.dk);
    return { ...spakeKeys(transcript(this.uid, this.X, encodePoint(Y), Kb, this.w, { ek: this.ek, ct }), ss), K: Kb };
  }
}

/**
 * The screen's half (B), for the fake screen of the tests: what the firmware
 * does. Protocol 2 when Kiosko sent an ML-KEM key (`ek`): it answers with a
 * ciphertext. `y` and `m`: the tests' vectors only.
 */
export function spakeRespond(uid: string, code: string, Xb: Buffer, o: { ek?: Uint8Array; y?: bigint; m?: Uint8Array } = {}): SpakeKeys & { Y: Buffer; K: Buffer; ct: Buffer | null } {
  const proto: Proto = o.ek ? PROTO : PROTO_V1;
  const w = spakeW(uid, code, proto);
  const X = decodePoint(Xb);
  const yy = o.y ?? randomScalar();
  const Y = encodePoint(pointAdd(mul(yy, G), mul(w, spakePoints().N)));
  const K: Point = mul(yy, pointAdd(X, pointNeg(mul(w, spakePoints().M))));
  if (!K) throw new Error('bad X');
  const Kb = encodePoint(K);
  if (!o.ek) return { ...spakeKeys(transcript(uid, encodePoint(X), Y, Kb, w)), Y, K: Kb, ct: null };
  const { ct, ss } = kemEncaps(o.ek, o.m);
  return { ...spakeKeys(transcript(uid, encodePoint(X), Y, Kb, w, { ek: o.ek, ct }), ss), Y, K: Kb, ct: Buffer.from(ct) };
}
