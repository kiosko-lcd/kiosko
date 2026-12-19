/** Thin client of the Kiosko server API. */
import type { Config, Screen } from '@kiosko/core/model';
import { ApiError } from './errors.ts';
import { withMedia } from './auth.ts';
import type { Localized } from '@kiosko/sdk/i18n';
import type { StoreIndex, StorePluginFile } from '@kiosko/core/store';

/** The plugin store as this Kiosko sees it (GET /api/store). */
/** A USB device as listed for presence: ids, serial (when readable) and where. */
export interface UsbSeen {
  vid: number;
  pid: number;
  serial?: string;
  location: string;
  error?: string;
}

export interface StoreState {
  index: StoreIndex | null;
  /** Where the catalogue came from: the copy that comes with Kiosko, the one kept, or just downloaded. */
  from: 'snapshot' | 'cache' | 'network' | 'none';
  fetchedAt: number | null;
  error: string | null;
  /** The catalogue's folder (https://kioskolcd.dev/store/v1/); pictures are relative to the site above it. */
  url: string;
  /** Whether Kiosko asks the site for a newer catalogue (off with KIOSKO_NO_UPDATE_CHECK=1). */
  online: boolean;
  sdk: string;
  /** What this Kiosko can do for plugins (missing from older servers: then the editor's own). */
  capabilities?: string[];
  platform: string;
  /** Plugins loaded now, by id, with their version. */
  installed: Record<string, string>;
}

/** What installing from the store answers. */
export interface StoreInstallResult {
  ok: boolean;
  ids: string[];
  problem: string | null;
  rolledBack: boolean;
  addedPermissions: PluginPermissions | null;
  version: string;
  restartNeeded: boolean;
  state: AppState;
}

export interface WidgetInfo {
  type: string;
  name: string;
  description: string;
  icon?: string;
  category: string;
  tags: string[];
  /** Name and description in every language the plugin has (search). */
  searchText?: string;
  size: { min?: { w: number; h: number }; preferred?: { w: number; h: number }; max?: { w: number; h: number } };
  chrome: 'card' | 'bare';
  /** What it costs, when it differs from the rest of its plugin (missing from older servers). */
  resources?: ResourcesInfo;
  options: JsonSchema | null;
  sources: string[];
  hasFetch: boolean;
  intervalMs: number | null;
  /** Default of the "keep the tile while urgent" switch; null when the widget is never urgent. */
  takeOver: boolean | null;
  /** The widget's own default of the "pass its turn" switch (`hideWhenEmpty`); null: Kiosko's (skip while there's nothing to show, when the tile has others). */
  hideWhenEmpty: boolean | null;
  /** The widget can tell it's empty (`empty`), so "hide even alone" means something. */
  empty?: boolean;
  /** Its tap acts (`tapActs`): taps reach it only on screens whose `touch.mode` is `all` (missing from older servers). */
  tapActs?: boolean;
}

/** What a plugin declares it does on the machine (see the SDK's `Permissions`). */
export interface PluginPermissions {
  network?: string[];
  exec?: string[];
  files?: string[];
  devices?: string[];
  /** Other plugins' sources whose data it reads (`calendar/events`, `calendar/*`). */
  sources?: string[];
  /** The kinds of screen it brings (its devices' ids). */
  screens?: string[];
  /** Environment variables it reads besides the system's own (Kiosko 0.2.17 and later). */
  env?: string[];
}

/** A plugin's background job (see the SDK's `JobDefinition`): off until the user turns it on. */
export interface JobInfo {
  type: string;
  name: string;
  description: string;
  everyMs: number | null;
  at: string[];
  timeoutMs: number | null;
}

/** How a job is doing (`Status.jobs`). */
export interface JobStatusInfo {
  type: string;
  plugin: string;
  enabled: boolean;
  running: boolean;
  nextAt: number | null;
  /** `summary`: the line its run returned, a text or one by language. */
  lastRun: { at: number; ms: number; ok: boolean; error?: string; timedOut?: boolean; summary?: Localized } | null;
  lastSuccessAt: number | null;
  failures: number;
  problem: string | null;
}

/** What a capability the audit looks for is (see core's plugin-audit.ts). */
export type AuditKind = 'network' | 'exec' | 'files' | 'dynamic-code' | 'env' | 'native';

/** A third-party plugin's code, read without running it, against what it declares (server's plugin-audits.ts). */
export interface PluginAudit {
  undeclared: AuditKind[];
  uses: AuditKind[];
  findings: { kind: AuditKind; status: 'undeclared' | 'declared' | 'allowed' | 'note'; level: 'warn' | 'info'; confidence: 'high' | 'medium' | 'low'; message: string; items: string[] }[];
}

