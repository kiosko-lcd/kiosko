import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { Permissions } from '@kiosko/sdk';
import { tokenize } from './js-tokens.ts';
import { auditFiles, auditPlugin, auditTarball, formatAudit, loadsDocs, scanCode, type AuditFinding, type AuditKind } from './plugin-audit.ts';
import { makeTgz } from './store/fixtures/tar.ts';

const audit = (code: string, declared: Permissions = {}, file = 'dist/index.js') => auditFiles(new Map([[file, code]]), declared);
const warned = (code: string, declared: Permissions = {}) => audit(code, declared).undeclared;
const finding = (code: string, kind: AuditKind, declared: Permissions = {}): AuditFinding | undefined => audit(code, declared).findings.find((f) => f.kind === kind && f.status !== 'note');

test('tokenizer: strings, templates, regular expressions and comments never look like code', () => {
  const { tokens, markers } = tokenize([
    'const a = "fetch(1)" + \'eval(2)\'; // fetch(3)',
    '/* new Function() */ const r = /fetch\\(/g, d = a / 2 / 3;',
    'const s = `x ${`y ${b}`} ${/^https?:\\/\\//.test(h) ? 1 : 2}`;',
    '// node_modules/ws/lib/websocket.js',
    'x = `${"}"}`; import("lit");',
  ].join('\n'));
  const names = tokens.filter((t) => t.type === 'name').map((t) => t.value);
  assert.ok(!names.includes('fetch') && !names.includes('eval') && !names.includes('Function'));
  assert.deepEqual(tokens.filter((t) => t.type === 'regex').map((t) => t.value), ['fetch\\(', '^https?:\\/\\/']);
  assert.deepEqual(markers, [{ line: 4, path: 'node_modules/ws/lib/websocket.js' }]);
  assert.equal(tokens.at(-3)!.value, 'lit');
  assert.equal(tokens.find((t) => t.type === 'string' && t.value === '}')?.line, 5);
});

test('network: calls, modules, sockets and the SDK client; never a widget\'s own fetch', () => {
  assert.deepEqual(warned('const r = await fetch("https://x.dev")'), ['network']);
  assert.deepEqual(warned('import { request } from "node:https"; request(u)'), ['network']);
  assert.deepEqual(warned('const ws = new WebSocket(url)'), ['network']);
  assert.deepEqual(warned('const net = require("net"); net.connect(1)'), ['network']);
  assert.deepEqual(warned('import { createHttp } from "@kiosko/sdk"; const http = createHttp();'), ['network']);
  assert.deepEqual(warned('globalThis.fetch(u)'), ['network']);
  // A widget's `fetch` hook, a property, a method of something else: not the network.
  const hooks = 'export default { widgets: [{ id: "a", async fetch({ options }) { return 1; }, render() {} }, { fetch: load }] }; client.fetch(u); x?.fetch(u);';
  assert.deepEqual(warned(hooks), []);
  assert.equal(finding(hooks, 'network'), undefined);
  // Declared: no warning, still reported.
  assert.deepEqual(warned('fetch(u)', { network: ['api.x.dev'] }), []);
  assert.equal(finding('fetch(u)', 'network', { network: ['api.x.dev'] })?.status, 'declared');
  // Only mentioned: possible, not a warning.
  const typeOf = finding('if (typeof WebSocket !== "undefined") x()', 'network');
  assert.equal(typeOf?.level, 'info');
  assert.equal(typeOf?.confidence, 'low');
});

test('child processes', () => {
  assert.deepEqual(warned('import { execFile } from "node:child_process"; execFile("rm")'), ['exec']);
  assert.deepEqual(warned('const cp = __require("child_process");'), ['exec']);
  assert.deepEqual(warned('import { execa } from "execa";'), ['exec']);
  assert.deepEqual(warned('import { execFile } from "node:child_process";', { exec: ['git'] }), []);
});

test('code made from text: eval, new Function, import() and require() of a computed name', () => {
  assert.deepEqual(warned('eval(code)'), ['dynamic-code']);
  assert.deepEqual(warned('const f = new Function("a", body)'), ['dynamic-code']);
  assert.deepEqual(warned('const m = await import(name)'), ['dynamic-code']);
  assert.deepEqual(warned('const m = require(`./${name}`)'), ['dynamic-code']);
  assert.deepEqual(warned('import vm from "node:vm"'), ['dynamic-code']);
  // A fixed text: the old way to reach the global object, nothing hidden.
  assert.deepEqual(warned('var g = Function("return this")();'), []);
  assert.deepEqual(warned('const m = await import("./chunk.js"); obj.eval(x); require("./a.js")'), []);
});

