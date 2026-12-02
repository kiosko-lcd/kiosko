/**
 * The official plugins (official.ts) as the store offers them: each has a
 * manifest, a category, its texts in every language Kiosko speaks and a
 * picture, in the catalogue that comes with Kiosko (assets/store-index.json,
 * refreshed with scripts/store/build-index.ts --snapshot) and, where the
 * plugin repos are cloned next to Kiosko (../kiosko-plugins), in each repo.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { CATEGORIES } from '@kiosko/sdk';
import type { StoreIndex } from '@kiosko/core';
import { LANGUAGE_IDS } from '../../sdk/src/languages.ts';
import { BUNDLED_PLUGIN_IDS, OFFICIAL_PLUGINS, OPTIONAL_PLUGIN_IDS } from './official.ts';

const root = resolve(import.meta.dirname, '../../..');
const categories = new Set<string>(CATEGORIES.map((c) => c.id));
const missingLanguages = (t: Record<string, string> | undefined) => LANGUAGE_IDS.filter((l) => !t?.[l]?.trim());

test('the official list: each id once, bundled or optional, never both, named kiosko-plugin-<id>', () => {
  const ids = OFFICIAL_PLUGINS.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(BUNDLED_PLUGIN_IDS.filter((id) => (OPTIONAL_PLUGIN_IDS as readonly string[]).includes(id)), []);
  for (const o of OFFICIAL_PLUGINS) {
    // As any plugin id (the registry, the manifest's and the store's schemas): `3d-printer` starts with a digit.
    assert.match(o.id, /^[a-z0-9][a-z0-9-]*$/);
    assert.equal(o.npm, `kiosko-plugin-${o.id}`);
    assert.equal(o.bundled, (BUNDLED_PLUGIN_IDS as readonly string[]).includes(o.id));
    for (const code of [...(o.markets?.only ?? []), ...(o.markets?.without ?? [])]) assert.match(code, /^([A-Z]{2})$/, `${o.id}: markets ${code}`);
  }
});

test('the catalogue that comes with Kiosko has every official plugin: manifest, category, texts in every language, a picture', () => {
  const index = JSON.parse(readFileSync(join(root, 'packages/server/assets/store-index.json'), 'utf8')) as StoreIndex;
  const problems: string[] = [];
  for (const o of OFFICIAL_PLUGINS) {
    const p = index.plugins.find((x) => x.package === o.npm);
    if (!p) {
      problems.push(`${o.id}: not in assets/store-index.json (refresh it: node --conditions=source scripts/store/build-index.ts --out tmp/store --snapshot packages/server/assets/store-index.json)`);
      continue;
    }
    if (p.tier !== 'official') problems.push(`${o.id}: tier ${p.tier}`);
    if (Boolean(p.bundled) !== o.bundled) problems.push(`${o.id}: bundled ${p.bundled}, official.ts says ${o.bundled}`);
    if (p.health.manifest !== 'ok' && p.health.manifest !== 'repository') problems.push(`${o.id}: manifest ${p.health.manifest}`);
    if (!p.categories.length) problems.push(`${o.id}: no category`);
    for (const c of p.categories) if (!categories.has(c)) problems.push(`${o.id}: unknown category ${c}`);
    for (const [what, t] of [['name', p.name], ['description', p.description]] as const) {
      const missing = missingLanguages(t);
      if (missing.length) problems.push(`${o.id}: ${what} missing in ${missing.join(', ')}`);
    }
    const pictures = [...p.widgets.map((w) => w.shots?.en), ...p.interludes.map((i) => i.poster), p.cover].filter(Boolean);
    if (!pictures.length) problems.push(`${o.id}: no picture (widget screenshot, interlude poster or cover)`);
    if (o.markets?.only && JSON.stringify(p.markets?.only) !== JSON.stringify(o.markets.only)) problems.push(`${o.id}: markets.only ${JSON.stringify(p.markets?.only)}, official.ts says ${JSON.stringify(o.markets.only)}`);
  }
  assert.deepEqual(problems, []);
});

const repos = resolve(root, '../kiosko-plugins');
for (const o of OFFICIAL_PLUGINS) {
  const dir = join(repos, o.npm);
  const file = join(dir, 'kiosko-manifest.json');
  test(`${o.npm}'s repository: its manifest, a category, texts in every language and its screenshots`, { skip: existsSync(file) ? false : `no ${o.npm} cloned in ../kiosko-plugins` }, () => {
    const m = JSON.parse(readFileSync(file, 'utf8')) as {
      id: string;
      package: string;
      name: Record<string, string>;
      description: Record<string, string>;
      categories?: string[];
      widgets?: { type: string; name: Record<string, string>; screenshot?: string }[];
      interludes?: { type: string; name: Record<string, string>; preview?: { poster?: string } }[];
    };
    assert.equal(m.id, o.id);
    assert.equal(m.package, o.npm);
    assert.ok(m.categories?.length, 'a category');
    for (const c of m.categories ?? []) assert.ok(categories.has(c), `unknown category ${c}`);
    assert.deepEqual(missingLanguages(m.name), [], 'name');
    assert.deepEqual(missingLanguages(m.description), [], 'description');
    for (const w of [...(m.widgets ?? []), ...(m.interludes ?? [])]) assert.deepEqual(missingLanguages(w.name), [], `${w.type}: name`);
    const pictures = [...(m.widgets ?? []).map((w) => w.screenshot), ...(m.interludes ?? []).map((i) => i.preview?.poster)].filter((f): f is string => !!f);
    assert.ok(pictures.length, 'a screenshot or a poster');
    for (const f of pictures) assert.ok(existsSync(join(dir, f)), `${f} is not in the repository`);
  });
}