/** An isolated plugin's process (core's isolation/host.ts `IsolationStatus`). */
export interface PluginIsolation {
  /** `asleep`: nothing used it for a while; its process is stopped until something needs it (missing from older servers). */
  state: 'starting' | 'running' | 'asleep' | 'restarting' | 'failed' | 'closed';
  pid: number | null;
  rss: number;
  heap: number;
  restarts: number;
  lastError: string | null;
  grant: { read: string[]; write: string[]; declared?: string[]; exec: boolean; network: 'fenced' | 'open' | 'unfenced'; native: boolean } | null;
  since: number | null;
  /** Its memory cap, in MB (from what it declares; missing from older servers). */
  capMb?: number;
}

/** What a plugin or widget declares it costs to run (`resources`), its note in the editor's language. */
export interface ResourcesInfo {
  /** The memory it adds to Kiosko while painting, in MB. */
  memoryMb?: number;
  cpu?: 'low' | 'medium' | 'high';
  note?: string;
}

export interface TemplateTileInfo {
  x: number;
  y: number;
  w: number;
  h: number;
  widgets: (string | [string, Record<string, unknown>])[];
  chrome?: 'card' | 'bare';
}

/** A newer version of an installed plugin: `version` is what Update installs; `blocked`, why `latest` can't be. */
export interface PluginUpdate {
  id: string;
  package: string;
  current: string;
  latest: string;
  version?: string;
  blocked?: string;
  /** The newer Kiosko that `latest` would fit, when only this Kiosko's plugin API blocks it. */
  unlockedBy?: string;
}

/** A newer Kiosko on npm, with what is new in it (GitHub's release notes, or npm's versions). */
export interface KioskoUpdateInfo {
  current: string;
  latest: string;
  versions: string[];
  notes?: {
    from: 'github' | 'npm';
    releases: { version: string; name?: string; body?: string; truncated?: boolean; url: string; date?: string }[];
    error?: string;
    windows?: { name: string; exe: string; sha256: string };
  };
}

export type InstallKind = 'windows-installer' | 'npm-global' | 'npx' | 'source' | 'container' | 'other';
export type UpdateStepCode = 'prefix' | 'install' | 'verify' | 'selfCheck' | 'rollback' | 'restart' | 'download' | 'hash' | 'launch';
export type RestartHow = 'systemd' | 'launchd' | 'handover' | 'manual' | 'installer';

/** "Update Kiosko"'s progress (see server's self-update.ts). */
export interface KioskoUpdateStatus {
  state: 'idle' | 'working' | 'ready' | 'restarting' | 'done' | 'failed';
  target: string | null;
  from: string;
  method: 'npm' | 'windows' | null;
  steps: { at: number; code: UpdateStepCode; ok: boolean | null; detail?: string }[];
  error: { code: string; detail: string } | null;
  rolledBack: boolean;
  restart: RestartHow | null;
  sha256: string | null;
  warnings: string[];
  logFile: string | null;
}

/** How this Kiosko was installed, what to do to update it, and whether its button can. */
export interface KioskoUpdateState {
  install: { kind: InstallKind; service: 'systemd' | 'launchd' | 'schtasks' | null; dir: string; perUser: boolean; platform: string };
  canUpdate: boolean;
  /** Why the button can't: the install kind, `npmWindows`, `demo`. */
  blocker: string | null;
  restart: RestartHow;
  instructions: { kind: InstallKind; version: string; command?: string; url: string; download?: string; stopFirst?: boolean } | null;
  status: KioskoUpdateStatus;
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  homepage?: string;
  repository?: string;
  license?: string;
  icon?: string;
  /** Plugin API range it is written for, if it says. */
  sdk: string | null;
  platforms: string[] | null;
  languages: string[];
  permissions: PluginPermissions;
  /** What it declares it costs to run (missing when it declares nothing, and from older servers). */
  resources?: ResourcesInfo;
  /** What it needs from other plugins and whether that is here. */
  requires: { type: string; plugin: string; ok: boolean }[];
  /** Capabilities of Kiosko it requires (missing from older servers). */
  capabilities?: string[];
  /** Its background jobs (missing from older servers). */
  jobs?: JobInfo[];
  /** What it uses from other plugins when they are there. */
  optional: { type: string; plugin: string; ok: boolean }[];
  /** Page templates it offers, with full widget types. */
  templates: { id: string; name: string; icon: string; wide: TemplateTileInfo[]; square?: TemplateTileInfo[] | undefined; tall?: TemplateTileInfo[] | undefined }[];
  builtin: boolean;
  origin: string;
  enabled: boolean;
  /** Third-party plugins only: what its code does against what it declares. Missing on Kiosko's own plugins and from older servers. */
  audit?: PluginAudit;
  /** Running in a process of its own: how it is doing, and what it is let do. */
  isolation?: PluginIsolation;
  /** Why it runs in Kiosko's process although it would be isolated: `devices`, it brings screens (core's isolation/index.ts). */
  isolationNote?: 'devices';
  widgets: WidgetInfo[];
  /**
   * `options` include Kiosko's `intervalMs` and `timeoutMs` for polled sources, and `background` for those that may run with no widget.
   * `profiles`: it may have several named configurations (`Config.sourceProfiles`); missing from older servers.
   */
  sources: { type: string; name: string; description: string; options: JsonSchema | null; intervalMs: number | null; polled: boolean; background?: boolean; profiles?: boolean; reads?: string[] }[];
  /** `input`: it can be played from the Play page. */
  interludes: { type: string; name: string; description: string; icon?: string; fps: number; input?: boolean; options: JsonSchema | null }[];
  /** Kinds of screen it brings (`device.driver: '<type>'`), with what they show by default; missing from older servers. */
  devices?: PluginDeviceInfo[];
}

