/**
 * `kiosko editor`: opens the editor of the Kiosko running on this computer
 * in the browser, at the address and port of its config (`server`), signed in
 * (a one-use ticket goes with the address: editor-link.ts), or says how to
 * start it when nothing answers there.
 *
 *   kiosko editor [--print] [--port 7420] [--host 127.0.0.1] [--config file]
 *   kiosko editor --code       a code to type in an editor that asks for one
 *   kiosko editor --sign-out   every open editor has to be opened again
 *
 * `--print` prints the address with its ticket instead of opening it: for a
 * Kiosko in a container or on a machine you reach over SSH.
 */
import type { Config } from '@kiosko/core';
import { editorLink } from './editor-link.ts';
import { CannotSign, signedFetch } from './signed-fetch.ts';

/** The editor's address for a config's `server` (or the flags): a wildcard host is reached at 127.0.0.1. */
export function editorUrl(server: Config['server'], over: { host?: string; port?: string } = {}): string {
  let host = over.host ?? server.host;
  // An address, not a name: the terminal's signature covers the address it reaches (signed-fetch.ts).
  if (host === '0.0.0.0' || host === '' || host === 'localhost') host = '127.0.0.1';
  if (host === '::') host = '::1';
  const port = Number(over.port ?? server.port);
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}/`;
}

/** The version of the Kiosko answering at `url`, or null if none does (soon: it is local). */
export async function runningAt(url: string, timeoutMs = 1500): Promise<string | null> {
  try {
    const res = await fetch(new URL('api/version', url), { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: unknown };
    return typeof body.version === 'string' ? body.version : null;
  } catch {
    return null;
  }
}

export interface EditorCommand {
  server: Config['server'];
  configPath: string;
  flags: { host?: string; port?: string; print: boolean; code?: boolean; signOut?: boolean };
  open: (url: string) => void;
  log: (line: string) => void;
}

/** Exit code: 0 opened (or printed), 1 nothing running there (or it can't be asked). */
export async function editorCommand({ server, configPath, flags, open, log }: EditorCommand): Promise<number> {
  const url = editorUrl(server, flags);
  const version = await runningAt(url);
  if (!version) {
    log(`Kiosko isn't running at ${url}`);
    log('  start it:                     kiosko start --open');
    log('  or with your session, always: kiosko service install');
    return 1;
  }
  if (flags.code || flags.signOut) {
    try {
      const r = await signedFetch(configPath, new URL(url).origin, flags.code ? '/api/auth/code' : '/api/auth/sign-out', { method: 'POST' });
      if (!r.ok) {
        log(`Kiosko ${version} at ${url} refused: HTTP ${r.status}${r.status === 401 ? ' (it is not the Kiosko of this config, or it runs as another user)' : ''}`);
        return 1;
      }
      if (flags.signOut) {
        log(`Signed out: every editor of the Kiosko at ${url} has to be opened again (kiosko editor, or the tray).`);
        return 0;
      }
      const b = (await r.json()) as { code: string; expiresAt: number };
      log(`Type this in the editor at ${url} within 5 minutes: ${b.code}`);
      return 0;
    } catch (err) {
      log(err instanceof CannotSign ? err.message : `Kiosko at ${url}: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  }
  const link = editorLink(url, configPath);
  if (flags.print) {
    log(`Kiosko ${version} — editor at ${url}`);
    log(link === url ? `(no ticket: can't read this Kiosko's key; run as the user who runs it, or use kiosko editor --code)` : `Open within a minute, once: ${link}`);
    return 0;
  }
  log(`Kiosko ${version} — editor at ${url}`);
  open(link);
  return 0;
}
