/**
 * The tray on Linux desktops, over the session's D-Bus, without a native
 * library: a StatusNotifierItem (the icon in the top bar: KDE, Xfce,
 * Cinnamon, and GNOME with the AppIndicator extension Ubuntu ships) and
 * freedesktop notifications (every desktop). A click on the icon opens the
 * editor; a notification opens it too, or snoozes the alert, or marks it seen.
 *
 * Where no tray takes the icon (GNOME without the extension), the
 * notifications still come, and the icon shows up if a tray appears later.
 */
import dbus from '@particle/dbus-next';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActiveAlert } from '@kiosko/core';
import { trayPixmaps, trayPng, type Pixmap, type TrayFace } from './tray-icon.ts';
import type { TrayView } from './tray-core.ts';
import { TrayMenu, type MenuEntry } from './tray-menu.ts';

const { Interface, ACCESS_READ } = dbus.interface;
const ITEM_PATH = '/StatusNotifierItem';
const MENU_PATH = '/MenuBar';
const WATCHER = 'org.kde.StatusNotifierWatcher';
const NOTIFY = 'org.freedesktop.Notifications';

type PixmapArg = [number, number, Buffer][];
const asArg = (p: Pixmap[]): PixmapArg => p.map((x) => [x.width, x.height, x.argb]);

/** org.kde.StatusNotifierItem: what a tray reads, and the clicks it sends. */
class Item extends Interface {
  pixmaps: PixmapArg = [];
  status = 'Active';
  tip: [string, PixmapArg, string, string] = ['', [], 'Kiosko', ''];
  onActivate: () => void = () => {};
  get Category() {
    return 'ApplicationStatus';
  }
  get Id() {
    return 'kiosko';
  }
  get Title() {
    return 'Kiosko';
  }
  get Status() {
    return this.status;
  }
  get IconName() {
    return '';
  }
  get IconPixmap() {
    return this.pixmaps;
  }
  get AttentionIconName() {
    return '';
  }
  get AttentionIconPixmap() {
    return this.pixmaps;
  }
  get ToolTip() {
    return this.tip;
  }
  get ItemIsMenu() {
    return false;
  }
  get Menu() {
    return MENU_PATH;
  }
  Activate(_x: number, _y: number) {
    this.onActivate();
  }
  SecondaryActivate(_x: number, _y: number) {
    this.onActivate();
  }
  ContextMenu(_x: number, _y: number) {
    this.onActivate();
  }
  Scroll(_delta: number, _orientation: string) {}
  NewIcon() {}
  NewAttentionIcon() {}
  NewToolTip() {}
  NewTitle() {}
  NewStatus(status: string) {
    return status;
  }
}
const pixmapProp: dbus.interface.PropertyOptions = { signature: 'a(iiay)', access: ACCESS_READ };
Item.configureMembers({
  properties: {
    Category: { signature: 's', access: ACCESS_READ },
    Id: { signature: 's', access: ACCESS_READ },
    Title: { signature: 's', access: ACCESS_READ },
    Status: { signature: 's', access: ACCESS_READ },
    IconName: { signature: 's', access: ACCESS_READ },
    IconPixmap: pixmapProp,
    AttentionIconName: { signature: 's', access: ACCESS_READ },
    AttentionIconPixmap: pixmapProp,
    ToolTip: { signature: '(sa(iiay)ss)', access: ACCESS_READ },
    ItemIsMenu: { signature: 'b', access: ACCESS_READ },
    Menu: { signature: 'o', access: ACCESS_READ },
  },
  methods: {
    Activate: { inSignature: 'ii', outSignature: '' },
    SecondaryActivate: { inSignature: 'ii', outSignature: '' },
    ContextMenu: { inSignature: 'ii', outSignature: '' },
    Scroll: { inSignature: 'is', outSignature: '' },
  },
  signals: {
    NewIcon: { signature: '' },
    NewAttentionIcon: { signature: '' },
    NewToolTip: { signature: '' },
    NewTitle: { signature: '' },
    NewStatus: { signature: 's' },
  },
});

export interface LinuxTrayOptions {
  /** Open a page (the editor) in the browser. */
  open: (url: string) => void;
  /** Ask the running Kiosko to snooze or mark an alert seen. */
  act: (url: string, alert: ActiveAlert, action: 'snooze' | 'ack') => void;
  texts: { open: string; snooze: string; seen: string; quit: string; none: string; off: string; offHow: string };
  /** «Remove from the top bar»: the tray ends. */
  quit: () => void;
  /** Where the notifications' pictures are written. */
  cacheDir: string;
  log?: (line: string) => void;
  /** Another bus (tests). Default: the session's. */
  bus?: dbus.MessageBus;
}