/** A kind of screen a plugin brings, for the screen's Connection. */
export interface PluginDeviceInfo {
  type: string;
  name: string;
  description: string;
  icon: string;
  options: JsonSchema | null;
  capabilities: { formats: readonly string[]; color?: { kind: 'rgb' } | { kind: 'gray'; levels: number } | { kind: 'mono' } | { kind: 'palette'; colors: readonly string[] }; mode?: 'push' | 'pull'; maxFps?: number } | null;
}

export interface JsonSchema {
  type?: string;
  default?: unknown;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  additionalProperties?: unknown;
  format?: string;
  /** A list of `matchFilter` patterns. */
  'x-filter'?: boolean;
  'x-ui'?: {
    label?: string | Record<string, string>;
    help?: string | Record<string, string>;
    advanced?: boolean;
    secret?: boolean;
    multiline?: boolean;
    placeholder?: string;
    format?: string;
    unit?: string;
    step?: number;
    slider?: boolean;
    widget?: string;
    labels?: Record<string, string | Record<string, string>>;
    /** Values to offer, from a source's live data (`GET /api/choices`). */
    choices?: { source: string; list: string };
    /** Keys to offer for a map, with their labels (a device's last reading): see MapField.keyChoices. */
    keyChoices?: { source: string; list: string };
  };
}

export interface ThemeInfo {
  id: string;
  name: string;
  colors: Record<string, string>;
  radius: number;
}

/** A Kiosko remote screen heard on the LAN (mDNS). */
export interface RemoteFound {
  uid: string;
  id: string;
  model: string;
  width: number;
  height: number;
  rotate: number;
  fw: string;
  paired: boolean;
  address: string;
  port: number;
  hostname: string;
}

/** A browser screen's viewer, as its driver sees it. */
export interface BrowserLink {
  online: boolean;
  id: string;
  address: string | null;
  w: number;
  h: number;
  fps: number;
  rttMs: number | null;
  decodeMs: number | null;
  lastFrameAt: number | null;
  dropped: number;
  since: number | null;
  server: boolean;
  /** Its viewer plays sounds (older ones don't). */
  sound?: boolean;
}

/** A browser waiting to be paired (it shows a code). */
export interface BrowserWaiting {
  uid: string;
  id: string;
  w: number;
  h: number;
  address: string;
  since: number;
}

/** The network-screens server, and the browsers waiting at it (GET /api/browser). */
/** A certificate the network-screens server serves (or Kiosko's authority). */
export interface BrowserCert {
  subject: string;
  issuer: string;
  validFrom: number;
  validTo: number;
  /** The names and addresses it is for. */
  names: string[];
  /** SHA-256, `AB:CD:…`. */
  fingerprint: string;
}

/** The network-screens server's HTTPS (server/src/screens-tls.ts `TlsState`). */
export interface BrowserTls {
  mode: 'self-signed' | 'files';
  redirect: boolean;
  cert: BrowserCert | null;
  authority: (BrowserCert & { created: number }) | null;
  /** Addresses and names browsers may open the page by that the certificate doesn't cover. */
  uncovered: string[];
  problem: { code: string; message: string; params: Record<string, string | number> } | null;
  warnings: { code: string; params: Record<string, string | number> }[];
  refused: { at: number; address: string; reason: string; count: number } | null;
}

export interface BrowserState {
  enabled: boolean;
  host: string;
  port: number;
  listening: boolean;
  /** Over HTTPS. */
  secure: boolean;
  error: string | null;
  /** Where to open the viewer from the LAN. */
  urls: string[];
  /** HTTPS (null: plain http). */
  tls: BrowserTls | null;
  waiting: BrowserWaiting[];
  /** A wrong code makes the next try wait this many seconds. */
  waitSeconds: number;
}

