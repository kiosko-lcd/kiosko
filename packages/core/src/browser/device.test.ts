import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserDevice } from './device.ts';
import type { BrowserHub, ViewerSession } from './hub.ts';
import { BT } from './protocol.ts';
import type { FrameUpdate } from '../frame-parts.ts';
import { readPatch } from '../remote/patch.ts';

/** The hub as the device sees it: it registers, asks whether the server is on and says when the viewer resized. */
function fakeHub(serverOn = true) {
  const sinks: unknown[] = [];
  return { sinks, serverOn, register: (s: unknown) => sinks.push(s), unregister: () => {}, emit: () => true } as unknown as BrowserHub & { sinks: unknown[] };
}

/** A viewer session: what it is sent, and whether it was closed. */
function fakeSession() {
  const sent: { type: number; num: number; body: Buffer }[] = [];
  const s = {
    info: { uid: 'abcdefabcdef', id: 'Tablet', w: 800, h: 480, address: '192.0.2.7', since: Date.now() },
    send: (type: number, payload: Buffer) => Buffer.isBuffer(payload) && sent.push({ type, num: payload.readUInt32BE(0), body: payload.subarray(4) }),
    close: () => {},
  };
  return { session: s as unknown as ViewerSession, sent };
}

const KEY = 'ab'.repeat(32);
const cfg = { driver: 'browser' as const, uid: 'abcdefabcdef', key: KEY };
const quiet = () => {};

test('browser presence: absent unpaired, without its server, or while no browser shows it; present while one does', () => {
  assert.equal(new BrowserDevice({ driver: 'browser', uid: 'abcdefabcdef' }, quiet, fakeHub()).presence.state, 'absent');
  assert.equal(new BrowserDevice(cfg, quiet, null).presence.state, 'absent');
  assert.equal(new BrowserDevice(cfg, quiet, fakeHub(false)).presence.state, 'absent');
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  assert.equal(d.presence.state, 'absent');
  assert.match(d.presence.why, /no browser/);
  const { session } = fakeSession();
  d.attach(session);
  assert.equal(d.presence.state, 'present');
  assert.match(d.presence.why, /192\.0\.2\.7/);
  d.detach(session);
  assert.equal(d.presence.state, 'absent');
});

test('a browser back within a tick gets the kept frame at once (an unchanged picture is not painted again)', async () => {
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  const a = fakeSession();
  d.attach(a.session);
  await d.send(Buffer.from('frame-1'));
  assert.deepEqual(a.sent.map((x) => x.body.toString()), ['frame-1']);
  d.message(a.session, BT.ACK, { n: a.sent[0]!.num });
  d.detach(a.session);
  // Not paused (the runtime hasn't looked yet): the frame it has is the current one.
  const b = fakeSession();
  d.attach(b.session);
  assert.deepEqual(b.sent.map((x) => x.body.toString()), ['frame-1']);
});

test('after a pause the kept frame is dropped: the resume brings a fresh one, sent at once', async () => {
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  const a = fakeSession();
  d.attach(a.session);
  await d.send(Buffer.from('old'));
  d.detach(a.session);
  d.pausedChanged(true);
  const b = fakeSession();
  d.attach(b.session);
  assert.equal(b.sent.length, 0, 'an old picture is not shown');
  d.pausedChanged(false);
  await d.send(Buffer.from('fresh'));
  assert.deepEqual(b.sent.map((x) => x.body.toString()), ['fresh']);
});

/** A viewer that takes parts: what it is sent, PATCHes read back. */
function partsSession() {
  const sent: { type: number; body: Buffer | object }[] = [];
  const s = {
    info: { uid: 'abcdefabcdef', id: 'Tablet', w: 160, h: 64, address: '192.0.2.8', since: Date.now(), patch: 1 },
    send: (type: number, payload: Buffer | object) => sent.push({ type, body: payload }),
    close: () => {},
  };
  const patches = () => sent.filter((x) => x.type === BT.PATCH).map((x) => readPatch(x.body as Buffer)!);
  return { session: s as unknown as ViewerSession, sent, patches };
}

const jpegLike = (n: number) => Buffer.from([0xff, 0xd8, n]);
const whole = (n: number): FrameUpdate => ({ width: 160, height: 64, parts: [{ x: 0, y: 0, w: 160, h: 64, data: jpegLike(n) }] });
const piece = (n: number, x = 0, at?: number): FrameUpdate => ({ width: 160, height: 64, parts: [{ x, y: 0, w: 16, h: 16, data: jpegLike(n) }], ...(at !== undefined ? { at } : {}) });

