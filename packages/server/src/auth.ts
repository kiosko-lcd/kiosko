/**
 * Who may use the editor's API (server.ts).
 *
 * The API installs plugins (code that runs as this user), changes the config
 * (third-party secrets in it) and can run commands on this computer. It
 * listens on 127.0.0.1, but that address is shared by every user of the
 * computer, by containers with the host's network and by what a VM forwards:
 * the X-Kiosko header only stops web pages, never a program. So every request
 * must carry one of these:
 *
 * - **A session** (the editor): `Authorization: Bearer s1.<exp>.<id>.<mac>`,
 *   signed with the editor key (`<config>.editor-key`, the owner's only, kept
 *   between starts so an open editor survives a restart or a self-update).
 *   Bound to the port. Lasts SESSION_TTL_MS, renewed while it is used
 *   (`x-kiosko-session` in the answer). Kept in the editor's localStorage,
 *   never in a cookie: cookies don't tell ports apart, so another user's
 *   server on 127.0.0.1:<another port> would get it.
 * - **A request signature** (the terminal, the tray): `Authorization: Kiosko
 *   <ts>.<nonce>.<mac>`, HMAC of the method, the path, the time, a nonce and
 *   the address and port the request arrived at, with a key derived from this
 *   start's running key (running-proof.ts). Nothing secret travels: a program
 *   squatting on the port while Kiosko is stopped learns nothing it can use,
 *   and a relay can't pass a signature on (it arrives at another address).
 * - **A media token** (the editor's <img> and downloads, which can't send a
 *   header): `?k=m1.<exp>.<id>.<mac>`, only on GETs of pictures and exports.
 *
 * The editor gets its session from a **ticket** the terminal or the tray
 * makes (`#t=` in the address it opens: one use, TICKET_TTL_MS; the fragment
 * never reaches a server log, and the editor takes it out of the address at
 * once), or from a short **code** (`kiosko editor --code`) typed on the page
 * that asks for one.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { restrictToOwner } from '@kiosko/core';
import { canonicalAddress } from './running-proof.ts';

export const SESSION_TTL_MS = 7 * 24 * 3600_000;
/** A session older than this (since it was made or renewed) is renewed in the answer. */
export const SESSION_RENEW_MS = 24 * 3600_000;
export const TICKET_TTL_MS = 60_000;
export const CODE_TTL_MS = 5 * 60_000;
/** How far the terminal's clock may be from the server's (same computer: little). */
export const SIGNATURE_SKEW_MS = 60_000;
/** Wrong tickets, codes and signatures: past this many in a minute, every try is refused for that minute. */
export const FAILURES_PER_MINUTE = 20;
/** Wrong guesses one code takes before it stops working. */
export const CODE_TRIES = 5;

const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const B64 = '[A-Za-z0-9_-]';
const SESSION_RE = new RegExp(`^s1\\.(\\d{1,15})\\.(${B64}{22})\\.(${B64}{43})$`);
const MEDIA_RE = new RegExp(`^m1\\.(\\d{1,15})\\.(${B64}{22})\\.(${B64}{43})$`);
const TICKET_RE = new RegExp(`^t1\\.(\\d{1,15})\\.(${B64}{22})\\.(${B64}{43})$`);
const SIG_RE = new RegExp(`^Kiosko (\\d{1,15})\\.(${B64}{22,64})\\.(${B64}{43})$`);
/** Codes: Crockford's base32 without the look-alikes, 8 characters (40 bits), typed with or without a dash. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Where the Kiosko using `configPath` keeps the key its editor sessions are signed with. */
export const editorKeyPath = (configPath: string): string => `${configPath}.editor-key`;

