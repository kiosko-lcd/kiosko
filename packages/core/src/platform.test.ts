/**
 * Where 65–70 meet: capabilities name what the others bring, every new
 * permission is listed wherever permissions are, the audit reads `screens`
 * and `sources` as declarations, the examples declare what they use, and
 * jobs run inside a sandbox. (Isolation's side: isolation/isolation.test.ts.)
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CAPABILITY_SINCE, DEVICES_CAPABILITY, PERMISSION_KEYS, defineDevice, defineJob, definePlugin, hasCapability, type PluginDefinition } from '@kiosko/sdk';
import { normalize } from './config/normalize.ts';
import { JobHost } from './jobs.ts';
import { auditFiles, auditPlugin } from './plugin-audit.ts';
import { lintPlugin } from './plugin-lint.ts';
import { pluginManifest } from './plugin-meta.ts';
import { Registry } from './registry.ts';
import { addedPermissions } from './store/build.ts';

process.env.KIOSKO_QUIET = '1';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const EXAMPLES = [join(root, 'examples', 'leave-now'), join(root, 'examples', 'device-plugins', 'kiosko-plugin-eink-sim')];

test('capabilities: devices (68) is one, from 0.2.17, and the device API names it', () => {
  assert.equal(DEVICES_CAPABILITY, 'devices');
  assert.equal(hasCapability(DEVICES_CAPABILITY), true);
  assert.equal(CAPABILITY_SINCE.devices, '0.2.17');
  for (const c of ['source-deps', 'jobs', 'devices', 'capabilities'] as const) assert.equal(CAPABILITY_SINCE[c], '0.2.17', c);
  // What Kiosko does to a plugin is not something it requires.
  for (const c of ['isolation', 'audit', 'env']) assert.equal(hasCapability(c), false, c);
});

test('lint: a plugin that brings screens is told to require "devices"', () => {
  const dev = defineDevice({ id: 'dot', name: 'Dot', capabilities: { formats: ['rgba'] }, open: () => ({ send() {} }) });
  const base = { id: 'scr', name: 'S', version: '1.0.0', languages: ['en'], permissions: { screens: ['dot'], devices: ['usb'] }, devices: [dev] };
  const warn = (d: PluginDefinition) => lintPlugin(d).filter((i) => /"devices" to `requires`/.test(i.message));
  assert.equal(warn(definePlugin(base)).length, 1);
  assert.equal(warn(definePlugin({ ...base, requires: ['devices'] })).length, 0);
});

test('permissions: every kind is compared between versions (addedPermissions) and in both schemas', () => {
  assert.deepEqual([...PERMISSION_KEYS].sort(), ['devices', 'env', 'exec', 'files', 'network', 'screens', 'sources']);
  assert.deepEqual(
    addedPermissions({ sources: ['calendar/events'], screens: ['a'], env: ['A'] }, { sources: ['calendar/events', 'weather/*'], screens: ['a', 'b'], env: ['A', 'GITHUB_TOKEN'] }),
    { sources: ['weather/*'], screens: ['b'], env: ['GITHUB_TOKEN'] },
  );
  for (const f of ['manifest.json', 'store-index.json']) {
    const schema = readFileSync(join(root, 'packages', 'core', 'schema', f), 'utf8');
    const s = JSON.parse(schema) as Record<string, any>;
    // The permissions object, wherever it is in that schema.
    const found: string[][] = [];
    const walk = (x: unknown) => {
      if (!x || typeof x !== 'object') return;
      const o = x as Record<string, any>;
      if (o.permissions?.properties) found.push(Object.keys(o.permissions.properties).sort());
      for (const v of Object.values(o)) walk(v);
    };
    walk(s);
    assert.ok(found.length, `${f} has permissions`);
    for (const keys of found) assert.deepEqual(keys, [...PERMISSION_KEYS].sort(), f);
  }
});

test('audit: `screens` and `sources` are declarations, not capabilities used', () => {
  const code = new Map([['index.js', "import { createServer } from 'node:http';\nexport default { id: 'x', permissions: { screens: ['s'], sources: ['calendar/*'] } };\ncreateServer(() => {}).listen(1);\n"]]);
  // They cover nothing the code does: a server on the network is still undeclared.
  assert.deepEqual(auditFiles(code, { screens: ['s'], sources: ['calendar/*'] }).undeclared, ['network']);
  // And alone they flag nothing.
  const quiet = new Map([['index.js', "export default { id: 'x', permissions: { screens: ['s'], sources: ['calendar/*'] }, sources: [{ id: 'y', sources: ['calendar/events'] }] };\n"]]);
  assert.deepEqual(auditFiles(quiet, { screens: ['s'], sources: ['calendar/*'] }).findings, []);
});

test('the examples (leave-now, eink-sim) declare what they use: no audit warnings, manifests as their code says', async () => {
  for (const dir of EXAMPLES) {
    const r = auditPlugin(dir);
    assert.equal(r.declaredFrom, 'manifest', dir);
    assert.deepEqual(r.undeclared, [], `${dir}: ${r.findings.map((f) => f.message).join('; ')}`);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, any>;
    const def = ((await import(pathToFileURL(join(dir, pkg.kiosko.plugin)).href)) as { default: PluginDefinition }).default;
    const manifest = JSON.parse(readFileSync(join(dir, 'kiosko-manifest.json'), 'utf8')) as Record<string, any>;
    const fresh = pluginManifest(def, { pkg });
    assert.deepEqual(manifest.permissions, fresh.permissions, `${dir}: run kiosko plugins manifest`);
    assert.deepEqual(manifest.capabilities, fresh.capabilities, dir);
    // What its code requires is in package.json too, so it is checked before the code runs.
    assert.deepEqual([...(pkg.kiosko.requires ?? [])].sort(), [...(def.requires ?? []).filter((x) => !x.includes('/'))].sort(), dir);
  }
});

test('jobs run in the sandbox: their dataDir and cacheDir are the sandbox\'s', async () => {
  const sb = mkdtempSync(join(tmpdir(), 'kiosko-jobs-sb-'));
  const was = process.env.KIOSKO_SANDBOX;
  process.env.KIOSKO_SANDBOX = sb;
  try {
    const seen: { data?: string; cache?: string } = {};
    const reg = new Registry();
    reg.add(definePlugin({ id: 'p', name: 'P', version: '1.0.0', jobs: [defineJob({ id: 'j', name: 'J', everyMs: 3_600_000, run: (ctx) => void Object.assign(seen, { data: ctx.dataDir, cache: ctx.cacheDir }) })] }));
    const cfg = normalize({ plugins: { disabled: [], jobs: { 'p/j': true } } });
    const host = new JobHost(reg, () => undefined);
    host.retain(cfg, 0);
    host.tick(cfg, 3_600_000 * 2);
    for (let i = 0; i < 20 && !seen.data; i++) await new Promise((r) => setImmediate(r));
    assert.ok(seen.data?.startsWith(sb), seen.data);
    assert.ok(seen.cache?.startsWith(sb), seen.cache);
    host.stop();
  } finally {
    if (was === undefined) delete process.env.KIOSKO_SANDBOX;
    else process.env.KIOSKO_SANDBOX = was;
    rmSync(sb, { recursive: true, force: true });
  }
});
