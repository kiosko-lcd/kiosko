import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CAPABILITY_SINCE, SDK_CAPABILITIES, SDK_VERSION, definePlugin, defineSource, t } from '@kiosko/sdk';
import { lintPlugin } from './plugin-lint.ts';
import { packageMeta, pluginManifest, refusalOf } from './plugin-meta.ts';
import { pickUpdate } from './plugin-updates.ts';
import { Registry } from './registry.ts';
import { pickReleases } from './store/build.ts';
import { installableRelease, releaseProblem } from './store/client.ts';
import { packument } from './store/fixtures/npm.ts';

const here = { sdk: SDK_VERSION, platform: 'linux' };

test('refusalOf: a capability this Kiosko lacks refuses the plugin, with a code and the Kiosko that has it', () => {
  assert.equal(refusalOf({ requires: ['agents/sessions', 'profiles'] }, here), null, 'types and known capabilities: fine');
  const old = refusalOf({ requires: ['jobs', 'agents/sessions'] }, { ...here, capabilities: ['profiles', 'alerts'] })!;
  assert.equal(old.code, 'capabilities');
  assert.deepEqual(old.params, { missing: 'jobs', kiosko: CAPABILITY_SINCE.jobs });
  assert.equal(old.reason, `needs jobs, which this Kiosko doesn't have (Kiosko ${CAPABILITY_SINCE.jobs} or later)`);
  const future = refusalOf({ capabilities: ['teleport'] }, here)!;
  assert.deepEqual(future.params, { missing: 'teleport', kiosko: '' });
  assert.match(future.reason, /a newer Kiosko/);
  // The plugin API is still said first.
  assert.equal(refusalOf({ sdk: '^9.0.0', requires: ['teleport'] }, here)!.code, 'sdk');
});

test('packageMeta: kiosko.requires gives the capabilities (the entries without a slash)', () => {
  assert.deepEqual(packageMeta({ name: 'kiosko-plugin-x', kiosko: { requires: ['jobs', 'agents/sessions', 3] } }).capabilities, ['jobs']);
  assert.equal(packageMeta({ name: 'kiosko-plugin-x', kiosko: { requires: ['agents/sessions'] } }).capabilities, undefined);
});

