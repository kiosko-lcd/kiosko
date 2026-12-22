/** A source that changes several times a second repaints its tile once per `MIN_DATA_REPAINT_MS`, except on a pull screen. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineSource, defineWidget } from '@kiosko/sdk';
import { MIN_DATA_REPAINT_MS } from './compositor.ts';
import { normalize } from './config/store.ts';
import type { Device } from './devices.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import { ScreenRunner } from './screen-runner.ts';

process.env.KIOSKO_QUIET = '1';

function setup(pull: boolean) {
  const shown: unknown[] = [];
  let emit: (v: unknown) => void = () => undefined;
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 'r',
      name: 'R',
      version: '1.0.0',
      sources: [defineSource({ id: 'meter', name: 'meter', watch: (_ctx, e) => ((emit = e as typeof emit), () => undefined) })],
      widgets: [defineWidget({ id: 'gauge', name: 'gauge', chrome: 'bare', sources: ['r/meter'], render: (_g, { sources }) => void shown.push(sources['r/meter']) })],
    }),
  );
  class PanelRuntime extends Runtime {
    override openDevice(): Device {
      return { status: { driver: 'file', ok: true, message: 'fake', framesSent: 0, lastSentAt: null }, ...(pull ? { pull: { due: () => true, painted: () => undefined } } : {}), send: async () => undefined, close: () => undefined } as unknown as Device;
    }
  }
  const cfg = normalize({
    threads: 'never',
    screens: [{ id: 's', name: 's', width: 64, height: 32, device: { driver: 'virtual' }, pixelShift: { enabled: false }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 'r/gauge', options: {} }] }] }] }],
  });
  const rt = new PanelRuntime(reg, cfg);
  rt.apply(cfg);
  return { rt, shown, emit: (v: unknown) => emit(v) };
}

for (const pull of [false, true]) {
  test(pull ? 'a pull screen always paints the latest data' : 'a chatty source repaints its tile once a second, and its last value shows', async () => {
    const { rt, shown, emit } = setup(pull);
    const runner = [...(rt as unknown as { runners: Map<string, ScreenRunner> }).runners.values()][0]!;
    assert.ok(runner instanceof ScreenRunner);
    try {
      const t0 = Date.now() + 10_000;
      await runner.update(t0);
      emit(0);
      await runner.update(t0 + 250);
      shown.length = 0;
      for (let i = 1; i <= 4; i++) {
        emit(i);
        await runner.update(t0 + 250 + i * 200);
      }
      if (pull) assert.deepEqual(shown, [1, 2, 3, 4]);
      else {
        assert.deepEqual(shown, []);
        // No new data: it wakes by itself when the second is up.
        await runner.update(t0 + 250 + MIN_DATA_REPAINT_MS);
        assert.deepEqual(shown, [4]);
      }
    } finally {
      rt.stop();
    }
  });
}
