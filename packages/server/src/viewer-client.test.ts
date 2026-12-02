import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BT, plain } from '@kiosko/core/viewer-kit';
import { ViewerClient, type KeyStore, type ViewerState, type WsLike } from '../../web/src/viewer/client.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MemStore implements KeyStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

/** A WebSocket the test drives: it opens, speaks and closes when told. */
class FakeWs implements WsLike {
  static made: FakeWs[] = [];
  binaryType = '';
  readyState = 0;
  sent: Uint8Array[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeWs.made.push(this);
  }
  send(d: Uint8Array) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  say(type: number, obj: unknown) {
    this.onmessage?.({ data: plain(type, obj) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

function client(o: { openMs?: number; onUpdate?: () => void } = {}) {
  FakeWs.made = [];
  const states: ViewerState[] = [];
  const c = new ViewerClient({
    url: 'ws://kiosko/ws',
    store: new MemStore(),
    WebSocket: FakeWs,
    id: 'Test',
    size: () => ({ w: 800, h: 1280 }),
    onState: (s) => states.push(s),
    onFrame: (_n, _b, done) => done(true),
    retryMs: 10,
    maxRetryMs: 20,
    ...o,
  });
  c.start();
  return { c, states };
}

const NONCE = 'ab'.repeat(32);

test('viewer client: a connection that does not open in time is given up and tried again', async (t) => {
  const { c, states } = client({ openMs: 60 });
  t.after(() => c.stop());
  await sleep(30);
  assert.equal(FakeWs.made.length, 1, 'still waiting for it');
  while (FakeWs.made.length < 2) await sleep(2);
  assert.equal(FakeWs.made[0]!.readyState, 3, 'the first one closed');
  assert.equal(states.at(-1)?.kind, 'offline');
  // One that opens stays.
  FakeWs.made[1]!.open();
  await sleep(150);
  assert.equal(FakeWs.made.length, 2);
});

test('viewer client: Kiosko serving another viewer after a reconnection is said once; the same one, never', async (t) => {
  let updates = 0;
  const { c, states } = client({ onUpdate: () => updates++ });
  t.after(() => c.stop());
  const hello = async (tag: string) => {
    await sleep(40);
    const ws = FakeWs.made.at(-1)!;
    ws.open();
    ws.say(BT.HELLO, { proto: 1, nonce: NONCE, viewer: tag });
    return ws;
  };
  (await hello('aaaa')).drop();
  assert.equal(states.some((s) => s.kind === 'pairing'), true);
  (await hello('aaaa')).drop();
  assert.equal(updates, 0, 'the viewer it was loaded with');
  (await hello('bbbb')).drop();
  assert.equal(updates, 1, 'Kiosko was updated');
  await hello('cccc');
  assert.equal(updates, 1, 'said once');
});

test('viewer client: a Kiosko that speaks another protocol asks for a newer page', async (t) => {
  let updates = 0;
  const { c } = client({ onUpdate: () => updates++ });
  t.after(() => c.stop());
  await sleep(5);
  const ws = FakeWs.made[0]!;
  ws.open();
  ws.say(BT.ERROR, { code: 'proto' });
  assert.equal(updates, 1);
});