test('parts: a viewer that says `patch` gets PATCHes, the first with RESET, one in flight at a time, the newest of what waited', async (t) => {
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  t.after(() => d.close());
  const v = partsSession();
  const owner = { fullWanted: () => wanted++, modeChanged: () => modes++ };
  let wanted = 0;
  let modes = 0;
  d.owner = owner;
  d.attach(v.session);
  assert.equal(d.parts(), true);
  assert.equal(d.timeline(), false, 'its clock is not known yet');
  assert.equal(modes, 1, 'the runner hears it takes parts');
  await d.update(whole(1));
  assert.equal(v.patches().length, 1);
  const first = v.patches()[0]!;
  assert.equal(first.reset, true);
  assert.deepEqual([...first.steps[0]!.parts[0]!.data], [0xff, 0xd8, 1]);
  // While it is in flight, two pieces of the same place come: only the newest goes, after the ACK.
  await d.update(piece(2));
  await d.update(piece(3));
  assert.equal(v.patches().length, 1);
  d.message(v.session, BT.ACK, { n: first.n, ok: true });
  assert.equal(v.patches().length, 2);
  const second = v.patches()[1]!;
  assert.equal(second.reset, false);
  assert.deepEqual(second.steps.map((s) => s.parts.map((p) => p.data[2])), [[3]]);
  assert.equal(wanted, 0);
});

test('parts: TIME makes its clock known (the runner hears it); steps then carry their time on the viewer\'s clock', async (t) => {
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  t.after(() => d.close());
  const v = partsSession();
  let modes = 0;
  d.owner = { fullWanted: () => {}, modeChanged: () => modes++ };
  d.attach(v.session);
  await d.update(whole(1));
  d.message(v.session, BT.ACK, { n: v.patches()[0]!.n, ok: true });
  // The device asks on its own timer; answer at once, as a viewer whose clock is Kiosko's minus 1e12.
  const end = Date.now() + 2000;
  while (!v.sent.some((x) => x.type === BT.TIME) && Date.now() < end) await new Promise((r) => setTimeout(r, 2));
  const ask = v.sent.filter((x) => x.type === BT.TIME).at(-1)?.body as { k: number } | undefined;
  assert.ok(ask, 'it asked for the time');
  d.message(v.session, BT.TIME, { k: ask.k, d: Date.now() - 1e12 });
  assert.equal(d.timeline(), true);
  assert.equal(modes, 2);
  const at = Date.now() + 1000;
  await d.update(piece(4, 32, at));
  const p = v.patches().at(-1)!;
  assert.ok(Math.abs(p.steps[0]!.at - (at - 1e12)) < 50, `on its clock: ${p.steps[0]!.at}`);
});

test('parts: back from the background, the picture is rebuilt from what was kept (whole frame and later parts), after a RESET', async (t) => {
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  t.after(() => d.close());
  const v = partsSession();
  d.attach(v.session);
  await d.update(whole(1));
  d.message(v.session, BT.ACK, { n: v.patches()[0]!.n, ok: true });
  await d.update(piece(2, 16));
  d.message(v.session, BT.ACK, { n: v.patches()[1]!.n, ok: true });
  d.message(v.session, BT.STATE, { resend: true });
  const again = v.patches().at(-1)!;
  assert.equal(again.reset, true);
  assert.deepEqual(again.steps.map((s) => s.parts.map((p) => p.data[2])), [[1], [2]]);
});

test('parts: an older viewer (no `patch`) gets whole frames; parts for it ask the runner for a whole one', async (t) => {
  const d = new BrowserDevice(cfg, quiet, fakeHub());
  t.after(() => d.close());
  const a = fakeSession();
  let wanted = 0;
  d.owner = { fullWanted: () => wanted++, modeChanged: () => {} };
  d.attach(a.session);
  assert.equal(d.parts(), false);
  await d.update(whole(7));
  assert.equal(a.sent.length, 1);
  assert.equal(a.sent[0]!.type, BT.FRAME);
  d.message(a.session, BT.ACK, { n: a.sent[0]!.num });
  await d.update(piece(8));
  assert.equal(wanted, 1);
  assert.equal(a.sent.length, 1, 'no part goes to it');
});
