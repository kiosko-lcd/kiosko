/**
 * "Report a problem": the technical part of a bug report, made from the
 * running Kiosko for the editor to show, let the person read and change, and
 * hand to GitHub as a new issue's text. Nothing is sent anywhere from here:
 * the editor opens github.com with the text in the address, or copies it.
 *
 * What it says: Kiosko's version, the system, how it was installed, the
 * screens (their kind, size and how they are doing, not their names), the
 * plugins and their versions, what is failing, and the last lines of the
 * activity log. What it hides (`redact`): the home folder and the user's
 * name, the machine's name, e-mail addresses, tokens and keys in addresses
 * and headers, long opaque strings, the last parts of IP and MAC addresses.
 * Alerts go by count and plugin only: their titles may name rooms or people.
 *
 * Pure: the server gathers `ReportInput` (server.ts, `/api/report`).
 */

export interface ReportLog {
  at: number;
  scope: string;
  message: string;
}

export interface ReportPlugin {
  id: string;
  version: string;
  /** Comes with Kiosko or is one of the official ones. */
  official: boolean;
  /** `builtin`, `npm:<package>` or a folder (only its kind is said). */
  origin: string;
  enabled: boolean;
  /** Running in a process of its own: its state (`running`, `asleep`, `failed`…) and last error. */
  isolation?: { state: string; lastError?: string | null };
}

export interface ReportScreen {
  driver: string;
  width: number;
  height: number;
  rotate?: number;
  enabled: boolean;
  /** `present`, `absent`, `unknown`. */
  presence?: string;
  deviceOk?: boolean;
  deviceCode?: string;
  deviceMessage?: string;
  paused?: boolean;
  fps?: number;
  thread?: boolean;
}

export interface ReportInput {
  version: string;
  platform: string;
  arch: string;
  osRelease: string;
  node: string;
  locale: string;
  install?: { kind: string; service: string | null } | null;
  sandbox: boolean;
  demo: boolean;
  plugins: ReportPlugin[];
  /** Plugins that didn't load, and why. */
  refused: { id: string; why: string }[];
  /** What the plugin registry complained about while loading. */
  loadProblems: string[];
  screens: ReportScreen[];
  /** The status's problems (a source failing, a screen not answering…). */
  problems: string[];
  /** Alerts showing now: how many, from which plugins. */
  alerts: { plugin: string }[];
  logs: ReportLog[];
  /** For `redact`: the folder, user and machine names to hide. */
  home: string;
  user: string;
  hostname: string;
}

export interface Report {
  /** Everything but the log, in Markdown. */
  text: string;
  /** The log's lines, oldest first, already hidden what must be; the editor leaves out the oldest when the address would be too long. */
  logs: string[];
}

/** Lines of the log a report carries at most. */
export const REPORT_LOG_LINES = 80;

