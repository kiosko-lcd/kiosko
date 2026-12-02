/**
 * Kiosko's own certificates for the network-screens server (docs/browser-screens.md,
 * "HTTPS"), kept in `<Kiosko's folder>/tls`:
 *
 *   ca.crt, ca.key, ca.json            a certificate authority of its own (10 years), made the
 *                                      first time; ca.json says what it may vouch for
 *   screens.crt, screens.key, screens.json   the server's certificate, signed by it (397 days)
 *
 * The server's certificate is made again, by itself, when it nears its end
 * or when this computer's addresses or names change (a new address from
 * DHCP, a name added in the editor): devices that installed the authority
 * keep trusting it. The authority is fenced (x509.ts): it only vouches for
 * this computer's names, the names given when it was made, local network
 * ranges and the public addresses this computer had then. A name or address
 * outside that needs a new authority (`renewAuthority`), which every device
 * that installed the old one must install again.
 */
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { restrictToOwner } from '@kiosko/core';
import { LOCAL_RANGES, inRange, isDnsName, makeAuthority, makeServerCert, pemToDer, underName, type Issued } from './x509.ts';

const DAY = 86_400_000;
/** Renewed this long before it ends. */
const RENEW_BEFORE = 30 * DAY;

export interface LocalCaDeps {
  /** The folder (`<Kiosko's folder>/tls`). */
  dir: string;
  /** This computer's host name. */
  hostname(): string;
  /** This computer's addresses. */
  addresses(): string[];
  now?(): number;
  log?(m: string): void;
}

export interface Permitted {
  dns: string[];
  ips: string[];
}

export interface LocalCerts {
  /** The server's certificate and key, PEM. */
  cert: string;
  key: string;
  /** The authority's certificate, PEM and DER. */
  ca: string;
  caDer: Buffer;
  /** When the authority was made. */
  caCreated: number;
  /** Names and addresses asked for that the authority can't vouch for: browsers warn there. */
  uncovered: string[];
  /** What the server's certificate covers. */
  covers: { dns: string[]; ips: string[] };
}

const uniq = (xs: string[]) => [...new Set(xs)];
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Whether an address can't be reached from another device without a zone (IPv6 link-local): left out of certificates. */
const linkLocal6 = (ip: string) => isIP(ip.replace(/%.*$/, '')) === 6 && inRange(ip, 'fe80::/10');

export class LocalAuthority {
  private readonly d: Required<Omit<LocalCaDeps, 'log'>> & Pick<LocalCaDeps, 'log'>;

  constructor(deps: LocalCaDeps) {
    this.d = { now: () => Date.now(), ...deps };
  }

  private path(f: string): string {
    return join(this.d.dir, f);
  }

  private write(f: string, text: string, secret = false): void {
    writeFileSync(this.path(f), text, secret ? { mode: 0o600 } : {});
    if (secret) restrictToOwner(this.path(f));
  }

