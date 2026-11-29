/**
 * Whether this Node can fence a plugin in a process of its own, and the
 * flags that do it (Node's permission model, docs/plugins.md "Isolation").
 *
 * What each Node line has, checked against `process.allowedNodeEnvironmentFlags`
 * rather than assumed from the version (a build may lack a flag):
 *
 * - 22.13 and later, 23.5 and later: `--permission` (before, only
 *   `--experimental-permission`), with `--allow-fs-read`, `--allow-fs-write`,
 *   `--allow-child-process`, `--allow-worker`, `--allow-addons`, `--allow-wasi`.
 *   The network is NOT fenced: a plugin can still contact any host.
 * - 25 and later (so 26, production): `--allow-net` as well, so without it
 *   sockets, DNS, `fetch` and UDP are refused. It is all or nothing: no list
 *   of hosts. A plugin that declares any host gets the whole network.
 *
 * Painting needs the canvas, a native addon, so the plugin's process starts
 * with `--allow-addons` (Node warns that it "could invalidate the permission
 * model"); it loads the canvas before the plugin's code and then turns
 * `process.dlopen` and `require` of `.node` files off (child.ts), so the
 * plugin can't load an addon of its own, unless it declares `native`.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Permissions } from '@kiosko/sdk';
import { confinePath } from '../sandbox.ts';

export interface IsolationSupport {
  /** Whether a plugin can run fenced here. */
  available: boolean;
  /** `v26.13.0`. */
  node: string;
  /** The flag that turns the permission model on. */
  flag: '--permission' | '--experimental-permission' | null;
  /** Whether the network can be refused (`--allow-net`, Node 25 and later). */
  network: boolean;
  /** Why it isn't available, for the Plugins page. */
  reason?: string;
}

/** What this Node can do (see the comment above). `flags` and `version` are for tests. */
export function isolationSupport(o: { flags?: ReadonlySet<string>; version?: string; platform?: NodeJS.Platform } = {}): IsolationSupport {
  const flags = o.flags ?? process.allowedNodeEnvironmentFlags;
  const version = o.version ?? process.version;
  // Conservative: the permission model's paths (drive letters, case, junctions) are not yet checked there.
  if ((o.platform ?? process.platform) === 'win32') return { available: false, node: version, flag: null, network: false, reason: 'isolating plugins is not yet available on Windows' };
  const has = (f: string) => flags.has(f);
  const flag = has('--permission') ? '--permission' : has('--experimental-permission') ? '--experimental-permission' : null;
  const needed = ['--allow-fs-read', '--allow-fs-write', '--allow-child-process', '--allow-addons'];
  const missing = needed.filter((f) => !has(f));
  if (!flag) return { available: false, node: version, flag: null, network: false, reason: `Node ${version} has no permission model (it needs Node 22.13 or later)` };
  if (missing.length) return { available: false, node: version, flag, network: false, reason: `Node ${version} lacks ${missing.join(', ')}` };
  // Kiosko needs a stable model: the experimental one (Node 22 before 22.13) changed between releases.
  if (flag === '--experimental-permission') return { available: false, node: version, flag, network: false, reason: `Node ${version}'s permission model is still experimental (Node 22.13 or later has the stable one)` };
  return { available: true, node: version, flag, network: has('--allow-net') };
}

/** The folders an isolated plugin's process may use. */
export interface IsolationDirs {
  /** The plugin's own folder (its package). Read only. */
  plugin: string;
  /** Kiosko's code the process runs on (core, the SDK, the drawing kit, the canvas, the fonts). Read only. */
  kiosko: string[];
  /** Its `dataDir`: read and write. */
  data: string;
  /** Its `cacheDir`: read and write (null where there is no tmpfs: `data` serves). */
  cache: string | null;
  /** More folders to read: the paths its options marked `risk: "path"` hold (`files: ["user"]`). */
  userPaths?: string[];
}

/** What an isolated plugin is let do, in words the Plugins page shows. */
export interface IsolationGrant {
  read: string[];
  write: string[];
  /** Of `read`, what it declares (`files`) and the paths its options hold: the rest is its own and Kiosko's code. */
  declared: string[];
  /** It may run programs (`exec` declared): a program it starts is not fenced. */
  exec: boolean;
  /** The network: `fenced` (refused), `open` (declared, so allowed), `unfenced` (this Node can't refuse it). */
  network: 'fenced' | 'open' | 'unfenced';
  /** It may load native addons of its own (`devices: ["native"]`). */
  native: boolean;
}

const expand = (p: string, home: string) => (p === '~' ? home : p.startsWith('~/') || p.startsWith('~\\') ? join(home, p.slice(2)) : p);

/**
 * A path and, if it is a link, where it leads (the permission model checks
 * both on the way); a folder with its separator at the end, which grants
 * what is inside.
 */
function withReal(p: string): string[] {
  const abs = resolve(p);
  const dirish = (x: string) => {
    try {
      return statSync(x).isDirectory() ? (x.endsWith(sep) ? x : `${x}${sep}`) : x;
    } catch {
      return x;
    }
  };
  try {
    const real = realpathSync(abs);
    return real === abs ? [dirish(abs)] : [dirish(abs), dirish(real)];
  } catch {
    return [dirish(abs)];
  }
}

/**
 * The Node flags that start a plugin's process: the permission model with
 * read access to its folder, Kiosko's code, its data and cache (and what it
 * declares in `files`, read only), write access to its data and cache only,
 * child processes only if it declares `exec`, the network only if it
 * declares `network` (where Node can refuse it), addons for the canvas.
 */