/** A remote screen's link, as its driver sees it. */
export interface RemoteLink {
  online: boolean;
  id: string;
  host: string | null;
  fw: string;
  model: string;
  w: number;
  h: number;
  rot: number;
  fps: number;
  rttMs: number | null;
  decodeMs: number | null;
  lastFrameAt: number | null;
  dropped: number;
  since: number | null;
  /** The chip's temperature, °C (screen firmware 0.1.2 on). */
  tempC?: number | null;
  /** Its backlight, 0-100 (screen firmware 0.1.2 on; null: an older one). */
  bright?: number | null;
  /** The dimming Kiosko asks for now (night, a black screen), 0-100; null: none. */
  dim?: number | null;
  /** Whether its firmware dims (0.1.4 on); null until it says. */
  dimmable?: boolean | null;
  /** A newer firmware this Kiosko brings for it; null: none. */
  firmwareOffer?: string | null;
}

/** The context page that has a screen, and why (core's context.ts). */
export interface ContextInfo {
  page: string;
  reason: { label?: string; app?: string; source?: string; profile?: string; path?: string; value?: string; time?: string; urgent?: string };
  priority: number;
  since: number;
  /** Its rule stopped holding: it stays for the anti-flicker margin only. */
  leaving: boolean;
}

export interface Status {
  screens: { id: string; name: string; page: string | null; pinned: string | null; context?: ContextInfo | null; interlude: string | null; playing?: boolean; device: { driver: string; ok: boolean; message: string; code?: string; params?: Record<string, string | number>; framesSent: number; lastSentAt: number | null; detected?: { width: number; height: number; rotate?: number }; remote?: RemoteLink; browser?: BrowserLink }; lastFrameAt: number | null; sleeping: boolean; paused?: boolean; presence?: { state: 'present' | 'absent' | 'unknown'; why: string } | null; alert?: string | null; frames?: ScreenFrames; thread?: ScreenThread; touch?: ScreenTouchStatus }[];
  /** Painting in threads: the setting, the cores, the main thread's heap and the whole process' memory. */
  threads?: { mode: 'auto' | 'always' | 'never'; cores: number; heapBytes: number; rssBytes: number };
  /** How busy the main thread is (0–1). */
  mainLoad?: number;
  /** The machine's memory; `availableBytes` null where it can't be told (macOS). Missing from older servers and in the demo. */
  machine?: { totalBytes: number; availableBytes: number | null } | null;
  /** `key`: `type`, or `type#profile` for a source profile (missing from older servers). */
  sources: { type: string; key?: string; profile?: string | null; ok: boolean; error: string | null; code?: string; params?: Record<string, string>; updatedAt: number | null; intervalMs?: number; reads?: string[]; denied?: string[] }[];
  /** The plugins' background jobs (missing from older servers). */
  jobs?: JobStatusInfo[];
  fetches: { id: string; type: string; ok: boolean; error: string | null; updatedAt: number | null }[];
  /** How long each widget instance takes to paint on the panels, slowest first. */
  paint?: { instance: string; type: string; lastMs: number; avgMs: number; maxMs: number; paints: number }[];
  problems: { origin: string; message: string }[];
  /** Kiosko as a device in Home Assistant, over MQTT. */
  homeassistant?: { enabled: boolean; state: 'off' | 'connecting' | 'connected' | 'error' | 'closed'; error: string | null; broker?: string };
  /** Push names (POST /api/push/<name>) and when each last got something. */
  push?: { name: string; at: number | null }[];
}

/** Touch on a screen (core's touch.ts): what its device sends (`['tap']` for a touch screen), its mode and the last tap. */
export interface ScreenTouchStatus {
  input: string[];
  mode: 'off' | 'navigate' | 'all';
  last: TapOutcome | null;
}

/** What a tap did (core's touch.ts `TapOutcome`). */
export interface TapOutcome {
  result: 'ignored' | 'alert' | 'wake' | 'interlude' | 'widget' | 'stack' | 'page';
  why?: string;
  at: number;
  x?: number;
  y?: number;
  tile?: string;
  from?: string | null;
  to?: string;
  back?: boolean;
  alert?: string;
  confirm?: boolean;
  until?: number;
  /** `widget`: what its answer did (the instance is in `to`). */
  view?: 'set' | 'cleared';
  refresh?: boolean;
}

/** What a screen really does: frames sent per second, ms painting (on its thread) and encoding each one. */
export interface ScreenFrames {
  fps: number;
  paintMs: number;
  encodeMs: number;
  frames: number;
}

/** Where a screen is painted (see core's threads/plan.ts) and what its thread holds in memory. */
export interface ScreenThread {
  on: boolean;
  why: 'always' | 'never' | 'setting' | 'auto' | 'fewScreens' | 'fewCores' | 'off' | 'failed';
  error: string | null;
  heapBytes: number | null;
  /** Its thread is stopped while its panel is missing (started again when it is back). */
  parked?: boolean;
}

