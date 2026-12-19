/**
 * Turning whatever was read from disk (or sent by the editor, or written by
 * an AI) into a complete `Config`. Pure (no Node), so validation can run
 * anywhere.
 */
import { TIME_FORMATS } from '@kiosko/sdk/format';
import { RISES_IN } from '@kiosko/sdk/theme';
import { DEFAULT_WORKDAY } from '@kiosko/sdk/workday';
import { suggestGrid } from '../layout/grid.ts';
import { isProfileId, normalizeProfiles } from './profiles.ts';
import { ALERT_CLOSE_MAX_MS, ALERT_CLOSE_MS, ALERT_THRESHOLDS, CONFIG_VERSION, PUSH_NAME_PATTERN, DEFAULT_CONFIG, DEFAULT_NETWORK_SCREENS, DEFAULT_MAX_BYTES, TEXT_SCALE, SETUP_STATES, THREADS_MODES, TLS_MODES, TOUCH_MODES, type Config, type NetworkScreens, type NetworkScreensTls, type Screen, type ScreenAlerts, type ScreenSound, type ScreenTouch, COMPARE_OPS, type ContextTiming, type ShowWhenRule, type ThemePoint } from './model.ts';

/**
 * The keys Kiosko knows in each object of the config it rebuilds, the
 * properties `configSchema` (schema.ts) gives them. Anything else in one of
 * them (written by a newer Kiosko, or by hand) is kept as it is: a config
 * loaded and saved here never loses what this version doesn't know.
 */
export const KNOWN_KEYS = {
  screen: ['id', 'name', 'enabled', 'width', 'height', 'rotate', 'device', 'pages', 'pinnedPage', 'context', 'interludes', 'pixelShift', 'sleepWhenIdle', 'jpegQuality', 'maxBytes', 'maxFps', 'theme', 'themeSchedule', 'dither', 'readingDistance', 'textScale', 'diagonalIn', 'thread', 'touch', 'sound', 'alerts'],
  page: ['id', 'name', 'enabled', 'durationMs', 'when', 'showWhen', 'inRotation', 'grid', 'gravity', 'background', 'tiles'],
  tile: ['id', 'x', 'y', 'w', 'h', 'locked', 'widgets', 'rotateMs', 'chrome'],
  interlude: ['type', 'id', 'enabled', 'everyMs', 'maxSeconds', 'options'],
  showWhenRule: ['label', 'priority', 'app', 'source', 'profile', 'path', 'op', 'value', 'time', 'urgent'],
  ruleTime: ['start', 'end', 'days'],
  themePoint: ['at', 'theme'],
  context: ['minMs', 'holdMs'],
  alerts: ['minLevel', 'quiet', 'closeAfterMs', 'criticalCloseAfterMs'],
  quiet: ['start', 'end'],
  touch: ['mode', 'holdMs', 'wakeMs', 'settleMs', 'alerts', 'feedback'],
  sound: ['on', 'volume'],
  plugins: ['disabled', 'jobs', 'isolate'],
  homeassistant: ['enabled', 'broker', 'username', 'password', 'discoveryPrefix', 'nodeId'],
  networkScreens: ['enabled', 'host', 'port', 'tls', 'pushes'],
  tls: ['mode', 'cert', 'key', 'passphrase', 'names', 'redirect'],
  push: ['hooks'],
  pushHook: ['name', 'token', 'alerts'],
} as const satisfies Record<string, readonly string[]>;

/** The keys of `o` that are not in `known`, as written. */
function unknownKeys(o: unknown, known: readonly string[]): Record<string, unknown> {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
  return Object.fromEntries(Object.entries(o).filter(([k]) => !known.includes(k)));
}

const hasKeys = (o: object) => Object.keys(o).length > 0;

/**
 * Fills gaps of a config written by hand or by an older version. Never throws.
 * The top-level shape it accepts is described, for other tools, by
 * `configSchema` (schema.ts): change both together. Keys it doesn't know are
 * kept, at every level (see `KNOWN_KEYS`), and so is the version of a config
 * written by a newer Kiosko.
 */
