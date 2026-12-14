import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import dbus from '@particle/dbus-next';
import type { ActiveAlert } from '@kiosko/core';
import { linuxTray } from './tray-linux.ts';

// A bus of its own (dbus-daemon), with a tray and a notification service played by the test: what a
// desktop would see, without one. Skipped where there is no dbus-daemon (Windows, macOS).
const daemon = process.platform === 'linux' && spawnSync('dbus-daemon', ['--version']).status === 0;

async function privateBus(): Promise<{ address: string; stop: () => void; proc: ChildProcess }> {
  const proc = spawn('dbus-daemon', ['--session', '--nofork', '--print-address'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const address = await new Promise<string>((ok, fail) => {
    proc.stdout!.once('data', (d: Buffer) => ok(d.toString().trim()));
    proc.once('error', fail);
  });
  return { address, proc, stop: () => proc.kill() };
}

const { Interface } = dbus.interface;

class Watcher extends Interface {
  items: string[] = [];
  RegisterStatusNotifierItem(service: string) {
    this.items.push(service);
  }
}
Watcher.configureMembers({ methods: { RegisterStatusNotifierItem: { inSignature: 's', outSignature: '' } } });

class Notifications extends Interface {
  sent: { icon: string; summary: string; body: string; actions: string[]; urgency: number }[] = [];
  Notify(_app: string, _replaces: number, icon: string, summary: string, body: string, actions: string[], hints: Record<string, dbus.Variant>, _timeout: number) {
    this.sent.push({ icon, summary, body, actions, urgency: hints.urgency?.value as number });
    return this.sent.length;
  }
  ActionInvoked(id: number, action: string) {
    return [id, action];
  }
  NotificationClosed(id: number, reason: number) {
    return [id, reason];
  }
}
Notifications.configureMembers({
  methods: { Notify: { inSignature: 'susssasa{sv}i', outSignature: 'u' } },
  signals: { ActionInvoked: { signature: 'us' }, NotificationClosed: { signature: 'uu' } },
});

const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), what);
};

