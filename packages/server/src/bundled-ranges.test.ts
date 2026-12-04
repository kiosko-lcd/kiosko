/** The bundled plugins' npm ranges (bundled-ranges.ts), and that the catalogue that comes with Kiosko has one for each. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { SDK_VERSION } from '../../sdk/src/plugin.ts';
import { satisfies } from '../../sdk/src/semver.ts';
import { bundledPluginRange, bundledPluginRanges, type CataloguePlugin } from './bundled-ranges.ts';
import { BUNDLED_PLUGIN_IDS } from './official.ts';

const root = resolve(import.meta.dirname, '../../..');

test('bundled range: a caret on the newest release, so 0.3.x and 0.4.x plugins are not held at 0.2', () => {
  const p = { id: 'agents', releases: [{ version: '0.2.2', sdk: '^0.2.0' }, { version: '0.3.1', sdk: '^0.2.0' }, { version: '0.3.0', sdk: '^0.2.0' }] };
  assert.equal(bundledPluginRange(p, '0.2.27'), '^0.3.1');
  assert.ok(satisfies('0.3.2', '^0.3.1') && !satisfies('0.4.0', '^0.3.1') && !satisfies('0.2.2', '^0.3.1'));
});

test('bundled range: releases this Kiosko is too old for, and pre-releases, are left out', () => {
  const p = { id: 'x', releases: [{ version: '0.5.0', sdk: '^0.2.30' }, { version: '0.4.1-beta.1', sdk: '^0.2.0' }, { version: '0.4.0', sdk: '^0.2.0' }] };
  assert.equal(bundledPluginRange(p, '0.2.27'), '^0.4.0');
  assert.equal(bundledPluginRange(p, '0.2.30'), '^0.5.0');
});

test('bundled range: nothing that fits, or not in the catalogue, is null; the set of them throws naming each', () => {
  assert.equal(bundledPluginRange({ id: 'x', releases: [{ version: '1.0.0', sdk: '^1.0.0' }] }, '0.2.27'), null);
  assert.equal(bundledPluginRange({ id: 'x', releases: [{ version: '0.2.0' }] }, '0.2.27'), null);
  assert.equal(bundledPluginRange(undefined, '0.2.27'), null);
  const plugins: CataloguePlugin[] = [{ id: 'a', releases: [{ version: '0.2.1', sdk: '^0.2.0' }] }];
  assert.deepEqual(bundledPluginRanges(['a'], plugins, '0.2.27'), { 'kiosko-plugin-a': '^0.2.1' });
  assert.throws(() => bundledPluginRanges(['a', 'b', 'c'], plugins, '0.2.27'), /b, c/);
});

test('the catalogue that comes with Kiosko has a release of every bundled plugin for this SDK, as the npm package will ask', () => {
  const catalogue = JSON.parse(readFileSync(resolve(root, 'packages/server/assets/store-index.json'), 'utf8')) as { plugins: CataloguePlugin[] };
  const ranges = bundledPluginRanges(BUNDLED_PLUGIN_IDS, catalogue.plugins, SDK_VERSION);
  assert.deepEqual(Object.keys(ranges).sort(), BUNDLED_PLUGIN_IDS.map((id) => `kiosko-plugin-${id}`).sort());
  for (const [name, range] of Object.entries(ranges)) assert.match(range, /^\^\d+\.\d+\.\d+$/, name);
});