/** Puts Kioskito in the tray. Resolves once it is on the bus; `show` and `notify` then work whether or not a tray took the icon. */
export async function linuxTray(o: LinuxTrayOptions) {
  const bus = o.bus ?? dbus.sessionBus();
  const item = new Item(`org.kde.StatusNotifierItem`);
  let url: string | null = null;
  const menu = new TrayMenu();
  // A double click on GNOME, a click elsewhere: the editor, or why there is none.
  item.onActivate = () => {
    if (url) o.open(url);
    else void notifyOff();
  };
  const name = `org.kde.StatusNotifierItem-${process.pid}-1`;
  await bus.requestName(name, 0);
  bus.export(ITEM_PATH, item);
  bus.export(MENU_PATH, menu);

  const register = async () => {
    try {
      const watcher = (await bus.getProxyObject(WATCHER, '/StatusNotifierWatcher')).getInterface(WATCHER);
      await watcher.RegisterStatusNotifierItem!(name);
      o.log?.('tray: Kioskito is in the tray');
    } catch {
      o.log?.('tray: no tray on this desktop (on GNOME, the AppIndicator extension adds one); notifications still come');
    }
  };
  // A tray that starts (or restarts, as gnome-shell does) after us: register again.
  const dbusIface = (await bus.getProxyObject('org.freedesktop.DBus', '/org/freedesktop/DBus')).getInterface('org.freedesktop.DBus');
  dbusIface.on('NameOwnerChanged', (n: string, _old: string, now: string) => {
    if (n === WATCHER && now) void register();
  });
  await register();

  // Notifications: their actions come back as signals, by the id the server gave.
  const pending = new Map<number, { url: string; alert: ActiveAlert }>();
  let notifier: dbus.ClientInterface | null = null;
  try {
    notifier = (await bus.getProxyObject(NOTIFY, '/org/freedesktop/Notifications')).getInterface(NOTIFY);
    notifier.on('ActionInvoked', (id: number, action: string) => {
      const p = pending.get(id);
      if (!p) return;
      if (action === 'snooze' || action === 'ack') o.act(p.url, p.alert, action);
      else o.open(p.url);
    });
    notifier.on('NotificationClosed', (id: number) => pending.delete(id));
  } catch {
    o.log?.('tray: no notification service on this desktop');
  }
  mkdirSync(o.cacheDir, { recursive: true });
  const pictures = new Map<string, string>();
  const picture = async (face: TrayFace) => {
    const key = JSON.stringify(face);
    let p = pictures.get(key);
    if (!p) {
      p = join(o.cacheDir, `kioskito-${face.kind}${face.kind === 'alert' ? `-${face.level}` : ''}.png`);
      writeFileSync(p, await trayPng(face));
      pictures.set(key, p);
    }
    return p;
  };

  const notifyOff = async () => {
    try {
      await notifier?.Notify!('Kiosko', 0, await picture({ kind: 'off' }), o.texts.off, o.texts.offHow, [], {}, 5000);
    } catch {
      /* no notifications: the menu says it too */
    }
  };
  const mark: Record<string, string> = { critical: '⛔', warn: '⚠', info: 'ℹ' };
  const entriesFor = (v: TrayView): MenuEntry[] => {
    const quit: MenuEntry[] = [{ separator: true }, { label: o.texts.quit, run: o.quit }];
    if (!v.url) return [{ label: o.texts.off, enabled: false }, { label: o.texts.offHow, enabled: false }, ...quit];
    const at = v.url;
    const alerts: MenuEntry[] = v.alerts.length ? v.alerts.slice(0, 8).map((a) => ({ label: `${mark[a.level]} ${a.title}`, run: () => o.open(at) })) : [{ label: o.texts.none, enabled: false }];
    return [{ label: o.texts.open, run: () => o.open(at) }, { separator: true }, ...alerts, ...quit];
  };

  return {
    /** Show a view: face, tooltip, menu, and where a click goes. */
    async show(v: TrayView) {
      url = v.url;
      menu.set(entriesFor(v));
      const px = asArg(await trayPixmaps(v.face));
      item.pixmaps = px;
      item.tip = ['', px, v.title, v.text];
      const status = v.face.kind === 'alert' && v.face.level !== 'info' ? 'NeedsAttention' : 'Active';
      item.NewIcon();
      item.NewToolTip();
      if (status !== item.status) {
        item.status = status;
        item.NewStatus(status);
      }
    },
    /** Tell an alert: a notification that opens the editor, with Snooze and (if it can be) Seen. */
    async notify(alert: ActiveAlert, at: string) {
      if (!notifier) return;
      const actions = ['default', o.texts.open, 'snooze', o.texts.snooze, ...(alert.dismissible ? ['ack', o.texts.seen] : [])];
      const urgency = alert.level === 'critical' ? 2 : alert.level === 'warn' ? 1 : 0;
      const body = [alert.text, alert.detail, alert.source].filter(Boolean).join('\n');
      try {
        const id = (await notifier.Notify!('Kiosko', 0, await picture({ kind: 'alert', level: alert.level }), alert.title, body, actions, { urgency: new dbus.Variant('y', urgency) }, -1)) as number;
        pending.set(id, { url: at, alert });
      } catch (err) {
        o.log?.(`tray: a notification failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    close() {
      bus.disconnect();
    },
  };
}