export function permissionArgs(perms: Permissions | undefined, dirs: IsolationDirs, support: IsolationSupport, o: { home?: string; confine?: (p: string) => string } = {}): { args: string[]; grant: IsolationGrant } {
  if (!support.available || !support.flag) throw new Error(support.reason ?? 'isolation is not available');
  // In a sandbox `~` is the sandbox's home, and a path outside it is the same path under its `outside/`
  // (sandbox.ts `confinePath`, as the file screen's folder): what it declares or its options name stays inside.
  const home = o.home ?? homedir();
  const confine = o.confine ?? ((p: string) => confinePath(p));
  const read = new Set<string>();
  const write = new Set<string>();
  const data = [dirs.data, ...(dirs.cache ? [dirs.cache] : [])];
  for (const p of [dirs.plugin, ...dirs.kiosko, ...data]) for (const x of withReal(p)) read.add(x);
  for (const p of data) for (const x of withReal(p)) write.add(x);
  const declared = new Set<string>();
  for (const f of [...(perms?.files ?? []).filter((x) => x !== 'user'), ...(dirs.userPaths ?? [])]) {
    if (!f) continue;
    const at = confine(expand(f, home));
    declared.add(at);
    for (const x of withReal(at)) read.add(x);
  }
  const exec = !!perms?.exec?.length;
  const native = (perms?.devices ?? []).includes('native');
  const wantsNet = !!perms?.network?.length;
  const args = [support.flag, ...[...read].map((p) => `--allow-fs-read=${p}`), ...[...write].map((p) => `--allow-fs-write=${p}`), '--allow-addons'];
  if (exec) args.push('--allow-child-process');
  if (support.network && wantsNet) args.push('--allow-net');
  return { args, grant: { read: [...read], write: [...write], declared: [...declared], exec, network: !support.network ? 'unfenced' : wantsNet ? 'open' : 'fenced', native } };
}

/** The package folder a file of it is in (where its package.json is). */
function packageDir(file: string): string | null {
  let dir = dirname(file);
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * Where Kiosko's own code is, for the plugin's process to read: the folders
 * of core (the process' entry and the fonts' lookup), the shared modules
 * plugins import (sdk-resolver.ts), the canvas and its native binary, and
 * the bundled fonts. In the published bundle most of these are files next
 * to the CLI, so that folder.
 */
export function kioskoCodeDirs(entry: URL | string): string[] {
  const out = new Set<string>();
  const add = (p: string | null) => p && out.add(p);
  const entryPath = typeof entry === 'string' ? entry : entry.protocol === 'file:' ? fileURLToPath(entry) : '';
  if (entryPath) add(packageDir(entryPath) ?? dirname(entryPath));
  add(packageDir(fileURLToPath(import.meta.url)));
  const req = createRequire(import.meta.url);
  for (const name of ['@kiosko/sdk', '@kiosko/core', '@loksly/lcd-canvas-kit', '@loksly/weather-astro', '@napi-rs/canvas', 'dejavu-fonts-ttf/package.json']) {
    try {
      const file = name.endsWith('/package.json') ? req.resolve(name) : fileURLToPath(import.meta.resolve(name));
      const pkg = packageDir(file);
      add(pkg);
      // The canvas' binary is a package of its own beside it (@napi-rs/canvas-linux-x64-gnu).
      if (name === '@napi-rs/canvas' && pkg) add(dirname(pkg));
    } catch {
      /* not installed separately: bundled next to the entry */
    }
  }
  // Where Node looks for them (node_modules/<name>, often a link to the real folder): it reads their package.json there.
  const from = [...out];
  for (const name of ['@kiosko/sdk', '@kiosko/core', '@loksly/lcd-canvas-kit', '@loksly/weather-astro', '@napi-rs/canvas', 'dejavu-fonts-ttf']) {
    for (const start of from) {
      let dir = start;
      for (;;) {
        const p = join(dir, 'node_modules', ...name.split('/'));
        if (existsSync(p)) {
          add(p);
          break;
        }
        const up = dirname(dir);
        if (up === dir) break;
        dir = up;
      }
    }
  }
  return [...out].map((p) => resolve(p));
}

/**
 * The folders of a plugin's runtime dependencies, as Node will find them
 * from its folder (its own node_modules, or the plugins folder's, where npm
 * hoists them), and theirs: its process reads them to load them.
 */
export function dependencyDirs(folder: string, pkg: Record<string, any>): string[] {
  const out = new Set<string>();
  const seen = new Set<string>();
  const find = (from: string, name: string): string | null => {
    let dir = from;
    for (;;) {
      const p = join(dir, 'node_modules', ...name.split('/'));
      if (existsSync(join(p, 'package.json'))) return p;
      const up = dirname(dir);
      if (up === dir) return null;
      dir = up;
    }
  };
  const queue: { name: string; from: string; depth: number }[] = Object.keys(pkg.dependencies ?? {}).map((name) => ({ name, from: folder, depth: 0 }));
  while (queue.length) {
    const { name, from, depth } = queue.shift()!;
    const at = find(from, name);
    if (!at || seen.has(at)) continue;
    seen.add(at);
    out.add(at);
    if (depth >= 8) continue;
    try {
      const dpkg = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
      for (const d of Object.keys(dpkg.dependencies ?? {})) queue.push({ name: d, from: at, depth: depth + 1 });
    } catch {
      /* no package.json to read: no more */
    }
  }
  // A folder plugin without a package.json: Node reads the one above to know it is a module.
  if (!existsSync(join(folder, 'package.json'))) out.add(join(dirname(folder), 'package.json'));
  return [...out];
}
