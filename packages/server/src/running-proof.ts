/**
 * Whether what answers on Kiosko's port is the Kiosko that uses this config,
 * before the terminal sends it something it should not see otherwise
 * (`kiosko config import --apply` sends the whole config, secrets in it).
 *
 * At each start the running Kiosko writes a new random key next to its config
 * (`<config>.running-key`), readable by its owner only. The terminal, run by
 * the same user, reads it, sends a nonce (`POST /api/running/proof`, from this
 * machine only) and checks the answer: HMAC-SHA256 of the nonce with that key.
 * Anything else holding the port (another user's program, while Kiosko is
 * stopped) can't make it.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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

/** HMAC-SHA256 of the nonce with the key, base64url. */
export function runningProof(key: string, nonce: string): string {
  return createHmac('sha256', Buffer.from(key, 'base64url')).update(nonce, 'utf8').digest('base64url');
}

/** A new nonce, for the terminal to send. */
export const proofNonce = (): string => randomBytes(32).toString('base64url');

/** Whether `proof` is the answer to `nonce` of the Kiosko that wrote `key` (compared in constant time). */
export function proofHolds(key: string, nonce: string, proof: unknown): boolean {
  if (typeof proof !== 'string') return false;
  const want = Buffer.from(runningProof(key, nonce));
  const got = Buffer.from(proof);
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * Whether the Kiosko at `base` proves it is the one running with `configPath`.
 * False when no key can be read here, or the answer is missing or wrong.
 */
export async function provesRunning(base: string, configPath: string, f: typeof fetch = fetch): Promise<boolean> {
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
    return proofHolds(key, nonce, b?.proof);
  } catch {
    return false;
  }
}
