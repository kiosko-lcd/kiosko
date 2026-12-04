/**
 * HTTPS for the network-screens server (docs/browser-screens.md, "HTTPS"):
 * which certificate it serves, from the config's `networkScreens.tls`, and
 * keeping it right while Kiosko runs.
 *
 * - `self-signed`: Kiosko's own (tls/local-ca.ts), made again by itself when
 *   it nears its end or this computer gets a new address.
 * - `files`: a certificate and key the user gives (PEM, or a PKCS#12 bundle),
 *   read again when the files change (a renewal by certbot or by the IT
 *   department's tools), without restarting anything. A new one that doesn't
 *   load leaves the previous one in place, and says why.
 *
 * When the certificate can't be had at all, `prepare` throws and the server
 * doesn't listen: with HTTPS asked for, Kiosko never falls back to plain http.
 */
import { X509Certificate } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { hostname as osHostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { TLSSocket, createSecureContext, type SecureContext, type SecureContextOptions } from 'node:tls';
import { expandPath } from '@kiosko/sdk';
import type { NetworkScreensTls } from '@kiosko/core';
import { LocalAuthority, type LocalCerts } from './tls/local-ca.ts';
import { fingerprint } from './tls/x509.ts';

const DAY = 86_400_000;
/** A certificate of the user's that ends within this long gets a warning in the editor. */
const WARN_BEFORE = 14 * DAY;
/** At most one look for a new address per this long (each connection asks). */
const ADDRESS_CHECK_MS = 10_000;

type Params = Record<string, string | number>;

/** Why HTTPS can't start (or a new certificate wasn't taken), with a code the editor words. */
export class TlsProblem extends Error {
  readonly code: 'noCert' | 'noKey' | 'unreadable' | 'notCert' | 'mismatch' | 'passphrase' | 'invalid' | 'authority';
  readonly params: Params;
  constructor(code: TlsProblem['code'], message: string, params: Params = {}) {
    super(message);
    this.code = code;
    this.params = params;
  }
}

export interface CertInfo {
  subject: string;
  issuer: string;
  validFrom: number;
  validTo: number;
  /** The names and addresses it is for (its subject alternative names). */
  names: string[];
  /** SHA-256 of its DER, `AB:CD:…`. */
  fingerprint: string;
}

export interface TlsState {
  mode: 'self-signed' | 'files';
  redirect: boolean;
  /** The certificate it serves now (null: none loaded). */
  cert: CertInfo | null;
  /** Kiosko's own authority (self-signed only): what a device installs to trust the page. */
  authority: (CertInfo & { created: number }) | null;
  /** Names and addresses browsers may open the page by that the certificate doesn't cover: they warn there. */
  uncovered: string[];
  /** Why it doesn't serve, or why the newest certificate wasn't taken. */
  problem: { code: string; message: string; params: Params } | null;
  /** About the certificate served: `expired`, `expiresSoon`, `notYet`. */
  warnings: { code: string; params: Params }[];
  /** The last browser that broke off the handshake (most often: it doesn't trust the certificate), and how many did. */
  refused: { at: number; address: string; reason: string; count: number } | null;
}

export interface ScreensTlsOptions {
  /** Kiosko's folder: Kiosko's own certificates go in `tls/` there. */
  home: string;
  log?(m: string): void;
  now?(): number;
  hostname?(): string;
  addresses?(): string[];
}

/** This computer's addresses, every interface's. */
export function localAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) out.push(a.address);
  return out;
}

/** The certificate a secure context serves, read back from it. */
function certificateOf(ctx: SecureContext): X509Certificate {
  const probe = new TLSSocket(null as never, { isServer: true, secureContext: ctx });
  try {
    const c = probe.getCertificate() as { raw?: Buffer } | null;
    if (!c?.raw) throw new TlsProblem('invalid', 'no certificate in it');
    return new X509Certificate(c.raw);
  } finally {
    probe.destroy();
  }
}

function infoOf(x: X509Certificate): CertInfo {
  const names = (x.subjectAltName ?? '')
    .split(/,\s*/)
    .map((s) => s.replace(/^(DNS|IP Address):/, ''))
    .filter(Boolean);
  return { subject: x.subject.replace(/\n/g, ', '), issuer: x.issuer.replace(/\n/g, ', '), validFrom: Date.parse(x.validFrom), validTo: Date.parse(x.validTo), names, fingerprint: fingerprint(x.raw) };
}

/** Whether a browser opening the page at `host` (an address or a name) is covered by the certificate. */
export function covers(x: X509Certificate, host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '');
  return isIP(h) ? x.checkIP(h) !== undefined : x.checkHost(h) !== undefined;
}

/** The files' sizes and times: a change means they were replaced. */
function stampOf(paths: string[]): string {
  return paths
    .map((p) => {
      try {
        const s = statSync(p);
        return `${s.size}:${s.mtimeMs}`;
      } catch {
        return '-';
      }
    })
    .join('|');
}

function readOrFail(path: string, what: 'cert' | 'key'): Buffer {
  try {
    return readFileSync(path);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    throw new TlsProblem('unreadable', `cannot read the ${what === 'cert' ? 'certificate' : 'key'} file ${path}: ${e.code ?? e.message}`, { path, reason: e.code ?? e.message });
  }
}

