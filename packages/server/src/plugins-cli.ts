/**
 * `kiosko plugins …`: manage the plugins folder from a terminal, and the
 * tools for writing one.
 *
 *   kiosko plugins                 what's loaded and from where
 *   kiosko plugins add <id|pkg>…   install from npm (`agents` → kiosko-plugin-agents)
 *   kiosko plugins link <dir>…     use a local checkout (development, unpublished plugins)
 *   kiosko plugins remove <id|pkg>…
 *   kiosko plugins check [dir]     conventions, the audit, and every widget painted at several sizes, themes and languages (--strict: warnings fail too)
 *   kiosko plugins check --resources [dir]
 *                                  what it costs to run, measured: memory and paint time per widget and in all (--json, --seconds N, --runs N)
 *   kiosko plugins audit <dir|pkg> what its code can do that its permissions don't say, read without running it (--all, --json)
 *   kiosko plugins manifest [dir]  write kiosko-manifest.json (what a store reads)
 *   kiosko plugins dev [dir]       link it and reload it in the running Kiosko on every build
 *   kiosko plugins new <id> [dir]  start a plugin: package.json, a widget, a source, tests, build
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, watch, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { MALLOC_ENV } from './malloc-boot.ts';
import { runningPort } from './running-address.ts';
import { CannotSign, signedFetch } from './signed-fetch.ts';
import { auditPlugin, auditTarball, compareDeclared, cpuOf, stillGrowing, declaredLanguages, formatAudit, incompatibility, installSdkResolver, lintPlugin, loadConfig, MEASURE_SECONDS, measureHere, packageMeta, paths, pluginManifest, suggestMb, type AuditReport, type PaintCost, type Registry } from '@kiosko/core';
import { SDK_VERSION, capabilitiesIn, localize, type PluginDefinition } from '@kiosko/sdk';
import { currentSandbox, listSandboxes } from '@kiosko/core/sandbox';
import { restartHint } from './service.ts';
import { npmCommand } from './plugins-manage.ts';

const npmName = (s: string) => (/^[a-z0-9][\w.-]*$/.test(s) && !s.startsWith('kiosko-plugin-') && !s.includes('/') ? `kiosko-plugin-${s}` : s);

/** How to restart this Kiosko after adding plugins: the sandbox's (with its pid when it runs), else the service's on this OS. */
function restartMessage(): string {
  const sb = currentSandbox();
  const pid = sb ? listSandboxes(sb.registry).find((e) => e.dir === sb.dir)?.pid : undefined;
  return restartHint({ sandbox: sb ? { dir: sb.dir, ...(pid ? { pid } : {}) } : null });
}

function ensureFolder(): string {
  const dir = paths.plugins;
  mkdirSync(dir, { recursive: true });
  const pkg = join(dir, 'package.json');
  if (!existsSync(pkg)) writeFileSync(pkg, `${JSON.stringify({ name: 'kiosko-user-plugins', private: true, type: 'module' }, null, 2)}\n`);
  return dir;
}

function npm(args: string[], cwd: string): void {
  const c = npmCommand(args);
  execFileSync(c.file, c.args, { cwd, stdio: 'inherit', shell: c.shell });
}

/** A plugin folder's package.json and its definition: the built entry, or `src/index.ts` with `--src` (or when there is no build). */
export async function loadPluginDir(dir: string, o: { src?: boolean } = {}): Promise<{ def: PluginDefinition; pkg: Record<string, any>; entry: string }> {
  const root = resolve(dir);
  const pkgPath = join(root, 'package.json');
  const pkg = existsSync(pkgPath) ? (JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, any>) : {};
  const built = [pkg.kiosko?.plugin, pkg.main, 'index.mjs', 'index.js'].filter((x): x is string => typeof x === 'string').map((x) => join(root, x)).find(existsSync);
  const src = join(root, 'src', 'index.ts');
  const entry = (o.src || !built) && existsSync(src) ? src : built;
  if (!entry) throw new Error(`no plugin in ${root}: no package.json "kiosko.plugin", index.js or src/index.ts`);
  installSdkResolver();
  const mod = (await import(`${pathToFileURL(entry).href}?v=${Date.now()}`)) as { default?: PluginDefinition };
  if (!mod.default) throw new Error(`${entry} has no default export (export default definePlugin({...}))`);
  return { def: mod.default, pkg, entry };
}