/** A plugins folder with plugins written as files, removed afterwards. */
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-caps-'));
  return {
    dir,
    plugin(name: string, files: Record<string, string>) {
      const p = join(dir, name);
      mkdirSync(p, { recursive: true });
      for (const [f, body] of Object.entries(files)) writeFileSync(join(p, f), body);
    },
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const code = (id: string, extra = '', more = '') => `import { definePlugin } from '@kiosko/sdk';\n${extra}\nexport default definePlugin({ id: '${id}', name: '${id}', version: '1.0.0', ${more} widgets: [{ id: 'w', name: 'W', render() {} }] });\n`;

test('registry: a plugin requiring a capability this Kiosko lacks is refused before its code runs (package.json), or at load (definition)', async () => {
  const f = folder();
  try {
    const marker = join(f.dir, 'ran');
    f.plugin('future', {
      'package.json': JSON.stringify({ name: 'kiosko-plugin-future', version: '2.0.0', type: 'module', kiosko: { plugin: './index.js', requires: ['teleport'] } }),
      'index.js': code('future', `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'x');`),
    });
    // Only the definition says it: refused once loaded, never half there.
    f.plugin('late', {
      'package.json': JSON.stringify({ name: 'kiosko-plugin-late', version: '1.0.0', type: 'module', kiosko: { plugin: './index.js' } }),
      'index.js': code('late', '', "requires: ['warp-drive'],"),
    });
    // Asks for what this Kiosko has: loads.
    f.plugin('fine', {
      'package.json': JSON.stringify({ name: 'kiosko-plugin-fine', version: '1.0.0', type: 'module', kiosko: { plugin: './index.js', requires: ['jobs', 'source-deps'] } }),
      'index.js': code('fine', '', "requires: ['jobs', 'source-deps'],"),
    });
    const r = new Registry();
    await r.loadDir(f.dir);
    assert.ok(r.plugin('fine'));
    assert.equal(r.plugin('future'), undefined);
    assert.equal(r.plugin('late'), undefined);
    assert.equal(existsSync(marker), false, 'its code never ran');
    const why = Object.fromEntries(r.refused.map((x) => [x.id, x]));
    assert.equal(why.future!.code, 'capabilities');
    assert.deepEqual(why.future!.params, { missing: 'teleport', kiosko: '' });
    assert.equal(why.late!.code, 'capabilities');
    assert.ok(r.problems.some((p) => /"late" not loaded: needs warp-drive/.test(p.message)));
    // The catalogue tells the editor the capabilities apart from the types.
    const cat = r.catalog('en').find((p) => p.id === 'fine')!;
    assert.deepEqual(cat.capabilities, ['jobs', 'source-deps']);
    assert.deepEqual(cat.requires, []);
  } finally {
    f.done();
  }
});

test('old plugins: without capabilities in requires, or with the `...({ x } as {})` cast, they load exactly as before', () => {
  const r = new Registry();
  r.add(definePlugin({ id: 'needs', name: 'N', version: '1.0.0', requires: ['agents/sessions'], widgets: [{ id: 'w', name: 'W', render() {} }] }));
  r.add(
    definePlugin({
      id: 'cast',
      name: 'C',
      version: '1.0.0',
      sources: [defineSource({ id: 's', name: 'S', options: t.object({}), read: async () => 1, ...({ profiles: true } as {}) })],
    }),
  );
  assert.ok(r.plugin('needs'));
  assert.ok(r.plugin('cast'));
  assert.deepEqual(r.refused, []);
  assert.deepEqual(r.catalog('en').find((p) => p.id === 'needs')!.requires, [{ type: 'agents/sessions', plugin: 'agents', ok: false }]);
  assert.equal(r.catalog('en').find((p) => p.id === 'cast')!.sources[0]!.profiles, true, 'the cast still turns profiles on');
});

test('manifest: capabilities apart from the types it requires, with the first Kiosko that has them', () => {
  const m = pluginManifest(definePlugin({ id: 'm', name: 'M', version: '1.0.0', requires: ['agents/sessions', 'jobs', 'profiles'] }));
  assert.deepEqual(m.requires, [{ type: 'agents/sessions', plugin: 'agents' }]);
  assert.deepEqual(m.capabilities, ['jobs', 'profiles']);
  assert.equal(m.kiosko, CAPABILITY_SINCE.jobs);
  const plain = pluginManifest(definePlugin({ id: 'p', name: 'P', version: '1.0.0' }));
  assert.equal(plain.capabilities, undefined);
  assert.equal(plain.kiosko, undefined);
});

test('update check: a version needing a capability this Kiosko lacks is not offered; the newest that runs is', () => {
  const p = {
    'dist-tags': { latest: '1.2.0' },
    versions: { '1.0.0': {}, '1.1.0': { kiosko: { requires: ['jobs'] } }, '1.2.0': { kiosko: { requires: ['teleport'] } } },
  };
  const installed = { id: 'x', package: 'kiosko-plugin-x', version: '1.0.0' };
  // This Kiosko has jobs: 1.1.0 is offered, 1.2.0 is not.
  const u = pickUpdate(installed, p, here)!;
  assert.equal(u.version, '1.1.0');
  assert.match(u.blocked!, /needs teleport/);
  // An older Kiosko, without jobs: nothing.
  const older = pickUpdate(installed, p, { ...here, capabilities: SDK_CAPABILITIES.filter((c) => c !== 'jobs') })!;
  assert.equal(older.version, undefined);
  assert.ok(older.blocked);
  // A newer Kiosko on npm is taken to have what is newer than this one.
  assert.equal(pickUpdate(installed, p, { ...here, kioskoLatest: '9.0.0' })!.unlockedBy, '9.0.0');
});

test('store: releases carry their capabilities; the client says which Kiosko they need, and offers the newest that runs', () => {
  const pk = packument('kiosko-plugin-c', ['1.0.0', '1.1.0'], {});
  pk.versions!['1.1.0']!.kiosko = { sdk: '^0.2.0', requires: ['jobs'] };
  const releases = pickReleases(pk);
  assert.deepEqual(releases[0]!.capabilities, ['jobs']);
  assert.equal(releases[0]!.kiosko, CAPABILITY_SINCE.jobs);
  assert.equal(releases[1]!.capabilities, undefined);
  const env = { sdk: '0.2.16', platform: 'linux', capabilities: ['profiles'] };
  assert.deepEqual(releaseProblem(releases[0]!, env), { code: 'capabilities', missing: ['jobs'], kiosko: CAPABILITY_SINCE.jobs });
  assert.equal(releaseProblem(releases[0]!, { sdk: '0.2.17', platform: 'linux' }), null, 'this SDK has it');
  const p = { releases, platforms: ['linux'] } as unknown as Parameters<typeof installableRelease>[0];
  assert.equal(installableRelease(p, env)!.version, '1.0.0');
  assert.equal(installableRelease(p, { sdk: '0.2.17', platform: 'linux' })!.version, '1.1.0');
});

test('lint: capabilities in requires are checked; types and unknown names are told apart', () => {
  const issues = lintPlugin(definePlugin({ id: 'l', name: 'L', version: '1.0.0', requires: ['jobs', 'teleport', 'Bad Name', 'agents/sessions'] }));
  const msgs = issues.map((i) => i.message);
  assert.ok(!msgs.some((m) => m.includes('"jobs"')));
  assert.ok(msgs.some((m) => /requires "teleport": not a capability this Kiosko knows/.test(m)));
  assert.ok(issues.some((i) => i.level === 'error' && i.message.includes('"Bad Name"')));
});