export function normalize(raw: unknown): Config {
  const { $schema, threads, setup, bootAnimation, sourceProfiles, themeSchedule, ...c } = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<Config>;
  const screens = Array.isArray(c.screens) ? c.screens.map(normalizeScreen) : [];
  const profiles = normalizeProfiles(sourceProfiles);
  return {
    ...(typeof $schema === 'string' && $schema ? { $schema } : {}),
    ...DEFAULT_CONFIG,
    ...c,
    // A newer Kiosko's config keeps its version: saving it here doesn't make it look older than it is.
    version: Number.isInteger(c.version) && c.version! > CONFIG_VERSION ? c.version! : CONFIG_VERSION,
    timeFormat: TIME_FORMATS.includes(c.timeFormat as never) ? c.timeFormat! : DEFAULT_CONFIG.timeFormat,
    risesIn: RISES_IN.includes(c.risesIn as never) ? c.risesIn! : DEFAULT_CONFIG.risesIn,
    // A copy of the defaults: the editor edits the result in place.
    workday: { ...(JSON.parse(JSON.stringify(DEFAULT_WORKDAY)) as typeof DEFAULT_WORKDAY), ...(c.workday ?? {}) },
    sources: c.sources ?? {},
    // Only when there are any: a config without profiles stays as it was.
    ...(profiles ? { sourceProfiles: profiles } : {}),
    plugins: { ...unknownKeys(c.plugins, KNOWN_KEYS.plugins), disabled: c.plugins?.disabled ?? [], ...jobSwitches(c.plugins?.jobs), ...(isolateOf(c.plugins?.isolate) ? { isolate: isolateOf(c.plugins?.isolate)! } : {}) },
    server: { ...DEFAULT_CONFIG.server, ...(c.server ?? {}) },
    ...(c.homeassistant && typeof c.homeassistant === 'object' ? { homeassistant: normalizeHa(c.homeassistant) } : {}),
    ...(c.networkScreens && typeof c.networkScreens === 'object' ? { networkScreens: normalizeNet(c.networkScreens) } : {}),
    ...(c.push && typeof c.push === 'object' ? { push: normalizePush(c.push) } : {}),
    ...normalizeThemeSchedule(themeSchedule),
    ...(THREADS_MODES.includes(threads as never) ? { threads: threads! } : {}),
    ...(SETUP_STATES.includes(setup as never) ? { setup: setup! } : {}),
    // On unless switched off: only `false` is written.
    ...(bootAnimation === false ? { bootAnimation: false } : {}),
    screens,
  };
}

function normalizeNet(n: Partial<NetworkScreens>): NetworkScreens {
  const port = Math.round(Number(n.port));
  const tls = n.tls && typeof n.tls === 'object' ? normalizeTls(n.tls) : null;
  return {
    ...unknownKeys(n, KNOWN_KEYS.networkScreens),
    enabled: n.enabled === true,
    host: (typeof n.host === 'string' && n.host.trim()) || DEFAULT_NETWORK_SCREENS.host,
    port: port >= 1 && port <= 65535 ? port : DEFAULT_NETWORK_SCREENS.port,
    ...(tls ? { tls } : {}),
    ...(n.pushes === true ? { pushes: true } : {}),
  };
}

/** HTTPS settings as written; null when there is nothing in them (an unknown mode counts as off). */
function normalizeTls(t: Partial<NetworkScreensTls>): NetworkScreensTls | null {
  const more = unknownKeys(t, KNOWN_KEYS.tls);
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const names = Array.isArray(t.names) ? [...new Set(t.names.map((x) => text(x).toLowerCase()).filter(Boolean))].slice(0, 32) : [];
  const out: NetworkScreensTls = {
    ...more,
    mode: TLS_MODES.includes(t.mode as never) ? t.mode! : 'off',
    ...(text(t.cert) ? { cert: text(t.cert) } : {}),
    ...(text(t.key) ? { key: text(t.key) } : {}),
    ...(typeof t.passphrase === 'string' && t.passphrase ? { passphrase: t.passphrase } : {}),
    ...(names.length ? { names } : {}),
    ...(t.redirect === true ? { redirect: true } : {}),
  };
  return out.mode === 'off' && Object.keys(out).length === 1 ? null : out;
}

