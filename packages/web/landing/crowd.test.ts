// The other screens of the front page's first view (crowd.ts): each a screen of its device's size,
// with pages the config's rules keep whole and the browser demo can paint from its sample data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Registry, Runtime, normalize } from '@kiosko/core';
import { DEVICE_PIXELS } from '../panel3d/crowd.ts';
import { CROWD_KINDS, crowdChannels, crowdScreenId, withCrowd } from './crowd.ts';

// The demo's plugins are packages of their own (kiosko-plugins, next to this repo): where they are
// not installed (CI), the pages can't be painted with them, and that test is skipped.
const demo = await import('../demo/plugins.ts').catch(() => null);

test('front page, the other screens: one per device, of its size, after the config’s own', () => {
  const mine = { theme: 'aurora', screens: [{ id: 'bar' }] };
  const config = withCrowd(mine);
  assert.equal(config.theme, 'aurora');
  assert.deepEqual(config.screens[0], { id: 'bar' });
  assert.deepEqual(mine.screens, [{ id: 'bar' }], 'the config itself is left as it was');
  const added = config.screens.slice(1) as { id: string; width: number; height: number }[];
  assert.deepEqual(added.map((s) => s.id), CROWD_KINDS.map(crowdScreenId));
  for (const [i, kind] of CROWD_KINDS.entries()) assert.deepEqual([added[i]!.width, added[i]!.height], [DEVICE_PIXELS[kind].w, DEVICE_PIXELS[kind].h], kind);
  // Each device is fed from its own screen, on a channel the page hands to the 3D scene.
  assert.deepEqual(crowdChannels().map((c) => [c.id, c.screenId]), CROWD_KINDS.map((k) => [`c-${k}`, crowdScreenId(k)]));
});

const raw = withCrowd({ screens: [] as unknown[] });
const config = normalize(raw);

test('front page, the other screens: every tile kept by the config’s rules', () => {
  for (const [i, screen] of config.screens.entries()) {
    const given = (raw.screens[i] as { pages: { tiles: unknown[] }[] }).pages;
    assert.deepEqual(
      screen.pages.map((p) => p.tiles.length),
      given.map((p) => p.tiles.length),
      `${screen.id}: no tile dropped (off the grid, or on another)`,
    );
  }
});

test('front page, the other screens: every page painted whole from the demo’s sample data', { skip: !demo && 'the demo’s plugins are not installed here' }, () => {
  const registry = new Registry();
  for (const { def, origin } of demo!.demoPlugins()) registry.add(def, origin);
  const rt = new Runtime(registry, config, { demo: true });
  try {
    for (const screen of config.screens) {
      for (const page of screen.pages) {
        for (const t of page.tiles) for (const w of t.widgets) assert.ok(registry.widget(w.type), `${screen.id}: ${w.type} is in the browser demo`);
        const painted = rt.preview(screen, page, { demo: true });
        assert.deepEqual(
          painted.tiles.filter((t) => t.error || !t.shown).map((t) => `${t.id}: ${t.error ?? 'nothing shown'}`),
          [],
          `${screen.id} ${page.id}`,
        );
      }
    }
  } finally {
    rt.stop();
  }
});
