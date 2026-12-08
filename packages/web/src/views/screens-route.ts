/**
 * The Screens view's address and tabs (views/Screens.tsx), pure so they are tested without a page
 * (demo/screens-route.test.ts):
 * - `#/screens`: the list of screens (beside it, on a wide window, the one the editor has);
 * - `#/screens/<id>/<tab>`: a screen, on one of its tabs;
 * - `#/screens/network`: the network-screens server.
 * There is one tab for the whole view, not one per screen: going to another screen keeps it, so the
 * same settings can be compared from one screen to the next.
 */
import { TOUCH_DEFAULTS, type DeviceConfig, type Screen, type ScreenTouch } from '@kiosko/core/model';

export const SCREEN_TABS = ['connection', 'picture', 'alerts', 'touch', 'interludes', 'advanced'] as const;
export type ScreenTab = (typeof SCREEN_TABS)[number];
/** Where a new screen opens, and where a tab the address doesn't know goes. */
export const FIRST_TAB: ScreenTab = 'connection';
/**
 * The network-screens entry. A screen whose id were this too is still reached: its address always
 * carries a tab (`#/screens/network/connection`).
 */
export const NETWORK = 'network';
export const LIST_HASH = '#/screens';
export const NETWORK_HASH = `#/screens/${NETWORK}`;

export type ScreensRoute = { kind: 'list' } | { kind: 'network' } | { kind: 'screen'; id: string; tab: ScreenTab | null };

export function isScreenTab(x: string | undefined): x is ScreenTab {
  return (SCREEN_TABS as readonly string[]).includes(x ?? '');
}

/** Where `route` (the address after `#/`, as the store's `route` has it) is in the Screens view. */
export function parseScreensRoute(route: string): ScreensRoute {
  const parts = (route.split('?')[0] ?? '').split('/').filter(Boolean);
  if (parts[0] !== 'screens' || !parts[1]) return { kind: 'list' };
  let id: string;
  try {
    id = decodeURIComponent(parts[1]);
  } catch {
    // A broken %-escape: not a screen anyone has.
    return { kind: 'list' };
  }
  if (id === NETWORK && parts.length === 2) return { kind: 'network' };
  return { kind: 'screen', id, tab: isScreenTab(parts[2]) ? parts[2] : null };
}

/** The address of a screen on a tab. */
export function screenHash(id: string, tab: ScreenTab): string {
  return `#/screens/${encodeURIComponent(id)}/${tab}`;
}

/**
 * The groups of settings each tab holds for a kind of screen. Every kind has the six tabs (alerts,
 * touch, interludes and how frames are made apply to all of them: a screen without touch is still
 * tapped from the editor's live picture); its driver adds parts of its own: a remote screen's
 * backlight goes with the picture, a browser's sound with the alerts it plays.
 */
export type TabPart = 'link' | 'size' | 'look' | 'reading' | 'backlight' | 'care' | 'alerts' | 'sound' | 'touch' | 'interludes' | 'frames' | 'live';
export function tabParts(driver: DeviceConfig['driver']): Record<ScreenTab, readonly TabPart[]> {
  return {
    connection: ['link', 'size'],
    picture: driver === 'remote' ? ['look', 'reading', 'backlight', 'care'] : ['look', 'reading', 'care'],
    alerts: driver === 'browser' ? ['alerts', 'sound'] : ['alerts'],
    touch: ['touch'],
    interludes: ['interludes'],
    advanced: ['frames', 'live'],
  };
}

/** The tabs a kind of screen has, in order. */
export function tabsFor(driver: DeviceConfig['driver']): ScreenTab[] {
  const parts = tabParts(driver);
  return SCREEN_TABS.filter((t) => parts[t].length > 0);
}

/** The tab to show: the one asked for when this screen has it, else the first. */
export function pickTab(want: ScreenTab | null | undefined, available: readonly ScreenTab[]): ScreenTab {
  return want && available.includes(want) ? want : (available[0] ?? FIRST_TAB);
}

/**
 * What changing a screen's connection to `to` (a driver, or a plugin's `plugin/device`) would lose,
 * so it is asked first: `pairing` (a remote or browser screen forgets the device, its key and its
 * own settings: getting it back means pairing again), `presence` (a frame file's folder and how it
 * knows its panel is plugged in), `options` (what was set for a plugin's device: `pluginOptionsSet`).
 * `same`: the connection it already has (nothing to do). `null`: nothing that can't be typed again
 * in a moment.
 *
 * `defaults`: the defaults of the plugin device's options (`optionDefaults`), for a screen that is one.
 */