const flagOf = (argv: string[], name: string) => argv.includes(name);
const optOf = (argv: string[], name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const positional = (argv: string[]) => argv.filter((a, i) => !a.startsWith('--') && !['--out', '--port', '--seconds', '--runs'].includes(argv[i - 1] ?? ''));

/** "midnight es, paper es, midnight de" → "in es, de (2 themes)": which languages, at a glance. */
function lookList(looks: string[]): string {
  const parts = looks.map((l) => l.split(' '));
  const langs = [...new Set(parts.map((p) => p.at(-1)).filter(Boolean))];
  const themes = new Set(parts.map((p) => p[0]));
  return looks.length === 1 ? looks[0]! : `in ${langs.join(', ')}; ${themes.size} theme${themes.size === 1 ? '' : 's'}`;
}

/** `kiosko plugins check`: lint + paint. Returns the number of errors. */
async function check(dir: string, argv: string[]): Promise<{ errors: number; warnings: number }> {
  const { def, pkg, entry } = await loadPluginDir(dir, { src: flagOf(argv, '--src') });
  console.log(`${def.id} v${def.version}  (${entry})`);
  const issues = lintPlugin(def);
  const meta = packageMeta(pkg);
  if (!meta.sdk) issues.push({ level: 'warn', where: 'package.json', message: 'add "kiosko": { "sdk": "^x.y.z" } so an incompatible Kiosko refuses it before running it' });
  else if (def.sdk && meta.sdk !== def.sdk) issues.push({ level: 'warn', where: 'package.json', message: `kiosko.sdk ${meta.sdk} differs from the definition's sdk ${def.sdk}` });
  if (def.languages?.length && !meta.languages) issues.push({ level: 'warn', where: 'package.json', message: `add "kiosko": { "languages": ${JSON.stringify(def.languages)} } so a catalogue knows them without running it` });
  else if (def.languages && meta.languages && def.languages.join() !== meta.languages.join()) issues.push({ level: 'warn', where: 'package.json', message: `kiosko.languages ${JSON.stringify(meta.languages)} differs from the definition's ${JSON.stringify(def.languages)}` });
  const caps = capabilitiesIn(def.requires);
  const missingInPkg = caps.filter((c) => !(meta.capabilities ?? []).includes(c));
  if (missingInPkg.length) issues.push({ level: 'warn', where: 'package.json', message: `add "kiosko": { "requires": ${JSON.stringify(caps)} } so a Kiosko without ${missingInPkg.join(', ')} refuses it before running it` });
  const why = incompatibility({ sdk: def.sdk ?? meta.sdk, platforms: def.platforms ?? meta.platforms, capabilities: [...caps, ...(meta.capabilities ?? [])] });
  if (why) issues.push({ level: 'warn', where: 'plugin', message: `this Kiosko can't run it: ${why}` });
  if (pkg.version && pkg.version !== def.version) issues.push({ level: 'warn', where: 'package.json', message: `version ${pkg.version} differs from the definition's ${def.version}` });
  // Painting needs the canvas: from Kiosko's own copy.
  const { checkPluginAsync, checkTaps } = await import('@kiosko/sdk/testing');
  // The same problem at the same size in every theme and language is one line.
  const painted = new Map<string, { type: string; size: string; problem: string; looks: string[] }>();
  // The async check: it lets go of the canvases it painted as it goes (a heavy widget held gigabytes with the synchronous one).
  for (const p of await checkPluginAsync(def, { locales: declaredLanguages(def, meta) })) {
    const [size = '', ...look] = p.where.split(' ');
    const problem = p.problem.replace(/\d+ px/, 'N px').replace(/\d+ ms/, 'N ms');
    const key = `${p.type}|${size}|${problem}`;
    const g = painted.get(key) ?? { type: p.type, size, problem: p.problem, looks: [] };
    g.looks.push(look.join(' '));
    painted.set(key, g);
  }
  for (const g of painted.values()) issues.push({ level: /threw/.test(g.problem) ? 'error' : 'warn', where: `${g.type} ${g.size}`, message: `${g.problem}${g.looks.length ? ` (${lookList(g.looks)})` : ''}` });
  // Widgets that answer a tap (touch): tapped in their middle and corners, and painted with the view chosen.
  for (const p of await checkTaps(def, { locales: declaredLanguages(def, meta) })) issues.push({ level: /threw/.test(p.problem) ? 'error' : 'warn', where: `${p.type}${p.where ? ` ${p.where}` : ''}`, message: p.problem });
  // What its built code can do that its permissions don't say (plugin-audit.ts).
  const report = auditPlugin(resolve(dir), { permissions: def.permissions ?? {} });
  if (!report.files.length) issues.push({ level: 'warn', where: 'audit', message: 'no built JavaScript to audit: run its build (npm run build) and check again' });
  for (const f of report.findings.filter((x) => x.level === 'warn')) {
    const at = f.evidence.slice(0, 2).map((e) => `${e.file}:${e.line} ${e.what}${e.origin !== 'plugin' ? ` (${e.origin})` : ''}`).join('; ');
    issues.push({ level: 'warn', where: `audit ${f.kind}`, message: `${f.message} [${f.confidence}]: ${at}` });
  }
  const errors = issues.filter((i) => i.level === 'error');
  for (const i of [...errors, ...issues.filter((i) => i.level === 'warn')]) console.log(`${i.level === 'error' ? '✗' : '!'} ${i.where}: ${i.message}`);
  console.log(issues.length ? `\n${errors.length} errors, ${issues.length - errors.length} warnings` : '✓ no problems found');
  return { errors: errors.length, warnings: issues.length - errors.length };
}

/** One measurement in a process of its own (see core's plugin-resources.ts), with malloc as `kiosko start` has it. */
function measureApart(root: string, widget: string | null, o: { seconds: number; src: boolean }): Promise<PaintCost> {
  const args = [...process.execArgv.filter((a) => !a.startsWith('--inspect')), process.argv[1]!, 'plugins', '__measure', root, widget ?? '*', '--seconds', String(o.seconds), ...(o.src ? ['--src'] : [])];
  const own = ['MALLOC_ARENA_MAX', 'MALLOC_MMAP_THRESHOLD_', 'GLIBC_TUNABLES', 'KIOSKO_MALLOC'].some((k) => process.env[k]);
  const env = { ...process.env, ...(process.platform === 'linux' && !own ? { ...MALLOC_ENV, KIOSKO_MALLOC: 'tuned' } : {}), KIOSKO_QUIET: '1' };
  return new Promise((resolveCost, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      const line = out.trim().split('\n').reverse().find((l) => l.startsWith('{"cost"'));
      if (line) resolveCost((JSON.parse(line) as { cost: PaintCost }).cost);
      else reject(new Error(`${widget ?? 'all'}: the measuring process ended (${code}) without a figure${err.trim() ? `: ${err.trim().split('\n').slice(-3).join(' ')}` : ''}`));
    });
  });
}