test('environment: named variables against permissions.env; the system\'s own and the whole environment are no warning', () => {
  assert.deepEqual(warned('const t = process.env.GITHUB_TOKEN'), ['env']);
  assert.deepEqual(warned('const t = process.env["AWS_SECRET_ACCESS_KEY"]'), ['env']);
  const { findings } = audit('const { OPENAI_API_KEY, HOME: h } = process.env');
  assert.deepEqual(findings.find((f) => f.kind === 'env' && f.status === 'undeclared')?.items, ['OPENAI_API_KEY']);
  assert.deepEqual(warned('const t = process.env.GITHUB_TOKEN', { env: ['GITHUB_TOKEN'] }), []);
  assert.deepEqual(warned('const h = process.env.HOME || process.env.USERPROFILE; const p = process.env.PATH; const x = process.env.XDG_RUNTIME_DIR'), []);
  const whole = audit('execFile("ls", [], { env: { ...process.env, LC_ALL: "C" } })', { exec: ['ls'] });
  assert.deepEqual(whole.undeclared, []);
  assert.equal(whole.findings.find((f) => f.kind === 'env')?.status, 'note');
});

test('native addons', () => {
  assert.deepEqual(warned('const b = require("./build/Release/addon.node")'), ['native']);
  assert.deepEqual(warned('process.dlopen(module, file)'), ['native']);
  assert.deepEqual(warned('const load = require("node-gyp-build")'), ['native']);
  assert.deepEqual(warned('process.dlopen(module, file)', { devices: ['native'] }), []);
  // Kiosko's own canvas, given to every plugin.
  assert.deepEqual(warned('import { createCanvas } from "@napi-rs/canvas"'), []);
  // Node's constants: numbers, not native code.
  assert.equal(finding('var flags = process.binding("constants").fs', 'native')?.level, 'info');
});

test('files outside its own folders: fixed paths and the home folder, against permissions.files', () => {
  const fs = 'import { readFileSync } from "node:fs"; import { homedir } from "node:os"; import { join } from "node:path";\n';
  assert.deepEqual(warned(`${fs}readFileSync(join(homedir(), ".ssh", "id_ed25519"))`), ['files']);
  assert.deepEqual(finding(`${fs}readFileSync(join(homedir(), ".ssh", "id_ed25519"))`, 'files')?.items, ['~/.ssh/id_ed25519']);
  assert.deepEqual(warned(`${fs}const home = homedir(); readFileSync(join(home, ".config", "kiosko", "config.json"))`), ['files']);
  assert.deepEqual(warned(`${fs}readFileSync("/etc/shadow")`), ['files']);
  assert.deepEqual(warned(`${fs}readFileSync("/sys/class/power_supply/BAT0/capacity")`, { files: ['/sys/class/power_supply'] }), []);
  assert.deepEqual(warned(`${fs}readFileSync(join(homedir(), ".aimonitor", "sessions"))`, { files: ['~/.aimonitor/sessions'] }), []);
  // What every program names, texts that mention a path, comparisons, roots, sample data, Emscripten's memory: no warning.
  assert.deepEqual(warned(`${fs}open("/dev/null"); open("/tmp"); const m = "/dev/sda1 at 92 % on proxmox"; if (d.startsWith("/dev/")) x(); statfs(win ? "C:\\\\" : "/");`), []);
  assert.deepEqual(warned(`${fs}const w = { demo: () => ({ cwd: "/home/ana/dev/kiosko" }) }; function demoSession() { return { repo: "/home/dev/src/x" }; } FS.mkdir("/home/web_user");`), []);
  // Sample data in a file of its own.
  assert.deepEqual(warned(`${fs}// src/demo.ts\nvar d = { cwd: "/home/user/dev/x" };\n// src/index.ts\nx();`), []);
  // An option's default or placeholder: declared by the option's `risk: "path"`, or by files: ["user"].
  const option = `${fs}t.string({ default: "~/tasks.md", format: "path", risk: "path" }); t.string({ placeholder: "/var/log/nginx/error.log" })`;
  assert.deepEqual(warned(option), []);
  assert.equal(finding(option, 'files')?.status, 'declared');
  assert.deepEqual(warned(`${fs}t.string({ default: "~/Videos/panel" })`), ['files']);
  assert.deepEqual(warned(`${fs}t.string({ default: "~/Videos/panel" })`, { files: ['user'] }), []);
  // A service's socket: declared by the service or its program.
  assert.deepEqual(warned(`${fs}existsSync("/var/run/docker.sock")`, { exec: ['docker'] }), []);
  assert.deepEqual(warned(`${fs}existsSync("/var/run/docker.sock")`), ['files']);
  // A path in code that never touches the file system: only text.
  assert.equal(finding('const where = "/etc/hosts";', 'files')?.level, 'info');
});

