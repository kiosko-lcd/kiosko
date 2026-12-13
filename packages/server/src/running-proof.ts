/**
 * Whether what answers on Kiosko's port is the Kiosko that uses this config,
 * before the terminal sends it something it should not see otherwise
 * (`kiosko config import --apply` sends the whole config, secrets in it).
 *
 * At each start the running Kiosko writes a new random key next to its config
 * (`<config>.running-key`), readable by its owner only. The terminal, run by
 * the same user, reads it, sends a nonce (`POST /api/running/proof`, from this
 * machine only) and checks the answer: HMAC-SHA256, with that key, of the
 * nonce and of the address and port the request arrived at, as the Kiosko's
 * own socket says. Anything else holding the port (another user's program,
 * while Kiosko is stopped) can't make it.
 *
 * The address binds the proof to the connection: a program of another user
 * listening where the terminal connects (`localhost` is `::1` and `127.0.0.1`,
 * and Kiosko may hold only one of them) could pass the nonce on to the real
 * Kiosko, but that one answers for the address it was reached at, not for the
 * relay's. So the terminal connects to an address, never to a name: it
 * resolves the name itself (`localTargets`), keeps the addresses of this
 * machine, and sends what follows to the same address it checked.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { restrictToOwner } from '@kiosko/core';

/** Where the Kiosko using `configPath` keeps this start's key. */
export const runningKeyPath = (configPath: string): string => `${configPath}.running-key`;

/** A nonce as the terminal sends it: base64url, 16 to 96 bytes' worth. */
export const PROOF_NONCE_RE = /^[A-Za-z0-9_-]{22,128}$/;

const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** A new key for this start, the owner's only; the one of an earlier start is replaced. */
export function writeRunningKey(configPath: string): string {
  const path = runningKeyPath(configPath);
  const key = randomBytes(32).toString('base64url');
  // Made anew (never reopened), so it is born with the owner's mode: no moment in which others could read it.
  rmSync(path, { force: true });
  writeFileSync(path, `${key}\n`, { mode: 0o600, flag: 'wx' });
  restrictToOwner(path);
  return key;
}

/** The key of the Kiosko running with this config, if one wrote it (and it can be read here). */
export function readRunningKey(configPath: string): string | null {
  try {
    const key = readFileSync(runningKeyPath(configPath), 'utf8').trim();
    return KEY_RE.test(key) ? key : null;
  } catch {
    return null;
  }
}

/** On stopping: the file goes, unless another start has written its own since. */
export function dropRunningKey(configPath: string, key: string): void {
  if (readRunningKey(configPath) === key) rmSync(runningKeyPath(configPath), { force: true });
}

/** Where a request arrived: the address and port of the Kiosko's own end of the connection. */
export interface ProofEndpoint {
  address: string;
  port: number;
}

/**
 * An IP address in one spelling, for both ends to compare: IPv4 dotted
 * (IPv4-mapped IPv6 too), IPv6 as eight lowercase groups; brackets and a
 * zone left out. Anything else as it is, lowercased.
 */
export function canonicalAddress(a: string): string {
  const s = a.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  if (isIPv4(s)) return s;
  if (isIP(s) !== 6) return s;
  let groups: string[];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  let body = s;
  const tail: string[] = [];
  if (v4) {
    const [a1, a2, a3, a4] = v4[1]!.split('.').map(Number) as [number, number, number, number];
    tail.push(((a1 << 8) | a2).toString(16), ((a3 << 8) | a4).toString(16));
    body = s.slice(0, -v4[1]!.length);
    if (!body.endsWith('::')) body = body.replace(/:$/, '');
  }
  const want = 8 - tail.length;
  if (body.includes('::')) {
    const [l, r] = body.split('::') as [string, string];
    const left = l ? l.split(':') : [];
    const right = r ? r.split(':') : [];
    groups = [...left, ...Array<string>(want - left.length - right.length).fill('0'), ...right];
  } else groups = body.split(':');
  groups = [...groups, ...tail].map((g) => parseInt(g, 16).toString(16));
  // IPv4-mapped (::ffff:a.b.c.d): the IPv4 address it is.
  if (groups.slice(0, 5).every((g) => g === '0') && groups[5] === 'ffff') {
    const n = (g: string) => parseInt(g, 16);
    return [n(groups[6]!) >> 8, n(groups[6]!) & 255, n(groups[7]!) >> 8, n(groups[7]!) & 255].join('.');
  }
  return groups.join(':');
}

