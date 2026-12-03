/**
 * Just enough X.509 to make Kiosko's own certificates for the network-screens
 * server (docs/browser-screens.md, "HTTPS"): a small certificate authority of
 * its own, and the server's certificate signed by it. Node reads certificates
 * (X509Certificate) but doesn't make them, so this writes their DER by hand:
 * ECDSA P-256 with SHA-256, which every browser able to show a screen takes.
 *
 * The authority is fenced with name constraints: it can only vouch for the
 * names and addresses it was made for (this computer's names, local network
 * ranges), so a device that installs it trusts it for nothing else, even if
 * its key were stolen. Browsers that don't read the constraint (they are
 * marked non-critical for them) still accept the certificates.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { isIP } from 'node:net';

// ---- DER -----------------------------------------------------------------------------------

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const b: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) b.unshift(x & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
}
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
const octets = (b: Buffer) => tlv(0x04, b);
const bitString = (b: Buffer, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
/** A non-negative INTEGER from its big-endian bytes. */
function uint(b: Buffer): Buffer {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const v = b.subarray(i);
  return tlv(0x02, v[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v);
}
function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [a! * 40 + b!];
  for (const n of rest) {
    const enc = [n & 0x7f];
    for (let x = Math.floor(n / 128); x > 0; x = Math.floor(x / 128)) enc.unshift((x & 0x7f) | 0x80);
    out.push(...enc);
  }
  return tlv(0x06, Buffer.from(out));
}
/** UTCTime until 2049, GeneralizedTime after (RFC 5280 4.1.2.5). */
function time(d: Date): Buffer {
  const s = `${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(s.slice(2))) : tlv(0x18, Buffer.from(s));
}

/** Where a TLV's content starts and ends, and its tag. */
function readTlv(b: Buffer, at: number): { tag: number; start: number; end: number } {
  const tag = b[at]!;
  let n = b[at + 1]!;
  let start = at + 2;
  if (n & 0x80) {
    const k = n & 0x7f;
    n = 0;
    for (let i = 0; i < k; i++) n = n * 256 + b[start + i]!;
    start += k;
  }
  return { tag, start, end: start + n };
}
/** The TLVs inside the constructed TLV at `at`, whole. */
function childrenOf(b: Buffer, at = 0): Buffer[] {
  const { start, end } = readTlv(b, at);
  const out: Buffer[] = [];
  for (let p = start; p < end; ) {
    const c = readTlv(b, p);
    out.push(b.subarray(p, c.end));
    p = c.end;
  }
  return out;
}

// ---- addresses -----------------------------------------------------------------------------

/** An IP address's bytes (4 or 16), or null if it isn't one. A zone (`%eth0`) is dropped. */
export function ipBytes(ip: string): Buffer | null {
  const s = ip.replace(/%.*$/, '');
  const v = isIP(s);
  if (v === 4) return Buffer.from(s.split('.').map(Number));
  if (v !== 6) return null;
  let t = s;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(t);
  if (v4) {
    const b = ipBytes(v4[1]!)!;
    t = `${t.slice(0, -v4[1]!.length)}${b.readUInt16BE(0).toString(16)}:${b.readUInt16BE(2).toString(16)}`;
  }
  const [head, tail] = t.split('::');
  const h = head ? head.split(':') : [];
  const tl = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(8 - h.length - tl.length).fill('0'), ...tl];
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16), i * 2));
  return out;
}

/** An address and the mask of a CIDR range (`192.168.0.0/16`), as a name constraint writes them. */
function rangeBytes(cidr: string): Buffer {
  const [ip, bits] = cidr.split('/');
  const a = ipBytes(ip!);
  if (!a) throw new Error(`not an address range: ${cidr}`);
  const n = bits === undefined ? a.length * 8 : Number(bits);
  const mask = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) {
    const k = Math.max(0, Math.min(8, n - i * 8));
    mask[i] = k ? (0xff << (8 - k)) & 0xff : 0;
  }
  return Buffer.concat([a.map((x, i) => x & mask[i]!), mask]);
}

/** Whether `ip` is inside the CIDR range. */
export function inRange(ip: string, cidr: string): boolean {
  const a = ipBytes(ip);
  const r = rangeBytes(cidr);
  if (!a || a.length * 2 !== r.length) return false;
  for (let i = 0; i < a.length; i++) if ((a[i]! & r[a.length + i]!) !== r[i]) return false;
  return true;
}

/**
 * The local network's ranges: private (RFC 1918), shared (100.64/10: carrier NAT, Tailscale),
 * link-local and loopback, and their IPv6 counterparts (unique local, link-local, loopback).
 */
export const LOCAL_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', '127.0.0.0/8', 'fc00::/7', 'fe80::/10', '::1/128'];

/** Whether a DNS name falls under a name constraint's name (RFC 5280: the name, or labels added to its left). */
export function underName(name: string, constraint: string): boolean {
  const n = name.toLowerCase().replace(/^\*\./, '');
  const c = constraint.toLowerCase();
  return n === c || n.endsWith(`.${c}`);
}

/** A host name a certificate can carry: letters, digits and hyphens in dot-separated labels (`*.` first allowed). */
export function isDnsName(s: string): boolean {
  return s.length <= 253 && /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(s) && !isIP(s);
}

// ---- certificates --------------------------------------------------------------------------

const OID = {
  ecdsaSha256: '1.2.840.10045.4.3.2',
  cn: '2.5.4.3',
  o: '2.5.4.10',
  subjectKeyId: '2.5.29.14',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  nameConstraints: '2.5.29.30',
  authorityKeyId: '2.5.29.35',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
};

const SIG_ALG = seq(oid(OID.ecdsaSha256));

const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
const name = (cn: string) => seq(set(seq(oid(OID.o), utf8('Kiosko'))), set(seq(oid(OID.cn), utf8(cn))));

/**
 * The key identifier of a public key: the leftmost 160 bits of SHA-256 of its point (RFC 7093 2,
 * method 1). Kiosko 0.2.24 and earlier used SHA-1 (RFC 5280 4.2.1.2); either is only a name for the
 * key, and an authority made then keeps its own (subjectKeyIdOf).
 */
function keyId(pub: KeyObject): Buffer {
  const j = pub.export({ format: 'jwk' });
  return createHash('sha256').update(Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')])).digest().subarray(0, 20);
}

/** A certificate's subject key identifier, or null when it has none. */
export function subjectKeyIdOf(der: Buffer): Buffer | null {
  const want = oid(OID.subjectKeyId);
  // Certificate → TBSCertificate → its [3] extensions → the SEQUENCE of them.
  const exts = childrenOf(childrenOf(der)[0]!).find((c) => c[0] === 0xa3);
  if (!exts) return null;
  for (const e of childrenOf(childrenOf(exts)[0]!)) {
    const parts = childrenOf(e);
    if (!parts[0]!.equals(want)) continue;
    // extnValue: an OCTET STRING holding the KeyIdentifier, itself an OCTET STRING.
    const inner = parts.at(-1)!;
    const { start, end } = readTlv(inner, 0);
    const id = inner.subarray(start, end);
    const v = readTlv(id, 0);
    return id[0] === 0x04 ? Buffer.from(id.subarray(v.start, v.end)) : null;
  }
  return null;
}

const pem = (label: string, der: Buffer) => `-----BEGIN ${label}-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;

/** The DER of the first PEM block of a kind. */
export function pemToDer(text: string, label = 'CERTIFICATE'): Buffer | null {
  const m = new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`).exec(text);
  return m ? Buffer.from(m[1]!.replace(/\s+/g, ''), 'base64') : null;
}

export interface Issued {
  /** The certificate, PEM. */
  cert: string;
  /** Its private key, PKCS#8 PEM. */
  key: string;
}

interface Signed {
  subject: string;
  issuer: { name: Buffer; key: KeyObject; id: Buffer } | null;
  days: number;
  now: Date;
  extensions: Buffer[];
}

function issue(o: Signed): Issued {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const subject = name(o.subject);
  const id = keyId(pair.publicKey);
  const signer = o.issuer ?? { name: subject, key: pair.privateKey, id };
  // A little in the past: a device whose clock runs a few minutes late still takes it.
  const from = new Date(Math.floor(o.now.getTime() / 1000) * 1000 - 3600_000);
  const to = new Date(from.getTime() + o.days * 86_400_000);
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x01;
  const tbs = seq(
    tlv(0xa0, uint(Buffer.from([2]))),
    uint(serial),
    SIG_ALG,
    signer.name,
    seq(time(from), time(to)),
    subject,
    pair.publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...o.extensions, ext(OID.subjectKeyId, false, octets(id)), ext(OID.authorityKeyId, false, seq(tlv(0x80, signer.id))))),
  );
  const sig = sign('sha256', tbs, signer.key);
  return { cert: pem('CERTIFICATE', seq(tbs, SIG_ALG, bitString(sig))), key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
}

export interface AuthorityOptions {
  /** Its common name, e.g. `Kiosko on desk-pc`. */
  name: string;
  /** What it may vouch for: DNS names (and the names under them), IP ranges (CIDR; a bare address is that one only). */
  permitted: { dns: string[]; ips: string[] };
  days?: number;
  now?: Date;
}

/** A certificate authority of Kiosko's own (10 years), which can sign server certificates and nothing under it. */
export function makeAuthority(o: AuthorityOptions): Issued {
  const subtrees = [...o.permitted.dns.map((d) => seq(tlv(0x82, Buffer.from(d.toLowerCase(), 'ascii')))), ...o.permitted.ips.map((r) => seq(tlv(0x87, rangeBytes(r))))];
  return issue({
    subject: o.name,
    issuer: null,
    days: o.days ?? 3650,
    now: o.now ?? new Date(),
    extensions: [
      // A CA, and no CA under it.
      ext(OID.basicConstraints, true, seq(bool(true), uint(Buffer.from([0])))),
      // keyCertSign and cRLSign (bits 5 and 6).
      ext(OID.keyUsage, true, bitString(Buffer.from([0x06]), 1)),
      // Non-critical so that a browser which can't read it still takes the certificates (CA/B BR 7.1.2.10.8 allows it).
      ...(subtrees.length ? [ext(OID.nameConstraints, false, seq(tlv(0xa0, ...subtrees)))] : []),
    ],
  });
}

export interface ServerCertOptions {
  /** The names (DNS) and addresses (IP) it is for. */
  dns: string[];
  ips: string[];
  /** 397 days: under every browser's limit (Apple's 398 for public ones, 825 for any). */
  days?: number;
  now?: Date;
  name?: string;
}

/** A server certificate for these names and addresses, signed by the authority. */
export function makeServerCert(authority: Issued, o: ServerCertOptions): Issued {
  const caDer = pemToDer(authority.cert);
  if (!caDer) throw new Error('the authority is not a PEM certificate');
  // Certificate → TBSCertificate → [version, serial, signature, issuer, validity, subject, …]: the issuer here is its subject.
  const tbs = childrenOf(caDer)[0]!;
  const caSubject = childrenOf(tbs)[5]!;
  const caKey = createPrivateKey(authority.key);
  const general = [...o.dns.map((d) => tlv(0x82, Buffer.from(d.toLowerCase(), 'ascii'))), ...o.ips.map((ip) => tlv(0x87, ipBytes(ip)!))];
  if (!general.length) throw new Error('a certificate needs at least one name or address');
  return issue({
    subject: o.name ?? 'Kiosko network screens',
    // Its own identifier, as written in it: one made by an older Kiosko named its key another way.
    issuer: { name: caSubject, key: caKey, id: subjectKeyIdOf(caDer) ?? keyId(createPublicKey(caKey)) },
    days: o.days ?? 397,
    now: o.now ?? new Date(),
    extensions: [
      ext(OID.basicConstraints, true, seq()),
      // digitalSignature (bit 0): what an ECDSA key does in TLS.
      ext(OID.keyUsage, true, bitString(Buffer.from([0x80]), 7)),
      ext(OID.extKeyUsage, false, seq(oid(OID.serverAuth))),
      ext(OID.subjectAltName, false, seq(...general)),
    ],
  });
}

/** SHA-256 of a certificate's DER, as `AB:CD:…` (what browsers and phones show). */
export function fingerprint(der: Buffer): string {
  return createHash('sha256').update(der).digest('hex').toUpperCase().replace(/(..)(?=.)/g, '$1:');
}
