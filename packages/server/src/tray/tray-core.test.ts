import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeRunningKey } from '../running-proof.ts';
import { answerProof } from '../proving-server.test-helper.ts';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { ActiveAlert } from '@kiosko/core';
import { AlertMemory, faceFor, followKiosko, sseEvents, trayTexts, viewFor, type TrayView } from './tray-core.ts';
import { autostartEntry } from './tray-cli.ts';
import { trayFaceSvg, trayPixmaps } from './tray-icon.ts';

const alert = (id: string, level: ActiveAlert['level'], extra: Partial<ActiveAlert> = {}): ActiveAlert => ({ id, level, title: id, text: '', origin: 'api', since: 1, expiresAt: null, dismissible: true, ...extra });

test('the face: asleep with no Kiosko, a smile with no alert, the highest level showing (a snoozed one waits)', () => {
  assert.deepEqual(faceFor(null), { kind: 'off' });
  assert.deepEqual(faceFor([]), { kind: 'ok' });
  assert.deepEqual(faceFor([alert('a', 'info'), alert('b', 'critical'), alert('c', 'warn')]), { kind: 'alert', level: 'critical' });
  assert.deepEqual(faceFor([alert('a', 'info'), alert('b', 'critical', { snoozedUntil: 2000 })], 1000), { kind: 'alert', level: 'info' });
  assert.deepEqual(faceFor([alert('b', 'critical', { snoozedUntil: 500 })], 1000), { kind: 'alert', level: 'critical' }, 'its snooze is over');
});

test('an alert is told once, again only once it has gone and come back; snoozed ones wait and are not forgotten', () => {
  const m = new AlertMemory();
  assert.deepEqual(m.fresh([alert('a', 'warn'), alert('s', 'info', { snoozedUntil: 2000 })], 1000).map((a) => a.id), ['a']);
  assert.deepEqual(m.fresh([alert('a', 'warn'), alert('b', 'critical')], 1000).map((a) => a.id), ['b']);
  // Kiosko restarted: the same alerts come back, nothing new to tell.
  assert.deepEqual(m.fresh([alert('a', 'warn', { since: 5 }), alert('b', 'critical', { since: 5 })], 1000), []);
  assert.deepEqual(m.fresh([alert('b', 'critical')], 1000), [], 'a went away');
  assert.deepEqual(m.fresh([alert('a', 'warn'), alert('b', 'critical')], 1000).map((x) => x.id), ['a'], 'and came back: news');
  // The snoozed one is told when its snooze is over.
  assert.deepEqual(m.fresh([alert('a', 'warn'), alert('b', 'critical'), alert('s', 'info', { snoozedUntil: 2000 })], 3000).map((x) => x.id), ['s']);
});

test('the tooltip in the closest language, English otherwise', () => {
  assert.equal(viewFor(null, null, 'es-ES').title, 'Kiosko no está en marcha');
  assert.equal(viewFor('http://127.0.0.1:7421/', [alert('a', 'warn'), alert('b', 'info')], 'de').text, '2 Warnungen. Klicken, um den Editor zu öffnen.');
  assert.equal(viewFor('http://127.0.0.1:7421/', [], 'fr').text, 'No alerts. Click to open the editor.');
  assert.equal(trayTexts('zh-TW').open, '開啟編輯器');
  assert.equal(trayTexts('zh-CN').open, '打开编辑器');
});

test('server-sent events: split across chunks, several in one, comments and pings skipped', async () => {
  const chunks = ['event: hello\ndata: {"version":"1"}\n\n: ping\n\nevent: ale', 'rts\ndata: [{"id":"a"}]\n\n', 'event: alerts\ndata: []\n\n'];
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
      c.close();
    },
  });
  const got = [];
  for await (const e of sseEvents(body)) got.push(e);
  assert.deepEqual(got, [
    { event: 'hello', data: { version: '1' } },
    { event: 'alerts', data: [{ id: 'a' }] },
    { event: 'alerts', data: [] },
  ]);
});

