/**
 * Test vectors shared with the firmware: `firmware/esp32-screen/test/vectors.h`
 * is this output, and the firmware's host test (test/run.sh) checks
 * ks_proto.c against it: the crypto, and the PATCH reader (read back as
 * `patchDump` writes it, and the malformed ones refused). crypto.test.ts
 * fails when they drift apart; `UPDATE_VECTORS=1 npm test` rewrites the
 * header.
 */
import { createHash } from 'node:crypto';
import { LABEL2_AUTH_D, LABEL2_AUTH_K, LABEL_AUTH_D, LABEL_AUTH_K, PROTO_V1, SessionKem, SpakeA, authMac, authMac2, kemAnswer, seal, sessionKeys, sessionKeys2, spakeRespond, spakeW } from './crypto.ts';
import { scalarBytes } from './p256.ts';
import { encodePatch, readPatch, type Patch } from './patch.ts';

const fixed = (label: string) => createHash('sha256').update(label).digest();

export function vectors(): Record<string, string> {
  const uid = 'a085e3ae92d0';
  const code = '073519';
  const x = BigInt('0x' + fixed('kiosko vector x').toString('hex')) % 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const y = BigInt('0x' + fixed('kiosko vector y').toString('hex')) % 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const a = new SpakeA(uid, code, { proto: PROTO_V1, x });
  const b = spakeRespond(uid, code, a.X, { y });
  const ka = a.finish(b.Y);
  if (!ka.key.equals(b.key)) throw new Error('SPAKE2 halves disagree');
  const key = b.key;
  const nk = fixed('kiosko vector nk'), nd = fixed('kiosko vector nd');
  const s = sessionKeys(key, nk, nd, 'kiosko');
  const m0 = seal(s.tx, 0x15, Buffer.from('{}'));
  const m1 = seal(s.tx, 0x10, Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from('not really a jpeg')]));
  const r0 = seal(s.rx, 0x13, Buffer.from('{"id":"desk"}')); // as the screen would seal it, with its tx key
  return {
    UID: uid,
    CODE: code,
    W: scalarBytes(spakeW(uid, code, PROTO_V1)).toString('hex'),
    Y_SCALAR: scalarBytes(y).toString('hex'),
    X: a.X.toString('hex'),
    Y: b.Y.toString('hex'),
    CA: b.cA.toString('hex'),
    CB: b.cB.toString('hex'),
    PAIR_KEY: key.toString('hex'),
    NK: nk.toString('hex'),
    ND: nd.toString('hex'),
    AUTH_K: authMac(key, LABEL_AUTH_K, nk, nd, uid).toString('hex'),
    AUTH_D: authMac(key, LABEL_AUTH_D, nk, nd, uid).toString('hex'),
    K2D_0: m0.toString('hex'),
    K2D_1: m1.toString('hex'),
    D2K_0: r0.toString('hex'),
    ...v2Vectors(uid, code, x, y),
    ...patchVectors(),
  };
}

/**
 * Protocol 2 (V2_*): the same SPAKE2 with ML-KEM-768 in the pairing (Kiosko's
 * `ek` with X, the screen's ciphertext with Y) and in the session (Kiosko's
 * `ek` with AUTH, the screen's ciphertext with AUTH_OK). The ML-KEM inputs
 * are fixed too (FIPS 203's KeyGen seed d || z and Encaps message m), so the
 * firmware's ML-KEM must give these bytes exactly.
 */