/** `runs` measurements, one after another, each in a fresh process: the one with the median memory, and every run's figure. */
async function measureMedian(root: string, widget: string | null, o: { seconds: number; src: boolean; runs: number }): Promise<PaintCost & { runsMb: number[] }> {
  const all: PaintCost[] = [];
  for (let i = 0; i < o.runs; i++) all.push(await measureApart(root, widget, o));
  const sorted = [...all].sort((a, b) => a.memoryMb - b.memoryMb);
  return { ...sorted[Math.floor((sorted.length - 1) / 2)]!, runsMb: all.map((c) => c.memoryMb) };
}

/**
 * `kiosko plugins check --resources`: what a plugin costs to run, measured
 * with its sample data (core's plugin-resources.ts), each widget alone and
 * all of them together, against what it declares (`resources`).
 */
async function resources(dir: string, argv: string[]): Promise<{ errors: number; warnings: number }> {
  const root = resolve(dir);
  const src = flagOf(argv, '--src');
  const json = flagOf(argv, '--json');
  const seconds = Math.max(5, Math.min(24 * 3600, Number(optOf(argv, '--seconds') ?? MEASURE_SECONDS) || MEASURE_SECONDS));
  // Resident memory moves by a few MB from one run to the next (V8's spaces, the allocator): the median of three.
  const runs = Math.max(1, Math.min(9, Number(optOf(argv, '--runs') ?? 3) || 3));
  const { def } = await loadPluginDir(root, { src });
  const say = (line: string) => !json && console.log(line);
  say(`${def.id} v${def.version}: what it costs to run, painted with its sample data for ${seconds} simulated seconds (median of ${runs} runs)`);
  const widgets: (PaintCost & { declaredMb: number | null; runsMb: number[] })[] = [];
  const notes: { level: 'error' | 'warn' | 'info'; where: string; message: string }[] = [];
  for (const w of def.widgets ?? []) {
    try {
      const c = await measureMedian(root, w.id, { seconds, src, runs });
      widgets.push({ ...c, declaredMb: w.resources?.memoryMb ?? null });
      if (c.error) notes.push({ level: 'error', where: c.type, message: `threw while painting: ${c.error}` });
      if (w.resources?.memoryMb !== undefined) {
        const d = compareDeclared(w.resources.memoryMb, c.memoryMb);
        if (d && d.level === 'warn') notes.push({ ...d, where: c.type });
      }
    } catch (err) {
      notes.push({ level: 'error', where: `${def.id}/${w.id}`, message: (err as Error).message });
    }
  }
  let all: (PaintCost & { runsMb: number[] }) | null = null;
  if ((def.widgets ?? []).length) {
    try {
      all = await measureMedian(root, null, { seconds, src, runs });
    } catch (err) {
      notes.push({ level: 'error', where: def.id, message: (err as Error).message });
    }
  }
  const declared = def.resources ?? null;
  const cpu = all ? cpuOf(all, seconds) : null;
  if (all) {
    const d = compareDeclared(declared?.memoryMb, all.memoryMb);
    if (d) notes.push({ ...d, where: def.id });
    if (stillGrowing(all)) notes.push({ level: 'warn', where: def.id, message: `still growing in the second half (+${all.growthMb} MB): its caches may not be full yet, so measure longer (--seconds ${Math.min(24 * 3600, seconds * 4)})` });
    if (cpu && declared?.cpu && declared.cpu !== cpu.cpu) notes.push({ level: 'info', where: def.id, message: `declares cpu "${declared.cpu}"; painting kept a core ${(cpu.busy * 100).toFixed(1)} % busy ("${cpu.cpu}"), not counting its fetches` });
  }
  if (json) {
    console.log(JSON.stringify({ id: def.id, version: def.version, seconds, runs, declared, widgets, plugin: all, busy: cpu?.busy ?? null, suggested: all ? { memoryMb: suggestMb(all.memoryMb), cpu: cpu!.cpu } : null, notes }, null, 2));
  } else {
    const rows = [...widgets.map((c) => ({ c, name: c.type, declared: c.declaredMb })), ...(all ? [{ c: all, name: `${def.id} (all together)`, declared: declared?.memoryMb ?? null }] : [])];
    const pad = Math.max(...rows.map((r) => r.name.length), 6) + 2;
    say(`\n${'widget'.padEnd(pad)}${'memory'.padStart(9)}${'import'.padStart(9)}${'peak'.padStart(9)}${'2nd half'.padStart(10)}${'declared'.padStart(10)}${'paints'.padStart(8)}${'first'.padStart(10)}${'median'.padStart(10)}${'p95'.padStart(10)}`);
    for (const { c, name, declared: d } of rows) {
      const ms = (n: number) => `${n.toFixed(n < 10 ? 1 : 0)} ms`;
      say(`${name.padEnd(pad)}${`${c.memoryMb} MB`.padStart(9)}${`${c.loadMb} MB`.padStart(9)}${`${c.peakMb} MB`.padStart(9)}${`${c.growthMb >= 0 ? '+' : ''}${c.growthMb} MB`.padStart(10)}${(d === null ? '—' : `${d} MB`).padStart(10)}${String(c.paints).padStart(8)}${ms(c.firstMs).padStart(10)}${ms(c.p50Ms).padStart(10)}${ms(c.p95Ms).padStart(10)}`);
    }
    if (all && cpu) say(`\nAll together: ${all.memoryMb} MB once settled (${all.loadMb} of them its import), painting kept a core ${(cpu.busy * 100).toFixed(1)} % busy. To declare: resources: { memoryMb: ${suggestMb(all.memoryMb)}, cpu: '${cpu.cpu}' }`);
    for (const n of notes) say(`${n.level === 'error' ? '✗' : n.level === 'warn' ? '!' : '·'} ${n.where}: ${n.message}`);
    say('With its sample data: what it fetches in real use (photos, long lists) can hold more. Round up, and say so in resources.note.');
  }
  return { errors: notes.filter((n) => n.level === 'error').length, warnings: notes.filter((n) => n.level === 'warn').length };
}