function normalizeHa(h: Partial<NonNullable<Config['homeassistant']>>): NonNullable<Config['homeassistant']> {
  const id = String(h.nodeId ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return {
    ...unknownKeys(h, KNOWN_KEYS.homeassistant),
    enabled: h.enabled ?? false,
    broker: typeof h.broker === 'string' ? h.broker.trim() : '',
    ...(h.username ? { username: String(h.username) } : {}),
    ...(h.password ? { password: String(h.password) } : {}),
    discoveryPrefix: (typeof h.discoveryPrefix === 'string' && h.discoveryPrefix.trim()) || 'homeassistant',
    nodeId: id || 'kiosko',
  };
}

/** Push names that can go in a URL, once each; a token kept as written (an empty one lets nobody in). */
function normalizePush(p: Partial<NonNullable<Config['push']>>): NonNullable<Config['push']> {
  const seen = new Set<string>();
  const name = new RegExp(PUSH_NAME_PATTERN);
  const hooks = (Array.isArray(p.hooks) ? p.hooks : []).flatMap((h) => {
    if (!h || typeof h !== 'object') return [];
    const n = String(h.name ?? '').trim().toLowerCase();
    if (!name.test(n) || seen.has(n)) return [];
    seen.add(n);
    return [{ ...unknownKeys(h, KNOWN_KEYS.pushHook), name: n, token: typeof h.token === 'string' ? h.token.trim() : '', ...(h.alerts === true ? { alerts: true } : {}) }];
  });
  return { ...unknownKeys(p, KNOWN_KEYS.push), hooks };
}

function normalizeScreen(s: Partial<Screen>, i: number): Screen {
  const width = s.width ?? 1920;
  const height = s.height ?? 462;
  return {
    ...unknownKeys(s, KNOWN_KEYS.screen),
    id: s.id ?? `screen-${i + 1}`,
    name: s.name ?? `Screen ${i + 1}`,
    enabled: s.enabled ?? true,
    width,
    height,
    rotate: s.rotate ?? 0,
    device: s.device ?? { driver: 'virtual' },
    pages: (s.pages ?? []).map((p, j) => ({
      ...unknownKeys(p, KNOWN_KEYS.page),
      id: p.id ?? `page-${j + 1}`,
      name: p.name ?? `Page ${j + 1}`,
      enabled: p.enabled ?? true,
      durationMs: p.durationMs ?? 10 * 60_000,
      when: p.when ?? 'always',
      ...normalizeShowWhen(p.showWhen, p.inRotation),
      grid: p.grid ?? suggestGrid(width, height),
      gravity: p.gravity ?? 'none',
      background: p.background ?? {},
      tiles: (p.tiles ?? []).map((t, k) => ({ ...unknownKeys(t, KNOWN_KEYS.tile), id: t.id ?? `tile-${k + 1}`, x: t.x ?? 0, y: t.y ?? 0, w: t.w ?? 1, h: t.h ?? 1, ...(t.locked ? { locked: true } : {}), widgets: (t.widgets ?? []).map((w, n) => ({ ...w, id: w.id ?? `w-${i + 1}-${j + 1}-${k + 1}-${n + 1}`, options: w.options ?? {} })), rotateMs: t.rotateMs ?? 30_000, chrome: t.chrome ?? 'auto' })),
    })),
    ...(s.pinnedPage ? { pinnedPage: s.pinnedPage } : {}),
    ...normalizeContextTiming(s.context),
    interludes: (s.interludes ?? []).map((x, k) => ({ ...unknownKeys(x, KNOWN_KEYS.interlude), id: x.id ?? `interlude-${k + 1}`, type: x.type, enabled: x.enabled ?? true, everyMs: x.everyMs ?? 15 * 60_000, maxSeconds: x.maxSeconds ?? 30, options: x.options ?? {} })),
    pixelShift: { enabled: true, amplitude: 2, periodMs: 8 * 60_000, ...(s.pixelShift ?? {}) },
    sleepWhenIdle: s.sleepWhenIdle ?? false,
    jpegQuality: s.jpegQuality ?? 90,
    maxBytes: Math.max(0, Math.round(s.maxBytes ?? DEFAULT_MAX_BYTES)),
    maxFps: s.maxFps ?? 12,
    ...(typeof s.theme === 'string' && s.theme.trim() ? { theme: s.theme.trim() } : {}),
    ...normalizeThemeSchedule(s.themeSchedule),
    ...(s.dither === 'ordered' || s.dither === 'floyd-steinberg' || s.dither === 'atkinson' || s.dither === 'none' ? { dither: s.dither } : {}),
    ...(s.readingDistance === 'near' || s.readingDistance === 'far' ? { readingDistance: s.readingDistance } : {}),
    ...(typeof s.textScale === 'number' && Number.isFinite(s.textScale) && s.textScale !== 1 ? { textScale: Math.min(TEXT_SCALE.max, Math.max(TEXT_SCALE.min, s.textScale)) } : {}),
    ...(typeof s.diagonalIn === 'number' && s.diagonalIn > 0 ? { diagonalIn: s.diagonalIn } : {}),
    ...normalizeAlerts(s.alerts),
    ...normalizeTouch(s.touch),
    ...normalizeSound(s.sound),
    // `auto` (or anything else) is the same as leaving it out: as the config's `threads` says.
    ...(s.thread === 'always' || s.thread === 'never' ? { thread: s.thread } : {}),
  };
}

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/**
 * A theme schedule (theme-schedule.ts) as written, trimmed: entries that
 * aren't `{ at, theme }` strings are left out, a list left empty goes. A point
 * with an `at` or a theme Kiosko doesn't know stays (the editor shows it to be
 * fixed, `kiosko config check` names it) and is skipped when painting.
 */
export function normalizeThemeSchedule(raw: unknown): { themeSchedule?: ThemePoint[] } {
  if (!Array.isArray(raw)) return {};
  const list = raw.flatMap((p) => (p && typeof p === 'object' && typeof p.at === 'string' && typeof p.theme === 'string' ? [{ ...unknownKeys(p, KNOWN_KEYS.themePoint), at: p.at.trim(), theme: p.theme.trim() }] : []));
  return list.length ? { themeSchedule: list } : {};
}

/**
 * A page's context rules (see context.ts): rules with nothing to check, and
 * fields of the wrong kind, are left out; no rules left, no `showWhen` (the
 * page rotates as it always did). `inRotation` is kept only with rules. A
 * rule with keys this version doesn't know (a newer Kiosko's condition) is
 * kept even with nothing here to check, and counts as no rule: it never
 * holds, and the page rotates as without it (`pageHasRules`).
 */
export function normalizeShowWhen(raw: unknown, inRotation: unknown): { showWhen?: ShowWhenRule[]; inRotation?: boolean } {
  if (!Array.isArray(raw)) return {};
  const rules: ShowWhenRule[] = [];
  for (const r of raw as Partial<ShowWhenRule>[]) {
    if (!r || typeof r !== 'object') continue;
    const more = unknownKeys(r, KNOWN_KEYS.showWhenRule);
    const out: ShowWhenRule = { ...more };
    if (typeof r.label === 'string' && r.label.trim()) out.label = r.label.trim();
    if (typeof r.priority === 'number' && Number.isFinite(r.priority) && r.priority !== 0) out.priority = Math.round(r.priority);
    if (typeof r.app === 'string' && r.app.trim()) out.app = r.app.trim();
    if (typeof r.source === 'string' && r.source.trim()) {
      out.source = r.source.trim();
      if (isProfileId(r.profile)) out.profile = r.profile;
      if (typeof r.path === 'string' && r.path.trim()) out.path = r.path.trim();
      if (COMPARE_OPS.includes(r.op as never)) out.op = r.op!;
      if (['string', 'number', 'boolean'].includes(typeof r.value)) out.value = r.value!;
    }
    const t = r.time;
    if (t && typeof t === 'object' && HHMM.test(String(t.start)) && HHMM.test(String(t.end)) && t.start !== t.end) {
      const days = Array.isArray(t.days) ? [...new Set(t.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
      out.time = { ...unknownKeys(t, KNOWN_KEYS.ruleTime), start: t.start, end: t.end, ...(days.length && days.length < 7 ? { days } : {}) };
    }
    if (r.urgent === true) out.urgent = true;
    if (out.app || out.source || out.time || out.urgent || hasKeys(more)) rules.push(out);
  }
  if (!rules.length) return {};
  return { showWhen: rules, ...(inRotation === true ? { inRotation: true } : {}) };
}

/** A screen's anti-flicker for context pages; left out when it is the default. */
export function normalizeContextTiming(raw: unknown): { context?: ContextTiming } {
  if (!raw || typeof raw !== 'object') return {};
  const c = raw as ContextTiming;
  const ms = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(3_600_000, Math.round(v)) : undefined);
  const minMs = ms(c.minMs), holdMs = ms(c.holdMs);
  const more = unknownKeys(c, KNOWN_KEYS.context);
  if (minMs === undefined && holdMs === undefined && !hasKeys(more)) return {};
  return { context: { ...more, ...(minMs !== undefined ? { minMs } : {}), ...(holdMs !== undefined ? { holdMs } : {}) } };
}

/** How long an alert may stay on a panel: 0 (never closes) or from a minute to a day; anything else, the default. */
function closeMs(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return fallback;
  if (v === 0) return 0;
  return Math.round(Math.min(ALERT_CLOSE_MAX_MS, Math.max(60_000, v)));
}

/** A screen's alert settings; only what differs from the defaults is kept (every level, no quiet hours, info and warn closing at 15 min). */
export function normalizeAlerts(raw: unknown): { alerts?: ScreenAlerts } {
  if (!raw || typeof raw !== 'object') return {};
  const a = raw as Partial<ScreenAlerts>;
  const minLevel = ALERT_THRESHOLDS.includes(a.minLevel as never) ? a.minLevel! : 'info';
  const q = a.quiet;
  const quiet = q && typeof q === 'object' && HHMM.test(String(q.start)) && HHMM.test(String(q.end)) && q.start !== q.end ? { ...unknownKeys(q, KNOWN_KEYS.quiet), start: q.start, end: q.end } : undefined;
  const closeAfterMs = closeMs(a.closeAfterMs, ALERT_CLOSE_MS);
  const criticalCloseAfterMs = closeMs(a.criticalCloseAfterMs, 0);
  const more = unknownKeys(a, KNOWN_KEYS.alerts);
  const out: ScreenAlerts = {
    ...more,
    minLevel,
    ...(quiet ? { quiet } : {}),
    ...(closeAfterMs !== ALERT_CLOSE_MS ? { closeAfterMs } : {}),
    ...(criticalCloseAfterMs ? { criticalCloseAfterMs } : {}),
  };
  if (minLevel === 'info' && Object.keys(out).length === 1) return {};
  return { alerts: out };
}

/** Bounds of a screen's touch times, ms (see `ScreenTouch`). */
export const TOUCH_LIMITS = { holdMs: [1_000, 3_600_000], wakeMs: [1_000, 3_600_000], settleMs: [0, 3_000] } as const;

/** A screen's touch settings: only the fields that are right, each kept as written (and keys it doesn't know); none left, no `touch`. */
export function normalizeTouch(raw: unknown): { touch?: ScreenTouch } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const t = raw as Record<string, unknown>;
  const out: ScreenTouch = { ...unknownKeys(t, KNOWN_KEYS.touch) };
  if (TOUCH_MODES.includes(t.mode as never)) out.mode = t.mode as ScreenTouch['mode'];
  for (const k of ['holdMs', 'wakeMs', 'settleMs'] as const) {
    const v = t[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(TOUCH_LIMITS[k][1], Math.max(TOUCH_LIMITS[k][0], Math.round(v)));
  }
  if (t.alerts === 'dismiss' || t.alerts === 'none') out.alerts = t.alerts;
  if (typeof t.feedback === 'boolean') out.feedback = t.feedback;
  return Object.keys(out).length ? { touch: out } : {};
}

/** A screen's sound: on or off and a volume 0-100 (default 70); nothing written, no `sound`. */
export function normalizeSound(raw: unknown): { sound?: ScreenSound } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const s = raw as Record<string, unknown>;
  const v = typeof s.volume === 'number' && Number.isFinite(s.volume) ? Math.min(100, Math.max(0, Math.round(s.volume))) : 70;
  return { sound: { ...unknownKeys(s, KNOWN_KEYS.sound), on: s.on === true, volume: v } };
}

/** The jobs turned on (`plugins.jobs`): only `true` is kept, and only when there is one. */
function jobSwitches(raw: unknown): { jobs?: Record<string, boolean> } {
  if (!raw || typeof raw !== 'object') return {};
  const on = Object.entries(raw as Record<string, unknown>).filter(([k, v]) => v === true && k.includes('/'));
  return on.length ? { jobs: Object.fromEntries(on.map(([k]) => [k, true])) } : {};
}

/** `plugins.isolate`, booleans by plugin id only; missing when it says nothing. */
function isolateOf(v: unknown): Record<string, boolean> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k, x]) => /^[a-z0-9][a-z0-9-]*$/.test(k) && typeof x === 'boolean')) as Record<string, boolean>;
  return Object.keys(out).length ? out : null;
}