/** A PEM private key that needs a passphrase: PKCS#8 encrypted, or the older PEM encryption. */
function encryptedPem(buf: Buffer): boolean {
  const s = buf.toString('latin1');
  return s.includes('-----BEGIN ENCRYPTED PRIVATE KEY-----') || /Proc-Type:\s*4,ENCRYPTED/.test(s);
}

/** The user's certificate and key, checked: the options for node:tls and the certificate in them. */
export function loadFiles(t: NetworkScreensTls): { options: SecureContextOptions; x: X509Certificate; stamp: string; paths: string[] } {
  if (!t.cert) throw new TlsProblem('noCert', 'no certificate file is set (networkScreens.tls.cert)');
  const certPath = expandPath(t.cert);
  const certBuf = readOrFail(certPath, 'cert');
  const pass = t.passphrase ? { passphrase: t.passphrase } : {};
  const paths = [certPath];
  let options: SecureContextOptions;
  if (certBuf.includes('-----BEGIN')) {
    if (!certBuf.includes('-----BEGIN CERTIFICATE-----')) throw new TlsProblem('notCert', `${certPath} has no certificate in it`, { path: certPath });
    let keyBuf: Buffer;
    if (t.key) {
      const keyPath = expandPath(t.key);
      keyBuf = readOrFail(keyPath, 'key');
      paths.push(keyPath);
    } else if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(certBuf.toString('latin1'))) keyBuf = certBuf;
    else throw new TlsProblem('noKey', 'no private key file is set (networkScreens.tls.key)');
    // An encrypted key without its passphrase: said here, before OpenSSL, which would fall back
    // to asking for it on the terminal (blocking where there is one, failing in its own words where
    // there isn't).
    if (encryptedPem(keyBuf) && !t.passphrase) throw new TlsProblem('passphrase', 'the private key is encrypted and no passphrase is set (networkScreens.tls.passphrase)');
    options = { cert: certBuf, key: keyBuf, ...pass };
  } else {
    // Not PEM: a PKCS#12 bundle (.pfx, .p12), the certificate and its key together.
    options = { pfx: certBuf, ...pass };
  }
  let ctx: SecureContext;
  try {
    ctx = createSecureContext(options);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    const m = e.message ?? String(err);
    if (e.code === 'ERR_OSSL_X509_KEY_VALUES_MISMATCH' || /key values mismatch/i.test(m)) throw new TlsProblem('mismatch', 'the private key is not the certificate\'s');
    if (/mac verify failure|bad decrypt|bad password|interrupted or cancelled|maybe wrong password/i.test(m)) throw new TlsProblem('passphrase', `the passphrase is missing or wrong (${m})`);
    throw new TlsProblem('invalid', `the certificate or key could not be loaded: ${m}`, { reason: m });
  }
  return { options, x: certificateOf(ctx), stamp: stampOf(paths), paths };
}

interface Current {
  options: SecureContextOptions;
  x: X509Certificate;
  /** files: what the files were when read. */
  stamp?: string;
  paths?: string[];
  /** self-signed: Kiosko's own. */
  local?: LocalCerts;
}

export class ScreensTls {
  private readonly o: Required<Omit<ScreensTlsOptions, 'log'>> & Pick<ScreensTlsOptions, 'log'>;
  private readonly local: LocalAuthority;
  private cfg: NetworkScreensTls | null = null;
  private current: Current | null = null;
  private problem: TlsProblem | null = null;
  private refused: TlsState['refused'] = null;
  private lastAddressCheck = 0;

  constructor(o: ScreensTlsOptions) {
    this.o = { now: () => Date.now(), hostname: () => osHostname(), addresses: localAddresses, ...o };
    this.local = new LocalAuthority({ dir: join(o.home, 'tls'), hostname: this.o.hostname, addresses: this.o.addresses, now: this.o.now, ...(o.log ? { log: o.log } : {}) });
  }

  /** Whether the config asks for HTTPS. */
  static wanted(t: NetworkScreensTls | undefined): t is NetworkScreensTls & { mode: 'self-signed' | 'files' } {
    return !!t && (t.mode === 'self-signed' || t.mode === 'files');
  }

  /**
   * The certificate the config asks for, ready for the server. Throws a TlsProblem when it
   * can't be had: the server then doesn't listen (never plain http instead).
   */
  prepare(t: NetworkScreensTls): { context: SecureContextOptions; redirect: boolean } {
    this.cfg = t;
    this.current = null;
    this.problem = null;
    this.refused = null;
    try {
      this.current = this.load(t);
    } catch (err) {
      this.problem = err instanceof TlsProblem ? err : new TlsProblem('invalid', err instanceof Error ? err.message : String(err));
      throw this.problem;
    }
    return { context: this.current.options, redirect: t.redirect === true };
  }

