import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceConfig, Screen } from '@kiosko/core/model';
import { FIRST_TAB, LIST_HASH, NETWORK_HASH, SCREEN_TABS, connectionAttention, driverChange, parseScreensRoute, pickTab, screenHash, tabParts, tabsFor, type ScreenState } from '../src/views/screens-route.ts';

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

test('tabs: every kind of screen has the five, in order', () => {
  for (const d of DRIVERS) assert.deepEqual(tabsFor(d.driver), [...SCREEN_TABS], d.driver);
});

test('tabs: the driver adds its own parts (backlight with the picture, sound with the alerts)', () => {
  for (const d of DRIVERS) {
    const p = tabParts(d.driver);
    assert.deepEqual(p.connection, ['link', 'size']);
    assert.equal(p.picture.includes('backlight'), d.driver === 'remote', d.driver);
    assert.equal(p.alerts.includes('sound'), d.driver === 'browser', d.driver);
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
  assert.equal(driverChange({ driver: 'acme/epaper' }, 'other/lcd'), 'same');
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