/** A full-screen alert (see core's alerts.ts). */
export interface AlertInfo {
  id: string;
  level: 'info' | 'warn' | 'critical';
  title: string;
  text: string;
  /** Who published it ("IGN", "NWS"). */
  source?: string;
  /** A second line: the authority's instruction. */
  detail?: string;
  icon?: string;
  origin: 'widget' | 'source' | 'api' | 'test';
  from?: string;
  since: number;
  expiresAt: number | null;
  dismissible: boolean;
  screens?: string[];
  snoozedUntil?: number;
}

export interface AppState {
  version: string;
  rev: number;
  locale: string;
  config: Config;
  catalog: PluginInfo[];
  /** Plugins found but not loaded: they don't fit this Kiosko (plugin API, operating system). */
  /** `code` and `params`: why, for the editor to say it in its language (`plugins.refused.<code>`). */
  refused: { id?: string; version?: string; origin: string; reason: string; code?: string; params?: Record<string, string> }[];
  /** What this Kiosko can do for plugins (the SDK's `SDK_CAPABILITIES`; missing from older servers). */
  capabilities?: string[];
  /** Newer versions on npm, from the last daily check (null before it, and in the demo). */
  updates?: { checkedAt: number; plugins: PluginUpdate[]; kiosko: KioskoUpdateInfo | null } | null;
  /** Updating Kiosko itself (not in the demo). */
  kioskoUpdate?: KioskoUpdateState;
  categories: { id: string; label: string | Record<string, string> }[];
  themes: ThemeInfo[];
  presets: { id: string; name: string; width: number; height: number; maker?: string; tested?: boolean }[];
  status: Status;
  /** Active alerts, highest first (not in the demo). */
  alerts?: AlertInfo[];
  paths: { config: string; plugins: string; home: string };
  restartNeeded: boolean;
  /** `bundled: false`: offered here, not installed with Kiosko. */
  official: { id: string; npm: string; bundled?: boolean }[];
  /** Whether third-party plugins can run fenced in a process of their own here. Missing from older servers. */
  isolation?: { available: boolean; node: string; network: boolean; reason?: string };
  demo: boolean;
  /** A sandboxed Kiosko (`kiosko start --sandbox`): its folder, when its time to live ends it, what it may touch. */
  sandbox?: { dir: string; expires: number | null; allow: string[] } | null;
  platform: string;
}

const H = { 'content-type': 'application/json', 'x-kiosko': '1' };
/** Identifies this tab, so it can ignore the "config changed" echo of its own saves. */
export const CLIENT_ID = Math.random().toString(36).slice(2, 10);

async function ok<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let body: { error?: string; code?: string; params?: Record<string, string | number> } = {};
    try {
      body = (await r.json()) as typeof body;
    } catch {
      /* not json */
    }
    throw new ApiError(body.error ?? `${r.status}`, body.code, body.params);
  }
  return (await r.json()) as T;
}

