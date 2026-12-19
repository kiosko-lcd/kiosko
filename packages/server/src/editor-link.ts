/**
 * The address the terminal and the tray open the editor at: the editor's
 * address plus a ticket (`#t=`, auth.ts) it exchanges for a session at once.
 * One use, a minute: it is on a command line (xdg-open, open, start) for a
 * moment, and never in a server's log (a fragment isn't sent). The editor's
 * own place, if the address had one (`#/alerts`), goes after it: `#t=<ticket>/alerts`
 * (no `&`: Windows' `start`, through cmd, would cut the address there).
 */
import { mintTicket } from './auth.ts';
import { readRunningKey } from './running-proof.ts';

export function editorLink(url: string, configPath: string): string {
  const key = readRunningKey(configPath);
  if (!key) return url;
  const u = new URL(url);
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  const route = u.hash.replace(/^#\/?/, '');
  u.hash = `t=${mintTicket(key, port)}${route ? `/${route}` : ''}`;
  return u.toString();
}
