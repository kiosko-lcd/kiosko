/**
 * Data only for what can come on a panel (Runtime.refreshWanted): the pages
 * a pin hides on a screen without touch, disabled pages and disabled screens
 * fetch nothing and start no source; what a tap can reach, the context pages
 * and anything that raises alerts keep theirs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeviceInput } from '@kiosko/sdk';
import { definePlugin, defineSource, defineWidget } from '@kiosko/sdk';
import { reachablePages } from './context.ts';
import { normalize } from './config/store.ts';
import type { Screen } from './config/model.ts';
import type { Device, DeviceInputs, DeviceStatus } from './devices.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';

process.env.KIOSKO_QUIET = '1';

/** A panel; `touch` makes it send taps (a touch viewer connected), and can change later. */
class Panel implements Device {
  status: DeviceStatus = { driver: 'file', ok: true, message: 'fake', framesSent: 0, lastSentAt: null };
  touch = false;
  readonly input: DeviceInputs;
  constructor() {
    const self = this;
    this.input = {
      get kinds() {
        return self.touch ? (['tap'] as const) : [];
      },
      on: (_l: (e: DeviceInput) => void) => () => undefined,
    };
  }
  async send(): Promise<void> {}
  close(): void {}
}
let panel = new Panel();
let urgentAsked = 0;

class PanelRuntime extends Runtime {
  override openDevice(_s: Screen): Device {
    return panel;
  }
}

function registry(): Registry {
  const reg = new Registry();
  const fetching = (id: string, extra: Record<string, unknown> = {}) => defineWidget({ id, name: id, chrome: 'bare', intervalMs: 3_600_000, fetch: async () => ({ id }), render() {}, ...extra });
  reg.add(
    definePlugin({
      id: 'u',
      name: 'U',
      version: '1.0.0',
      sources: [
        defineSource({ id: 'radar', name: 'radar', intervalMs: 3_600_000, read: async () => ({ frames: 1 }) }),
        defineSource({ id: 'warnings', name: 'warnings', intervalMs: 3_600_000, read: async () => ({ list: [] }), alerts: () => [] }),
      ],
      widgets: [
        fetching('temps'),
        fetching('map'),
        fetching('camera'),
        fetching('quakes', { alerts: () => [] }),
        defineWidget({ id: 'busy', name: 'busy', chrome: 'bare', render() {}, urgent: () => (urgentAsked++, true) }),
        defineWidget({ id: 'rain', name: 'rain', chrome: 'bare', sources: ['u/radar'], render() {} }),
        defineWidget({ id: 'warn', name: 'warn', chrome: 'bare', sources: ['u/warnings'], render() {} }),
      ],
    }),
  );
  return reg;
}

const page = (id: string, widgets: { id: string; type: string }[], extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  grid: { cols: widgets.length || 1, rows: 1, gap: 0, padding: 0 },
  tiles: widgets.map((w, i) => ({ id: `${id}-t${i}`, x: i, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ ...w, options: {} }] })),
  ...extra,
});

/**
 * The ESP32 of the report: «Temperaturas» pinned, «Inicio» with a traffic
 * map, a camera and the rain radar, which nobody can see on it.
 */
function esp(o: { pinned?: string | null; screen?: Record<string, unknown>; temps?: Record<string, unknown>; inicio?: { id: string; type: string }[]; inicioExtra?: Record<string, unknown> } = {}) {
  return normalize({
    threads: 'never',
    screens: [
      {
        id: 'mini',
        name: 'mini-esp',
        width: 64,
        height: 32,
        device: { driver: 'virtual' },
        ...(o.pinned === null ? {} : { pinnedPage: o.pinned ?? 'temps' }),
        pages: [
          page('temps', [{ id: 'w-temps', type: 'u/temps' }], o.temps ?? {}),
          page('inicio', o.inicio ?? [
            { id: 'w-map', type: 'u/map' },
            { id: 'w-camera', type: 'u/camera' },
            { id: 'w-rain', type: 'u/rain' },
          ], o.inicioExtra ?? {}),
        ],
        ...o.screen,
      },
    ],
  });
}

function runtime(cfg: ReturnType<typeof esp>, touch = false): PanelRuntime {
  panel = new Panel();
  panel.touch = touch;
  const rt = new PanelRuntime(registry(), cfg);
  rt.apply(cfg);
  return rt;
}

const fetching = (rt: Runtime) => rt.status().fetches.map((f: { id: string }) => f.id).sort();
const running = (rt: Runtime) => rt.hub.running().map((r) => r.key).sort();

test('reachablePages: a pin alone on a screen without touch; every enabled page with touch, without a pin, or with a pin that has a `when`', () => {
  const s = esp().screens[0]!;
  assert.deepEqual([...reachablePages(s, { pinned: 'temps', touch: false })], ['temps']);
  assert.deepEqual([...reachablePages(s, { pinned: 'temps', touch: false, current: 'inicio' })].sort(), ['inicio', 'temps'], 'the page on the panel now (a tap from the editor) counts');
  assert.deepEqual([...reachablePages(s, { pinned: 'temps', touch: true })].sort(), ['inicio', 'temps']);
  assert.deepEqual([...reachablePages(s, { pinned: null, touch: false })].sort(), ['inicio', 'temps']);
  const work = esp({ temps: { when: 'work' } }).screens[0]!;
  assert.deepEqual([...reachablePages(work, { pinned: 'temps', touch: false })].sort(), ['inicio', 'temps'], 'outside work hours the rotation shows: not cut');
  const off = esp({ temps: { enabled: false } }).screens[0]!;
  assert.deepEqual([...reachablePages(off, { pinned: 'temps', touch: false })], ['inicio'], 'a disabled pinned page pins nothing, and is never shown');
  assert.deepEqual([...reachablePages({ ...s, enabled: false }, { pinned: null, touch: true, current: 'temps' })], [], 'a disabled screen shows nothing');
});