export const api = {
  state: () => fetch('/api/state').then((r) => ok<AppState>(r)),
  async saveConfig(config: Config, baseRev: number): Promise<{ ok: true; rev: number } | { conflict: true; rev: number; config: Config }> {
    const r = await fetch('/api/config', { method: 'PUT', headers: { ...H, 'x-kiosko-client': CLIENT_ID }, body: JSON.stringify({ config, baseRev }) });
    if (r.status === 409) {
      const b = (await r.json()) as { rev: number; config: Config };
      return { conflict: true, rev: b.rev, config: b.config };
    }
    return ok<{ ok: true; rev: number }>(r);
  },
  async preview(screen: Screen, pageId: string, forceShown?: Record<string, string>, demo = true): Promise<{ url: string; tiles: { id: string; shown: string | null; error?: string; cjkEnlarged?: number }[] }> {
    const r = await fetch('/api/preview', { method: 'POST', headers: H, body: JSON.stringify({ screen, pageId, forceShown, demo }) });
    if (!r.ok) throw new Error(`preview ${r.status}`);
    const tiles = JSON.parse(decodeURIComponent(r.headers.get('x-kiosko-tiles') ?? '%5B%5D'));
    return { url: URL.createObjectURL(await r.blob()), tiles };
  },
  thumbnailUrl: (type: string, w: number, h: number, look: { theme?: string; locale?: string } = {}) =>
    withMedia(`/api/thumbnail?type=${encodeURIComponent(type)}&w=${Math.round(w)}&h=${Math.round(h)}&theme=${encodeURIComponent(look.theme ?? '')}&locale=${encodeURIComponent(look.locale ?? '')}`),
  liveFrameUrl: (screenId: string, at: number) => withMedia(`/api/screens/${encodeURIComponent(screenId)}/frame.jpg?at=${at}`),
  pin: (screenId: string, pageId: string | null) => fetch(`/api/screens/${encodeURIComponent(screenId)}/pin`, { method: 'POST', headers: H, body: JSON.stringify({ pageId }) }).then((r) => ok(r)),
  playInterlude: (screenId: string, slotId: string, play = false) => fetch(`/api/screens/${encodeURIComponent(screenId)}/interlude`, { method: 'POST', headers: H, body: JSON.stringify({ slotId, ...(play ? { play: true } : {}) }) }).then((r) => ok(r)),
  stopInterlude: (screenId: string) => fetch(`/api/screens/${encodeURIComponent(screenId)}/interlude`, { method: 'POST', headers: H, body: JSON.stringify({ stop: true }) }).then((r) => ok(r)),
  /** A tap on a screen's live picture, in its pixels, on the frame it shows (`at`): what it did. */
  tap: (screenId: string, x: number, y: number, frame?: number) => fetch(`/api/screens/${encodeURIComponent(screenId)}/tap`, { method: 'POST', headers: H, body: JSON.stringify({ x, y, ...(frame !== undefined ? { frame } : {}) }) }).then((r) => ok<{ ok: true; outcome: TapOutcome }>(r)),
  /** The Play page's buttons, for the interlude being played on that screen. */
  press: (screenId: string, events: { key: string; pressed: boolean }[]) => fetch(`/api/screens/${encodeURIComponent(screenId)}/input`, { method: 'POST', headers: H, body: JSON.stringify({ events }), keepalive: true }).then((r) => ok(r)),
  /** "Seen". */
  ackAlert: (id: string) => fetch(`/api/alerts/${encodeURIComponent(id)}/ack`, { method: 'POST', headers: H, body: '{}' }).then((r) => ok<{ ok: true; alerts: AlertInfo[] }>(r)),
  snoozeAlert: (id: string, minutes: number) => fetch(`/api/alerts/${encodeURIComponent(id)}/snooze`, { method: 'POST', headers: H, body: JSON.stringify({ minutes }) }).then((r) => ok<{ ok: true; alerts: AlertInfo[] }>(r)),
  /** How an alert looks on that screen, for a while. */
  testAlert: (screenId: string, level: AlertInfo['level']) => fetch(`/api/screens/${encodeURIComponent(screenId)}/test-alert`, { method: 'POST', headers: H, body: JSON.stringify({ level }) }).then((r) => ok<{ ok: true; alert: AlertInfo }>(r)),
  /** A browser screen's sound test: whether a viewer that plays sound got it, and if not why. */
  testSound: (screenId: string) => fetch(`/api/screens/${encodeURIComponent(screenId)}/test-sound`, { method: 'POST', headers: H, body: '{}' }).then((r) => ok<{ ok: boolean; result: 'ok' | 'cannot' | 'noViewer' }>(r)),
  refreshWidget: (id: string) => fetch(`/api/widgets/${encodeURIComponent(id)}/refresh`, { method: 'POST', headers: H, body: '{}' }).then((r) => ok(r)),
  discover: (url?: string) => fetch(`/api/devices/discover${url ? `?url=${encodeURIComponent(url)}` : ''}`, { headers: { 'x-kiosko': '1' } }).then((r) => ok<{ trcc: { key: string; width: number; height: number }[]; usb: { serial: string; key: string; width: number; height: number; rotate?: number; location: string; error?: string }[]; remote?: RemoteFound[] }>(r)),
  /** USB devices with this VID:PID plugged in now, with their serials (read only), for a Frame file screen's presence. */
  usbDevices: (vendorId: string, productId: string) => fetch(`/api/devices/usb?vendorId=${encodeURIComponent(vendorId)}&productId=${encodeURIComponent(productId)}`).then((r) => ok<{ ok: boolean; devices: UsbSeen[]; error?: string }>(r)),
  /** Remote screens: the screen shows a code… */
  pairStart: (uid: string, host?: string) => fetch('/api/remote/pair', { method: 'POST', headers: H, body: JSON.stringify({ uid, ...(host ? { host } : {}) }) }).then((r) => ok<{ pairId: string; ttl: number; screen: { uid: string; id: string; model: string; w: number; h: number; rot: number; fw: string } }>(r)),
  /** …which is typed here: the key goes into that screen's config (or a new screen's). */
  pairFinish: (pairId: string, code: string, screenId?: string) => fetch(`/api/remote/pair/${pairId}`, { method: 'POST', headers: H, body: JSON.stringify({ code, ...(screenId ? { screenId } : {}) }) }).then((r) => ok<{ ok: true; screenId: string }>(r)),
  pairCancel: (pairId: string) => fetch(`/api/remote/pair/${pairId}`, { method: 'DELETE', headers: H }).then((r) => ok(r)),
  unpairRemote: (screenId: string) => fetch(`/api/screens/${encodeURIComponent(screenId)}/remote/unpair`, { method: 'POST', headers: H }).then((r) => ok<{ ok: true; told: boolean }>(r)),
  remoteOta: (screenId: string, image: Blob) => fetch(`/api/screens/${encodeURIComponent(screenId)}/remote/ota`, { method: 'POST', headers: { 'x-kiosko': '1', 'content-type': 'application/octet-stream' }, body: image }).then((r) => ok<{ ok: true }>(r)),
  /** Browser screens: the network-screens server and who waits at it; pairing one with its code; revoking one. */
  browserState: () => fetch('/api/browser').then((r) => ok<BrowserState>(r)),
  browserPair: (uid: string, code: string, screenId?: string) => fetch('/api/browser/pair', { method: 'POST', headers: H, body: JSON.stringify({ uid, code, ...(screenId ? { screenId } : {}) }) }).then((r) => ok<{ ok: true; screenId: string }>(r)),
  /** A new certificate authority of Kiosko's own for the network screens. */
  browserNewAuthority: () => fetch('/api/browser/tls/authority', { method: 'POST', headers: H }).then((r) => ok<{ ok: true; tls: BrowserTls }>(r)),
  unpairBrowser: (screenId: string) => fetch(`/api/screens/${encodeURIComponent(screenId)}/browser/unpair`, { method: 'POST', headers: H }).then((r) => ok<{ ok: true; told: boolean }>(r)),
  remoteFirmware: (screenId: string) => fetch(`/api/screens/${encodeURIComponent(screenId)}/remote/firmware`, { method: 'POST', headers: { 'x-kiosko': '1' } }).then((r) => ok<{ ok: true; version: string; sha256: string }>(r)),
  remoteLogs: (screenId: string) => fetch(`/api/screens/${encodeURIComponent(screenId)}/remote/logs`).then((r) => ok<{ text: string }>(r)),
  logs: () => fetch('/api/logs').then((r) => ok<{ at: number; scope: string; message: string }[]>(r)),
  /** The technical part of a problem report: hidden what must be, sent nowhere (views/Report.tsx). */
  report: () => fetch('/api/report').then((r) => ok<{ text: string; logs: string[] }>(r)),
  /** A source's data paths, each with a short value, for a context rule. */
  sourcePaths: (source: string, profile?: string) => fetch(`/api/source-paths?source=${encodeURIComponent(source)}${profile ? `&profile=${encodeURIComponent(profile)}` : ''}`).then((r) => ok<{ paths: { path: string; value: string }[]; from: 'live' | 'demo' | 'none' }>(r)),
  /** Values a source offers for an option, from its live data (or its demo data before there is any); of the widget's source `profile`, if it reads one. */
  choices: (source: string, list: string, profile?: string) => fetch(`/api/choices?source=${encodeURIComponent(source)}&list=${encodeURIComponent(list)}${profile ? `&profile=${encodeURIComponent(profile)}` : ''}`).then((r) => ok<{ choices: { value: string; label?: string; group?: string }[]; from: 'live' | 'demo' | 'none'; error?: string }>(r)),
  install: (name: string) => fetch('/api/plugins/install', { method: 'POST', headers: H, body: JSON.stringify({ name }) }).then((r) => ok<{ ok: boolean; output: string; ids: string[]; problem: string | null; restartNeeded: boolean; state: AppState }>(r)),
  /** Installs the newest version of a plugin that fits this Kiosko. */
  updatePlugin: (id: string) => fetch(`/api/plugins/${encodeURIComponent(id)}/update`, { method: 'POST', headers: H }).then((r) => ok<{ ok: boolean; problem: string | null; rolledBack: boolean; addedPermissions: PluginPermissions | null; version: string; state: AppState }>(r)),
  /** Asks npm now instead of waiting for the daily check. */
  checkUpdates: () => fetch('/api/plugins/updates?refresh=1').then((r) => ok<unknown>(r)),
  removePlugin: (id: string) => fetch(`/api/plugins/${encodeURIComponent(id)}`, { method: 'DELETE', headers: H }).then((r) => ok<AppState>(r)),
  reloadPlugin: (id: string) => fetch(`/api/plugins/${encodeURIComponent(id)}/reload`, { method: 'POST', headers: H }).then((r) => ok<AppState>(r)),
  /** The plugin store's catalogue, with what this Kiosko is (system, plugin API) and has. */
  store: () => fetch('/api/store').then((r) => ok<StoreState>(r)),
  /** A plugin's full record in the store. */
  storePlugin: (id: string) => fetch(`/api/store/${encodeURIComponent(id)}`).then((r) => ok<StorePluginFile>(r)),
  refreshStore: () => fetch('/api/store/refresh', { method: 'POST', headers: H }).then((r) => ok<{ from: string; fetchedAt: number | null; error: string | null }>(r)),
  /** Installs exactly this release (checked against the catalogue's integrity), and what it needs; an unreviewed one only with `acceptRisk`. */
  installFromStore: (id: string, version: string, acceptRisk = false) => fetch('/api/store/install', { method: 'POST', headers: H, body: JSON.stringify({ id, version, acceptRisk }) }).then((r) => ok<StoreInstallResult>(r)),
  /** Kiosko's own update: how it is installed, the instructions and the button's progress. */
  kioskoUpdate: () => fetch('/api/kiosko/update').then((r) => ok<KioskoUpdateState>(r)),
  /** Starts updating Kiosko to the version the check found (npm: all of it; Windows: download and verify). */
  startKioskoUpdate: (version: string) => fetch('/api/kiosko/update', { method: 'POST', headers: H, body: JSON.stringify({ version }) }).then((r) => ok<KioskoUpdateState>(r)),
  /** Windows: runs the verified installer. */
  confirmKioskoUpdate: (version: string) => fetch('/api/kiosko/update/confirm', { method: 'POST', headers: H, body: JSON.stringify({ version }) }).then((r) => ok<KioskoUpdateState>(r)),
  cancelKioskoUpdate: () => fetch('/api/kiosko/update/cancel', { method: 'POST', headers: H, body: '{}' }).then((r) => ok<KioskoUpdateState>(r)),
  /** Who answers now (after a restart: the new version). */
  version: () => fetch('/api/version', { cache: 'no-store' }).then((r) => ok<{ version: string; instance: string }>(r)),
  setPluginIsolated: (id: string, isolate: boolean) => fetch(`/api/plugins/${encodeURIComponent(id)}/isolate`, { method: 'POST', headers: H, body: JSON.stringify({ isolate }) }).then((r) => ok<AppState>(r)),
  setPluginEnabled: (id: string, enabled: boolean) => fetch(`/api/plugins/${encodeURIComponent(id)}/enabled`, { method: 'POST', headers: H, body: JSON.stringify({ enabled }) }).then((r) => ok<AppState>(r)),
  /** A plugin's background job (`plugin/job`) on or off. */
  setJobEnabled: (type: string, enabled: boolean) => {
    const [id, job] = type.split('/');
    return fetch(`/api/plugins/${encodeURIComponent(id!)}/jobs/${encodeURIComponent(job!)}/enabled`, { method: 'POST', headers: H, body: JSON.stringify({ enabled }) }).then((r) => ok<AppState>(r));
  },
};