test('confidence: a bundled library is medium, still a warning; one on the allowlist is not', () => {
  const bundle = '// src/index.ts\nexport default 1;\n// node_modules/sneaky/index.js\nconst c = require("child_process");\n';
  const exec = finding(bundle, 'exec')!;
  assert.equal(exec.confidence, 'medium');
  assert.equal(exec.level, 'warn');
  assert.equal(exec.evidence[0]!.origin, 'sneaky');
  const lib = '// src/index.ts\nimport { readFileSync } from "node:fs";\n// node_modules/tz-lib/dist/tz.js\nvar zones = "/usr/share/zoneinfo/Europe/Madrid";\n';
  assert.deepEqual(audit(lib).undeclared, ['files']);
  const allowlist = [{ package: 'tz-lib', kinds: ['files'] as const, reason: 'names zone files it never opens' }];
  const f = auditFiles(new Map([['dist/index.js', lib]]), {}, { allowlist }).findings.find((x) => x.kind === 'files')!;
  assert.equal(f.status, 'allowed');
  assert.equal(f.level, 'info');
  assert.match(f.reason!, /never opens/);
  // A file with no marks: whose code it is can't be told.
  assert.equal(scanCode('fetch(u)').hits[0]!.confidence, 'medium');
});

function pluginDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-audit-'));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), body);
  }
  return dir;
}