  private load(t: NetworkScreensTls): Current {
    if (t.mode === 'files') return loadFiles(t);
    let local: LocalCerts;
    try {
      local = this.local.ensure(t.names ?? []);
    } catch (err) {
      throw new TlsProblem('authority', `Kiosko's own certificate could not be made: ${err instanceof Error ? err.message : String(err)}`, { reason: err instanceof Error ? err.message : String(err) });
    }
    return { options: { cert: local.cert, key: local.key }, x: new X509Certificate(local.cert), local };
  }

  /** No HTTPS any more (the config turned it off, or the server stopped). */
  stop(): void {
    this.cfg = null;
    this.current = null;
    this.problem = null;
    this.refused = null;
  }

  /**
   * Whether the certificate must change: with `localAddress` (a connection came in on it), only
   * when this computer has a new address its certificate lacks; without (every minute), also when
   * it nears its end, or the user's files were replaced. New options for the server, or null.
   */
  check(localAddress?: string): SecureContextOptions | null {
    const t = this.cfg;
    const cur = this.current;
    if (!t || !cur) return null;
    if (t.mode === 'files') {
      if (localAddress !== undefined || stampOf(cur.paths ?? []) === cur.stamp) return null;
      try {
        const next = loadFiles(t);
        this.current = next;
        this.problem = null;
        this.o.log?.(`the certificate files changed: serving the new one (until ${next.x.validTo})`);
        return next.options;
      } catch (err) {
        const p = err instanceof TlsProblem ? err : new TlsProblem('invalid', String(err));
        // The files changed and the new ones don't load: keep the previous certificate, and don't log it every minute.
        if (this.problem?.message !== p.message) this.o.log?.(`the certificate files changed but can't be used (${p.message}): still serving the previous one`);
        this.problem = p;
        cur.stamp = stampOf(cur.paths ?? []);
        return null;
      }
    }
    if (localAddress !== undefined) {
      const a = localAddress.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1').replace(/%.*$/, '').toLowerCase();
      if (!a || cur.local?.covers.ips.includes(a) || cur.local?.uncovered.includes(a)) return null;
      if (this.o.now() - this.lastAddressCheck < ADDRESS_CHECK_MS) return null;
      this.lastAddressCheck = this.o.now();
    }
    let next: Current;
    try {
      next = this.load(t);
    } catch (err) {
      this.problem = err instanceof TlsProblem ? err : new TlsProblem('invalid', String(err));
      return null;
    }
    this.problem = null;
    if (next.local?.cert === cur.local?.cert) {
      this.current = next;
      return null;
    }
    this.current = next;
    return next.options;
  }

  /** A new authority of Kiosko's own (self-signed only): every device that installed the old one must install it again. */
  renewAuthority(): SecureContextOptions {
    const t = this.cfg;
    if (!t || t.mode !== 'self-signed') throw new TlsProblem('authority', 'Kiosko\'s own certificate is not in use');
    const local = this.local.renewAuthority(t.names ?? []);
    this.current = { options: { cert: local.cert, key: local.key }, x: new X509Certificate(local.cert), local };
    this.problem = null;
    return this.current.options;
  }

  /** Kiosko's own authority, DER (self-signed only): what a device installs. */
  authorityDer(): Buffer | null {
    return this.cfg?.mode === 'self-signed' ? (this.current?.local?.caDer ?? null) : null;
  }

  /** A browser broke off the handshake. */
  refusedBy(address: string, reason: string): void {
    this.refused = { at: this.o.now(), address, reason, count: (this.refused?.count ?? 0) + 1 };
  }

  /** What the editor shows; `hosts`: the addresses (and names) it lists for opening the page. */
  state(hosts: string[] = []): TlsState | null {
    const t = this.cfg;
    if (!t || !ScreensTls.wanted(t)) return null;
    const cur = this.current;
    const now = this.o.now();
    const warnings: TlsState['warnings'] = [];
    if (cur) {
      const from = Date.parse(cur.x.validFrom);
      const to = Date.parse(cur.x.validTo);
      if (to < now) warnings.push({ code: 'expired', params: { date: to } });
      else if (to - now < WARN_BEFORE) warnings.push({ code: 'expiresSoon', params: { date: to, days: Math.max(0, Math.floor((to - now) / DAY)) } });
      if (from > now) warnings.push({ code: 'notYet', params: { date: from } });
    }
    const uncovered = cur ? [...new Set([...(cur.local?.uncovered ?? []), ...hosts.filter((h) => !covers(cur.x, h))])] : [];
    const ca = cur?.local ? new X509Certificate(cur.local.ca) : null;
    return {
      mode: t.mode,
      redirect: t.redirect === true,
      cert: cur ? infoOf(cur.x) : null,
      authority: ca && cur?.local ? { ...infoOf(ca), created: cur.local.caCreated } : null,
      uncovered,
      problem: this.problem && { code: this.problem.code, message: this.problem.message, params: this.problem.params },
      warnings,
      refused: this.refused,
    };
  }

  /** The DNS names of the certificate served, for addresses to open the page by (not wildcards, not localhost). */
  dnsNames(): string[] {
    const x = this.current?.x;
    if (!x) return [];
    return infoOf(x).names.filter((n) => !isIP(n) && !n.startsWith('*.') && n !== 'localhost');
  }
}
