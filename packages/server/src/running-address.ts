/**
 * Where the running Kiosko really listens. The config says a port (7420 by
 * default), but another program may hold it when Kiosko starts: then Kiosko
 * takes the next free one (`pickPort`) and says so. Each start writes the
 * port it got next to its config (`<config>.running.json`, the owner's only)
 * and removes it when it stops, so the terminal's commands and the tray find
 * it wherever it is (`runningPort`).
 *
 * The file only says where to look. What is sent with secrets still goes only
 * to the Kiosko that proves it uses this config (running-proof.ts).
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { restrictToOwner } from '@kiosko/core';
import { provesRunning } from './running-proof.ts';

/** How many ports after the configured one a start tries before it gives up. */
export const PORT_TRIES = 20;

export interface RunningInfo {
  pid: number;
  host: string;
  port: number;
  version: string;
  /** When it started listening, in ms since the epoch. */
  since: number;
}

export const runningInfoPath = (configPath: string): string => `${configPath}.running.json`;

/** Whether a port can be listened on at `host` now (it is let go again at once). */
export function portFree(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.unref();
    s.once('error', () => resolve(false));
    s.listen({ port, host, exclusive: true }, () => s.close(() => resolve(true)));
  });
}

/**
 * The port to listen on: `wanted` if it is free, else the first free one of
 * the next `tries - 1`, else null. `moved` says it is not the one wanted.
 */
export async function pickPort(host: string, wanted: number, o: { tries?: number; free?: (host: string, port: number) => Promise<boolean> } = {}): Promise<{ port: number; moved: boolean } | null> {
  const free = o.free ?? portFree;
  const tries = o.tries ?? PORT_TRIES;
  for (let i = 0; i < tries && wanted + i <= 65535; i++) {
    if (await free(host, wanted + i)) return { port: wanted + i, moved: i > 0 };
  }
  return null;
}

/** Written once the port is ours (made anew, so never readable by others), as one rename. */
export function writeRunningInfo(configPath: string, info: RunningInfo): void {
  const path = runningInfoPath(configPath);
  const tmp = `${path}.${process.pid}.tmp`;
  rmSync(tmp, { force: true });
  writeFileSync(tmp, `${JSON.stringify(info)}\n`, { mode: 0o600, flag: 'wx' });
  restrictToOwner(tmp);
  renameSync(tmp, path);
}

/** Removed only if it is still this process's: a later start's stays. */
export function dropRunningInfo(configPath: string, pid = process.pid): void {
  const info = readRunningInfo(configPath, { alive: () => true });
  if (info?.pid === pid) rmSync(runningInfoPath(configPath), { force: true });
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, it just isn't ours to signal.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** What the running Kiosko wrote, or null if none did, it is unreadable, or its process is gone (a crash, a power cut). */
export function readRunningInfo(configPath: string, o: { alive?: (pid: number) => boolean } = {}): RunningInfo | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(runningInfoPath(configPath), 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<RunningInfo>;
  const ok = Number.isInteger(r.pid) && r.pid! > 0 && Number.isInteger(r.port) && r.port! >= 1 && r.port! <= 65535 && typeof r.host === 'string' && typeof r.version === 'string' && typeof r.since === 'number';
  if (!ok) return null;
  return (o.alive ?? alive)(r.pid!) ? (r as RunningInfo) : null;
}

/** The port the running Kiosko of this config listens on, if it wrote one; else null (look at the config's). */
export function runningPort(configPath: string): number | null {
  return readRunningInfo(configPath)?.port ?? null;
}

/**
 * Whether the Kiosko answering at `url` is the one running with `configPath`: it proves it (running-proof.ts),
 * which only the Kiosko that wrote this start's key can. Its API answers nobody else anyway (auth.ts).
 */
export async function servesConfig(url: string, configPath: string, timeoutMs = 800): Promise<boolean> {
  const base = new URL(url).origin;
  try {
    const v = await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!v.ok) return false;
  } catch {
    return false;
  }
  return provesRunning(base, configPath);
}
