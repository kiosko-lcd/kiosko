/**
 * Requests from the terminal and the tray to the Kiosko running on this
 * computer, signed with this start's running key (auth.ts): the API answers
 * nobody else. The key is read anew on every request, so a restart of Kiosko
 * (a new key) doesn't leave a long-running tray locked out.
 *
 * `base` must name an address, not a name (`http://127.0.0.1:7420`): the
 * signature covers the address the request arrives at, which is what stops a
 * program on another address passing it on (running-proof.ts).
 */
import { signRequest } from './auth.ts';
import { endpointOf, readRunningKey, runningKeyPath } from './running-proof.ts';

export class CannotSign extends Error {}

/** `fetch(base + path)`, with `X-Kiosko` and a signature. Rejects with CannotSign when there is no key to read, or `base` is a name. */
export async function signedFetch(configPath: string, base: string, path: string, init: RequestInit = {}, f: typeof fetch = fetch): Promise<Response> {
  const at = endpointOf(base);
  if (!at) throw new CannotSign(`${base}: an address is needed to sign a request, not a name`);
  const key = readRunningKey(configPath);
  if (!key) throw new CannotSign(`can't read ${runningKeyPath(configPath)}: is Kiosko running with this config, as this user?`);
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = { 'x-kiosko': '1', ...(init.headers as Record<string, string> | undefined), authorization: signRequest(key, method, path, at) };
  return await f(`${base.replace(/\/$/, '')}${path}`, { ...init, method, headers });
}