export interface FrameEvent {
  screenId: string;
  pageId: string | null;
  at: number;
  interlude: string | null;
  /** The alert that has the screen, if any. */
  alert?: string | null;
  sleeping: boolean;
}

/**
 * Server-sent events, reconnecting on their own. Read with fetch, not EventSource: an EventSource can't send the
 * session (auth.ts), and a cookie, which it could, doesn't tell ports apart.
 */
export function connectEvents(h: { config?: (e: { rev: number; by: string | null }) => void; frame?: (e: FrameEvent) => void; log?: (e: { at: number; scope: string; message: string }) => void; status?: (s: Status) => void; alerts?: (a: AlertInfo[]) => void; online?: (on: boolean) => void; hello?: (e: { version: string }) => void; kioskoUpdate?: (s: KioskoUpdateStatus) => void }): () => void {
  let closed = false;
  let abort: AbortController | null = null;
  const handlers: Record<string, ((d: never) => void) | undefined> = { 'kiosko-update': h.kioskoUpdate, frame: h.frame, config: h.config, log: h.log, status: h.status, alerts: h.alerts };
  const dispatch = (event: string, data: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (event === 'hello') {
      h.online?.(true);
      h.hello?.(parsed as { version: string });
      return;
    }
    handlers[event]?.(parsed as never);
  };
  const open = async () => {
    abort = new AbortController();
    try {
      const r = await fetch('/api/events', { headers: { accept: 'text/event-stream' }, signal: abort.signal });
      if (!r.ok || !r.body) throw new Error(`events ${r.status}`);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let cut: number;
        while ((cut = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          let event = 'message';
          const data: string[] = [];
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          }
          if (data.length) dispatch(event, data.join('\n'));
        }
      }
      throw new Error('events ended');
    } catch {
      if (closed) return;
      h.online?.(false);
      setTimeout(() => void open(), 2000);
    }
  };
  void open();
  return () => {
    closed = true;
    abort?.abort();
  };
}