export type DriverChange = 'same' | 'pairing' | 'presence' | 'options' | null;
export function driverChange(from: DeviceConfig, to: string, defaults: Record<string, unknown> = {}): DriverChange {
  if (from.driver === to) return 'same';
  if (from.driver === 'remote' || from.driver === 'browser') return 'pairing';
  if (from.driver === 'file' && from.presence) return 'presence';
  if (pluginOptionsSet(from, defaults).length) return 'options';
  return null;
}

/** The defaults an options schema gives its fields (`{ properties: { port: { default: 7 } } }`): what a new device of that kind starts with. */
export function optionDefaults(schema: unknown): Record<string, unknown> {
  const props = (schema as { properties?: Record<string, { default?: unknown } | null> } | null)?.properties ?? {};
  return Object.fromEntries(Object.entries(props).flatMap(([k, v]) => (v?.default === undefined ? [] : [[k, v.default]])));
}

/**
 * The options of a plugin's device that were set (to something, and not to their default): what the
 * screen forgets when it becomes another kind. A plugin's options can be anything (a folder, a port,
 * a key it paired with, a calibration), so the editor can't tell which are typed again in a moment:
 * any of them is asked about. `defaults`: its schema's (`optionDefaults`); without them (its plugin
 * is not installed), every option is the person's.
 */
export function pluginOptionsSet(dev: DeviceConfig, defaults: Record<string, unknown>): string[] {
  if (!dev.driver.includes('/')) return [];
  return Object.entries(dev as Record<string, unknown>)
    .filter(([k, v]) => k !== 'driver' && !blank(v) && !sameValue(v, defaults[k]))
    .map(([k]) => k);
}

function blank(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) ? v.length === 0 : typeof v === 'object' && Object.keys(v).length === 0);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A screen's state as the server tells it (the parts of `Status['screens'][number]` used here). */
export interface ScreenState {
  paused?: boolean;
  device: { ok: boolean; detected?: { width: number; height: number } | null; remote?: { online: boolean; firmwareOffer?: string | null } | null; browser?: { online: boolean; server: boolean } | null };
}

/**
 * Why the Connection tab asks to be looked at (its badge), if it does: the panel isn't answering,
 * the remote or browser screen isn't paired, there is firmware for it, or the panel reports another
 * size (`wanted`: what it reports, turned as the screen is). A screen turned off, or paused because
 * its panel is unplugged on purpose, asks for nothing.
 */
export type Attention = 'notPaired' | 'device' | 'firmware' | 'size' | 'networkOff';
export function connectionAttention(s: Pick<Screen, 'enabled' | 'width' | 'height' | 'device'>, st: ScreenState | undefined, wanted: { width: number; height: number } | null): Attention[] {
  const out: Attention[] = [];
  const dev = s.device;
  const paired = (dev.driver === 'remote' || dev.driver === 'browser') && !!dev.key;
  if ((dev.driver === 'remote' || dev.driver === 'browser') && !paired) out.push('notPaired');
  else if (s.enabled && st && !st.paused && !st.device.ok) out.push('device');
  if (dev.driver === 'remote' && paired && st?.device.remote?.online && st.device.remote.firmwareOffer) out.push('firmware');
  if (dev.driver === 'browser' && paired && st?.device.browser && !st.device.browser.server) out.push('networkOff');
  if (wanted && (wanted.width !== s.width || wanted.height !== s.height)) out.push('size');
  return out;
}

/**
 * A screen's `touch` with `change` made: only what differs from the defaults is kept (as the config
 * file has it, where fields set by hand, `holdMs` and the rest, stay), and nothing when all of it is
 * as by default.
 */
export function touchWith(touch: ScreenTouch | undefined, change: Partial<ScreenTouch>): ScreenTouch | undefined {
  const next: Record<string, unknown> = { ...touch, ...change };
  for (const [k, v] of Object.entries(next)) if (v === undefined || v === TOUCH_DEFAULTS[k as keyof ScreenTouch]) delete next[k];
  return Object.keys(next).length ? (next as ScreenTouch) : undefined;
}

/**
 * The widgets on a screen's pages whose tap acts (`tapActs`), by type, once each, in the order the
 * pages have them: what `touch.mode` "all" lets taps reach. `acts`: whether a type's does, from the
 * catalogue.
 */
export function actingWidgets(s: Pick<Screen, 'pages'>, acts: (type: string) => boolean): string[] {
  const out: string[] = [];
  for (const p of s.pages) for (const tile of p.tiles) for (const w of tile.widgets) if (!w.disabled && !out.includes(w.type) && acts(w.type)) out.push(w.type);
  return out;
}