  /** The names and addresses the server's certificate should carry, from this computer and the ones given. */
  wanted(names: string[]): Permitted {
    const host = this.d.hostname().toLowerCase();
    const dns = ['localhost', ...(isDnsName(host) ? [host, ...(host.includes('.') ? [] : [`${host}.local`])] : [])];
    const ips: string[] = [];
    for (const n of names) {
      const v = n.trim().toLowerCase();
      if (isIP(v)) ips.push(v);
      else if (isDnsName(v)) dns.push(v);
    }
    for (const a of this.d.addresses()) if (!linkLocal6(a)) ips.push(a.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1').toLowerCase());
    return { dns: uniq(dns), ips: uniq(['127.0.0.1', '::1', ...ips]) };
  }

  /** What a new authority may vouch for: the names wanted now, local ranges and the public addresses wanted now. */
  private permittedFor(w: Permitted): Permitted {
    return {
      dns: uniq(w.dns.map((d) => d.replace(/^\*\./, ''))),
      ips: [...LOCAL_RANGES, ...w.ips.filter((ip) => !LOCAL_RANGES.some((r) => inRange(ip, r)))],
    };
  }

  /** The authority on disk, if it is whole, readable and not near its end. */
  private loadAuthority(): { issued: Issued; x: X509Certificate; permitted: Permitted; created: number } | null {
    try {
      const cert = readFileSync(this.path('ca.crt'), 'utf8');
      const key = readFileSync(this.path('ca.key'), 'utf8');
      const meta = JSON.parse(readFileSync(this.path('ca.json'), 'utf8')) as { permitted?: Permitted; created?: number };
      const x = new X509Certificate(cert);
      if (!x.ca || Date.parse(x.validTo) - this.d.now() < RENEW_BEFORE) return null;
      if (!meta.permitted || !Array.isArray(meta.permitted.dns) || !Array.isArray(meta.permitted.ips)) return null;
      return { issued: { cert, key }, x, permitted: meta.permitted, created: Number(meta.created) || Date.parse(x.validFrom) };
    } catch {
      return null;
    }
  }

  private newAuthority(w: Permitted): { issued: Issued; x: X509Certificate; permitted: Permitted; created: number } {
    mkdirSync(this.d.dir, { recursive: true });
    const permitted = this.permittedFor(w);
    const host = this.d.hostname() || 'this computer';
    const issued = makeAuthority({ name: `Kiosko on ${host}`.slice(0, 64), permitted, now: new Date(this.d.now()) });
    const created = this.d.now();
    // The key first: an authority whose key isn't there is made again.
    this.write('ca.key', issued.key, true);
    this.write('ca.crt', issued.cert);
    this.write('ca.json', `${JSON.stringify({ created, permitted }, null, 2)}\n`);
    rmSync(this.path('screens.crt'), { force: true });
    this.d.log?.(`made a new certificate authority (${issued.cert.length} bytes) in ${this.d.dir}`);
    return { issued, x: new X509Certificate(issued.cert), permitted, created };
  }

  /**
   * The authority (made the first time, or when it is gone or near its end), and a server
   * certificate for `names` and this computer's addresses (made again when they changed or it
   * nears its end). Synchronous: making both takes a few milliseconds.
   */
  ensure(names: string[] = []): LocalCerts {
    const w = this.wanted(names);
    const ca = this.loadAuthority() ?? this.newAuthority(w);
    const coveredDns = w.dns.filter((d) => ca.permitted.dns.some((p) => underName(d, p)));
    const coveredIps = w.ips.filter((ip) => ca.permitted.ips.some((r) => inRange(ip, r)));
    const uncovered = [...w.dns.filter((d) => !coveredDns.includes(d)), ...w.ips.filter((ip) => !coveredIps.includes(ip))];
    let leaf: Issued | null = null;
    try {
      const cert = readFileSync(this.path('screens.crt'), 'utf8');
      const key = readFileSync(this.path('screens.key'), 'utf8');
      const meta = JSON.parse(readFileSync(this.path('screens.json'), 'utf8')) as Permitted;
      const x = new X509Certificate(cert);
      const fresh = Date.parse(x.validTo) - this.d.now() >= RENEW_BEFORE && Date.parse(x.validFrom) <= this.d.now();
      if (fresh && x.checkIssued(ca.x) && x.verify(ca.x.publicKey) && sameSet(meta.dns, coveredDns) && sameSet(meta.ips, coveredIps)) leaf = { cert, key };
    } catch {
      /* none yet, or unreadable: made below */
    }
    if (!leaf) {
      leaf = makeServerCert(ca.issued, { dns: coveredDns, ips: coveredIps, now: new Date(this.d.now()) });
      this.write('screens.key', leaf.key, true);
      this.write('screens.crt', leaf.cert);
      this.write('screens.json', `${JSON.stringify({ dns: coveredDns, ips: coveredIps }, null, 2)}\n`);
      this.d.log?.(`made the network screens' certificate for ${[...coveredDns, ...coveredIps].join(', ')}`);
    }
    return { cert: leaf.cert, key: leaf.key, ca: ca.issued.cert, caDer: pemToDer(ca.issued.cert)!, caCreated: ca.created, uncovered, covers: { dns: coveredDns, ips: coveredIps } };
  }

  /** A new authority for the names wanted now (and so a new server certificate): devices must install it again. */
  renewAuthority(names: string[] = []): LocalCerts {
    for (const f of ['ca.crt', 'ca.key', 'ca.json', 'screens.crt', 'screens.key', 'screens.json']) rmSync(this.path(f), { force: true });
    this.newAuthority(this.wanted(names));
    return this.ensure(names);
  }

  /** Whether the authority's files are there (made before). */
  exists(): boolean {
    return existsSync(this.path('ca.crt'));
  }
}
