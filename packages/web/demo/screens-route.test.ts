import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceConfig, Screen } from '@kiosko/core/model';
import { FIRST_TAB, LIST_HASH, NETWORK_HASH, SCREEN_TABS, actingWidgets, connectionAttention, driverChange, optionDefaults, parseScreensRoute, pickTab, pluginOptionsSet, screenHash, tabParts, tabsFor, touchWith, type ScreenState } from '../src/views/screens-route.ts';

/** The route as the store has it: the address after `#/`. */
const at = (hash: string) => parseScreensRoute(hash.replace(/^#\/?/, ''));

test('route: the list, a screen on a tab, the network screens', () => {
  assert.deepEqual(at('#/screens'), { kind: 'list' });
  assert.deepEqual(at('#/screens/'), { kind: 'list' });
  assert.deepEqual(at('#/screens/screen-ab12c/picture'), { kind: 'screen', id: 'screen-ab12c', tab: 'picture' });
  assert.deepEqual(at('#/screens/network'), { kind: 'network' });
  // A screen without a tab, or with one the view doesn't have: the view picks the tab.
  assert.deepEqual(at('#/screens/screen-ab12c'), { kind: 'screen', id: 'screen-ab12c', tab: null });
  assert.deepEqual(at('#/screens/screen-ab12c/conexion'), { kind: 'screen', id: 'screen-ab12c', tab: null });
  // Other views, and a query after the path, are not the Screens view's business.
  assert.deepEqual(at('#/plugins/store/weather'), { kind: 'list' });
  assert.deepEqual(at('#/screens/screen-ab12c/alerts?x=1'), { kind: 'screen', id: 'screen-ab12c', tab: 'alerts' });
});

test('route: what screenHash writes reads back, for every tab and any id', () => {
  for (const id of ['screen-ab12c', 'Mi panel', 'a/b?c#d', 'ñandú 屏幕', NETWORK_HASH.split('/').pop()!]) {
    for (const tab of SCREEN_TABS) assert.deepEqual(at(screenHash(id, tab)), { kind: 'screen', id, tab });
  }
  assert.equal(screenHash('screen-ab12c', 'advanced'), '#/screens/screen-ab12c/advanced');
  assert.deepEqual(at(LIST_HASH), { kind: 'list' });
  assert.deepEqual(at(NETWORK_HASH), { kind: 'network' });
});

test('route: a screen called "network" is still reached, and a broken escape is the list', () => {
  assert.deepEqual(at(screenHash('network', 'connection')), { kind: 'screen', id: 'network', tab: 'connection' });
  assert.deepEqual(at('#/screens/%E0%A4%A/picture'), { kind: 'list' });
});

const DRIVERS: DeviceConfig[] = [
  { driver: 'virtual' },
  { driver: 'usb' },
  { driver: 'trcc', url: 'http://127.0.0.1:8099' },
  { driver: 'file', dir: '/tmp/frames' },
  { driver: 'remote', uid: 'e4f5', id: 'kiosko-e4f5' },
  { driver: 'browser', uid: 'b1c2', id: 'tablet' },
  { driver: 'acme/epaper' },
];

test('tabs: every kind of screen has the six, in order (touch too: a screen without it is tapped from the editor)', () => {
  for (const d of DRIVERS) assert.deepEqual(tabsFor(d.driver), [...SCREEN_TABS], d.driver);
  assert.deepEqual([...SCREEN_TABS], ['connection', 'picture', 'alerts', 'touch', 'interludes', 'advanced']);
  assert.deepEqual(at('#/screens/screen-ab12c/touch'), { kind: 'screen', id: 'screen-ab12c', tab: 'touch' });
});

test('touch: only what differs from the defaults is kept, and what the config file set by hand stays', () => {
  assert.deepEqual(touchWith(undefined, { mode: 'all' }), { mode: 'all' });
  assert.equal(touchWith({ mode: 'all' }, { mode: 'navigate' }), undefined, 'back to the defaults: no touch at all');
  assert.deepEqual(touchWith({ mode: 'all', holdMs: 5000 }, { settleMs: 0 }), { mode: 'all', holdMs: 5000, settleMs: 0 });
  assert.deepEqual(touchWith({ settleMs: 0, feedback: false }, { settleMs: 700 }), { feedback: false });
  assert.equal(touchWith(undefined, { settleMs: 700, mode: 'navigate' }), undefined);
});

test('touch: the widgets of a screen whose tap acts, once each, in page order; not the ones turned off', () => {
  const w = (type: string, disabled = false) => ({ id: type, type, options: {}, ...(disabled ? { disabled } : {}) });
  const tile = (widgets: ReturnType<typeof w>[]) => ({ id: 't', x: 0, y: 0, w: 1, h: 1, widgets });
  const s = { pages: [{ tiles: [tile([w('clock/time'), w('timer/stopwatch')]), tile([w('timer/countdown', true)])] }, { tiles: [tile([w('timer/score'), w('timer/stopwatch')])] }] } as unknown as Pick<Screen, 'pages'>;
  assert.deepEqual(actingWidgets(s, (type) => type.startsWith('timer/')), ['timer/stopwatch', 'timer/score']);
  assert.deepEqual(actingWidgets(s, () => false), []);
});

test('tabs: the driver adds its own parts (backlight with the picture, sound with the alerts)', () => {
  for (const d of DRIVERS) {
    const p = tabParts(d.driver);
    assert.deepEqual(p.connection, ['link', 'size']);
    assert.equal(p.picture.includes('backlight'), d.driver === 'remote', d.driver);
    assert.equal(p.alerts.includes('sound'), d.driver === 'browser', d.driver);
    assert.deepEqual(p.touch, ['touch']);
    assert.deepEqual(p.advanced, ['frames', 'live']);
  }
  assert.deepEqual(tabParts('remote').picture, ['look', 'reading', 'backlight', 'care']);
});

test('tabs: the one asked for when the screen has it, else the first', () => {
  const all = tabsFor('usb');
  assert.equal(pickTab('alerts', all), 'alerts');
  assert.equal(pickTab(null, all), FIRST_TAB);
  assert.equal(pickTab(undefined, all), 'connection');
  // A screen without that tab (a kind that had fewer): back to the first it has.
  assert.equal(pickTab('interludes', ['connection', 'picture']), 'connection');
  assert.equal(pickTab('picture', []), FIRST_TAB);
});

test('changing the connection: asked first only when it loses a pairing or a presence', () => {
  const remote: DeviceConfig = { driver: 'remote', uid: 'e4f5', id: 'kiosko-e4f5', key: 'k', host: 'kiosko-e4f5.local', brightness: 60 };
  const browser: DeviceConfig = { driver: 'browser', uid: 'b1c2', id: 'tablet', key: 'k' };
  const file: DeviceConfig = { driver: 'file', dir: '/tmp/frames', presence: { usb: { vendorId: '0416', productId: '5408' } } };
  for (const to of ['virtual', 'usb', 'trcc', 'file', 'acme/epaper']) {
    assert.equal(driverChange(remote, to), 'pairing', `remote → ${to}`);
    assert.equal(driverChange(browser, to), 'pairing', `browser → ${to}`);
  }
  // Not paired yet: it still forgets which device it is.
  assert.equal(driverChange({ driver: 'remote', uid: 'e4f5', id: 'kiosko-e4f5' }, 'usb'), 'pairing');
  assert.equal(driverChange(file, 'usb'), 'presence');
  assert.equal(driverChange(file, 'acme/epaper'), 'presence');
  // Nothing that can't be typed again: no question.
  assert.equal(driverChange({ driver: 'file', dir: '/tmp/frames' }, 'usb'), null);
  assert.equal(driverChange({ driver: 'usb', serial: 'A1' }, 'trcc'), null);
  assert.equal(driverChange({ driver: 'virtual' }, 'remote'), null);
  // The one it has (clicking it again used to reset its fields): nothing to do.
  assert.equal(driverChange({ driver: 'usb', serial: 'A1' }, 'usb'), 'same');
  assert.equal(driverChange(file, 'file'), 'same');
  assert.equal(driverChange(remote, 'remote'), 'same');
  assert.equal(driverChange({ driver: 'acme/epaper', host: 'pi.local' }, 'acme/epaper'), 'same');
});

/** A plugin's device options, as its schema sends them to the editor. */
const EPAPER = { type: 'object', properties: { host: { type: 'string', default: '' }, port: { type: 'integer', default: 7 }, gray: { type: 'boolean', default: true }, key: { type: 'string' } } };

test('plugin device: its options\' defaults', () => {
  assert.deepEqual(optionDefaults(EPAPER), { host: '', port: 7, gray: true });
  // No schema, no properties, a property that is not an object: nothing.
  assert.deepEqual(optionDefaults(null), {});
  assert.deepEqual(optionDefaults(undefined), {});
  assert.deepEqual(optionDefaults({ type: 'object' }), {});
  assert.deepEqual(optionDefaults({ properties: { a: null, b: { default: [1] } } }), { b: [1] });
});

test('plugin device: what was set is what another kind would lose', () => {
  const defaults = optionDefaults(EPAPER);
  // As it came (its defaults), or emptied: nothing set.
  assert.deepEqual(pluginOptionsSet({ driver: 'acme/epaper', host: '', port: 7, gray: true }, defaults), []);
  assert.deepEqual(pluginOptionsSet({ driver: 'acme/epaper', key: '', list: [], extra: {}, gone: undefined, none: null }, defaults), []);
  // Typed, changed, or not in the schema at all.
  assert.deepEqual(pluginOptionsSet({ driver: 'acme/epaper', host: 'pi.local', port: 7, gray: false, key: 'k'.repeat(64) }, defaults), ['host', 'gray', 'key']);
  assert.deepEqual(pluginOptionsSet({ driver: 'acme/epaper', zones: [{ x: 1 }] }, { zones: [{ x: 1 }] }), []);
  assert.deepEqual(pluginOptionsSet({ driver: 'acme/epaper', zones: [{ x: 2 }] }, { zones: [{ x: 1 }] }), ['zones']);
  // Its plugin not installed: no defaults to compare with, all of it is the person's.
  assert.deepEqual(pluginOptionsSet({ driver: 'acme/epaper', port: 7 }, {}), ['port']);
  // Kiosko's own kinds are not a plugin's (their rules are driverChange's).
  assert.deepEqual(pluginOptionsSet({ driver: 'usb', serial: 'A1' }, {}), []);
});

test('changing a plugin device: asked first when what was set for it would be lost', () => {
  const defaults = optionDefaults(EPAPER);
  const set: DeviceConfig = { driver: 'acme/epaper', host: 'pi.local', port: 7 };
  const fresh: DeviceConfig = { driver: 'acme/epaper', host: '', port: 7, gray: true };
  // To another of the plugin's kinds (the select, its arrow keys too), or to one of Kiosko's.
  for (const to of ['acme/lcd', 'other/panel', 'usb', 'virtual', 'file']) {
    assert.equal(driverChange(set, to, defaults), 'options', `set → ${to}`);
    assert.equal(driverChange(fresh, to, defaults), null, `fresh → ${to}`);
  }
  assert.equal(driverChange({ driver: 'acme/epaper' }, 'other/lcd'), null);
  // Its plugin gone: whatever it has is asked about.
  assert.equal(driverChange({ driver: 'gone/panel', path: '/dev/ttyUSB0' }, 'usb'), 'options');
  // The same kind: nothing to do, whatever is set.
  assert.equal(driverChange(set, 'acme/epaper', defaults), 'same');
  // Kiosko's own kinds into a plugin's: their own rules.
  assert.equal(driverChange({ driver: 'usb', serial: 'A1' }, 'acme/epaper', defaults), null);
});

const screen = (device: DeviceConfig, more: Partial<Screen> = {}) => ({ enabled: true, width: 480, height: 320, device, ...more });
const ok: ScreenState = { device: { ok: true } };

test('connection badge: a panel not answering, not paired, firmware, another size', () => {
  assert.deepEqual(connectionAttention(screen({ driver: 'usb' }), ok, null), []);
  assert.deepEqual(connectionAttention(screen({ driver: 'usb' }), { device: { ok: false } }, null), ['device']);
  // Turned off, paused on purpose, or no state yet: nothing to look at.
  assert.deepEqual(connectionAttention(screen({ driver: 'usb' }, { enabled: false }), { device: { ok: false } }, null), []);
  assert.deepEqual(connectionAttention(screen({ driver: 'file', dir: '/x' }), { paused: true, device: { ok: false } }, null), []);
  assert.deepEqual(connectionAttention(screen({ driver: 'usb' }), undefined, null), []);
  // Not paired says so once (not also "not answering").
  assert.deepEqual(connectionAttention(screen({ driver: 'remote', uid: 'u', id: 'esp' }), { device: { ok: false } }, null), ['notPaired']);
  assert.deepEqual(connectionAttention(screen({ driver: 'browser', uid: 'u', id: 'tab' }), ok, null), ['notPaired']);
  const fw: ScreenState = { device: { ok: true, remote: { online: true, firmwareOffer: '0.1.6' } } };
  assert.deepEqual(connectionAttention(screen({ driver: 'remote', uid: 'u', id: 'esp', key: 'k' }), fw, null), ['firmware']);
  assert.deepEqual(connectionAttention(screen({ driver: 'remote', uid: 'u', id: 'esp', key: 'k' }), { device: { ok: false, remote: { online: false, firmwareOffer: '0.1.6' } } }, null), ['device']);
  const off: ScreenState = { device: { ok: true, browser: { online: false, server: false } } };
  assert.deepEqual(connectionAttention(screen({ driver: 'browser', uid: 'u', id: 'tab', key: 'k' }), off, null), ['networkOff']);
  assert.deepEqual(connectionAttention(screen({ driver: 'usb' }), ok, { width: 320, height: 480 }), ['size']);
  assert.deepEqual(connectionAttention(screen({ driver: 'usb' }), ok, { width: 480, height: 320 }), []);
});