test('refreshWanted: a pinned page on a screen without touch: the other pages fetch nothing and start no source; unpinned, they do', () => {
  const rt = runtime(esp());
  try {
    assert.deepEqual(fetching(rt), ['w-temps']);
    assert.deepEqual(running(rt), []);
    rt.pin('mini', null);
    assert.deepEqual(fetching(rt), ['w-camera', 'w-map', 'w-temps']);
    assert.deepEqual(running(rt), ['u/radar']);
    // Pinned again (Home Assistant, the API, the editor): let go at once.
    rt.pin('mini', 'temps');
    assert.deepEqual(fetching(rt), ['w-temps']);
    assert.deepEqual(running(rt), []);
  } finally {
    rt.stop();
  }
});

test('refreshWanted: the same pin in the config, and taken away by a config change', () => {
  const rt = runtime(esp());
  try {
    assert.deepEqual(fetching(rt), ['w-temps']);
    rt.apply(esp({ pinned: null }));
    assert.deepEqual(fetching(rt), ['w-camera', 'w-map', 'w-temps']);
    assert.deepEqual(running(rt), ['u/radar']);
  } finally {
    rt.stop();
  }
});

test('refreshWanted: with touch, the pages a tap reaches keep their data; touch that comes later brings them', () => {
  const touched = runtime(esp(), true);
  try {
    assert.deepEqual(fetching(touched), ['w-camera', 'w-map', 'w-temps']);
    assert.deepEqual(running(touched), ['u/radar']);
  } finally {
    touched.stop();
  }
  const rt = runtime(esp());
  try {
    assert.deepEqual(fetching(rt), ['w-temps']);
    // A touch viewer connects (a browser screen, a remote screen saying `input`): seen on the next tick.
    panel.touch = true;
    rt.refreshTouch();
    assert.deepEqual(fetching(rt), ['w-camera', 'w-map', 'w-temps']);
    panel.touch = false;
    rt.refreshTouch();
    assert.deepEqual(fetching(rt), ['w-temps']);
    // Touch switched off for the screen (`touch.mode: off`): as without touch.
    panel.touch = true;
    rt.apply(esp({ screen: { touch: { mode: 'off' } } }));
    assert.deepEqual(fetching(rt), ['w-temps']);
  } finally {
    rt.stop();
  }
});

test('refreshWanted: what raises alerts keeps its data on a page out of reach (alerts take any panel over)', () => {
  const rt = runtime(esp({ inicio: [{ id: 'w-map', type: 'u/map' }, { id: 'w-quakes', type: 'u/quakes' }, { id: 'w-warn', type: 'u/warn' }, { id: 'w-rain', type: 'u/rain' }] }));
  try {
    assert.deepEqual(fetching(rt), ['w-quakes', 'w-temps'], 'a widget with alerts still fetches');
    assert.deepEqual(running(rt), ['u/warnings'], 'a source with alerts still runs; the radar, without, stops');
  } finally {
    rt.stop();
  }
});

test('refreshWanted: disabled pages and disabled screens fetch nothing', () => {
  const rt = runtime(esp({ pinned: null, temps: { enabled: false } }));
  try {
    assert.deepEqual(fetching(rt), ['w-camera', 'w-map']);
    rt.apply(esp({ pinned: null, screen: { enabled: false } }));
    assert.deepEqual(fetching(rt), []);
    assert.deepEqual(running(rt), []);
  } finally {
    rt.stop();
  }
});

test('refreshWanted: a context page fetches while unpinned (a rule may bring it up), and its rule\'s source runs even pinned', () => {
  const withRule = (pinned: string | null) => esp({ pinned, inicio: [{ id: 'w-map', type: 'u/map' }], inicioExtra: { showWhen: [{ source: 'u/radar', path: 'frames', op: 'gt', value: 0 }] } });
  const rt = runtime(withRule(null));
  try {
    assert.deepEqual(fetching(rt), ['w-map', 'w-temps']);
    assert.deepEqual(running(rt), ['u/radar']);
    rt.apply(withRule('temps'));
    assert.deepEqual(fetching(rt), ['w-temps'], 'pinned: the context page can\'t come on');
    assert.deepEqual(running(rt), ['u/radar'], 'what its rule reads still runs');
  } finally {
    rt.stop();
  }
});

test('refreshContext: an `urgent` rule of a page no panel can show is not asked (an isolated plugin would be woken for it)', () => {
  const urgentPage = (pinned: string | null) => esp({ pinned, inicio: [{ id: 'w-busy', type: 'u/busy' }], inicioExtra: { showWhen: [{ urgent: true }] } });
  const rt = runtime(urgentPage('temps'));
  try {
    urgentAsked = 0;
    rt.refreshContext(Date.now());
    assert.equal(urgentAsked, 0);
    assert.equal(rt.contextOf('mini'), null);
    rt.pin('mini', null);
    rt.refreshContext(Date.now() + 5_000);
    assert.ok(urgentAsked > 0, 'unpinned, the page can come on: asked');
    assert.equal(rt.contextOf('mini')?.page, 'inicio');
  } finally {
    rt.stop();
  }
});