test('following a Kiosko: only the one of this config, its alerts live, asleep when it stops, back when it returns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-tray-test-'));
  const configPath = join(dir, 'config.json');
  const key = writeRunningKey(configPath);
  // What the fake Kiosko proves with: another key (another config's Kiosko) first, then this config's.
  let servedPath = '/somewhere/else.json';
  let alerts: ActiveAlert[] = [alert('a', 'warn')];
  const streams = new Set<ServerResponse>();
  const srv = createServer((req, res) => {
    if (req.url === '/api/version') return void res.end('{"version":"9"}');
    if (req.url === '/api/running/proof') return void answerProof(req, res, servedPath === configPath ? key : 'D'.repeat(43));
    if (servedPath === configPath && !String(req.headers.authorization ?? '').startsWith('Kiosko ')) return void res.writeHead(401).end('{}');
    if (req.url === '/api/alerts') return void res.end(JSON.stringify({ alerts }));
    if (req.url === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: hello\ndata: {}\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
  const views: TrayView[] = [];
  const told: string[] = [];
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok(), JSON.stringify({ views, told }));
  };
  const f = followKiosko({ configPath, locale: 'en', locate: () => url, retryMs: 30, onView: (v) => views.push(v), onAlert: (a) => told.push(a.id) });
  try {
    // Another config's Kiosko on the port: not it.
    await until(() => views.length > 0);
    assert.equal(views.at(-1)!.face.kind, 'off');
    assert.deepEqual(told, []);
    servedPath = configPath;
    await until(() => views.at(-1)!.face.kind === 'alert');
    assert.equal(views.at(-1)!.url, url);
    assert.deepEqual(told, ['a']);
    // A new alert, live.
    alerts = [alert('a', 'warn'), alert('b', 'critical')];
    for (const s of streams) s.write(`event: alerts\ndata: ${JSON.stringify(alerts)}\n\n`);
    await until(() => told.length === 2);
    assert.deepEqual(views.at(-1)!.face, { kind: 'alert', level: 'critical' });
    // Kiosko stops: asleep. It comes back with the same alerts: nothing told twice.
    servedPath = '/gone.json';
    for (const s of streams) s.destroy();
    await until(() => views.at(-1)!.face.kind === 'off');
    servedPath = configPath;
    await until(() => views.at(-1)!.face.kind === 'alert');
    assert.deepEqual(told, ['a', 'b']);
  } finally {
    f.stop();
    for (const s of streams) s.destroy();
    srv.close();
  }
});

test('the faces: three kinds, the alert in its level’s colour, pixmaps as ARGB at each size', async () => {
  assert.match(trayFaceSvg({ kind: 'alert', level: 'critical' }), /#ef4444/);
  assert.match(trayFaceSvg({ kind: 'off' }), /#8A8F99/);
  assert.doesNotMatch(trayFaceSvg({ kind: 'ok' }), /#ef4444|#f59e0b|#38bdf8/);
  const [px] = await trayPixmaps({ kind: 'ok' }, [32]);
  assert.equal(px!.argb.length, 32 * 32 * 4);
  // The corner is transparent; the middle of the head is Kioskito's dark glass, opaque.
  assert.equal(px!.argb[0], 0);
  const mid = (16 * 32 + 16) * 4;
  assert.equal(px!.argb[mid], 255, 'alpha first');
  assert.ok(px!.argb[mid + 1]! < 40 && px!.argb[mid + 3]! < 60, `dark glass: ${[...px!.argb.subarray(mid, mid + 4)]}`);
});

test('the autostart entry runs this Kiosko with its config, quoted for the desktop', () => {
  const e = autostartEntry({ node: '/opt/node 26/bin/node', cli: '/usr/lib/kiosko/cli.js', configPath: '/home/a "b"/kiosko.json' });
  assert.match(e, /^Exec="\/opt\/node 26\/bin\/node" "\/usr\/lib\/kiosko\/cli.js" "tray" "--config" "\/home\/a \\"b\\"\/kiosko.json"$/m);
  assert.match(e, /^X-GNOME-Autostart-enabled=true$/m);
  assert.match(autostartEntry({ node: 'node', cli: '/src/cli.ts' }), /"--conditions=source" "\/src\/cli.ts" "tray"$/m);
});