/** `kiosko plugins manifest`: the store's record, next to package.json. */
async function manifest(dir: string, argv: string[]): Promise<void> {
  const root = resolve(dir);
  const { def, pkg } = await loadPluginDir(root, { src: flagOf(argv, '--src') });
  const screenshots = Object.fromEntries((def.widgets ?? []).map((w) => [w.id, `docs/${w.id}.png`]).filter(([, f]) => existsSync(join(root, f!))));
  const out = optOf(argv, '--out') ?? join(root, 'kiosko-manifest.json');
  writeFileSync(out, `${JSON.stringify(pluginManifest(def, { pkg, screenshots }), null, 2)}\n`);
  console.log(out);
}

/** `kiosko plugins dev`: link the folder, then ask the running Kiosko to reload it on every build. */
async function dev(dir: string, argv: string[]): Promise<void> {
  const root = resolve(dir);
  const { def, entry } = await loadPluginDir(root);
  await pluginsCommand(['link', root], async () => { throw new Error('unused'); });
  const port = Number(optOf(argv, '--port') ?? runningPort(paths.config) ?? loadConfig().config.server.port ?? 7420);
  const reload = async () => {
    try {
      const res = await signedFetch(paths.config, `http://127.0.0.1:${port}`, `/api/plugins/${encodeURIComponent(def.id)}/reload`, { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      console.log(res.ok ? `${new Date().toLocaleTimeString()}  reloaded ${def.id}` : `${new Date().toLocaleTimeString()}  ✗ ${body.error ?? `HTTP ${res.status}`}`);
    } catch (err) {
      if (err instanceof CannotSign) return console.log(`${new Date().toLocaleTimeString()}  ✗ ${err.message}`);
      console.log(`Kiosko isn't answering on port ${port}: start it (kiosko start) and save again`);
    }
  };
  console.log(`watching ${entry}; every save reloads "${def.id}" in the running Kiosko (Ctrl-C to stop)`);
  let timer: ReturnType<typeof setTimeout> | null = null;
  watch(entry, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void reload(), 300);
  });
  await new Promise(() => undefined);
}

