import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PluginDefinition } from '@kiosko/sdk';
import { compareDeclared, cpuOf, exposeGc, measurePaint, stillGrowing, suggestMb, warmKiosko } from './plugin-resources.ts';

const MB = 1048576;
// A widget that keeps 24 MB once it has painted (a picture it decoded, say), one that keeps nothing, one that plays an animation and one that breaks.
const kept: Buffer[] = [];
const plugin: PluginDefinition = {
  id: 'cost',
  name: 'Cost',
  version: '1.0.0',
  widgets: [
    {
      id: 'heavy',
      name: 'Heavy',
      size: { preferred: { w: 200, h: 100 } },
      render(g, { box }) {
        if (!kept.length) kept.push(Buffer.alloc(24 * MB, 7));
        g.fillRect(box.x, box.y, box.w, box.h);
      },
    },
    { id: 'lean', name: 'Lean', size: { preferred: { w: 200, h: 100 } }, render: (g, { box }) => g.fillRect(box.x, box.y, box.w, box.h) },
    {
      // A cache that never stops filling: half a megabyte more every paint.
      id: 'grows',
      name: 'Grows',
      size: { preferred: { w: 200, h: 100 } },
      render(g, { box }) {
        kept.push(Buffer.alloc(MB / 2, 3));
        g.fillRect(box.x, box.y, box.w, box.h);
      },
    },
    {
      id: 'moves',
      name: 'Moves',
      size: { preferred: { w: 200, h: 100 } },
      animation: ({ trigger }) => (trigger === 'idle' ? { id: 'hop', frames: 10, fps: 10 } : null),
      render: (g, { box, anim }) => g.fillRect(box.x + (anim?.i ?? 0), box.y, 10, 10),
    },
    {
      id: 'broken',
      name: 'Broken',
      size: { preferred: { w: 200, h: 100 } },
      demo: () => ({ data: { n: 1 } }),
      render: (_g, { data }) => {
        if ((data as { n: number }).n) throw new Error('no picture');
      },
    },
  ],
};

const gc = exposeGc();
warmKiosko();
// As measureHere does: the measuring once first, so what it leaves (compiled code, V8's spaces) isn't put down to the first widget measured.
await measurePaint(plugin, ['lean'], { seconds: 10, gc });

test('measurePaint: what a widget keeps once settled, and nothing for one that keeps nothing', async () => {
  const lean = await measurePaint(plugin, ['lean'], { seconds: 10, gc });
  const heavy = await measurePaint(plugin, ['heavy'], { seconds: 10, gc });
  kept.length = 0;
  assert.equal(heavy.type, 'cost/heavy');
  assert.ok(heavy.memoryMb >= 18 && heavy.memoryMb <= 40, `heavy: ${heavy.memoryMb} MB`);
  assert.ok(heavy.peakMb >= heavy.memoryMb);
  assert.ok(lean.memoryMb < 8, `lean: ${lean.memoryMb} MB`);
  assert.equal(lean.paints, 10, 'once a simulated second');
  assert.ok(lean.p95Ms >= lean.p50Ms && lean.maxMs >= lean.p95Ms);
  assert.equal(stillGrowing(lean), false);
  assert.equal(stillGrowing(heavy), false, 'it took its 24 MB at the first paint, and no more');
  const grows = await measurePaint(plugin, ['grows'], { seconds: 40, gc });
  assert.ok(grows.growthMb >= 7, `grows: +${grows.growthMb} MB in the second half`);
  assert.equal(stillGrowing(grows), true);
});

test('measurePaint: animations are played as the widget asks for them; what a paint throws is said', async () => {
  const moves = await measurePaint(plugin, ['moves'], { seconds: 60, gc });
  // At 20 s (data: none asked), 40 and 60 (idle: 10 frames each).
  assert.equal(moves.animationFrames, 20);
  assert.equal(moves.paints, 60 + 20);
  const broken = await measurePaint(plugin, ['broken'], { seconds: 5, gc });
  assert.equal(broken.error, 'cost/broken: no picture');
  // All of them together: the plugin's figure.
  assert.equal((await measurePaint(plugin, null, { seconds: 5, gc })).type, 'cost');
});

test('what to declare, and when a declaration is off', () => {
  assert.equal(suggestMb(0), 5);
  assert.equal(suggestMb(18.7), 25);
  assert.equal(suggestMb(52.9), 70);
  assert.equal(compareDeclared(60, 18.7)?.level, 'info', 'more than measured: fine if real data costs more');
  assert.equal(compareDeclared(20, 22), null, 'close enough');
  assert.match(compareDeclared(10, 25.1)!.message, /declares 10 MB, measured 25.1 MB: raise it to 35/);
  assert.equal(compareDeclared(10, 25.1)!.level, 'warn');
  assert.match(compareDeclared(undefined, 4)!.message, /declares no resources.memoryMb: measured 4 MB, declare 5/);
  assert.deepEqual(cpuOf({ firstMs: 30, p50Ms: 1, paints: 61 }, 60), { busy: 1 / 1000, cpu: 'low' });
  assert.equal(cpuOf({ firstMs: 30, p50Ms: 40, paints: 61 }, 60).cpu, 'medium');
  assert.equal(cpuOf({ firstMs: 30, p50Ms: 200, paints: 61 }, 60).cpu, 'high');
});
