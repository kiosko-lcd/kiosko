/**
 * Folders Kiosko must not create: those in the kernel's pseudo-filesystems.
 *
 * A recursive `mkdir` under /proc never returns on Node 22 and 24 (procfs
 * answers ENOENT although the parent exists, and libuv's `mkdir -p` keeps
 * walking up and down), sync or async; Node 26 says ENOENT. Under /sys it
 * fails (EACCES), but nothing of Kiosko's belongs there either. So a folder
 * from the config (a Frame file screen's) or from the environment (a
 * plugin's data and cache) is checked before it is made:
 *
 *   - by name: `/proc`, `/sys` and what is in them, after resolving the path
 *     and the symlinks of the part of it that exists (`~/frames` → /proc/…);
 *   - by filesystem: the type `statfs` gives for the nearest folder that
 *     exists, procfs or sysfs, wherever they are mounted (a container's
 *     `/host/proc`). One syscall, and it is what the hang depends on.
 *
 * Only on Linux (and the like): elsewhere there is no /proc to fear and
 * `statfs` types mean something else.
 */
import { existsSync, mkdirSync, realpathSync, statfsSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, relative, resolve } from 'node:path';

/** statfs(2) `f_type` of the filesystems refused: procfs and sysfs. */
const PSEUDO_TYPES: Record<number, 'proc' | 'sysfs'> = { 0x9fa0: 'proc', 0x62656572: 'sysfs' };
const PSEUDO_ROOTS = ['/proc', '/sys'];

export interface PseudoFsDeps {
  platform?: string;
  exists?: (p: string) => boolean;
  realpath?: (p: string) => string;
  statfsType?: (p: string) => number;
}

export interface PseudoFsHit {
  /** The folder asked for, resolved. */
  dir: string;
  /** Where it really is: the nearest existing folder, its symlinks resolved, plus the rest. */
  real: string;
  /** `proc` or `sysfs`. */
  fs: string;
}

const under = (p: string, root: string) => p === root || p.startsWith(root + '/');

/** Whether `dir` is in /proc, /sys or a procfs/sysfs mounted elsewhere; null if it is not (or it can't tell). */
export function pseudoFsDir(dir: string, deps: PseudoFsDeps = {}): PseudoFsHit | null {
  if ((deps.platform ?? platform()) === 'win32') return null;
  const exists = deps.exists ?? existsSync;
  const realpath = deps.realpath ?? ((p: string) => realpathSync(p));
  const statfsType = deps.statfsType ?? ((p: string) => statfsSync(p).type);
  const abs = resolve(dir);
  const byName = (p: string) => PSEUDO_ROOTS.find((r) => under(p, r));
  // The nearest ancestor that exists (`/` always does), and where it really is.
  let at = abs;
  while (!exists(at) && dirname(at) !== at) at = dirname(at);
  let real = abs;
  try {
    const r = realpath(at);
    real = resolve(r, relative(at, abs));
  } catch {
    /* unreadable: the name is all there is */
  }
  const named = byName(abs) ?? byName(real);
  if (named) return { dir: abs, real, fs: named === '/proc' ? 'proc' : 'sysfs' };
  try {
    const type = PSEUDO_TYPES[statfsType(at)];
    if (type) return { dir: abs, real, fs: type };
  } catch {
    /* no statfs here: the names above are the guard */
  }
  return null;
}

/** The error for a folder `pseudoFsDir` refuses, with `code: 'pseudoFs'`. */
export function pseudoFsError(hit: PseudoFsHit): Error & { code: string } {
  const where = hit.real === hit.dir ? hit.dir : `${hit.dir} (${hit.real})`;
  return Object.assign(new Error(`${where} is in the kernel's ${hit.fs} filesystem, not a folder for files`), { code: 'pseudoFs' });
}

/**
 * `mkdirSync(dir, { recursive: true })`, unless `dir` is in a pseudo
 * filesystem: then it throws `pseudoFsError` and makes nothing. A folder
 * that exists is not checked (mkdir returns at once there).
 */
export function makeDirSync(dir: string, o: { mode?: number } = {}, deps: PseudoFsDeps & { mkdir?: (dir: string, o: { recursive: true; mode?: number }) => unknown } = {}): void {
  if ((deps.exists ?? existsSync)(dir)) return;
  const hit = pseudoFsDir(dir, deps);
  if (hit) throw pseudoFsError(hit);
  (deps.mkdir ?? mkdirSync)(dir, { recursive: true, ...(o.mode !== undefined ? { mode: o.mode } : {}) });
}
