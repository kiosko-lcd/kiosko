/**
 * The example plugin that brings screens (examples/device-plugins/kiosko-plugin-eink-sim):
 * a push screen writing PNGs to a folder, and a pull one serving a TRMNL-style API.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PluginDefinition } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import type { Screen } from './config/model.ts';
import { lintPlugin } from './plugin-lint.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import type { ScreenRunner } from './screen-runner.ts';
import core from '@kiosko/plugin-core';

process.env.KIOSKO_QUIET = '1';

const example = ((await import(new URL('../../../examples/device-plugins/kiosko-plugin-eink-sim/index.mjs', import.meta.url).href)) as { default: PluginDefinition }).default;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(10);
  assert.ok(cond(), 'timed out');
}
const ihdr = (png: Buffer) => ({ depth: png[24], type: png[25], w: png.readUInt32BE(16), h: png.readUInt32BE(20) });

function setup(device: Record<string, unknown>) {
  const reg = new Registry();
  reg.add(core);
  reg.add(example, 'example');
  const screen: Partial<Screen> = { id: 'e', name: 'E-ink', width: 400, height: 240, device: device as never, pixelShift: { enabled: false, amplitude: 0, periodMs: 60_000 }, pages: [{ id: 'p', tiles: [{ id: 't', x: 0, y: 0, w: 4, h: 3, widgets: [{ id: 'c', type: 'core/clock' }] }] } as never] };
  const cfg = normalize({ locale: 'en', screens: [screen] });
  const rt = new Runtime(reg, cfg, { demo: true });
  rt.apply(cfg);
  return { rt, reg, runner: (rt as unknown as { runners: Map<string, ScreenRunner> }).runners.get('e')! };
}

test('the example is a well-formed plugin that declares its screens', () => {
  assert.deepEqual(example.permissions?.screens, ['png-folder', 'trmnl']);
  const errors = lintPlugin(example).filter((i) => i.level === 'error');
  assert.deepEqual(errors, []);
});

test('the example\'s push screen: 1-bit and 4-gray PNGs in a folder, numbered copies kept', async () => {
  for (const [colors, depth] of [['mono', 1], ['gray4', 2]] as const) {
    const dir = mkdtempSync(join(tmpdir(), 'kiosko-eink-'));
    const { rt, runner } = setup({ driver: 'eink-sim/png-folder', dir, colors, keep: 2 });
    try {
      await runner.update(Date.now());
      await until(() => existsSync(join(dir, 'frame.png')));
      const png = readFileSync(join(dir, 'frame.png'));
      assert.deepEqual(ihdr(png), { depth, type: 0, w: 400, h: 240 }, colors);
      assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('frame-')), ['frame-00001.png']);
      assert.equal(runner.device.status.ok, true);
      assert.match(runner.device.status.message, /writing/);
    } finally {
      rt.stop();
    }
  }
});

test('the example\'s pull screen: asks over HTTP, gets the latest frame, and is painted before its next wake', async () => {
  const { rt, runner } = setup({ driver: 'eink-sim/trmnl', port: 0, refreshMinutes: 1, colors: 'gray4' });
  try {
    await until(() => /http:\/\/127\.0\.0\.1:\d+/.test(runner.device.status.message));
    const base = /http:\/\/127\.0\.0\.1:\d+/.exec(runner.device.status.message)![0];
    const t0 = Date.now();
    await runner.update(t0);
    const res = await fetch(`${base}/api/display`, { headers: { ID: 'AA:BB:CC:DD:EE:FF' } });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { image_url: string; refresh_rate: number; filename: string };
    assert.equal(body.refresh_rate, 60);
    assert.match(body.image_url, /\/image\/1\.png$/);
    const img = Buffer.from(await (await fetch(body.image_url)).arrayBuffer());
    assert.deepEqual(ihdr(img), { depth: 2, type: 0, w: 400, h: 240 });
    // It asked, so it is there; it will ask again in a minute: painted 3 s before, not now.
    assert.equal(runner.device.presence?.state, 'present');
    const pull = runner.device.pull!;
    assert.ok(!pull.due(Date.now() + 1000));
    assert.ok(pull.due(Date.now() + 60_000 - 3000 + 50));
    assert.ok(Date.now() - t0 < 60_000);
  } finally {
    rt.stop();
  }
});
