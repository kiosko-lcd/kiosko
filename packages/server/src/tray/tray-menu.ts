/**
 * The tray icon's menu, as com.canonical.dbusmenu: what a click shows on
 * GNOME (the AppIndicator extension opens the menu on a click and activates
 * only on a double click), KDE's right click, Xfce, Cinnamon.
 *
 * A flat list, rebuilt whole on each change: the layout's revision tells the
 * tray to ask for it again.
 */
import dbus from '@particle/dbus-next';

const { Interface, ACCESS_READ } = dbus.interface;

export interface MenuEntry {
  label?: string;
  enabled?: boolean;
  separator?: boolean;
  /** Run when it is clicked. */
  run?: () => void;
}

type Props = Record<string, dbus.Variant>;
type Layout = [number, Props, dbus.Variant[]];

const props = (e: MenuEntry): Props =>
  e.separator ? { type: new dbus.Variant('s', 'separator') } : { label: new dbus.Variant('s', (e.label ?? '').replace(/_/g, '__')), enabled: new dbus.Variant('b', e.enabled !== false), visible: new dbus.Variant('b', true) };

/** com.canonical.dbusmenu, for a flat list of entries (ids 1…n under the root, 0). */
export class TrayMenu extends Interface {
  private entries: MenuEntry[] = [];
  private revision = 1;

  constructor() {
    super('com.canonical.dbusmenu');
  }

  /** Replace the entries; the tray hears the menu changed. */
  set(entries: MenuEntry[]): void {
    this.entries = entries;
    this.revision++;
    this.LayoutUpdated(this.revision, 0);
  }

  get Version() {
    return 3;
  }
  get TextDirection() {
    return 'ltr';
  }
  get Status() {
    return 'normal';
  }
  get IconThemePath() {
    return [] as string[];
  }

  private layout(): Layout {
    const children = this.entries.map((e, i) => new dbus.Variant('(ia{sv}av)', [i + 1, props(e), []]));
    return [0, { 'children-display': new dbus.Variant('s', 'submenu') }, children];
  }

  GetLayout(parentId: number, _depth: number, _names: string[]): [number, Layout] {
    if (parentId !== 0) {
      const e = this.entries[parentId - 1];
      return [this.revision, [parentId, e ? props(e) : {}, []]];
    }
    return [this.revision, this.layout()];
  }
  GetGroupProperties(ids: number[], _names: string[]): [number, Props][] {
    const all = ids.length ? ids : this.entries.map((_, i) => i + 1);
    return all.filter((id) => this.entries[id - 1]).map((id) => [id, props(this.entries[id - 1]!)]);
  }
  GetProperty(id: number, name: string): dbus.Variant {
    const e = this.entries[id - 1];
    return (e && props(e)[name]) || new dbus.Variant('s', '');
  }
  Event(id: number, eventId: string, _data: dbus.Variant, _timestamp: number): void {
    if (eventId === 'clicked') this.entries[id - 1]?.run?.();
  }
  EventGroup(events: [number, string, dbus.Variant, number][]): number[] {
    const errors: number[] = [];
    for (const [id, eventId, data, ts] of events) {
      if (!this.entries[id - 1] && id !== 0) errors.push(id);
      else this.Event(id, eventId, data, ts);
    }
    return errors;
  }
  AboutToShow(_id: number): boolean {
    return false;
  }
  AboutToShowGroup(_ids: number[]): [number[], number[]] {
    return [[], []];
  }
  LayoutUpdated(revision: number, parent: number) {
    return [revision, parent];
  }
  ItemsPropertiesUpdated(updated: [number, Props][], removed: [number, string[]][]) {
    return [updated, removed];
  }
}

const read = (signature: string): dbus.interface.PropertyOptions => ({ signature, access: ACCESS_READ });
TrayMenu.configureMembers({
  properties: { Version: read('u'), TextDirection: read('s'), Status: read('s'), IconThemePath: read('as') },
  methods: {
    GetLayout: { inSignature: 'iias', outSignature: 'u(ia{sv}av)' },
    GetGroupProperties: { inSignature: 'aias', outSignature: 'a(ia{sv})' },
    GetProperty: { inSignature: 'is', outSignature: 'v' },
    Event: { inSignature: 'isvu', outSignature: '' },
    EventGroup: { inSignature: 'a(isvu)', outSignature: 'ai' },
    AboutToShow: { inSignature: 'i', outSignature: 'b' },
    AboutToShowGroup: { inSignature: 'ai', outSignature: 'aiai' },
  },
  signals: { LayoutUpdated: { signature: 'ui' }, ItemsPropertiesUpdated: { signature: 'a(ia{sv})a(ias)' } },
});
