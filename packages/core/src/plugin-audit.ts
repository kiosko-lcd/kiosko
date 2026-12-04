/**
 * A plugin's published code read without running it: what it can do on the
 * machine (contact hosts, run programs, read files outside its own folders,
 * make code from strings, read environment variables, load native addons)
 * against what its `permissions` declare. The plugin store's index runs it
 * on every release, `kiosko plugins check` and `kiosko plugins audit` on a
 * folder, and the editor shows the result on third-party plugins.
 *
 * It reads built JavaScript (what npm installs: the bundle and any runtime
 * dependency not bundled), token by token (js-tokens.ts), never parsing nor
 * importing it. A bundle carries whole libraries whose code paths are mostly
 * never taken, so every finding says how sure it is:
 *
 * - `high`: the plugin's own code calls it (`fetch(…)`, `import "node:child_process"`);
 * - `medium`: a bundled library does, or the bundle has no marks saying whose code it is;
 * - `low`: it is only mentioned (`typeof WebSocket`, a path in a text).
 *
 * Only `high` and `medium` findings of something not declared are warnings.
 * Libraries known to be inert in a way the scan can't tell (they mention a
 * capability they never use where a plugin runs) are listed in
 * `AUDIT_ALLOWLIST`, with why.
 *
 * Complements process isolation (plugin-isolation.ts): what isolation
 * prevents, the audit says before installing.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Permissions } from '@kiosko/sdk';
import { tokenize, type Marker, type Token } from './js-tokens.ts';
import { readTarGz } from './store/tar.ts';
import type { StoreAuditKind } from './store/types.ts';

export type AuditKind = StoreAuditKind;
export const AUDIT_KINDS: readonly AuditKind[] = ['network', 'exec', 'files', 'dynamic-code', 'env', 'native'];
export type AuditConfidence = 'high' | 'medium' | 'low';
const RANK: Record<AuditConfidence, number> = { high: 3, medium: 2, low: 1 };

export interface AuditEvidence {
  /** Path inside the package (`dist/index.js`). */
  file: string;
  line: number;
  /** What was seen: `fetch()`, `import "node:https"`, `~/.ssh/config`, `process.env.GITHUB_TOKEN`. */
  what: string;
  /** Whose code it is: `plugin`, or the bundled library (`ws`), or `dependency ws` for one installed beside it. */
  origin: string;
  confidence: AuditConfidence;
}

export interface AuditFinding {
  kind: AuditKind;
  /**
   * `undeclared`: used, and its permission doesn't say so (or, for code made
   * from strings, it can't be declared); `declared`: used and declared;
   * `allowed`: only in a library of `AUDIT_ALLOWLIST`; `note`: worth knowing,
   * not a capability to declare (the whole environment passed to a program).
   */
  status: 'undeclared' | 'declared' | 'allowed' | 'note';
  /** `warn` only for an undeclared use seen with `high` or `medium` confidence. */
  level: 'warn' | 'info';
  /** The best confidence of its evidence. */
  confidence: AuditConfidence;
  message: string;
  /** What it concerns, deduplicated: modules, paths, variables. */
  items: string[];
  /** Where, the surest first; at most `MAX_EVIDENCE`. */
  evidence: AuditEvidence[];
  /** For `allowed`: why. */
  reason?: string;
}

export interface AuditReport {
  id?: string;
  package?: string;
  version?: string;
  /** What it declares (its kiosko-manifest.json, or the definition when given). */
  declared: Permissions;
  /** Where `declared` came from. */
  declaredFrom: 'definition' | 'manifest' | 'none';
  /** JavaScript files read, and their size in bytes. */
  files: string[];
  bytes: number;
  findings: AuditFinding[];
  /** The kinds with a warning: what the store and the editor flag. */
  undeclared: AuditKind[];
  /** What couldn't be read (too big, a dependency not installed). */
  skipped: string[];
}

/**
 * Libraries a bundle may carry that mention a capability they never use
 * inside a Kiosko plugin, so the scan can't tell (it sees the code, not the
 * path taken). Matched by package name against the bundle's marks
 * (`// node_modules/<package>/…`) or an installed dependency. Keep each
 * entry narrow: the kinds it is inert for, and why.
 */
export interface AllowedLibrary {
  package: string;
  kinds: readonly AuditKind[];
  reason: string;
}
/** Empty today: the official plugins need none (their bundles are mostly their own code). */
export const AUDIT_ALLOWLIST: readonly AllowedLibrary[] = [];

/** Modules Kiosko gives every plugin (sdk-resolver.ts): they are Kiosko's, not the plugin's, code. */
export const HOST_MODULES = ['@kiosko/sdk', '@loksly/lcd-canvas-kit', '@loksly/weather-astro', '@napi-rs/canvas'];

const MAX_EVIDENCE = 8;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 2000;