test('on a desktop bus: in the tray, a click opens the editor, an alert is a notification whose buttons work', { skip: !daemon && 'no dbus-daemon here' }, async () => {
  const b = await privateBus();
  const desktop = dbus.sessionBus({ busAddress: b.address });
  const mine = dbus.sessionBus({ busAddress: b.address });
  const cacheDir = mkdtempSync(join(tmpdir(), 'kiosko-tray-'));
  try {
    const watcher = new Watcher('org.kde.StatusNotifierWatcher');
    const notes = new Notifications('org.freedesktop.Notifications');
    await desktop.requestName('org.kde.StatusNotifierWatcher', 0);
    desktop.export('/StatusNotifierWatcher', watcher);
    await desktop.requestName('org.freedesktop.Notifications', 0);
    desktop.export('/org/freedesktop/Notifications', notes);

    const opened: string[] = [];
    const acts: string[] = [];
    let quits = 0;
    const texts = { open: 'Open', snooze: 'Snooze', seen: 'Seen', quit: 'Remove', none: 'No alerts', off: 'Not running', offHow: 'kiosko start' };
    const tray = await linuxTray({ bus: mine, cacheDir, open: (u) => opened.push(u), act: (u, a, w) => acts.push(`${w} ${a.id} ${u}`), texts, quit: () => quits++ });
    await until(() => watcher.items.length === 1, 'registered with the tray');
    const name = watcher.items[0]!;
    assert.match(name, /^org\.kde\.StatusNotifierItem-\d+-1$/);

    await tray.show({ face: { kind: 'alert', level: 'critical' }, title: 'Kiosko', text: '1 alert', url: 'http://127.0.0.1:7421/', alerts: [{ id: 'nws:flood', level: 'critical', title: 'Flood warning' }] });
    const item = await desktop.getProxyObject(name, '/StatusNotifierItem');
    const props = item.getInterface('org.freedesktop.DBus.Properties');
    const get = async (p: string) => ((await props.Get!('org.kde.StatusNotifierItem', p)) as dbus.Variant).value;
    assert.equal(await get('Status'), 'NeedsAttention');
    const tip = (await get('ToolTip')) as [string, unknown[], string, string];
    assert.deepEqual([tip[2], tip[3]], ['Kiosko', '1 alert']);
    const pixmaps = (await get('IconPixmap')) as [number, number, Buffer][];
    assert.ok(pixmaps.some(([w, h, px]) => w === 22 && h === 22 && px.length === 22 * 22 * 4));

    // A double click (GNOME), a click elsewhere: the editor, where Kiosko is.
    await item.getInterface('org.kde.StatusNotifierItem').Activate!(10, 10);
    await until(() => opened.length === 1, 'opened');
    assert.deepEqual(opened, ['http://127.0.0.1:7421/']);

    // A click (GNOME), a right click (KDE): the menu, as the tray reads it.
    assert.equal(await get('Menu'), '/MenuBar');
    const menu = (await desktop.getProxyObject(name, '/MenuBar')).getInterface('com.canonical.dbusmenu');
    const labels = async () => {
      const [, [, , children]] = (await menu.GetLayout!(0, -1, [])) as [number, [number, unknown, dbus.Variant[]]];
      return children.map((c) => {
        const [id, p] = c.value as [number, Record<string, dbus.Variant>];
        return { id, label: p.label?.value as string | undefined, enabled: p.enabled?.value as boolean | undefined, separator: p.type?.value === 'separator' };
      });
    };
    const items = await labels();
    assert.deepEqual(items.map((i) => (i.separator ? '—' : i.label)), ['Open', '—', '⛔ Flood warning', '—', 'Remove']);
    await menu.Event!(items.find((i) => i.label === 'Open')!.id, 'clicked', new dbus.Variant('s', ''), 0);
    await menu.Event!(items.find((i) => i.label === '⛔ Flood warning')!.id, 'clicked', new dbus.Variant('s', ''), 0);
    await until(() => opened.length === 3, 'opened from the menu');
    await menu.Event!(items.find((i) => i.label === 'Remove')!.id, 'clicked', new dbus.Variant('s', ''), 0);
    await until(() => quits === 1, 'removed');
    opened.length = 1;

    const a: ActiveAlert = { id: 'nws:flood', level: 'critical', title: 'Flood warning', text: 'Leave the river bank', source: 'NWS', origin: 'source', since: 1, expiresAt: null, dismissible: false };
    await tray.notify(a, 'http://127.0.0.1:7421/');
    await until(() => notes.sent.length === 1, 'notified');
    const sent = notes.sent[0]!;
    assert.equal(sent.summary, 'Flood warning');
    assert.equal(sent.body, 'Leave the river bank\nNWS');
    assert.equal(sent.urgency, 2);
    assert.deepEqual(sent.actions, ['default', 'Open', 'snooze', 'Snooze'], 'no Seen for an alert that cannot be dismissed');
    assert.match(sent.icon, /kioskito-alert-critical\.png$/);

    notes.ActionInvoked(1, 'snooze');
    await until(() => acts.length === 1, 'snoozed');
    assert.deepEqual(acts, ['snooze nws:flood http://127.0.0.1:7421/']);
    notes.ActionInvoked(1, 'default');
    await until(() => opened.length === 2, 'opened from the notification');

    // No Kiosko: the menu says so, and a double click says it too rather than doing nothing.
    await tray.show({ face: { kind: 'off' }, title: 'Not running', text: 'kiosko start', url: null, alerts: [] });
    assert.deepEqual((await labels()).map((i) => (i.separator ? '—' : `${i.label}${i.enabled === false ? ' (off)' : ''}`)), ['Not running (off)', 'kiosko start (off)', '—', 'Remove']);
    await item.getInterface('org.kde.StatusNotifierItem').Activate!(10, 10);
    await until(() => notes.sent.length === 2, 'told why nothing opens');
    assert.equal(notes.sent[1]!.summary, 'Not running');
    assert.equal(opened.length, 2);
    tray.close();
  } finally {
    desktop.disconnect();
    b.stop();
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