function v2Vectors(uid: string, code: string, x: bigint, y: bigint): Record<string, string> {
  const seed = Buffer.concat([fixed('kiosko vector kem d'), fixed('kiosko vector kem z')]);
  const m = fixed('kiosko vector kem m');
  const a = new SpakeA(uid, code, { x, kemSeed: seed });
  const b = spakeRespond(uid, code, a.X, { ek: a.ek!, y, m });
  const ka = a.finish(b.Y, b.ct!);
  if (!ka.key.equals(b.key) || !ka.cA.equals(b.cA) || !ka.cB.equals(b.cB)) throw new Error('protocol 2 halves disagree');
  const key = b.key;
  const nk = fixed('kiosko vector v2 nk'), nd = fixed('kiosko vector v2 nd');
  const kem = new SessionKem(Buffer.concat([fixed('kiosko vector session d'), fixed('kiosko vector session z')]));
  const sm = fixed('kiosko vector session m');
  const ans = kemAnswer(kem.ek, sm);
  if (!kem.secret(ans.ct).equals(ans.ss)) throw new Error('the session ML-KEM halves disagree');
  const s = sessionKeys2(key, ans.ss, nk, nd, kem.ek, ans.ct, 'kiosko');
  const m0 = seal(s.tx, 0x15, Buffer.from('{}'));
  const r0 = seal(s.rx, 0x13, Buffer.from('{"id":"desk"}'));
  return {
    V2_W: scalarBytes(spakeW(uid, code)).toString('hex'),
    V2_X: a.X.toString('hex'),
    V2_EK: a.ek!.toString('hex'),
    V2_KEM_M: m.toString('hex'),
    V2_Y: b.Y.toString('hex'),
    V2_CT: b.ct!.toString('hex'),
    V2_CA: b.cA.toString('hex'),
    V2_CB: b.cB.toString('hex'),
    V2_PAIR_KEY: key.toString('hex'),
    V2_NK: nk.toString('hex'),
    V2_ND: nd.toString('hex'),
    V2_SESSION_EK: kem.ek.toString('hex'),
    V2_SESSION_M: sm.toString('hex'),
    V2_SESSION_CT: ans.ct.toString('hex'),
    V2_AUTH_K: authMac2(key, LABEL2_AUTH_K, nk, nd, uid, kem.ek).toString('hex'),
    V2_AUTH_D: authMac2(key, LABEL2_AUTH_D, nk, nd, uid, kem.ek, ans.ct).toString('hex'),
    V2_K2D_0: m0.toString('hex'),
    V2_D2K_0: r0.toString('hex'),
  };
}

const hex = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('hex');

/** A PATCH as text, the way the firmware's host test writes what its reader found. */
export function patchDump(p: Patch): string {
  const steps = p.steps.map((s) => `|at=${s.at}:` + s.parts.map((q) => `${q.x},${q.y},${q.w}x${q.h}=${hex(q.data)}`).join(','));
  return `n=${p.n} ${p.width}x${p.height} reset=${p.reset ? 1 : 0}${steps.join('')}`;
}

/** A PATCH with every case (times past 32 bits, a step with no parts) and malformed ones (PATCH_BAD_*) that both readers must refuse. */
function patchVectors(): Record<string, string> {
  const b = (...v: number[]) => new Uint8Array(v);
  const sample: Patch = {
    n: 0xfffffffe,
    width: 320,
    height: 172,
    reset: true,
    steps: [
      { at: 0, parts: [{ x: 0, y: 0, w: 320, h: 172, data: b(0xff, 0xd8, 1, 2, 3) }] },
      {
        at: 1_764_626_400_123,
        parts: [
          { x: 304, y: 16, w: 16, h: 48, data: b(0xff, 0xd8, 9) },
          { x: 0, y: 160, w: 16, h: 12, data: b(0xff, 0xd8) },
        ],
      },
      { at: 5, parts: [] },
    ],
  };
  const good = encodePatch(sample);
  const read = readPatch(good);
  if (!read) throw new Error('the sample PATCH does not read back');
  const one = encodePatch({ n: 7, width: 320, height: 172, reset: false, steps: [{ at: 0, parts: [{ x: 304, y: 0, w: 16, h: 16, data: b(0xff, 0xd8, 4) }] }] });
  // In `one`: the step's head is at 10, its part's at 19 (x 19, y 21, w 23, h 25, len 27).
  const edit = (f: (c: Uint8Array) => void) => {
    const c = Uint8Array.from(one);
    f(c);
    return c;
  };
  const bad: Record<string, Uint8Array> = {
    SHORT: one.subarray(0, one.length - 1),
    LONG: Uint8Array.from([...one, 0]),
    OUTSIDE: edit((c) => (c[24] = 17)),
    EMPTY_PART: edit((c) => (c[26] = 0)),
    HUGE_LEN: edit((c) => c.set([0xff, 0xff, 0xff, 0xf0], 27)),
    NO_STEPS: edit((c) => (c[9] = 0)),
    NO_WIDTH: edit((c) => c.set([0, 0], 4)),
    HEAD: one.subarray(0, 9),
  };
  if (!readPatch(one)) throw new Error('the PATCH to break does not read back');
  for (const [k, v] of Object.entries(bad)) if (readPatch(v)) throw new Error(`PATCH_BAD_${k} reads back`);
  return {
    PATCH: hex(good),
    PATCH_READ: patchDump(read),
    PATCH_ONE: hex(one),
    ...Object.fromEntries(Object.entries(bad).map(([k, v]) => [`PATCH_BAD_${k}`, hex(v)])),
  };
}

export function vectorsHeader(v = vectors()): string {
  const lines = Object.entries(v).map(([k, val]) => `#define V_${k} "${val}"`);
  return `// Generated by packages/core/src/remote/vectors.ts (UPDATE_VECTORS=1 npm test); do not edit.\n#pragma once\n${lines.join('\n')}\n`;
}