/** Names that say secret wherever they appear (`password: …`, `"apiKey":"…"`). */
const SECRET_NAMES = 'access_token|refresh_token|id_token|token|api_?key|api-key|apikey|client_secret|secret|password|passwd|authorization';
/** In an address's query, these too (`?key=…&sig=…&code=…`): there they are credentials, in prose they are words. */
const QUERY_SECRETS = `${SECRET_NAMES}|key|pass|pwd|auth|sig|signature|session|sessionid|sid|code|otp`;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether an IPv4 address is on a local network (kept to its first two parts, so "the LAN" still shows). */
function privateV4(a: number, b: number): boolean {
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/**
 * Hides what a report must not carry. Applied to every line from the log
 * and every message from a plugin or a screen: they may quote paths,
 * addresses with keys in them, or a device's address.
 */
export function redact(text: string, who: { home: string; user: string; hostname: string }): string {
  let s = text;
  // The home folder first, as written on this system and with the other slash (Windows logs mix them).
  for (const home of new Set([who.home, who.home.replace(/\\/g, '/'), who.home.replace(/\//g, '\\')])) {
    if (home.length > 1) s = s.replace(new RegExp(escapeRe(home), 'gi'), '~');
  }
  // Bearer and Basic credentials, and key=value pairs whose name says secret (in addresses, headers, JSON).
  s = s.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 <hidden>');
  s = s.replace(new RegExp(`([?&;])(${QUERY_SECRETS})=([^\\s&#"']+)`, 'gi'), '$1$2=<hidden>');
  s = s.replace(new RegExp(`\\b(${SECRET_NAMES})(["']?\\s*[=:]\\s*["']?)([^\\s&"',;}]+)`, 'gi'), (_m, k: string, sep: string, v: string) => (v === '<hidden>' ? `${k}${sep}${v}` : `${k}${sep}<hidden>`));
  // A URL's user and password (https://user:pass@host).
  s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1<hidden>@');
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>');
  // MAC addresses: the maker's half stays (it says what kind of device), the rest goes.
  s = s.replace(/\b([0-9A-Fa-f]{2})([:-])([0-9A-Fa-f]{2})\2([0-9A-Fa-f]{2})\2[0-9A-Fa-f]{2}\2[0-9A-Fa-f]{2}\2[0-9A-Fa-f]{2}\b/g, (_m, a: string, sep: string, b: string, c: string) => [a, b, c, 'xx', 'xx', 'xx'].join(sep));
  s = s.replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, (m, a: string, b: string) => {
    const [x, y] = [Number(a), Number(b)];
    if (x === 127 || m === '0.0.0.0') return m;
    return privateV4(x, y) ? `${a}.${b}.x.x` : 'x.x.x.x';
  });
  // Long opaque strings: tokens, keys, session ids (hashes go too: they say nothing to a reader).
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, (m) => (/^[a-z]+(?:[-_][a-z]+)*$/.test(m) ? m : '<hidden>'));
  // The machine's and the user's names, as whole words (a short or common name would hide too much).
  for (const name of [who.hostname, who.user]) {
    if (name && name.length >= 3 && !/^(root|user|admin|kiosko|localhost)$/i.test(name)) s = s.replace(new RegExp(`\\b${escapeRe(name)}\\b`, 'gi'), name === who.user ? '<user>' : '<host>');
  }
  return s;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Where a plugin came from, without its folder. */
function originKind(p: ReportPlugin): string {
  if (p.origin === 'builtin') return 'built in';
  if (p.origin.startsWith('npm:')) return 'npm';
  return 'folder';
}

/** The time of a log line, UTC (the reader may be anywhere; the report says so once). */
const utc = (at: number) => new Date(at).toISOString().slice(11, 19);

/**
 * The report's technical part. The editor puts the person's own words above
 * it; everything here has gone through `redact`.
 */
export function buildReport(i: ReportInput, o: { logLines?: number } = {}): Report {
  const hide = (s: string) => redact(s, i);
  const lines: string[] = [];
  const install = i.install ? `${i.install.kind}${i.install.service ? ` (${i.install.service})` : ''}` : 'unknown';
  lines.push(`- **Kiosko** ${i.version} · ${i.platform} ${i.arch} (${hide(i.osRelease)}) · Node ${i.node}`);
  lines.push(`- **Installed** ${install} · **language** ${i.locale}${i.sandbox ? ' · **sandbox**' : ''}${i.demo ? ' · **demo**' : ''}`);

  lines.push('', `**Screens** (${i.screens.length})`, '');
  if (i.screens.length) {
    lines.push('| Kind | Size | On | Presence | Device | fps | Thread |', '|---|---|---|---|---|---|---|');
    for (const s of i.screens) {
      const device = s.deviceOk === undefined ? '' : s.deviceOk ? `ok${s.deviceCode ? ` (${s.deviceCode})` : ''}` : `✗ ${clip(hide(s.deviceMessage ?? s.deviceCode ?? 'failing'), 120)}`;
      const size = `${s.width}×${s.height}${s.rotate ? ` ↻${s.rotate}` : ''}`;
      lines.push(`| ${cell(s.driver)} | ${size} | ${s.enabled ? (s.paused ? 'paused' : 'yes') : 'no'} | ${s.presence ?? ''} | ${cell(device)} | ${s.fps ?? ''} | ${s.thread ? 'own' : 'main'} |`);
    }
  } else lines.push('None.');

  const official = i.plugins.filter((p) => p.official);
  const others = i.plugins.filter((p) => !p.official);
  const plugin = (p: ReportPlugin) => {
    const iso = p.isolation ? `, isolated: ${p.isolation.state}${p.isolation.lastError ? ` (${clip(hide(p.isolation.lastError), 100)})` : ''}` : '';
    return `${p.id} ${p.version}${p.enabled ? '' : ' (off)'}${iso}`;
  };
  lines.push('', `**Plugins** (${i.plugins.length}: ${official.length} official, ${others.length} others)`, '');
  if (official.length) lines.push(`- Official: ${official.map(plugin).join(', ')}`);
  for (const p of others) lines.push(`- ${plugin(p)} · ${originKind(p)}`);
  for (const r of i.refused) lines.push(`- ✗ ${r.id} didn't load: ${clip(hide(r.why), 200)}`);
  for (const m of i.loadProblems) lines.push(`- ✗ ${clip(hide(m), 200)}`);

  lines.push('', '**Problems now**', '');
  if (i.problems.length) for (const p of i.problems) lines.push(`- ${clip(hide(p), 240)}`);
  else lines.push('None.');
  if (i.alerts.length) {
    const by = new Map<string, number>();
    for (const a of i.alerts) by.set(a.plugin, (by.get(a.plugin) ?? 0) + 1);
    lines.push('', `**Alerts showing** (${i.alerts.length}): ${[...by].map(([p, n]) => `${p} ×${n}`).join(', ')}`);
  }

  const keep = Math.max(0, o.logLines ?? REPORT_LOG_LINES);
  const logs = (keep ? i.logs.slice(-keep) : []).map((l) => clip(`${utc(l.at)} ${l.scope}: ${hide(l.message)}`, 400));
  return { text: lines.join('\n'), logs };
}