/**
 * Where a plugin to audit is: a folder, a tarball (`.tgz`), an installed
 * package (the plugins folder's, or one that came with Kiosko), else npm's
 * tarball of it, fetched without installing or running anything.
 */
function auditTarget(arg: string): AuditReport {
  const path = resolve(arg);
  if (existsSync(path) && statSync(path).isDirectory()) return auditPlugin(path);
  if (existsSync(path) && /\.t(ar\.)?gz$/.test(path)) return auditTarball(readFileSync(path));
  const pkg = npmName(arg);
  const installed = [join(paths.plugins, 'node_modules', ...pkg.split('/')), join(paths.plugins, pkg.replace(/^kiosko-plugin-/, ''))].find((d) => existsSync(join(d, 'package.json')));
  if (installed) return auditPlugin(installed);
  try {
    return auditPlugin(dirname(createRequire(import.meta.url).resolve(`${pkg}/package.json`)));
  } catch {
    /* not with Kiosko: npm's copy */
  }
  const tmp = mkdtempSync(join(tmpdir(), 'kiosko-audit-'));
  try {
    const c = npmCommand(['pack', pkg, '--json', '--ignore-scripts', '--pack-destination', tmp]);
    const out = execFileSync(c.file, c.args, { encoding: 'utf8', shell: c.shell, stdio: ['ignore', 'pipe', 'inherit'] });
    const file = (JSON.parse(out) as { filename: string }[])[0]?.filename;
    if (!file) throw new Error(`npm has no ${pkg}`);
    return auditTarball(readFileSync(join(tmp, file)));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** `kiosko plugins audit`: the report; exit code 1 when something is used and not declared. */
function audit(arg: string | undefined, argv: string[]): void {
  if (!arg) throw new Error('usage: kiosko plugins audit <folder|package|file.tgz> [--all] [--json]');
  const r = auditTarget(arg);
  if (flagOf(argv, '--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.id ?? r.package ?? arg}${r.version ? ` v${r.version}` : ''}: ${r.files.length} file${r.files.length === 1 ? '' : 's'} of JavaScript, ${Math.round(r.bytes / 1024)} KB, read without running them`);
    console.log(`declares: ${(Object.entries(r.declared) as [string, string[] | undefined][]).filter(([, v]) => v?.length).map(([k, v]) => `${k} ${v!.join(', ')}`).join('; ') || 'nothing'}`);
    for (const l of formatAudit(r, { all: flagOf(argv, '--all') })) console.log(l);
    console.log(r.undeclared.length ? `\n✗ uses without declaring: ${r.undeclared.join(', ')}` : '\n✓ nothing undeclared found (a static read: it can miss what code hides)');
  }
  if (r.undeclared.length) process.exitCode = 1;
}

/** The files of a new plugin, ready to build, test and check. */
export function newPluginFiles(id: string): Record<string, string> {
  const sdk = `^${SDK_VERSION.split('.').slice(0, 2).join('.')}.0`;
  const name = id.replace(/(^|-)(\w)/g, (_m, _d, c: string) => ` ${c.toUpperCase()}`).trim();
  const pkg = {
    name: `kiosko-plugin-${id}`,
    version: '0.1.0',
    description: `${name} for Kiosko.`,
    type: 'module',
    license: 'MIT',
    keywords: ['kiosko', 'kiosko-plugin', 'lcd', 'widgets'],
    // Where the plugin store links to (its source, where to report a problem): put your own repository.
    repository: { type: 'git', url: `git+https://github.com/YOUR-NAME/kiosko-plugin-${id}.git` },
    bugs: { url: `https://github.com/YOUR-NAME/kiosko-plugin-${id}/issues` },
    homepage: `https://github.com/YOUR-NAME/kiosko-plugin-${id}#readme`,
    exports: { '.': { source: './src/index.ts', default: './dist/index.js' } },
    kiosko: { plugin: './dist/index.js', id, sdk, languages: ['en', 'es'], manifest: './kiosko-manifest.json' },
    files: ['dist', 'docs', 'kiosko-manifest.json', 'README.md', 'LICENSE'],
    engines: { node: '>=22.18' },
    scripts: {
      build: 'node build.mjs',
      test: 'node --conditions=source --test "src/**/*.test.ts"',
      check: 'tsc -p tsconfig.json',
      'kiosko:check': 'kiosko plugins check . --src',
      'kiosko:manifest': 'npm run build && kiosko plugins manifest .',
      dev: 'kiosko plugins dev .',
      prepublishOnly: 'npm run build && kiosko plugins manifest .',
    },
    peerDependencies: { '@kiosko/sdk': sdk },
    // dejavu-fonts-ttf: the panel's own fonts, which the tests paint with (see @kiosko/sdk/testing).
    devDependencies: { '@kiosko/sdk': sdk, '@loksly/lcd-canvas-kit': '^0.2.0', '@napi-rs/canvas': '^1.0.10', '@types/node': '^24.0.0', 'dejavu-fonts-ttf': '^2.37.3', esbuild: '^0.25.0', typescript: '^5.9.3' },
  };
  const index = `/**
 * ${name}: a widget fed by a shared source. Rename, then fill in \`read\` and \`render\`.
 * The guide: https://github.com/kiosko-lcd/kiosko/blob/main/docs/plugins.md
 */
import { createHttp, definePlugin, defineSource, defineWidget, t } from '@kiosko/sdk';

const http = createHttp({ agent: 'kiosko-plugin-${id}/0.1.0' });

export interface Reading {
  value: number;
  at: number;
}

export const reading = defineSource({
  id: 'reading',
  name: { en: '${name}', es: '${name}' },
  description: { en: 'What the widgets show, read once for all of them.', es: 'Lo que muestran los widgets, leído una vez para todos.' },
  options: t.object({
    url: t.string({ format: 'url', risk: 'network', placeholder: 'https://api.example.com/value', label: { en: 'Address', es: 'Dirección' } }),
  }),
  intervalMs: 5 * 60_000,
  async read({ options, signal, now }): Promise<Reading> {
    if (!options.url) throw new Error('set its address in Settings → Data sources');
    const { data } = await http.json<{ value: number }>(options.url, { signal });
    return { value: data.value, at: now };
  },
  demo: ({ now }) => ({ value: 42, at: now - 60_000 }),
});

export const card = defineWidget({
  id: 'card',
  name: { en: '${name}', es: '${name}' },
  description: { en: 'The latest value, in big.', es: 'El último valor, en grande.' },
  icon: 'gauge',
  category: 'info',
  size: { min: { w: 160, h: 80 }, preferred: { w: 320, h: 160 } },
  sources: ['${id}/reading'],
  options: t.object({
    label: t.string({ default: '${name}', label: { en: 'Label', es: 'Etiqueta' } }),
  }),
  redraw: 'minute',
  render(g, { box, options, sources, theme, kit, fmt }) {
    const r = sources['${id}/reading'] as Reading | undefined;
    if (!r) return;
    const { colors, fonts } = theme;
    const label = { size: Math.round(Math.min(18, box.h * 0.14)), family: fonts.sansBold, smallCaps: true, tracking: 1.5, color: colors.inkDim };
    kit.drawTracked(g, kit.truncate(g, options.label, box.w, label), box.x, box.y + label.size, label);
    const text = String(r.value);
    const size = kit.fitSize(g, text, box.w, { size: Math.round(box.h * 0.5), family: fonts.sansBold }, 12);
    kit.drawTracked(g, text, box.x, box.y + box.h * 0.4 + size * 0.5, { size, family: fonts.sansBold, color: colors.ink });
    // Fit every text to the box: other languages are longer ("hace 1 min").
    const ago = { size: Math.max(10, Math.min(22, Math.round(size * 0.25))), family: fonts.sans, color: colors.inkDim };
    kit.drawTracked(g, kit.truncate(g, fmt.ago(r.at), box.w, ago), box.x, box.y + box.h - ago.size * 0.35, ago);
  },
  demo: ({ now }) => ({ sources: { '${id}/reading': { value: 42, at: now - 60_000 } } }),
});

export default definePlugin({
  id: '${id}',
  name: { en: '${name}', es: '${name}' },
  version: '0.1.0',
  description: { en: '${name} for Kiosko.', es: '${name} para Kiosko.' },
  sdk: '${sdk}',
  // The languages its texts come in (Chinese by script: 'zh-Hant', 'zh-Hans').
  languages: ['en', 'es'],
  // What it does on the machine, shown before anyone installs it.
  permissions: { network: ['user'] },
  widgets: [card],
  sources: [reading],
});
`;
  const test = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlugin, renderWidget } from '@kiosko/sdk/testing';
import plugin, { card } from './index.ts';

test('the card shows the label and the value', () => {
  const r = renderWidget(card, { size: { w: 320, h: 160 } });
  assert.deepEqual(r.texts.slice(0, 2), ['${name}', '42']);
  assert.equal(r.outside, 0);
});

test('every widget paints with its demo data at every size, theme and language', () => {
  assert.deepEqual(checkPlugin(plugin).filter((i) => /threw|outside/.test(i.problem)), []);
});
`;
  const build = `import { build } from 'esbuild';

// One file, with what Kiosko provides left out: it gives every plugin its own copies.
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  conditions: ['source'],
  external: ['@kiosko/sdk', '@loksly/lcd-canvas-kit', '@loksly/weather-astro', '@napi-rs/canvas'],
  logLevel: 'warning',
});
console.log('dist/index.js');
`;
  const tsconfig = { compilerOptions: { target: 'ES2023', module: 'nodenext', moduleResolution: 'nodenext', lib: ['ES2023'], strict: true, noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true, types: ['node'], customConditions: ['source'] }, include: ['src/**/*.ts'] };
  const readme = `# kiosko-plugin-${id}

${name} for [Kiosko](https://github.com/kiosko-lcd/kiosko).

\`\`\`sh
npm install
npm test                 # node:test, painting with @kiosko/sdk/testing
npm run kiosko:check     # Kiosko's conventions, every widget at several sizes, themes and languages
npm run dev              # link it into your Kiosko and reload it on every build (npm run build in another terminal)
\`\`\`

Publish with \`npm publish\`: it builds and writes \`kiosko-manifest.json\`, the record a plugin store reads.
Better, from GitHub: set this repository up as a *trusted publisher* of the package on npmjs.com
(Settings → Trusted publishing → GitHub Actions, workflow \`release.yml\`), then push a tag (\`git tag v0.1.0 && git push --tags\`).
\`.github/workflows/release.yml\` tests it and publishes it with provenance, no token needed, and the Kiosko plugin
store shows it within a day. Put your repository in \`package.json\` (\`repository\`, \`bugs\`, \`homepage\`) and, if you
want, a \`funding\` link: the store shows them.
`;
  // Trusted publishing (OIDC): npm trusts this workflow of this repository, and adds provenance on its own.
  const release = `name: Release

on:
  push:
    tags: ['v*']

permissions:
  contents: write
  id-token: write

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
      - run: npm install --no-audit --no-fund
      - run: npm test
      # prepublishOnly writes kiosko-manifest.json with the kiosko command.
      - run: npm install --global kiosko --no-audit --no-fund
      - run: npm publish --access public
      - run: gh release create "$GITHUB_REF_NAME" --generate-notes
        env:
          GH_TOKEN: \${{ github.token }}
`;
  return {
    'package.json': `${JSON.stringify(pkg, null, 2)}\n`,
    'src/index.ts': index,
    'src/index.test.ts': test,
    'build.mjs': build,
    'tsconfig.json': `${JSON.stringify(tsconfig, null, 2)}\n`,
    'README.md': readme,
    '.gitignore': 'node_modules/\ndist/\n*.log\n',
    '.github/workflows/release.yml': release,
  };
}

export async function pluginsCommand(argv: string[], registry: () => Promise<Registry>): Promise<void> {
  const [sub = 'list', ...rest] = argv;
  let names = rest;
  switch (sub) {
    case 'check': {
      const { errors, warnings } = await (flagOf(names, '--resources') ? resources : check)(positional(names)[0] ?? '.', names);
      // --strict: warnings fail too (CI, or a translation that must be complete).
      if (errors || (flagOf(names, '--strict') && warnings)) process.exitCode = 1;
      return;
    }
    case 'manifest':
      return manifest(positional(names)[0] ?? '.', names);
    case '__measure': {
      // One measurement, for `check --resources`, in this fresh process: its figures as a line of JSON.
      const [dir = '.', widget = '*'] = positional(names);
      const seconds = Number(optOf(names, '--seconds') ?? MEASURE_SECONDS) || MEASURE_SECONDS;
      const cost = await measureHere(async () => (await loadPluginDir(dir, { src: flagOf(names, '--src') })).def, widget === '*' ? null : [widget], { seconds });
      console.log(JSON.stringify({ cost }));
      return;
    }
    case 'audit':
      return audit(positional(names)[0], names);
    case 'dev':
      return dev(positional(names)[0] ?? '.', names);
    case 'new': {
      const [id, where] = positional(names);
      if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error('usage: kiosko plugins new <id> [folder]   (id: lowercase letters, digits and dashes)');
      const dir = resolve(where ?? `kiosko-plugin-${id}`);
      if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} is not empty`);
      for (const [file, body] of Object.entries(newPluginFiles(id))) {
        mkdirSync(join(dir, file, '..'), { recursive: true });
        writeFileSync(join(dir, file), body);
      }
      console.log(`${dir}\n\n  cd ${where ?? `kiosko-plugin-${id}`} && npm install && npm test\n  npm run kiosko:check    then: npm run build && npm run dev`);
      return;
    }
    case 'list': {
      const r = await registry();
      for (const p of r.list()) {
        const widgets = p.def.widgets?.length ?? 0;
        console.log(`${p.enabled ? '●' : '○'} ${p.def.id.padEnd(10)} v${(r.versionOf(p.def.id) ?? p.def.version).padEnd(8)} ${String(widgets).padStart(2)} widgets  ${localize(p.def.name, 'en').padEnd(24)} ${p.origin}`);
      }
      for (const pr of r.problems) console.log(`✗ ${pr.origin}: ${pr.message}`);
      console.log(`\nplugins folder: ${paths.plugins}`);
      return;
    }
    case 'add':
    case 'install': {
      // Flags are not packages: a sandbox adds `--port <its port>` to every command (cli.ts).
      names = positional(names);
      if (!names.length) throw new Error('usage: kiosko plugins add <id|npm package>…');
      const dir = ensureFolder();
      // --ignore-scripts: a plugin is code that runs as you; its install shouldn't run anything else.
      npm(['install', '--no-audit', '--no-fund', '--ignore-scripts', ...names.map(npmName)], dir);
      console.log(`installed; ${restartMessage()}`);
      return;
    }
    case 'link': {
      names = positional(names);
      if (!names.length) throw new Error('usage: kiosko plugins link <folder>…');
      const dir = ensureFolder();
      for (const n of names) {
        const src = resolve(n);
        const pkgPath = join(src, 'package.json');
        if (!existsSync(pkgPath)) throw new Error(`${src} has no package.json`);
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string; kiosko?: { plugin?: string; id?: string } };
        const entry = pkg.kiosko?.plugin;
        if (entry && !existsSync(join(src, entry))) console.warn(`warning: ${entry} doesn't exist yet in ${src} (run its build)`);
        const target = join(dir, pkg.kiosko?.id ?? basename(src).replace(/^kiosko-plugin-/, ''));
        const existing = (() => {
          try {
            return lstatSync(target);
          } catch {
            return null;
          }
        })();
        if (existing && !existing.isSymbolicLink()) throw new Error(`${target} is a real folder, not a link: move it away first`);
        if (existing) rmSync(target);
        symlinkSync(src, target, process.platform === 'win32' ? 'junction' : 'dir');
        console.log(`${target} → ${src}`);
      }
      console.log(restartMessage());
      return;
    }
    case 'remove':
    case 'uninstall': {
      names = positional(names);
      const dir = ensureFolder();
      for (const n of names) {
        const id = n.replace(/^kiosko-plugin-/, '');
        const link = join(dir, id);
        const st = (() => {
          try {
            return lstatSync(link);
          } catch {
            return null;
          }
        })();
        if (st?.isSymbolicLink()) {
          rmSync(link);
          console.log(`unlinked ${link}`);
        } else if (st) {
          console.log(`${link} is a folder you put there: delete it yourself if you mean it`);
        } else npm(['uninstall', '--no-audit', '--no-fund', npmName(n)], dir);
      }
      return;
    }
    default:
      console.log('usage: kiosko plugins [list|add <id|pkg>…|link <folder>…|remove <id>…|check [--resources] [folder]|audit <folder|pkg>|manifest [folder]|dev [folder]|new <id> [folder]]');
  }
}
