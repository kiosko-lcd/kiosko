/**
 * The editor's session (the server's auth.ts). The terminal and the tray open
 * the editor with a one-use ticket in the address (`#t=…/<route>`); it is
 * taken out of the address at once and exchanged for a session, kept in
 * localStorage (this origin only: port included, unlike a cookie) and sent
 * as `Authorization: Bearer` with every request to the API. Pictures and
 * downloads, which can't send a header, carry a media token (`?k=`) that is
 * good only for them.
 *
 * Without a session the editor shows a page that says how to open it, with
 * a field for a code from `kiosko editor --code`.
 */
import { signal } from '@preact/signals';

const SESSION = 'kiosko.session';
const MEDIA = 'kiosko.media';

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode: the session lasts as long as the page */
  }
};

let session = read(SESSION);
let media = read(MEDIA);
/** True once the server has said this editor has no (valid) session. */
export const locked = signal(false);

const isApi = (input: RequestInfo | URL): boolean => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  return u.origin === location.origin && u.pathname.startsWith('/api/') && !u.pathname.startsWith('/api/push/');
};

/** Every request of the editor to its API carries the session; a renewed one is kept, a refusal locks the editor. */
export function installAuthFetch(): void {
  const raw = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (!isApi(input)) return raw(input, init);
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    if (session && !headers.has('authorization')) headers.set('authorization', `Bearer ${session}`);
    const r = await raw(input, { ...init, headers });
    const renewed = r.headers.get('x-kiosko-session');
    if (renewed) write(SESSION, (session = renewed));
    if (r.status === 401) locked.value = true;
    return r;
  };
}

async function redeem(credential: string): Promise<boolean> {
  const r = await fetch('/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json', 'x-kiosko': '1' }, body: JSON.stringify({ credential }) });
  if (!r.ok) return false;
  const b = (await r.json()) as { session: string; media: string };
  write(SESSION, (session = b.session));
  write(MEDIA, (media = b.media));
  locked.value = false;
  return true;
}

/**
 * A ticket in the address (`#t=…`), if there is one: out of the address first (history, a copied link), then
 * exchanged for a session. Then the media token of the session there is, so pictures load.
 */
export async function takeTicket(): Promise<void> {
  const m = /^#t=([^/]+)(?:\/(.*))?$/.exec(location.hash);
  if (m) {
    const route = m[2] ?? '';
    history.replaceState(null, '', `${location.pathname}${location.search}${route ? `#/${route}` : ''}`);
    await redeem(decodeURIComponent(m[1]!)).catch(() => false);
  }
  if (session) {
    const r = await fetch('/api/auth/session').catch(() => null);
    if (r?.ok) write(MEDIA, (media = ((await r.json()) as { media: string }).media));
  }
}

/** A code from `kiosko editor --code`; false if it is wrong or used. */
export const redeemCode = (code: string): Promise<boolean> => redeem(code).catch(() => false);

/** `url` with the media token, for an <img> or a download. */
export function withMedia(url: string): string {
  if (!media) return url;
  return `${url}${url.includes('?') ? '&' : '?'}k=${encodeURIComponent(media)}`;
}

/** This editor forgets its session (the others keep theirs). */
export function forgetSession(): void {
  write(SESSION, (session = null));
  write(MEDIA, (media = null));
}