/** The editor key, made (the owner's only) the first time. Throws if it can't be read or made. */
export function loadEditorKey(configPath: string): string {
  const path = editorKeyPath(configPath);
  try {
    const key = readFileSync(path, 'utf8').trim();
    if (KEY_RE.test(key)) return key;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return writeEditorKey(configPath);
}

/** A new editor key: every session made with the old one stops working (`kiosko editor --sign-out`). */
export function writeEditorKey(configPath: string): string {
  const path = editorKeyPath(configPath);
  const key = randomBytes(32).toString('base64url');
  rmSync(path, { force: true });
  writeFileSync(path, `${key}\n`, { mode: 0o600, flag: 'wx' });
  restrictToOwner(path);
  return key;
}

const mac = (key: string, label: string, ...parts: (string | number)[]): string =>
  createHmac('sha256', Buffer.from(key, 'base64url')).update(`kiosko ${label}\n${parts.join('\n')}`, 'utf8').digest('base64url');

/** The key for one use of the running key, so a proof, a signature and a ticket can never stand for one another. */
const derived = (runningKey: string, label: string): string => mac(runningKey, `derive ${label}`);

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const nonce = (): string => randomBytes(16).toString('base64url');

/** Where a request arrived, as the server's own socket says. */
export interface Arrival {
  address: string;
  port: number;
}

/** `Authorization` for a request from the terminal: method and path (with its query) as sent, to `at`. */
export function signRequest(runningKey: string, method: string, path: string, at: Arrival, now = Date.now()): string {
  const n = nonce();
  return `Kiosko ${now}.${n}.${mac(derived(runningKey, 'request'), 'request', method.toUpperCase(), path, now, n, canonicalAddress(at.address), at.port)}`;
}

/** A ticket for the editor to exchange for a session (`#t=` in the address the terminal opens). */
export function mintTicket(runningKey: string, port: number, now = Date.now()): string {
  const exp = now + TICKET_TTL_MS;
  const n = nonce();
  return `t1.${exp}.${n}.${mac(derived(runningKey, 'ticket'), 'ticket', exp, n, port)}`;
}

export type Principal = { kind: 'session'; id: string; renew?: string } | { kind: 'terminal' } | { kind: 'media'; id: string };

export interface EditorAuthOptions {
  /** This start's running key; null when it couldn't be written (then the terminal can't get in). */
  runningKey: () => string | null;
  /** The editor key; null when it couldn't be read or made (then no session can be made). */
  editorKey: () => string | null;
  port: () => number;
  now?: () => number;
}

export interface EditorAuth {
  /** Who sent this request, or null. `media` only where `allowMedia`. */
  check(req: IncomingMessage, pathWithQuery: string, o?: { allowMedia?: boolean; mediaToken?: string | null }): Principal | null;
  /** A session for a ticket or a code; null if it is wrong, used, expired, or tries are over for now. */
  redeem(credential: string): { session: string; media: string; expiresAt: number } | null;
  /** A new code for `kiosko editor --code`. */
  newCode(): { code: string; expiresAt: number };
  /** A media token for this session id. */
  media(id: string): string;
  /** A session, for tests and for whoever holds the server object. */
  session(): string;
  /** Too many wrong tries in the last minute. */
  throttled(): boolean;
}

export function editorAuth(o: EditorAuthOptions): EditorAuth {
  const now = o.now ?? Date.now;
  const usedTickets = new Map<string, number>();
  const usedSigs = new Map<string, number>();
  const codes = new Map<string, { expiresAt: number; tries: number }>();
  let failures: number[] = [];

  const sweep = (m: Map<string, number>, t: number) => {
    for (const [k, exp] of m) if (exp < t) m.delete(k);
  };
  const fail = () => {
    const t = now();
    failures = failures.filter((x) => x > t - 60_000);
    failures.push(t);
  };
  const throttled = () => {
    const t = now();
    failures = failures.filter((x) => x > t - 60_000);
    return failures.length >= FAILURES_PER_MINUTE;
  };

  const sessionFor = (id: string, exp: number, key: string) => `s1.${exp}.${id}.${mac(key, 'session', exp, id, o.port())}`;
  const mediaFor = (id: string, exp: number, key: string) => `m1.${exp}.${id}.${mac(key, 'media', exp, id, o.port())}`;
  const newSession = () => {
    const key = o.editorKey();
    if (!key) return null;
    const id = nonce();
    const exp = now() + SESSION_TTL_MS;
    return { session: sessionFor(id, exp, key), media: mediaFor(id, exp, key), expiresAt: exp };
  };

  const checkSession = (token: string): Principal | null => {
    const m = SESSION_RE.exec(token);
    const key = o.editorKey();
    if (!m || !key) return null;
    const exp = Number(m[1]);
    const id = m[2]!;
    if (!same(m[3]!, mac(key, 'session', exp, id, o.port())) || exp <= now()) return null;
    // Renewed (same id) once a day of use, so an editor used every week never has to ask again.
    return exp - now() < SESSION_TTL_MS - SESSION_RENEW_MS ? { kind: 'session', id, renew: sessionFor(id, now() + SESSION_TTL_MS, key) } : { kind: 'session', id };
  };

  const checkMedia = (token: string): Principal | null => {
    const m = MEDIA_RE.exec(token);
    const key = o.editorKey();
    if (!m || !key) return null;
    const exp = Number(m[1]);
    return same(m[3]!, mac(key, 'media', exp, m[2]!, o.port())) && exp > now() ? { kind: 'media', id: m[2]! } : null;
  };

  const checkSignature = (req: IncomingMessage, header: string, pathWithQuery: string): Principal | null => {
    const m = SIG_RE.exec(header);
    const rk = o.runningKey();
    if (!m || !rk) return null;
    const ts = Number(m[1]);
    const n = m[2]!;
    const t = now();
    if (Math.abs(t - ts) > SIGNATURE_SKEW_MS) return null;
    sweep(usedSigs, t);
    if (usedSigs.has(n)) return null;
    const at = { address: req.socket.localAddress ?? '', port: req.socket.localPort ?? 0 };
    const want = mac(derived(rk, 'request'), 'request', (req.method ?? 'GET').toUpperCase(), pathWithQuery, ts, n, canonicalAddress(at.address), at.port);
    if (!same(m[3]!, want)) return null;
    usedSigs.set(n, ts + 2 * SIGNATURE_SKEW_MS);
    return { kind: 'terminal' };
  };

  return {
    check(req, pathWithQuery, co = {}) {
      const h = req.headers.authorization;
      if (typeof h === 'string') {
        const p = h.startsWith('Bearer ') ? checkSession(h.slice(7).trim()) : h.startsWith('Kiosko ') ? checkSignature(req, h, pathWithQuery) : null;
        if (!p) fail();
        return p;
      }
      if (co.allowMedia && co.mediaToken) {
        const p = checkMedia(co.mediaToken);
        if (!p) fail();
        return p;
      }
      return null;
    },
    redeem(credential) {
      if (throttled()) return null;
      const t = now();
      const c = credential.trim();
      const tm = TICKET_RE.exec(c);
      if (tm) {
        const rk = o.runningKey();
        const exp = Number(tm[1]);
        const n = tm[2]!;
        sweep(usedTickets, t);
        if (!rk || exp <= t || exp > t + TICKET_TTL_MS + SIGNATURE_SKEW_MS || usedTickets.has(n) || !same(tm[3]!, mac(derived(rk, 'ticket'), 'ticket', exp, n, o.port()))) {
          fail();
          return null;
        }
        usedTickets.set(n, exp);
        return newSession();
      }
      const code = c.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
      for (const [k, v] of codes) if (v.expiresAt <= t) codes.delete(k);
      const entry = /^[0-9A-Z]{8}$/.test(code) ? codes.get(code) : undefined;
      if (!entry) {
        fail();
        // A wrong guess costs every open code a try: they can't be guessed one wrong try at a time.
        for (const [k, v] of codes) if (++v.tries >= CODE_TRIES) codes.delete(k);
        return null;
      }
      codes.delete(code);
      return newSession();
    },
    newCode() {
      const bytes = randomBytes(8);
      let code = '';
      for (let i = 0; i < 8; i++) code += CODE_ALPHABET[bytes[i]! & 31];
      const expiresAt = now() + CODE_TTL_MS;
      codes.set(code, { expiresAt, tries: 0 });
      return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt };
    },
    media(id) {
      const key = o.editorKey();
      return key ? mediaFor(id, now() + SESSION_TTL_MS, key) : '';
    },
    session() {
      const s = newSession();
      if (!s) throw new Error('no editor key');
      return s.session;
    },
    throttled,
  };
}
