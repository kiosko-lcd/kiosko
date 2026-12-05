/**
 * Refreshes the plugin store catalogue that comes with Kiosko
 * (packages/server/assets/store-index.json, what the editor shows before it
 * has downloaded one) from the catalogue the site publishes. Run it before
 * a release.
 *
 *   node --conditions=source scripts/store/snapshot.ts
 *        [--from https://kioskolcd.dev/store/v1/index.json] [--out packages/server/assets/store-index.json]
 *
 * It takes the published catalogue, not one built here, because the
 * pictures in it are paths on the site: a catalogue built on a machine
 * without the gallery points the official plugins at pictures the site
 * never published. So it also asks the site for every picture the
 * catalogue names, and writes nothing if one is missing, the catalogue fails
 * its schema, or an official plugin is not in it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { picturePaths, validateJson, type JsonSchema, type StoreIndex } from '@kiosko/core';
import { OFFICIAL_PLUGINS } from '../../packages/server/src/official.ts';

const root = resolve(import.meta.dirname, '../..');
const AGENT = 'kiosko-store-snapshot (+https://kioskolcd.dev/store/)';
const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const from = opt('--from') ?? 'https://kioskolcd.dev/store/v1/index.json';
const out = resolve(opt('--out') ?? join(root, 'packages/server/assets/store-index.json'));
/** The site's root: the catalogue's pictures are paths from it. */
const site = new URL('../../', from);

const res = await fetch(from, { headers: { 'user-agent': AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
if (!res.ok) throw new Error(`${from}: HTTP ${res.status}`);
const index = (await res.json()) as StoreIndex;

const schema = JSON.parse(readFileSync(join(root, 'packages/core/schema/store-index.json'), 'utf8')) as JsonSchema;
const issues = validateJson(schema, index);
if (issues.length) throw new Error(`${from} does not pass its schema:\n${issues.slice(0, 20).map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
const missing = OFFICIAL_PLUGINS.filter((o) => !index.plugins.some((p) => p.package === o.npm)).map((o) => o.npm);
if (missing.length) throw new Error(`official plugins not in ${from}: ${missing.join(', ')}`);

const paths = [...new Set(index.plugins.flatMap((p) => picturePaths(p)))].sort();
const broken: string[] = [];
let next = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < paths.length) {
      const path = paths[next++]!;
      const url = new URL(path, site);
      const r = await fetch(url, { method: 'HEAD', headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(30_000) }).catch((err: Error) => ({ status: err.message }));
      if (r.status !== 200) broken.push(`${path} (${r.status})`);
    }
  }),
);
if (broken.length) throw new Error(`${broken.length} of the ${paths.length} pictures it names are not on the site:\n${broken.sort().map((b) => `  ${b}`).join('\n')}`);

writeFileSync(out, `${JSON.stringify(index)}\n`);
console.log(`store snapshot: ${index.plugins.length} plugins, ${paths.length} pictures checked on ${site.origin}, generated ${index.generatedAt} → ${out}`);