/** HMAC-SHA256, with the key, of the nonce and of where the request arrived; base64url. */
export function runningProof(key: string, nonce: string, at: ProofEndpoint): string {
  return createHmac('sha256', Buffer.from(key, 'base64url')).update(`kiosko running proof\n${nonce}\n${canonicalAddress(at.address)}\n${at.port}`, 'utf8').digest('base64url');
}

/** A new nonce, for the terminal to send. */
export const proofNonce = (): string => randomBytes(32).toString('base64url');

/** Whether `proof` is the answer to `nonce`, reached at `at`, of the Kiosko that wrote `key` (compared in constant time). */
export function proofHolds(key: string, nonce: string, at: ProofEndpoint, proof: unknown): boolean {
  if (typeof proof !== 'string') return false;
  const want = Buffer.from(runningProof(key, nonce, at));
  const got = Buffer.from(proof);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The address and port of `base` (`http://127.0.0.1:7420`, `http://[::1]:7420`), or null when its host is a name. */
export function endpointOf(base: string): ProofEndpoint | null {
  try {
    const u = new URL(base);
    const address = u.hostname.replace(/^\[|\]$/g, '');
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    return isIP(address) ? { address, port } : null;
  } catch {
    return null;
  }
}

/** Whether `address` is a loopback one (127/8, ::1, IPv4-mapped 127/8). */
export function isLoopbackAddress(address: string): boolean {
  const a = canonicalAddress(address);
  return /^127\.\d+\.\d+\.\d+$/.test(a) || a === '0:0:0:0:0:0:0:1';
}

/**
 * The addresses to reach Kiosko at for `host`, as the terminal resolves it:
 * an address is itself (`0.0.0.0`, `::`: the loopback); a name, only those of
 * its addresses that are of this machine, the loopback ones first. A name of
 * another machine gives none: no Kiosko of this config runs there.
 */
export async function localTargets(host: string, o: { resolve?: (name: string) => Promise<string[]>; ownAddresses?: () => string[] } = {}): Promise<string[]> {
  const h = host.trim().replace(/^\[|\]$/g, '');
  if (h === '0.0.0.0') return ['127.0.0.1'];
  if (h === '::') return ['::1', '127.0.0.1'];
  if (isIP(h)) return [h];
  const resolveName = o.resolve ?? (async (name: string) => (await lookup(name, { all: true, verbatim: true })).map((r) => r.address));
  let found: string[];
  try {
    found = await resolveName(h);
  } catch {
    return [];
  }
  const own = new Set((o.ownAddresses ?? ownAddresses)().map(canonicalAddress));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of [...found.filter(isLoopbackAddress), ...found.filter((a) => !isLoopbackAddress(a) && own.has(canonicalAddress(a)))]) {
    const c = canonicalAddress(a);
    if (isIP(a) && !seen.has(c)) {
      seen.add(c);
      out.push(a);
    }
  }
  return out;
}

const ownAddresses = (): string[] => Object.values(networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address));

/** `http://address:port`, an IPv6 address in brackets. */
export const baseAt = (address: string, port: number): string => `http://${address.includes(':') ? `[${address}]` : address}:${port}`;

/**
 * Whether the Kiosko at `base` proves it is the one running with `configPath`,
 * reached at the address `base` names. False when `base` names a host rather
 * than an address, no key can be read here, or the answer is missing or wrong.
 * Whatever is sent after it must go to the same `base`.
 */
export async function provesRunning(base: string, configPath: string, f: typeof fetch = fetch): Promise<boolean> {
  const at = endpointOf(base);
  if (!at) return false;
  const key = readRunningKey(configPath);
  if (!key) return false;
  const nonce = proofNonce();
  try {
    const r = await f(`${base}/api/running/proof`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-kiosko': '1', 'x-kiosko-client': 'cli-proof' },
      body: JSON.stringify({ nonce }),
      signal: AbortSignal.timeout(5000),
    });
    if (r.status !== 200) return false;
    const b = (await r.json().catch(() => null)) as { proof?: unknown } | null;
    return proofHolds(key, nonce, at, b?.proof);
  } catch {
    return false;
  }
}