const NET_MODULES = new Set(['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns']);
const NET_PACKAGES = new Set(['undici', 'ws', 'node-fetch', 'axios', 'got', 'ky', 'cross-fetch', 'isomorphic-fetch', 'isomorphic-ws', 'socket.io-client', 'mqtt', 'eventsource', 'superagent', 'needle', 'phin', 'request', 'ssh2', '@grpc/grpc-js', 'nodemailer', 'pg', 'mysql2', 'mongodb', 'ioredis', 'redis']);
const EXEC_MODULES = new Set(['child_process', 'cluster']);
const EXEC_PACKAGES = new Set(['execa', 'cross-spawn', 'shelljs', 'zx', 'node-pty']);
const NATIVE_PACKAGES = new Set(['bindings', 'node-gyp-build', 'node-pre-gyp', '@mapbox/node-pre-gyp', 'prebuild-install', 'ffi-napi', 'koffi', 'node-pty']);
const FS_MODULES = new Set(['fs', 'fs/promises']);
/** Environment variables of the system itself: where home is, the search path, the language. Reading them needs no word. */
const SYSTEM_ENV = /^(HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|PATH|Path|PATHEXT|ComSpec|COMSPEC|SystemRoot|SYSTEMROOT|windir|WINDIR|ProgramFiles|ProgramFiles\(x86\)|ProgramData|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|USER|USERNAME|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|NODE_ENV|NODE_DEBUG|DEBUG|NO_COLOR|FORCE_COLOR|CI|XDG_[A-Z_]+|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|HOSTNAME|PWD)$/;
/** Where file paths of a machine start (absolute Unix roots that aren't web paths, the home folder, a drive). */
const FS_ROOT = /^(?:~[\\/]|\/(?:proc|sys|dev|etc|var|home|Users|root|run|tmp|mnt|media|opt|srv|Library|System|Applications|private|usr|boot|snap)(?:\/|$)|[A-Za-z]:\\|%[A-Za-z_]+%\\)/;
/** Paths every program may name: nothing to declare. */
/** Sockets and files of services a plugin talks to: covered by declaring the service (`devices`) or its program (`exec`). */
const SERVICE_PATHS: { re: RegExp; names: string[] }[] = [
  { re: /^\/(?:var\/)?run\/docker\.sock$/, names: ['docker', 'podman'] },
  { re: /^\/(?:var\/)?run\/podman\/podman\.sock$/, names: ['podman', 'docker'] },
  { re: /^\/(?:var\/)?run\/dbus\//, names: ['dbus', 'bluetooth', 'mpris', 'upower', 'busctl', 'gdbus'] },
  { re: /^\/(?:var\/)?run\/systemd\//, names: ['systemctl', 'journald', 'journalctl'] },
  { re: /^\/var\/log\/journal/, names: ['journald', 'journalctl'] },
];
const INERT_PATHS = /^(?:\/|[A-Za-z]:\/?|\/(?:dev\/(?:null|zero|u?random|stdin|stdout|stderr|tty|fd\/\d+)|tmp\/?|proc\/self(?:\/[a-z]+)?|etc\/(?:localtime|timezone|os-release|hostname|machine-id|mime\.types)|usr\/share\/zoneinfo\/?))$/;
/** Words of a sentence after a path ("/dev/sda1 at 92 % on proxmox"): a text that mentions a path, not one. */
const PROSE = (s: string) => {
  const words = s.trim().split(/\s+/);
  return words.length >= 3 && words.slice(1).some((w) => !/[\\/]/.test(w));
};

const NODE_BUILTINS = new Set(['fs', 'http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'child_process', 'cluster', 'vm', 'worker_threads', 'module', 'os', 'path', 'url', 'util', 'crypto', 'zlib', 'stream', 'events', 'buffer', 'process', 'timers', 'perf_hooks', 'string_decoder', 'readline', 'assert', 'querystring', 'inspector', 'wasi', 'v8', 'async_hooks', 'diagnostics_channel', 'tty', 'constants', 'punycode', 'trace_events', 'sqlite', 'test']);
/** `node:fs/promises` → `fs/promises`, `https` → `https`; null for a package. */
const builtin = (spec: string): string | null => {
  const s = spec.replace(/^node:/, '');
  const base = s.split('/')[0]!;
  if (!spec.startsWith('node:') && !NODE_BUILTINS.has(base)) return null;
  return s === 'fs/promises' ? s : base;
};
const packageOf = (spec: string): string => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!);

interface Hit {
  kind: AuditKind;
  /** What it concerns (a module, a path, a variable). */
  item: string;
  what: string;
  line: number;
  confidence: AuditConfidence;
  /** Not a capability to declare (see `AuditFinding.status`). */
  note?: boolean;
  /**
   * A path an option offers (its default or placeholder): `path`, on an
   * option marked `risk: "path"` or `format: "path"` (the user's to change,
   * and the manifest lists it); `text`, on another option.
   */
  option?: 'path' | 'text';
}

/** The bundle's mark the line is under (the file it came from), if any. */
function markerAt(markers: Marker[], line: number): string | null {
  let lo = 0;
  let hi = markers.length - 1;
  let found: Marker | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (markers[mid]!.line <= line) {
      found = markers[mid]!;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found?.path ?? null;
}

/** Whose code each line is, from the bundle's marks. */
function originOf(markers: Marker[], line: number, fallback: string): string {
  const path = markerAt(markers, line);
  if (path === null) return fallback;
  const nm = path.lastIndexOf('node_modules/');
  return nm < 0 ? 'plugin' : packageOf(path.slice(nm + 'node_modules/'.length));
}

const isMember = (t: Token[], i: number) => i > 0 && t[i - 1]!.type === 'punct' && (t[i - 1]!.value === '.' || t[i - 1]!.value === '?.');
const is = (t: Token | undefined, type: Token['type'], value?: string) => !!t && t.type === type && (value === undefined || t.value === value);
/** A literal string: a string, or a template without substitutions. */
const literal = (t: Token | undefined) => !!t && (t.type === 'string' || (t.type === 'template' && !t.dynamic));

/** The index of the `)` closing the `(` at `open`, or -1. */
function closing(t: Token[], open: number): number {
  let depth = 0;
  for (let k = open; k < t.length && k < open + 4000; k++) {
    const v = t[k]!;
    if (v.type !== 'punct') continue;
    if (v.value === '(' || v.value === '[' || v.value === '{') depth++;
    else if (v.value === ')' || v.value === ']' || v.value === '}') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/** `name(…) {`: a method or function being defined, not called. */
function isDefinition(t: Token[], i: number): boolean {
  const prev = t[i - 1];
  if (is(prev, 'name', 'function') || is(prev, 'name', 'async') && is(t[i - 2], 'name', 'function')) return true;
  if (!is(t[i + 1], 'punct', '(')) return false;
  const end = closing(t, i + 1);
  if (end < 0 || !is(t[end + 1], 'punct', '{')) return false;
  return !prev || (prev.type === 'punct' && ['{', ',', '}', ';', '*'].includes(prev.value)) || (prev.type === 'name' && ['async', 'static', 'get', 'set'].includes(prev.value));
}

/** `{ name: …}` or `{ name, …}`: an object's key, not the global. */
const isKey = (t: Token[], i: number) => is(t[i + 1], 'punct', ':') && !!t[i - 1] && t[i - 1]!.type === 'punct' && ['{', ','].includes(t[i - 1]!.value);

/** Names a file declares (`function fetch`, `const WebSocket =`, `import { fetch }`): those shadow the global. */
function declaredNames(t: Token[]): Set<string> {
  const out = new Set<string>();
  for (let i = 1; i < t.length; i++) {
    const p = t[i - 1]!;
    if (t[i]!.type === 'name' && p.type === 'name' && ['function', 'const', 'let', 'var', 'class'].includes(p.value)) out.add(t[i]!.value);
  }
  return out;
}

/** The string arguments right after `start` (inside a call), until one isn't: `".aimonitor", "sessions"`. */
function stringArgs(t: Token[], start: number, end: number): string[] {
  const out: string[] = [];
  for (let k = start; k < end; k++) {
    const v = t[k]!;
    if (is(v, 'punct', ',')) continue;
    if (literal(v) && (is(t[k + 1], 'punct', ',') || k + 1 === end)) out.push(v.value);
    else break;
  }
  return out;
}

/**
 * The token ranges of `demo` functions (sample data for the gallery: made-up
 * paths and names, never read): `demo(ctx) { … }`, `demo: (ctx) => ({ … })`.
 */
function demoRanges(t: Token[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < t.length; i++) {
    const v = t[i]!;
    if (v.type !== 'name' || !/^(demo|sample)/i.test(v.value) || isMember(t, i)) continue;
    let k = i + 1;
    if (is(t[k], 'punct', '=')) k++;
    if (is(t[k], 'punct', ':')) k++;
    if (is(t[k], 'name', 'async')) k++;
    if (is(t[k], 'name', 'function')) k++;
    if (is(t[k], 'punct', '(')) k = closing(t, k) + 1;
    else if (t[k]?.type === 'name') k++;
    else continue;
    if (k <= 0) continue;
    if (is(t[k], 'punct', '=>')) k++;
    if (!is(t[k], 'punct', '{') && !is(t[k], 'punct', '(')) continue;
    const end = closing(t, k);
    if (end > k) out.push([k, end]);
  }
  return out;
}

/** What one file's code does. */
export function scanCode(code: string, o: { fallbackOrigin?: string } = {}): { hits: (Hit & { origin: string })[]; usesFs: boolean } {
  const { tokens: t, markers } = tokenize(code);
  const fallback = o.fallbackOrigin ?? (markers.length ? 'plugin' : 'unmarked');
  const hits: (Hit & { origin: string })[] = [];
  const own = declaredNames(t);
  let usesFs = false;
  const add = (h: Hit) => {
    const origin = originOf(markers, h.line, fallback);
    // Code we can't tell the owner of is never surer than medium.
    const confidence: AuditConfidence = origin === 'plugin' ? h.confidence : h.confidence === 'high' ? 'medium' : h.confidence;
    hits.push({ ...h, origin, confidence });
  };
  const moduleUse = (spec: string, line: number, how: string) => {
    if (HOST_MODULES.includes(packageOf(spec))) return;
    const b = builtin(spec);
    const what = `${how} "${spec}"`;
    if (b) {
      if (NET_MODULES.has(b)) add({ kind: 'network', item: `node:${b}`, what, line, confidence: 'high' });
      else if (EXEC_MODULES.has(b)) add({ kind: 'exec', item: `node:${b}`, what, line, confidence: 'high' });
      else if (b === 'vm') add({ kind: 'dynamic-code', item: 'node:vm', what, line, confidence: 'high' });
      else if (b === 'wasi') add({ kind: 'native', item: 'node:wasi', what, line, confidence: 'high' });
      if (FS_MODULES.has(b)) usesFs = true;
      return;
    }
    if (/\.node$/.test(spec)) add({ kind: 'native', item: spec, what, line, confidence: 'high' });
    const pkg = packageOf(spec);
    if (NET_PACKAGES.has(pkg)) add({ kind: 'network', item: pkg, what, line, confidence: 'high' });
    if (EXEC_PACKAGES.has(pkg)) add({ kind: 'exec', item: pkg, what, line, confidence: 'high' });
    if (NATIVE_PACKAGES.has(pkg)) add({ kind: 'native', item: pkg, what, line, confidence: 'high' });
  };
  // Names standing for the home folder (`const home = homedir()`), for paths joined to it.
  const homeNames = new Set<string>();
  const isHomeAt = (k: number): number => {
    // homedir() / os.homedir() / process.env.HOME / process.env.USERPROFILE / a name bound to one: returns the index after it, or -1.
    const v = t[k];
    if (!v || v.type !== 'name') return -1;
    if (v.value === 'homedir' && is(t[k + 1], 'punct', '(') && is(t[k + 2], 'punct', ')')) return k + 3;
    if ((v.value === 'os' || v.value === 'import_os' || /^os\d*$/.test(v.value)) && is(t[k + 1], 'punct', '.') && is(t[k + 2], 'name', 'homedir') && is(t[k + 3], 'punct', '(')) return k + 5;
    if (v.value === 'process' && is(t[k + 2], 'name', 'env') && is(t[k + 3], 'punct', '.') && (is(t[k + 4], 'name', 'HOME') || is(t[k + 4], 'name', 'USERPROFILE'))) return k + 5;
    if (homeNames.has(v.value) && !is(t[k + 1], 'punct', '.') && !is(t[k + 1], 'punct', '(')) return k + 1;
    return -1;
  };
  const demo = demoRanges(t);
  // Sample data, in a function or a file of its own (`// src/demo.ts`): made-up paths, never read.
  const demoFile = (line: number) => /(^|\/)(demo|demos|samples?|fixtures?|mocks?)(\.|\/)/i.test(markerAt(markers, line) ?? '');
  const inDemo = (k: number) => demoFile(t[k]!.line) || demo.some(([a, b]) => k > a && k < b);
  const pathHit = (path: string, line: number, what = `"${path}"`, o: { confidence?: AuditConfidence; option?: 'path' | 'text' } = {}) => {
    if (INERT_PATHS.test(path) || path === '~') return;
    // One segment (`/dev`, `/home`, `~/`): a prefix to compare or join to, not a file.
    const segments = path.replace(/^~/, '').split('/').filter(Boolean).length;
    const confidence = segments <= 1 ? 'low' : (o.confidence ?? 'high');
    add({ kind: 'files', item: path, what, line, confidence, ...(o.option ? { option: o.option } : {}) });
  };
  /** A string or template that may be a path of the machine, with what is around it. */
  const literalPath = (k: number) => {
    const v = t[k]!;
    // A template: its text up to the first substitution.
    const text = v.type === 'template' && v.dynamic ? v.value.slice(0, Math.max(0, v.value.length)) : v.value;
    if (text.length >= 240 || text.includes('\n') || text.includes('://') || !FS_ROOT.test(text) || PROSE(text) || inDemo(k)) return;
    const path = text.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
    const prev = t[k - 1];
    const prev2 = t[k - 2];
    // Emscripten's file system lives in memory (FS.mkdir("/home")).
    if (is(prev, 'punct', '(') && prev2?.type === 'name' && is(t[k - 3], 'punct', '.') && is(t[k - 4], 'name', 'FS')) return;
    // An option's default or placeholder: on a field marked as a path, the user's to change.
    if (is(prev, 'punct', ':') && prev2?.type === 'name' && ['default', 'placeholder', 'example', 'examples', 'help', 'hint'].includes(prev2.value)) {
      const near = t.slice(Math.max(0, k - 30), k + 30);
      const pathField = near.some((x, j) => x.type === 'name' && (x.value === 'risk' || x.value === 'format') && is(near[j + 1], 'punct', ':') && near[j + 2]?.type === 'string' && near[j + 2]!.value === 'path');
      if (pathField) return pathHit(path, v.line, `option ${prev2.value} "${text}"`, { option: 'path' });
      return pathHit(path, v.line, `${prev2.value}: "${text}"`, { confidence: prev2.value === 'default' ? 'medium' : 'low', option: 'text' });
    }
    // Compared with (`dev.startsWith("/dev/")`): a test on a path, not a read.
    const compared = (is(prev, 'punct', '(') && prev2?.type === 'name' && ['startsWith', 'endsWith', 'includes', 'indexOf', 'replace', 'replaceAll', 'split', 'match'].includes(prev2.value)) || ['===', '!==', '==', '!='].includes(prev?.value ?? '') || ['===', '!==', '==', '!='].includes(t[k + 1]?.value ?? '');
    // `/run/user/${uid}`: only a root is fixed.
    const shallow = v.type === 'template' && v.dynamic && path.replace(/^~/, '').split('/').filter(Boolean).length <= 2;
    pathHit(path, v.line, v.type === 'template' && v.dynamic ? `\`${text}…\`` : `"${text}"`, compared || shallow ? { confidence: 'low' } : {});
  };

  for (let i = 0; i < t.length; i++) {
    const v = t[i]!;
    const next = t[i + 1];
    if (v.type === 'string' || v.type === 'template') {
      // `from "x"`, `import "x"`: a module.
      const prev = t[i - 1];
      if (v.type === 'string' && (is(prev, 'name', 'from') || (is(prev, 'name', 'import') && !isMember(t, i - 1)))) {
        moduleUse(v.value, v.line, 'import');
        continue;
      }
      literalPath(i);
      continue;
    }
    if (v.type !== 'name') continue;
    const name = v.value;
    const member = isMember(t, i);

    // import(…) and require(…).
    if ((name === 'import' && !member && is(next, 'punct', '(')) || (/^_*require\d*$/.test(name) && !member && is(next, 'punct', '(') && !isDefinition(t, i))) {
      const arg = t[i + 2];
      if (literal(arg) && (is(t[i + 3], 'punct', ')') || is(t[i + 3], 'punct', ','))) moduleUse(arg!.value, v.line, name === 'import' ? 'import()' : 'require()');
      else if (!is(arg, 'punct', ')')) add({ kind: 'dynamic-code', item: `${name === 'import' ? 'import' : 'require'}(<computed>)`, what: `${name === 'import' ? 'import' : name}() of a computed name`, line: v.line, confidence: 'high' });
      continue;
    }
    if (member) {
      // process.dlopen, process.binding.
      if ((name === 'dlopen' || name === 'binding' || name === '_linkedBinding') && is(t[i - 2], 'name', 'process')) {
        // process.binding("constants"): numbers, nothing to run.
        const arg = literal(t[i + 2]) ? t[i + 2]!.value : null;
        const inert = name !== 'dlopen' && arg !== null && ['constants', 'natives', 'config', 'util', 'buffer'].includes(arg);
        add({ kind: 'native', item: `process.${name}${arg ? `("${arg}")` : ''}`, what: `process.${name}(${arg ? `"${arg}"` : ''})`, line: v.line, confidence: inert ? 'low' : 'high' });
      }
      // globalThis.fetch, window.WebSocket.
      if ((name === 'fetch' || name === 'WebSocket' || name === 'EventSource') && ['globalThis', 'window', 'self', 'global'].includes(t[i - 2]?.value ?? '')) add({ kind: 'network', item: name, what: `${t[i - 2]!.value}.${name}`, line: v.line, confidence: 'high' });
      continue;
    }

    switch (name) {
      case 'fetch': {
        if (isKey(t, i) || isDefinition(t, i) || is(t[i - 1], 'name', 'function')) break;
        const call = is(next, 'punct', '(');
        if (own.has('fetch')) add({ kind: 'network', item: 'fetch', what: call ? 'fetch() (a fetch of its own?)' : 'fetch', line: v.line, confidence: 'low' });
        else if (call) add({ kind: 'network', item: 'fetch', what: 'fetch()', line: v.line, confidence: 'high' });
        else if (is(t[i - 1], 'name', 'typeof')) add({ kind: 'network', item: 'fetch', what: 'typeof fetch', line: v.line, confidence: 'low' });
        else add({ kind: 'network', item: 'fetch', what: 'fetch (passed on)', line: v.line, confidence: 'medium' });
        break;
      }
      case 'WebSocket':
      case 'EventSource':
      case 'XMLHttpRequest': {
        if (isKey(t, i) || own.has(name)) break;
        if (is(t[i - 1], 'name', 'new')) add({ kind: 'network', item: name, what: `new ${name}()`, line: v.line, confidence: 'high' });
        else add({ kind: 'network', item: name, what: name, line: v.line, confidence: 'low' });
        break;
      }
      case 'createHttp':
        // The SDK's HTTP client: Kiosko's code, but the plugin's requests.
        if (is(next, 'punct', '(') && !isDefinition(t, i)) add({ kind: 'network', item: 'createHttp', what: 'createHttp() (the SDK\'s HTTP client)', line: v.line, confidence: 'high' });
        break;
      case 'eval':
        if (is(next, 'punct', '(') && !isDefinition(t, i) && !isKey(t, i) && !own.has('eval')) {
          const lit = literal(t[i + 2]) && is(t[i + 3], 'punct', ')');
          add({ kind: 'dynamic-code', item: 'eval', what: lit ? `eval("${t[i + 2]!.value.slice(0, 40)}")` : 'eval()', line: v.line, confidence: lit ? 'low' : 'high' });
        }
        break;
      case 'Function': {
        if (!is(next, 'punct', '(') || own.has('Function')) break;
        const end = closing(t, i + 1);
        const args = end > 0 ? t.slice(i + 2, end).filter((x) => !is(x, 'punct', ',')) : [];
        // `Function("return this")()`: a fixed text, the old way to reach the global object.
        const fixed = args.length > 0 && args.every(literal);
        const made = is(t[i - 1], 'name', 'new') || !is(t[i - 1], 'punct', '.');
        if (made) add({ kind: 'dynamic-code', item: 'Function', what: fixed ? `Function("${args.map((a) => a.value).join('", "').slice(0, 40)}")` : 'new Function()', line: v.line, confidence: fixed ? 'low' : 'high' });
        break;
      }
      case 'setTimeout':
      case 'setInterval':
        if (is(next, 'punct', '(') && (t[i + 2]?.type === 'string')) add({ kind: 'dynamic-code', item: name, what: `${name}("…")`, line: v.line, confidence: 'high' });
        break;
      case 'process': {
        if (!is(next, 'punct', '.') || !is(t[i + 2], 'name', 'env')) break;
        const after = t[i + 3];
        if (is(after, 'punct', '.') && t[i + 4]?.type === 'name') {
          const env = t[i + 4]!.value;
          add({ kind: 'env', item: env, what: `process.env.${env}`, line: v.line, confidence: 'high' });
        } else if (is(after, 'punct', '[') && literal(t[i + 4]) && is(t[i + 5], 'punct', ']')) {
          add({ kind: 'env', item: t[i + 4]!.value, what: `process.env["${t[i + 4]!.value}"]`, line: v.line, confidence: 'high' });
        } else if (is(t[i - 1], 'punct', '=') && is(t[i - 2], 'punct', '}')) {
          // const { A, B: b = 1 } = process.env
          let depth = 0;
          let k = i - 2;
          for (; k >= 0; k--) {
            if (is(t[k], 'punct', '}')) depth++;
            else if (is(t[k], 'punct', '{') && --depth === 0) break;
          }
          for (let j = k + 1; j < i - 2; j++) {
            if (t[j]!.type === 'name' && (is(t[j - 1], 'punct', '{') || is(t[j - 1], 'punct', ','))) add({ kind: 'env', item: t[j]!.value, what: `{ ${t[j]!.value} } = process.env`, line: v.line, confidence: 'high' });
          }
        } else if (is(after, 'punct', '[')) {
          add({ kind: 'env', item: '*', what: 'process.env[<computed>]', line: v.line, confidence: 'medium', note: true });
        } else {
          add({ kind: 'env', item: '*', what: 'process.env (the whole environment)', line: v.line, confidence: 'medium', note: true });
        }
        break;
      }
      default:
        break;
    }

    // Paths joined to the home folder: join(homedir(), ".ssh"), resolve(home, ".config", "x").
    if ((name === 'join' || name === 'resolve') && is(next, 'punct', '(')) {
      const end = closing(t, i + 1);
      const after = end > 0 ? isHomeAt(i + 2) : -1;
      if (after > 0) {
        const parts = stringArgs(t, after, end);
        if (parts.length) pathHit(`~/${parts.join('/').replace(/\\/g, '/').replace(/^\/+/, '')}`, v.line, `${name}(<home>, ${parts.map((p) => `"${p}"`).join(', ')})`);
      }
    }
    // const home = homedir();
    if (is(next, 'punct', '=') && isHomeAt(i + 2) > 0 && is(t[i - 1], 'name') && ['const', 'let', 'var'].includes(t[i - 1]!.value)) homeNames.add(name);
  }
  return { hits, usesFs };
}

/** Whether a declared `files` entry covers `path` (both with `~` for the home folder). */
function covers(entry: string, path: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^~(?=\/|$)/, '~').replace(/\/+$/, '');
  const e = norm(entry);
  const p = norm(path);
  return p === e || p.startsWith(`${e}/`) || e.startsWith(`${p}/`);
}

const MESSAGES: Record<AuditKind, { undeclared: string; declared: string }> = {
  network: { undeclared: 'contacts the network, and `permissions.network` is empty', declared: 'contacts the network (declared)' },
  exec: { undeclared: 'runs programs, and `permissions.exec` is empty', declared: 'runs programs (declared)' },
  files: { undeclared: 'names files outside its own folders that `permissions.files` doesn\'t list', declared: 'reads files outside its own folders (declared)' },
  'dynamic-code': { undeclared: 'makes code from text at run time (eval, new Function, import() of a computed name): what it runs can\'t be read here', declared: '' },
  env: { undeclared: 'reads environment variables that `permissions.env` doesn\'t list', declared: 'reads environment variables (declared)' },
  native: { undeclared: 'loads native code (an addon), which no permission fences; declare it with `devices: ["native"]`', declared: 'loads native code (declared)' },
};

/** Builds the findings of `hits` against `declared`. */
function judge(hits: (Hit & { origin: string; file: string })[], declared: Permissions, allowlist: readonly AllowedLibrary[]): AuditFinding[] {
  const out: AuditFinding[] = [];
  const allowed = (h: { kind: AuditKind; origin: string }) => {
    const pkg = h.origin.replace(/^dependency /, '');
    return allowlist.find((a) => a.package === pkg && a.kinds.includes(h.kind));
  };
  const make = (kind: AuditKind, status: AuditFinding['status'], hs: typeof hits, message: string, reason?: string) => {
    if (!hs.length) return;
    const sorted = [...hs].sort((a, b) => RANK[b.confidence] - RANK[a.confidence] || (a.origin === 'plugin' ? -1 : 0) - (b.origin === 'plugin' ? -1 : 0));
    const confidence = sorted[0]!.confidence;
    const level = status === 'undeclared' && confidence !== 'low' ? 'warn' : 'info';
    const seen = new Set<string>();
    const evidence: AuditEvidence[] = [];
    for (const h of sorted) {
      const key = `${h.file}:${h.line}:${h.what}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (evidence.length < MAX_EVIDENCE) evidence.push({ file: h.file, line: h.line, what: h.what, origin: h.origin, confidence: h.confidence });
    }
    out.push({ kind, status, level, confidence, message: level === 'info' && status === 'undeclared' ? `maybe ${message}` : message, items: [...new Set(sorted.map((h) => h.item))].slice(0, 20), evidence, ...(reason ? { reason } : {}) });
  };
  for (const kind of AUDIT_KINDS) {
    const of = hits.filter((h) => h.kind === kind);
    if (!of.length) continue;
    const notes = of.filter((h) => h.note);
    const real = of.filter((h) => !h.note);
    const free = real.filter((h) => !allowed(h));
    const byAllow = real.filter((h) => allowed(h));
    for (const a of allowlist.filter((x) => x.kinds.includes(kind))) make(kind, 'allowed', byAllow.filter((h) => allowed(h) === a), `${MESSAGES[kind].declared.replace(' (declared)', '')} only in ${a.package}`, a.reason);
    if (kind === 'network' || kind === 'exec') {
      const isDeclared = !!declared[kind]?.length;
      make(kind, isDeclared ? 'declared' : 'undeclared', free, MESSAGES[kind][isDeclared ? 'declared' : 'undeclared']);
    } else if (kind === 'files') {
      const list = declared.files ?? [];
      const execs = new Set((declared.exec ?? []).filter((x) => x !== 'user'));
      // A program's own path (`/usr/bin/nvidia-smi`) is about running it, which `exec` says.
      const files = free.filter((h) => !execs.has(h.item.split('/').pop() ?? ''));
      const service = (h: { item: string }) => SERVICE_PATHS.find((x) => x.re.test(h.item))?.names.some((n) => (declared.devices ?? []).includes(n) || (declared.exec ?? []).includes(n));
      const ok = (h: { item: string }) => list.some((e) => covers(e, h.item)) || !!service(h);
      // A path offered in an option is the user's: declared by the option's `risk: "path"`, or by `files: ["user"]`.
      const options = files.filter((h) => h.option === 'path' || (h.option === 'text' && list.includes('user')));
      const fixed = files.filter((h) => !options.includes(h));
      make(kind, 'declared', fixed.filter(ok), MESSAGES.files.declared);
      make(kind, 'declared', options, 'offers paths of the machine in options marked `risk: "path"` (the user\'s to change)');
      make(kind, 'undeclared', fixed.filter((h) => !ok(h)), MESSAGES.files.undeclared);
    } else if (kind === 'env') {
      const list = declared.env ?? [];
      const named = free.filter((h) => !SYSTEM_ENV.test(h.item));
      make(kind, 'declared', named.filter((h) => list.includes(h.item)), MESSAGES.env.declared);
      make(kind, 'undeclared', named.filter((h) => !list.includes(h.item)), MESSAGES.env.undeclared);
      make(kind, 'note', notes, 'reads the environment as a whole (usually to pass it on to the programs it runs)');
    } else if (kind === 'native') {
      const isDeclared = (declared.devices ?? []).includes('native');
      make(kind, isDeclared ? 'declared' : 'undeclared', free, MESSAGES.native[isDeclared ? 'declared' : 'undeclared']);
    } else {
      make(kind, 'undeclared', free, MESSAGES[kind].undeclared);
    }
  }
  return out;
}

/**
 * Audits a set of files (path → content; JavaScript is read, the rest
 * ignored). `declared`: its permissions. `origins`: whose each file is when
 * it isn't the plugin's (`dependency ws`).
 */
export function auditFiles(files: Map<string, string>, declared: Permissions, o: { origins?: Map<string, string>; allowlist?: readonly AllowedLibrary[] } = {}): Pick<AuditReport, 'findings' | 'undeclared' | 'files' | 'bytes'> {
  const hits: (Hit & { origin: string; file: string })[] = [];
  let bytes = 0;
  const read: string[] = [];
  for (const [file, code] of files) {
    if (!/\.[cm]?js$/.test(file)) continue;
    read.push(file);
    bytes += code.length;
    const dep = o.origins?.get(file);
    const { hits: h, usesFs } = scanCode(code, dep ? { fallbackOrigin: dep } : {});
    for (const x of h) {
      // A path in a file that never touches the file system is only text.
      const confidence = x.kind === 'files' && !usesFs ? 'low' : dep && x.confidence === 'high' ? 'medium' : x.confidence;
      hits.push({ ...x, file, confidence, origin: dep ?? x.origin });
    }
  }
  const findings = judge(hits, declared, o.allowlist ?? AUDIT_ALLOWLIST);
  return { findings, undeclared: [...new Set(findings.filter((f) => f.level === 'warn').map((f) => f.kind))], files: read, bytes };
}

/** Folders whose files travel with a package for people, not for Kiosko: scripts to copy into other programs, examples. */
const DOC_DIR = /^(\.\/)?(docs?|examples?)(\/|$)/;

/**
 * Whether any of `code` loads a file from a documentation folder (a relative
 * import or require through `docs/`, `examples/`…). Those folders are left
 * out of an audit because Kiosko never runs them; once the plugin's own code
 * loads one, it runs, and it is read like the rest.
 */
export function loadsDocs(code: Iterable<string>): boolean {
  const spec = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"`])(\.{1,2}\/[^'"`]*)\1/g;
  for (const text of code) {
    for (const m of text.matchAll(spec)) if (/(^|\/)(docs?|examples?)\//.test(m[2]!)) return true;
  }
  return false;
}

/** The published files of a package folder: `files` of its package.json, else all but sources, tests and node_modules. */
function packageFiles(root: string, pkg: Record<string, any>, budget: { files: number; bytes: number; skipped: string[] }): Map<string, string> {
  const out = new Map<string, string>();
  const skipDir = /^(node_modules|\.git|\.github|src|test|tests|__tests__|docs?|examples?|coverage|\.[^.].*)$/;
  const walk = (dir: string, top: boolean) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (name === 'node_modules' || (!top && /^(test|tests|__tests__)$/.test(name)) || (top && skipDir.test(name))) continue;
        walk(full, false);
      } else if (/\.[cm]?js$/.test(name) && !/\.test\.[cm]?js$/.test(name)) {
        const rel = relative(root, full).split(sep).join('/');
        if (st.size > MAX_FILE_BYTES || budget.files >= MAX_FILES || budget.bytes + st.size > MAX_TOTAL_BYTES) {
          budget.skipped.push(`${rel} (too big)`);
          continue;
        }
        budget.files++;
        budget.bytes += st.size;
        out.set(rel, readFileSync(full, 'utf8'));
      }
    }
  };
  const listed = Array.isArray(pkg.files) ? (pkg.files as unknown[]).filter((x): x is string => typeof x === 'string') : null;
  if (listed) {
    for (const f of listed) {
      // Documentation travels with the package (scripts to copy into other programs, examples): Kiosko never runs it
      // (auditPlugin reads it after all when the plugin's code loads from it).
      if (DOC_DIR.test(f)) continue;
      const full = resolve(root, f.replace(/\/\*\*?.*$/, ''));
      if (!full.startsWith(root) || !existsSync(full)) continue;
      if (statSync(full).isDirectory()) {
        const sub = packageFiles(full, {}, budget);
        for (const [k, v] of sub) out.set(`${relative(root, full).split(sep).join('/')}/${k}`, v);
      } else if (/\.[cm]?js$/.test(full)) {
        out.set(relative(root, full).split(sep).join('/'), readFileSync(full, 'utf8'));
      }
    }
    // The entry point, wherever it is.
    for (const e of [pkg.kiosko?.plugin, pkg.main].filter((x): x is string => typeof x === 'string')) {
      const full = resolve(root, e);
      const rel = relative(root, full).split(sep).join('/');
      if (full.startsWith(root) && existsSync(full) && !out.has(rel)) out.set(rel, readFileSync(full, 'utf8'));
    }
  } else walk(root, true);
  return out;
}

/** Where `name` is installed for code in `from`: the nearest node_modules up the tree. */
function findInstalled(from: string, name: string): string | null {
  let dir = from;
  for (;;) {
    const p = join(dir, 'node_modules', ...name.split('/'));
    if (existsSync(join(p, 'package.json'))) return p;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const readJson = (p: string): Record<string, any> | null => {
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as Record<string, any>;
  } catch {
    return null;
  }
};

/**
 * Audits a plugin folder (as installed: its built code and the runtime
 * dependencies npm put beside it, not its sources nor its dev tools).
 * `permissions`: what it declares, when the definition is at hand (`kiosko
 * plugins check`); else read from its kiosko-manifest.json.
 */
export function auditPlugin(dir: string, o: { permissions?: Permissions } = {}): AuditReport {
  const root = resolve(dir);
  const pkg = readJson(join(root, 'package.json')) ?? {};
  const manifest = readJson(join(root, 'kiosko-manifest.json'));
  const declared: Permissions = o.permissions ?? (manifest?.permissions as Permissions | undefined) ?? {};
  const declaredFrom: AuditReport['declaredFrom'] = o.permissions ? 'definition' : manifest?.permissions ? 'manifest' : 'none';
  const budget = { files: 0, bytes: 0, skipped: [] as string[] };
  const files = packageFiles(root, pkg, budget);
  // Its documentation folders too, if its code loads from them (as auditTarball does).
  if (loadsDocs(files.values())) {
    for (const d of ['docs', 'doc', 'examples', 'example']) {
      const full = join(root, d);
      if (!existsSync(full) || !statSync(full).isDirectory()) continue;
      for (const [k, v] of packageFiles(full, {}, budget)) files.set(`${d}/${k}`, v);
    }
  }
  const origins = new Map<string, string>();
  // Its runtime dependencies (not bundled, so installed beside it), and theirs.
  const seen = new Set<string>();
  const queue: { name: string; from: string; depth: number }[] = Object.keys(pkg.dependencies ?? {}).map((name) => ({ name, from: root, depth: 0 }));
  while (queue.length) {
    const { name, from, depth } = queue.shift()!;
    if (seen.has(name) || HOST_MODULES.includes(name)) continue;
    seen.add(name);
    const at = findInstalled(from, name);
    if (!at) {
      budget.skipped.push(`dependency ${name} (not installed)`);
      continue;
    }
    const dpkg = readJson(join(at, 'package.json')) ?? {};
    if (dpkg.gypfile || existsSync(join(at, 'binding.gyp'))) files.set(`node_modules/${name}/binding.gyp`, `require("${name}.node")`);
    for (const [k, v] of packageFiles(at, { ...dpkg, files: undefined }, budget)) {
      const key = `node_modules/${name}/${k}`;
      files.set(key, v);
      origins.set(key, `dependency ${name}`);
    }
    if (depth < 4) for (const d of Object.keys(dpkg.dependencies ?? {})) queue.push({ name: d, from: at, depth: depth + 1 });
  }
  const r = auditFiles(files, declared, { origins });
  return {
    ...(typeof manifest?.id === 'string' ? { id: manifest.id } : typeof pkg.kiosko?.id === 'string' ? { id: pkg.kiosko.id } : typeof pkg.name === 'string' ? { id: String(pkg.name).replace(/^@[^/]+\//, '').replace(/^kiosko-plugin-/, '') } : {}),
    ...(typeof pkg.name === 'string' ? { package: pkg.name } : {}),
    ...(typeof pkg.version === 'string' ? { version: pkg.version } : {}),
    declared,
    declaredFrom,
    ...r,
    skipped: budget.skipped,
  };
}

/**
 * Audits a package's tarball (what npm would install), read in memory:
 * the store's index does this for every release. Dependencies not bundled
 * aren't in it; they are listed in `skipped`.
 */
export function auditTarball(tgz: Buffer, o: { permissions?: Permissions } = {}): AuditReport {
  const tar = readTarGz(tgz, (p) => /\.[cm]?js$/.test(p) || /^[^/]+\/(package|kiosko-manifest)\.json$/.test(p));
  const files = new Map<string, string>();
  const docs = new Map<string, string>();
  let pkg: Record<string, any> = {};
  let manifest: Record<string, any> | null = null;
  for (const [path, bytes] of tar.files) {
    const rel = path.replace(/^[^/]+\//, '');
    if (rel === 'package.json') pkg = JSON.parse(bytes.toString('utf8')) as Record<string, any>;
    else if (rel === 'kiosko-manifest.json') manifest = JSON.parse(bytes.toString('utf8')) as Record<string, any>;
    else if (!/(^|\/)(test|tests|__tests__|node_modules)\//.test(rel) && !/\.test\.[cm]?js$/.test(rel)) (DOC_DIR.test(rel) ? docs : files).set(rel, bytes.toString('utf8'));
  }
  // Documentation folders as auditPlugin has them: left out, unless the plugin's code loads from them.
  if (loadsDocs(files.values())) for (const [k, v] of docs) files.set(k, v);
  const declared: Permissions = o.permissions ?? (manifest?.permissions as Permissions | undefined) ?? {};
  const r = auditFiles(files, declared);
  return {
    ...(typeof manifest?.id === 'string' ? { id: manifest.id } : {}),
    ...(typeof pkg.name === 'string' ? { package: pkg.name } : {}),
    ...(typeof pkg.version === 'string' ? { version: pkg.version } : {}),
    declared,
    declaredFrom: o.permissions ? 'definition' : manifest?.permissions ? 'manifest' : 'none',
    ...r,
    skipped: Object.keys(pkg.dependencies ?? {}).filter((d) => !HOST_MODULES.includes(d)).map((d) => `dependency ${d} (not in the tarball)`),
  };
}

/** The report as lines for a terminal: warnings first, then what is declared or only possible. */
export function formatAudit(r: AuditReport, o: { all?: boolean } = {}): string[] {
  const lines: string[] = [];
  const order = (f: AuditFinding) => (f.level === 'warn' ? 0 : f.status === 'undeclared' ? 1 : f.status === 'declared' ? 2 : 3);
  for (const f of [...r.findings].sort((a, b) => order(a) - order(b))) {
    if (!o.all && f.level === 'info' && f.status !== 'undeclared') {
      lines.push(`  · ${f.kind}: ${f.message}${f.items.length ? ` (${f.items.slice(0, 6).join(', ')}${f.items.length > 6 ? '…' : ''})` : ''}`);
      continue;
    }
    lines.push(`${f.level === 'warn' ? '!' : ' '} ${f.kind}: ${f.message} [${f.confidence}]${f.reason ? ` — ${f.reason}` : ''}`);
    for (const e of f.evidence.slice(0, o.all ? MAX_EVIDENCE : 3)) lines.push(`      ${e.file}:${e.line}  ${e.what}${e.origin !== 'plugin' ? `  (${e.origin})` : ''}`);
  }
  if (r.declaredFrom === 'none') lines.push('  · no kiosko-manifest.json: it declares nothing, so anything it uses is undeclared');
  for (const s of r.skipped) lines.push(`  · not read: ${s}`);
  return lines;
}
