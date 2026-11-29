import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineSource, defineWidget } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import type { Screen } from './config/model.ts';
import type { Device, DeviceStatus } from './devices.ts';
import type { PresenceInfo } from './presence.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';

process.env.KIOSKO_QUIET = '1';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 6000, what = 'timed out') {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(15);
  assert.ok(cond(), what);
}

class FakePanel implements Device {
  status: DeviceStatus = { driver: 'file', ok: true, message: 'fake', framesSent: 0, lastSentAt: null };
  presence: PresenceInfo;
  constructor(state: PresenceInfo['state']) {
    this.presence = { state, why: `fake ${state}` };
  }
  set(state: PresenceInfo['state']): void {
    this.presence = { state, why: `fake ${state}` };
  }
  async send(): Promise<void> {
    this.status.framesSent++;
  }
  close(): void {}
}

class PanelRuntime extends Runtime {
  panels = new Map<string, FakePanel>();
  override openDevice(screen: Screen): Device {
    return this.panels.get(screen.id) ?? new FakePanel('present');
  }
}

function registry(): Registry {
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 'd',
      name: 'D',
      version: '1.0.0',
      sources: [
        { id: 'base', name: 'base', watch: (_ctx, emit) => (emit({ v: 1 }), () => undefined) },
        defineSource({ id: 'derived', name: 'derived', sources: ['d/base'], intervalMs: 3_600_000, read: async (ctx) => ({ twice: ((ctx.sources?.['d/base'] as { v: number } | undefined)?.v ?? 0) * 2 }) }),
      ],
      widgets: [defineWidget({ id: 'w', name: 'W', chrome: 'bare', sources: ['d/derived'], render() {} })],
    }),
  );
  return reg;
}

const screen = (id: string) => ({
  id,
  name: id,
  width: 64,
  height: 32,
  maxFps: 20,
  pixelShift: { enabled: false },
  device: { driver: 'file', dir: `/tmp/kiosko-deps-test/${id}` },
  pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: `w-${id}`, type: 'd/w', options: {} }] }] }],
  interludes: [],
});
const running = (rt: Runtime) => rt.hub.running().map((r) => r.key).sort();

test('source deps: a paused screen keeps neither the derived source it shows nor what that one reads; back, both run again', async (t) => {
  const panel = new FakePanel('absent');
  const rt = new PanelRuntime(registry(), normalize({ threads: 'never', screens: [screen('a')] }));
  rt.panels.set('a', panel);
  rt.start();
  t.after(() => rt.stop());
  await sleep(300);
  assert.deepEqual(running(rt), [], 'nothing runs for a screen whose panel is missing');
  panel.set('present');
  await until(() => running(rt).length === 2, 6000, 'both start when the panel is back');
  assert.deepEqual(running(rt), ['d/base', 'd/derived']);
  await until(() => (rt.hub.data('d/derived') as { twice?: number } | undefined)?.twice === 2, 6000, 'the derived source read its dependency');
  panel.set('absent');
  await until(() => running(rt).length === 0, 6000, 'and both stop when it goes again');
});