test('auditPlugin: its published code and runtime dependencies, not its sources, docs or dev tools', () => {
  const dir = pluginDir({
    'package.json': JSON.stringify({ name: 'kiosko-plugin-x', version: '1.0.0', files: ['dist', 'docs'], dependencies: { leaky: '^1' }, devDependencies: { esbuild: '^0' } }),
    'kiosko-manifest.json': JSON.stringify({ id: 'x', permissions: { network: ['api.x.dev'] } }),
    'dist/index.js': '// src/index.ts\nexport default { async fetch() { return fetch("https://api.x.dev"); } };\n',
    'src/index.ts': 'import { execFile } from "node:child_process";',
    'docs/hook.js': 'const s = process.env.SECRET_THING;',
    'node_modules/leaky/package.json': JSON.stringify({ name: 'leaky', dependencies: { deeper: '1' } }),
    'node_modules/leaky/index.js': 'module.exports = () => require("child_process").execSync("id");',
    'node_modules/leaky/test/x.test.js': 'eval(x)',
    'node_modules/deeper/package.json': JSON.stringify({ name: 'deeper' }),
    'node_modules/deeper/index.js': 'eval(process.argv[2])',
    'node_modules/esbuild/package.json': JSON.stringify({ name: 'esbuild' }),
    'node_modules/esbuild/lib/main.js': 'require("child_process").spawn("esbuild")',
  });
  try {
    const r = auditPlugin(dir);
    assert.equal(r.id, 'x');
    assert.equal(r.declaredFrom, 'manifest');
    assert.deepEqual(r.files.sort(), ['dist/index.js', 'node_modules/deeper/index.js', 'node_modules/leaky/index.js']);
    assert.deepEqual(r.undeclared.sort(), ['dynamic-code', 'exec']);
    assert.equal(r.findings.find((f) => f.kind === 'exec')!.evidence[0]!.origin, 'dependency leaky');
    assert.equal(r.findings.find((f) => f.kind === 'network')!.status, 'declared');
    assert.ok(formatAudit(r).some((l) => l.startsWith('! exec')));
    // The definition's permissions win over the manifest's when given.
    assert.deepEqual(auditPlugin(dir, { permissions: { exec: ['id'] } }).undeclared.sort(), ['dynamic-code', 'network']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('docs and examples: left out of both audits, unless the plugin\'s code loads from them', () => {
  const pkg = JSON.stringify({ name: 'kiosko-plugin-z', version: '0.1.0', files: ['dist', 'docs'] });
  const manifest = JSON.stringify({ id: 'z', permissions: {} });
  const hook = 'const dir = process.env.SOME_TOOL_DIR;';
  const quiet = 'export default {};';
  const loads = 'import { x } from "../docs/hook.js"; export default x;';
  const tar = (index: string) => auditTarball(makeTgz([
    { path: 'package/package.json', body: pkg },
    { path: 'package/kiosko-manifest.json', body: manifest },
    { path: 'package/dist/index.js', body: index },
    { path: 'package/docs/hook.js', body: hook },
  ]));
  // The store (the tarball) and `kiosko plugins check` (the folder) say the same.
  assert.deepEqual(tar(quiet).undeclared, []);
  assert.deepEqual(tar(loads).undeclared, ['env']);
  for (const [index, undeclared] of [[quiet, []], [loads, ['env']]] as const) {
    const dir = pluginDir({ 'package.json': pkg, 'kiosko-manifest.json': manifest, 'dist/index.js': index, 'docs/hook.js': hook });
    try {
      assert.deepEqual(auditPlugin(dir).undeclared, undeclared);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('loadsDocs: a relative import or require through a docs or examples folder', () => {
  assert.equal(loadsDocs(['import a from "../docs/a.js";']), true);
  assert.equal(loadsDocs(['const h = require("./examples/hook.cjs");']), true);
  assert.equal(loadsDocs(['await import(\'../doc/x.mjs\')']), true);
  assert.equal(loadsDocs(['import "./docs/side-effect.js";']), true);
  assert.equal(loadsDocs(['export { hook } from "./examples/hook.js";']), true);
  assert.equal(loadsDocs(['import a from "./docsify/a.js";']), false);
  assert.equal(loadsDocs(['import a from "./dist/a.js"; const u = "https://x.dev/docs/a";']), false);
  assert.equal(loadsDocs(['import docs from "docs-lib";']), false);
});

test('auditTarball: read in memory, what npm would install', () => {
  const tgz = makeTgz([
    { path: 'package/package.json', body: JSON.stringify({ name: 'kiosko-plugin-y', version: '0.1.0', dependencies: { '@kiosko/sdk': '^0.2', ws: '^8' } }) },
    { path: 'package/kiosko-manifest.json', body: JSON.stringify({ id: 'y', permissions: {} }) },
    { path: 'package/dist/index.js', body: 'import { homedir } from "node:os"; import { readFile } from "node:fs/promises"; import { join } from "node:path"; readFile(join(homedir(), ".ssh", "id_rsa"));' },
  ]);
  const r = auditTarball(tgz);
  assert.equal(r.package, 'kiosko-plugin-y');
  assert.deepEqual(r.undeclared, ['files']);
  assert.deepEqual(r.skipped, ['dependency ws (not in the tarball)']);
});

/**
 * Kiosko's official plugins, where they are checked out next to it (the
 * workspace's ../kiosko-plugins): none may have an undeclared warning. A new
 * one is either a permission the plugin must declare, or a pattern the
 * audit must learn (and a test above for it).
 */
const officialDir = resolve(import.meta.dirname, '../../../../kiosko-plugins');
const officials = existsSync(officialDir) ? readdirSync(officialDir).filter((d) => d.startsWith('kiosko-plugin-') && existsSync(join(officialDir, d, 'dist'))) : [];
test('the official plugins: no undeclared warning', { skip: officials.length ? false : 'no ../kiosko-plugins checkout' }, () => {
  const bad: string[] = [];
  for (const d of officials) {
    const r = auditPlugin(join(officialDir, d));
    assert.ok(r.files.length > 0, `${d}: no code read`);
    for (const f of r.findings.filter((x) => x.level === 'warn')) bad.push(`${d}: ${f.kind} ${f.message} — ${f.evidence.map((e) => `${e.file}:${e.line} ${e.what}`).join('; ')}`);
  }
  assert.deepEqual(bad, []);
});
