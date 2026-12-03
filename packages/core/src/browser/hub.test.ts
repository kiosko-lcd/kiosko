import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { BrowserHub, type ViewerLink } from './hub.ts';
import { BT } from './protocol.ts';
import { LABEL_AUTH_D, LABEL_AUTH_K, authMac, fromHex, kemEncaps, open, plain, readPlain, sessionKeys, toHex } from './portable.ts';
import { LABEL_AUTH_D as V1_AUTH_D, authMac as authMacV1 } from '../remote/crypto.ts';

/** A WebSocket as the hub sees it, driven by the test. */
function fakeLink() {
  const sent: Uint8Array[] = [];
  let onMsg: (m: Buffer) => void = () => {};
  const link: ViewerLink & { closed: boolean } = {
    address: '192.0.2.7',
    closed: false,
    send: (m) => void sent.push(m),
    close: () => void (link.closed = true),
    onMessage: (f) => void (onMsg = f),
    onClose: () => {},
  };
  return { link, sent, say: (type: number, json: object) => onMsg(Buffer.from(plain(type, json))), last: () => readPlain(sent.at(-1)!)! };
}

const UID = 'abcdefabcdef';

test('browser hub, protocol 2: the session runs an ML-KEM exchange bound to both proofs, and its keys need its secret', () => {
  const key = randomBytes(32);
  const hub = new BrowserHub((uid) => (uid === UID ? key : null), { pingMs: 3_600_000 });
  const got: { session?: { send(type: number, payload: object): void } } = {};
  hub.register({ uid: UID, attach: (s) => void (got.session = s), detach: () => {}, message: () => {}, serverChanged: () => {} } as Parameters<BrowserHub['register']>[0]);
  const v = fakeLink();
  hub.accept(v.link);
  const nd = randomBytes(32);
  v.say(BT.INFO, { proto: 2, uid: UID, id: 'Tablet', w: 800, h: 480, want: 'session', nonce: nd.toString('hex') });
  const hello = v.last();
  assert.equal(hello.type, BT.HELLO);
  assert.equal(hello.json.proto, 2);
  const nk = fromHex(String(hello.json.nonce)), ek = fromHex(String(hello.json.ek));
  assert.equal(ek.length, 1184);
  const { ct, ss } = kemEncaps(ek);
  v.say(BT.AUTH, { ct: toHex(ct), mac: toHex(authMac(key, LABEL_AUTH_D, nk, nd, UID, ek, ct)) });
  const ok = v.last();
  assert.equal(ok.type, BT.AUTH_OK);
  assert.equal(String(ok.json.mac), toHex(authMac(key, LABEL_AUTH_K, nk, nd, UID, ek)));
  assert.equal(v.link.closed, false);
  // What the hub seals opens with the keys from the pairing key and the ML-KEM secret, not without the secret.
  assert.ok(got.session);
  got.session.send(BT.PING, {});
  const m = v.sent.at(-1)!;
  assert.throws(() => open(sessionKeys(key, new Uint8Array(32), nk, nd, ek, ct, 'screen').rx, m));
  assert.equal(open(sessionKeys(key, ss, nk, nd, ek, ct, 'screen').rx, m).type, BT.PING);
  hub.revoke(UID);
});

test('browser hub, protocol 2: a proof over another ciphertext, or none, is refused', () => {
  const key = randomBytes(32);
  for (const tamper of ['ct', 'none'] as const) {
    const hub = new BrowserHub(() => key, { pingMs: 3_600_000 });
    const v = fakeLink();
    hub.accept(v.link);
    const nd = randomBytes(32);
    v.say(BT.INFO, { proto: 2, uid: UID, w: 800, h: 480, want: 'session', nonce: nd.toString('hex') });
    const hello = v.last();
    const nk = fromHex(String(hello.json.nonce)), ek = fromHex(String(hello.json.ek));
    const { ct } = kemEncaps(ek);
    const other = kemEncaps(ek).ct;
    if (tamper === 'ct') v.say(BT.AUTH, { ct: toHex(other), mac: toHex(authMac(key, LABEL_AUTH_D, nk, nd, UID, ek, ct)) });
    else v.say(BT.AUTH, { mac: toHex(authMac(key, LABEL_AUTH_D, nk, nd, UID, ek, ct)) });
    assert.equal(v.last().type, BT.ERROR, tamper);
    assert.equal(v.link.closed, true);
  }
});

test('browser hub: a page from before protocol 2 is refused with "proto" (it loads again), whatever its key', () => {
  const key = randomBytes(32);
  const hub = new BrowserHub(() => key, { pingMs: 3_600_000 });
  const v = fakeLink();
  hub.accept(v.link);
  const nd = randomBytes(32);
  v.say(BT.INFO, { proto: 1, uid: UID, w: 800, h: 480, want: 'session', nonce: nd.toString('hex') });
  assert.deepEqual(v.last(), { type: BT.ERROR, json: { code: 'proto' } });
  assert.equal(v.link.closed, true);
  // Its protocol 1 proof gets nowhere either.
  v.say(BT.AUTH, { mac: authMacV1(key, V1_AUTH_D, Buffer.alloc(32), nd, UID).toString('hex') });
  assert.equal(v.sent.length, 1);
});
