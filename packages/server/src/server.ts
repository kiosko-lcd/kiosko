/**
 * The HTTP side: the editor's static files, a small JSON API and a stream of
 * server-sent events (new frames, logs, status). No framework: node:http.
 *
 * It listens on 127.0.0.1 by default. Because the API can install plugins
 * (code), every mutating request must carry `X-Kiosko: 1` (a custom header
 * a foreign web page can't send without a CORS preflight, which we never
 * grant) and the Host header must be the one we listen on (DNS rebinding).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, openSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir, hostname, networkInterfaces, release, tmpdir, userInfo } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize as normPath, resolve } from 'node:path';
import { THEMES } from '@kiosko/sdk';
import { CATEGORIES } from '@kiosko/sdk';
import { buildReport, type Report } from './report.ts';
import { editorAuth, loadEditorKey, writeEditorKey, type Principal } from './auth.ts';
import { OFFICIAL_PLUGINS } from './builtin.ts';
import { PluginAudits } from './plugin-audits.ts';
import { IntegrityError, PlatformError, installPlugin, packageName, reloadPlugin, removePlugin } from './plugins-manage.ts';
import { StoreCatalog } from './store.ts';
import { SDK_CAPABILITIES, SDK_VERSION } from '@kiosko/sdk';
import { installableRelease, releaseProblem, type StorePlugin } from '@kiosko/core';
import { HomeAssistantBridge } from './homeassistant.ts';
import { remoteApi, type RemoteApiContext } from './remote-api.ts';
import { pushApi, pushFile } from './push-api.ts';
import { browserApi } from './browser-api.ts';
import { ScreensServer } from './screens-server.ts';
import { ScreensTls } from './screens-tls.ts';
import { ALERT_LEVELS, type AlertLevel } from '@kiosko/sdk';
import { currentSandbox, isLoopback, type Sandbox } from '@kiosko/core';
import { AlertError, DEFAULT_SNOOZE_MS, PANEL_PRESETS, checkUpdates, commitConfig, discoverRemote, discoverTrcc, discoverUsb, hexId, listUsbDevices, normalize, npmRegistry, onConfigCommit, paths, resolveLocale, resolveSourceKey, type Config, type ConfigCommitter, type FrameInfo, type Runtime, type Screen, type UpdateCheck, dataPaths } from '@kiosko/core';
import { PROOF_NONCE_RE, dropRunningKey, runningProof, writeRunningKey } from './running-proof.ts';
import { dropRunningInfo, writeRunningInfo } from './running-address.ts';
import { currentInstall, updateBlocker, updateInstructions, type InstallInfo } from './install-kind.ts';
import { KioskoUpdater, UpdateError, readMarker, realRun, restartHow, writeMarker, type Handover, type UpdaterDeps } from './self-update.ts';

const require = createRequire(import.meta.url);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

/** Where the setup's place search asks, from the browser (web/src/wizard/Wizard.tsx): Open-Meteo's geocoding. */
const PLACE_SEARCH = 'https://geocoding-api.open-meteo.com';

/**
 * The Content-Security-Policy of all the editor's server answers (the editor, the reception page,
 * their files, the API). Scripts only from its own files, never inline or eval'd: a plugin's text or
 * the config's that reached a page as markup would still run nothing. Pictures and clips also from
 * the store's site (the catalogue's), fetches to itself and to the place search; inline styles too
 * (the editor and the store's parts set `style` attributes). Never in a frame; no plugins, no <base>.
 */
export function editorCsp(storeUrl: string): string {
  let store = '';
  try {
    const u = new URL(storeUrl);
    if (u.protocol === 'https:' || u.protocol === 'http:') store = ` ${u.origin}`;
  } catch {
    // Not an address: its pictures can't load anyway.
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${store}`,
    `media-src 'self'${store}`,
    `connect-src 'self' ${PLACE_SEARCH}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export interface ServerOptions {
  runtime: Runtime;
  host: string;
  port: number;
  configPath: string;
  /** Folder with the built editor (index.html, assets). */
  webDir?: string;
  version: string;
  /** How a screen's firmware is fetched from this version's GitHub release (tests). Default: fetch. */
  firmwareFetch?: RemoteApiContext['fetch'];
  /**
   * Ask npm once a day for newer versions of the plugins (and of Kiosko).
   * Default: on, except in demo mode or with KIOSKO_NO_UPDATE_CHECK=1.
   */
  checkUpdates?: boolean;
  /** How the update check asks npm (tests). */
  updateCheck?: () => Promise<UpdateCheck>;
  /** Kiosko as a device in Home Assistant (over MQTT), when the config asks for it. Default: on, except in demo mode. */
  homeassistant?: boolean;
  /** The plugin store's catalogue (tests). Default: the copy that comes with Kiosko, the one kept in its folder, then the site's. */
  store?: StoreCatalog;
  /** How this Kiosko was installed (tests). Default: read from its own command line. */
  install?: InstallInfo;
  /** What "Update Kiosko" uses to touch the system (tests: fakes). Default: the real npm, service manager, downloads. */
  selfUpdate?: Partial<UpdaterDeps>;
  /** Kiosko's folder (tests). Default: paths.home. */
  home?: string;
  /**
   * How "Detect panels" (and the setup wizard) look for panels (tests, and trying the editor
   * without touching real ones). Default: ask `trcc serve` at `url` and libusb.
   */
  discover?: (url: string, tokenFile?: string) => Promise<Discovered>;
  /**
   * Whether the network-screens server (browser screens) may start when the config switches it on.
   * Default: yes, except in demo mode.
   */
  networkScreens?: boolean;
  /** How often the network screens' HTTPS looks for a certificate to renew, files replaced or a failed start to retry (tests). Default: a minute. */
  tlsCheckMs?: number;
  /** How "Detect panels" of a Frame file screen lists USB devices by VID:PID (tests). Default: read only, sysfs or libusb (listUsbDevices). */
  usbDevices?: typeof listUsbDevices;
  /**
   * The sandbox this Kiosko runs in (sandbox.ts; default: the environment's), and when its time to
   * live ends it: shown by /api/version and the editor, and no updating Kiosko, no Home Assistant
   * and no remote screens in it (unless allowed).
   */
  sandbox?: (Sandbox & { expires: number | null }) | null;
}

/** The panels "Detect panels" finds: those `trcc serve` drives, the LY ones on USB, the remote screens on the LAN. */
export interface Discovered {
  trcc: Awaited<ReturnType<typeof discoverTrcc>>;
  usb: Awaited<ReturnType<typeof discoverUsb>>;
  remote?: Awaited<ReturnType<typeof discoverRemote>>;
}

export const realDiscover = async (url: string, tokenFile?: string): Promise<Discovered> => {
  const [trcc, usb, remote] = await Promise.all([discoverTrcc(url, tokenFile), discoverUsb(), discoverRemote()]);
  return { trcc, usb, remote };
};

function webRoot(): string {
  // The published bundle carries the editor next to the CLI.
  const bundled = join(import.meta.dirname, 'web');
  if (existsSync(join(bundled, 'index.html'))) return bundled;
  try {
    return join(dirname(require.resolve('@kiosko/web/package.json')), 'dist');
  } catch {
    return resolve(import.meta.dirname, '../../web/dist');
  }
}

async function body(req: IncomingMessage, limit = 5 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error('body too large');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function json(res: ServerResponse, status: number, data: unknown): void {
  const s = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(s);
}

function png(res: ServerResponse, buf: Buffer, extra: Record<string, string> = {}): void {
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': String(buf.length), ...extra });
  res.end(buf);
}

/** Screen ids must not leak paths into file names or URLs. */
const safeId = (s: string) => /^[\w.-]{1,80}$/.test(s);

/** GETs an <img> or a download makes (no header): a media token in `?k=` is enough for them. */
const MEDIA_PATH = /^\/api\/screens\/[^/]+\/frame\.(?:jpg|png)$/;

export function startServer(o: ServerOptions) {
  const { runtime } = o;
  const root = o.webDir ?? webRoot();
  const clients = new Set<ServerResponse>();
  const thumbs = new Map<string, Buffer>();
  let restartNeeded = false;
  // Newer plugins (and Kiosko) on npm, checked shortly after start and then daily.
  let updates: UpdateCheck | null = null;
  const askNpm = o.updateCheck ?? (() => checkUpdates(runtime.registry.packages(), { kioskoVersion: o.version }));
  const refreshUpdates = async (): Promise<UpdateCheck> => {
    updates = await askNpm();
    send('config', { rev, by: null });
    return updates;
  };
  const checking = o.checkUpdates ?? (!runtime.demoMode && process.env.KIOSKO_NO_UPDATE_CHECK !== '1');
  const updateTimers = checking
    ? [setTimeout(() => void refreshUpdates().catch(() => undefined), 20_000), setInterval(() => void refreshUpdates().catch(() => undefined), 24 * 3600_000)]
    : [];
  for (const t of updateTimers) t.unref?.();
  // The plugin store's catalogue: offline at once (the copy that comes with Kiosko), refreshed with the update check.
  const store = o.store ?? new StoreCatalog({ cacheDir: join(paths.home, 'store') });
  const storeTimers = checking ? [setTimeout(() => void store.refresh(), 15_000), setInterval(() => void store.refresh(), 24 * 3600_000)] : [];
  for (const t of storeTimers) t.unref?.();
  const csp = editorCsp(store.url);
  // Updating Kiosko itself (self-update.ts): how it was installed decides how, or whether, the editor can.
  const home = o.home ?? paths.home;
  const install = o.install ?? currentInstall();
  const registryUrl = o.selfUpdate?.registry ?? npmRegistry();
  const sb = o.sandbox !== undefined ? o.sandbox : (() => {
    const c = currentSandbox();
    return c && { ...c, expires: null };
  })();
  const sandboxInfo = sb && { dir: sb.dir, expires: sb.expires, allow: [...sb.allow] };
  // A sandbox never replaces the Kiosko installed on the machine.
  const blocker = sb ? 'sandbox' : updateBlocker(install, { demo: runtime.demoMode });
  const instance = randomBytes(8).toString('hex');
  const how = o.selfUpdate?.restartHow ?? restartHow(install, { tty: !!process.stdout.isTTY, pid: process.pid });
  /** The port it listens on: `o.port`, or the one the system picked for 0 (tests: never a port another test has). */
  let port = o.port;
  const probeHost = o.host === '0.0.0.0' || o.host === '::' ? '127.0.0.1' : o.host.includes(':') ? `[${o.host}]` : o.host;
  const handover: Handover = {
    instance,
    logFile: join(home, 'kiosko.log'),
    release: async () => {
      netPaused = true;
      await syncNet();
      runtime.stop();
      for (const c of clients) c.end();
      clients.clear();
      await new Promise<void>((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
        setTimeout(ok, 3000).unref();
      });
    },
    reclaim: async () => {
      await new Promise<void>((ok, fail) => {
        server.once('error', fail);
        server.listen(port, o.host, () => {
          server.off('error', fail);
          ok();
        });
      });
      runtime.start();
      netPaused = false;
      void syncNet();
    },
    spawn: () => {
      const out = openSync(join(home, 'kiosko.log'), 'a');
      // The same arguments, but no second browser tab (--open): the editor reconnects by itself.
      const args = process.argv.slice(2).filter((a) => a !== '--open');
      const child = spawn(process.execPath, [...process.execArgv, install.cli, ...args], { detached: true, stdio: ['ignore', out, out], env: process.env, cwd: process.cwd(), windowsHide: true });
      const exited = new Promise((ok) => {
        child.once('exit', ok);
        child.once('error', ok);
      });
      child.unref();
      return { exited, kill: () => void child.kill() };
    },
    probe: async () => {
      const r = await fetch(`http://${probeHost}:${port}/api/version`, { signal: AbortSignal.timeout(1500) });
      return r.ok ? ((await r.json()) as { version: string; instance: string }) : null;
    },
    exit: () => {
      close();
      runtime.stop();
      setTimeout(() => process.exit(0), 100);
    },
  };
  const updater = new KioskoUpdater({
    install,
    current: o.version,
    registry: registryUrl,
    node: process.execPath,
    run: realRun,
    fetch: (u, i) => fetch(u, i),
    loaded: () => ({ ids: runtime.registry.list().map((p) => p.def.id), problems: runtime.registry.problems.map((p) => p.message) }),
    log: (m) => runtime.log('kiosko-update', m),
    changed: (st) => send('kiosko-update', st),
    tmpDir: tmpdir(),
    restartHow: how,
    handover,
    mark: (m) => writeMarker(home, m),
    launch: (script) => spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref(),
    serviceTask: async () => (await realRun('schtasks', ['/Query', '/TN', 'Kiosko'], { timeoutMs: 15_000 })).code === 0,
    get port() {
      return port;
    },
    home,
    ...o.selfUpdate,
  });
  // How the last update went, from the note it left before the restart.
  if (!runtime.demoMode) {
    const m = readMarker(home, o.version);
    if (m) {
      // The steps the previous Kiosko took, then how it ended.
      for (const l of m.lines) runtime.log('kiosko-update', `(before the restart) ${l}`);
      runtime.log('kiosko-update', m.message);
    }
  }
  const kioskoUpdateState = () => ({
    install: { kind: install.kind, service: install.service, dir: install.dir, perUser: install.perUser ?? false, platform: install.platform },
    canUpdate: blocker === null,
    blocker,
    restart: how,
    instructions: updates?.kiosko ? updateInstructions(install, updates.kiosko.latest, registryUrl) : null,
    status: updater.status,
  });
  /** Installs a plugin's release named in the catalogue, checked against its integrity; what it needs from the store first. */
  const installFromStore = async (p: StorePlugin, version: string) => {
    const index = store.current().index!;
    const release = p.releases.find((r) => r.version === version)!;
    const results = [];
    for (const need of p.requires) {
      if (runtime.registry.plugin(need)) continue;
      const dep = index.plugins.find((x) => x.id === need && !x.hidden);
      const r = dep && installableRelease(dep, { sdk: SDK_VERSION, platform: process.platform });
      if (dep && r) results.push(await installPlugin(`${dep.package}@${r.version}`, { registry: runtime.registry, runtime, expectIntegrity: r.integrity }));
    }
    results.push(await installPlugin(`${p.package}@${release.version}`, { registry: runtime.registry, runtime, expectIntegrity: release.integrity }));
    return results;
  };
  /** Bumped on every save, so a stale editor tab can't overwrite newer changes. */
  let rev = Date.now();

  const send = (event: string, data: unknown) => {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    // A client already gone (or the server closing) is skipped: writing after end throws, uncaught.
    for (const c of clients) if (!c.writableEnded && !c.destroyed) c.write(line);
  };
  /** The `by` of the editors' `config` event: the id of the client that saved through the API (a tab, `cli-import`), else null. */
  const sentBy = (by: ConfigCommitter) => (by.kind === 'editor' ? by.tab : by.kind === 'cli' ? (by.client ?? null) : null);
  /** Commits whose route tells the editors itself, once what follows the commit is done. */
  const announcesItself = new WeakSet<Config>();
  // Every commit of this Kiosko's config, whoever made it: the runtime takes it, and the editors hear of it.
  const offCommit = onConfigCommit((c) => {
    if (resolve(c.path) !== resolve(o.configPath)) return;
    rev++;
    runtime.apply(c.config);
    if (!announcesItself.has(c.config)) send('config', { rev, by: sentBy(c.by) });
  });
  const commit = (cfg: Config, by: ConfigCommitter) => commitConfig(cfg, { path: o.configPath, by });
  const onFrame = (f: FrameInfo) => send('frame', { screenId: f.screenId, pageId: f.pageId, at: f.at, interlude: f.interlude, alert: f.alert ?? null, sleeping: f.sleeping, tiles: f.tiles });
  const onAlerts = (alerts: unknown) => send('alerts', alerts);
  const onLog = (e: unknown) => send('log', e);
  runtime.on('frame', onFrame);
  runtime.on('alerts', onAlerts);
  runtime.on('log', onLog);
  runtime.on('config', () => thumbs.clear());
  // Home Assistant, over MQTT: connects only when the config has it switched on.
  // Not from a sandbox (unless it may use the LAN): it would show up in the real Home Assistant.
  const bridge = (o.homeassistant ?? (!runtime.demoMode && (!sb || sb.allow.has('lan')))) ? new HomeAssistantBridge(runtime, o.version) : null;
  // Pushes from scripts (push-api.ts): token-authenticated, kept in Kiosko's folder.
  const push = pushApi({ runtime, json, ...(runtime.demoMode ? {} : { file: pushFile(home) }) });
  const fullStatus = () => ({ ...runtime.status(), homeassistant: bridge?.status() ?? { enabled: false, state: 'off', error: null }, push: push.status() });
  const statusTimer = setInterval(() => send('status', fullStatus()), 3000);

  const loopbackHosts = () => [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `${o.host.includes(':') ? `[${o.host}]` : o.host}:${port}`];
  /**
   * The Host headers a request may carry (DNS rebinding: a page whose name now points here). On the loopback, only
   * the loopback's; listening on the network, also this machine's names and addresses, never any other name.
   */
  const allowedHosts = () => {
    const ok = new Set(loopbackHosts().map((h) => h.toLowerCase()));
    if (isLoopback(o.host)) return ok;
    const name = hostname().toLowerCase();
    for (const h of [name, `${name}.local`, name.split('.')[0]!, `${name.split('.')[0]!}.local`]) ok.add(`${h}:${port}`);
    for (const i of Object.values(networkInterfaces()).flat()) if (i) ok.add(`${i.family === 'IPv6' ? `[${i.address.replace(/%.*$/, '')}]` : i.address}:${port}`.toLowerCase());
    return ok;
  };

  // Who may use the API (auth.ts): the editor with a session, the terminal and the tray with a signature.
  let editorKey: string | null = null;
  try {
    editorKey = loadEditorKey(o.configPath);
  } catch (err) {
    runtime.log('server', `no editor sessions: can't read or make ${o.configPath}.editor-key (${err instanceof Error ? err.message : String(err)})`);
  }
  const auth = editorAuth({ runningKey: () => runningKey, editorKey: () => editorKey, port: () => port });

  /**
   * The language the editor speaks to whoever asks: the config's, or with "auto" their browser's (its
   * first Accept-Language, which is the browser's language: web/src/store.ts `locale` takes the same).
   * The catalogue (the library's widget names, the plugins' descriptions, the choices of an option) is
   * text of the editor, so it comes in this language; the panel and what it paints go by resolveLocale.
   */
  function uiLocale(req: IncomingMessage | undefined): string {
    const l = runtime.config.locale;
    if (l && l !== 'auto') return l;
    const first = String(req?.headers['accept-language'] ?? '').split(',')[0]?.split(';')[0]?.trim();
    return first && first !== '*' ? first : resolveLocale(runtime.config);
  }

  // The audit of third-party plugins, for the Plugins page (plugin-audits.ts).
  const audits = new PluginAudits();
  const officialIds = new Set(OFFICIAL_PLUGINS.map((x) => x.id));
  const catalog = (req?: IncomingMessage) =>
    runtime.registry.catalog(uiLocale(req)).map((p) => {
      const folder = p.builtin || officialIds.has(p.id) || p.origin.startsWith('npm:') ? null : runtime.registry.originOf(p.id);
      const audit = folder ? audits.of(folder) : null;
      return { ...p, ...(audit ? { audit } : {}) };
    });

  function state(req?: IncomingMessage) {
    const locale = resolveLocale(runtime.config);
    return {
      version: o.version,
      /** What this Kiosko can do for plugins (see the SDK's `SDK_CAPABILITIES`). */
      capabilities: SDK_CAPABILITIES,
      rev,
      locale,
      config: runtime.config,
      catalog: catalog(req),
      refused: runtime.registry.refused,
      updates: updates && { checkedAt: updates.checkedAt, plugins: updates.plugins, kiosko: updates.kiosko ?? null },
      kioskoUpdate: kioskoUpdateState(),
      categories: CATEGORIES,
      themes: THEMES,
      presets: PANEL_PRESETS,
      status: fullStatus(),
      alerts: runtime.listAlerts(),
      paths: { config: o.configPath, plugins: paths.plugins, home: paths.home },
      restartNeeded,
      official: OFFICIAL_PLUGINS,
      /** Whether third-party plugins can run fenced in a process of their own here (core's isolation/). */
      isolation: runtime.registry.isolator?.support ?? { available: false, node: process.version, flag: null, network: false, reason: 'not started with isolation' },
      demo: runtime.demoMode,
      sandbox: sandboxInfo,
      platform: process.platform,
    };
  }

  /**
   * "Report a problem" (report.ts): the technical part of a GitHub issue, from
   * what this Kiosko is and how it is doing, hidden what must be. Only for
   * the editor to show and the person to send, or not.
   */
  function problemReport(): Report {
    const st = fullStatus();
    const byId = new Map(st.screens.map((s) => [s.id, s]));
    let user = '';
    try {
      user = userInfo().username;
    } catch {
      /* no user name here (some containers) */
    }
    const failing = (list: string[]) => [...new Set(list)];
    const problems = [
      // A profile's name is the person's own words ("Family"): only that it is one.
      ...failing(st.sources.filter((x) => !x.ok && x.error).map((x) => `source ${x.type}${x.profile ? ' (a profile)' : ''}: ${x.error}`)),
      ...failing(st.fetches.filter((x) => !x.ok && x.error).map((x) => `widget ${x.type}: ${x.error}`)),
      ...st.jobs.filter((j) => j.enabled && j.failures > 0).map((j) => `job ${j.type}: ${j.failures} failure${j.failures === 1 ? '' : 's'} in a row${j.lastRun?.error ? `, ${j.lastRun.error}` : ''}`),
      ...st.jobs.filter((j) => j.problem).map((j) => `job ${j.type}: ${j.problem}`),
    ];
    return buildReport({
      version: o.version,
      platform: process.platform,
      arch: process.arch,
      osRelease: release(),
      node: process.version,
      locale: resolveLocale(runtime.config),
      install: { kind: install.kind, service: install.service },
      sandbox: !!sandboxInfo,
      demo: runtime.demoMode,
      plugins: runtime.registry.catalog('en').map((p) => ({
        id: p.id,
        version: p.version,
        official: p.builtin || officialIds.has(p.id),
        origin: p.origin,
        enabled: p.enabled,
        ...(p.isolation ? { isolation: { state: p.isolation.state, lastError: p.isolation.lastError ?? null } } : {}),
      })),
      refused: runtime.registry.refused.map((r) => ({ id: r.id ?? 'a plugin', why: r.reason })),
      loadProblems: runtime.registry.problems.map((x) => x.message),
      screens: runtime.config.screens.map((c) => {
        const s = byId.get(c.id);
        return {
          driver: c.device.driver,
          width: c.width,
          height: c.height,
          ...(c.rotate ? { rotate: c.rotate } : {}),
          enabled: c.enabled !== false,
          ...(s?.presence ? { presence: s.presence.state } : {}),
          ...(s?.device ? { deviceOk: s.device.ok, deviceCode: s.device.code ?? undefined, deviceMessage: s.device.message ?? undefined } : {}),
          ...(s ? { paused: !!s.paused, thread: !!s.thread?.on } : {}),
          ...(s?.frames ? { fps: s.frames.fps } : {}),
        };
      }),
      problems,
      alerts: runtime.listAlerts().map((a) => ({ plugin: (a.from ?? a.id).split('/')[0]!.split(':')[0]! })),
      logs: runtime.logs,
      home: homedir(),
      user,
      hostname: hostname(),
    });
  }

  const remote = remoteApi({
    runtime,
    version: o.version,
    ...(o.firmwareFetch ? { fetch: o.firmwareFetch } : {}),
    json,
    body,
    commit: (cfg, by) => commit(normalize(cfg), by),
  });

  // The network-screens server (screens-server.ts): a server of its own, started and stopped with the config.
  // With HTTPS, screens-tls.ts says which certificate it serves (Kiosko's own ones in its folder, tls/).
  const tls = new ScreensTls({ home, log: (m) => runtime.log('network-screens', m) });
  const screens = (o.networkScreens ?? !runtime.demoMode)
    ? new ScreensServer({
        hub: runtime.browsers,
        viewerDir: join(root, 'viewer'),
        log: (m) => runtime.log('network-screens', m),
        authority: () => tls.authorityDer(),
        // Pushes from other computers (and the reception page) only while the config says so: off by default.
        push,
        pushes: () => runtime.config.networkScreens?.pushes === true,
        callDir: join(root, 'call'),
      })
    : null;
  const net: { enabled: boolean; host: string; port: number; listening: boolean; secure: boolean; error: string | null; sandboxed?: boolean } = { enabled: false, host: '', port: 0, listening: false, secure: false, error: null };
  let netSync: Promise<void> = Promise.resolve();
  let netClosed = false;
  /** Stopped while an update hands over to the new Kiosko (which listens there instead). */
  let netPaused = false;
  /** The HTTPS settings it listens with now: a change of them listens again. */
  let netTls = '';
  let netLastError: string | null = null;
  const syncNet = () => {
    netSync = netSync.then(async () => {
      if (!screens) return;
      const want = runtime.config.networkScreens;
      const on = !netClosed && !netPaused && !!want?.enabled;
      // A sandbox opens nothing to the LAN unless it may (--sandbox-allow-lan): the browsers on this machine only.
      const confined = !!want && !!sb && !sb.allow.has('lan') && !isLoopback(want.host);
      const host = confined ? '127.0.0.1' : (want?.host ?? '');
      const wantTls = ScreensTls.wanted(want?.tls) ? JSON.stringify(want!.tls) : '';
      const at = screens.listening;
      if (on && at && at.host === host && at.port === want!.port && wantTls === netTls) return;
      if (!on && !at && !net.error && !net.enabled) return;
      Object.assign(net, { enabled: on, host, port: want?.port ?? 0, listening: false, secure: !!wantTls, error: null, ...(confined ? { sandboxed: true } : {}) });
      if (!confined) delete (net as { sandboxed?: boolean }).sandboxed;
      netTls = wantTls;
      if (!on) {
        tls.stop();
        return screens.close();
      }
      if (confined) runtime.log('network-screens', `sandbox: listening on 127.0.0.1, not ${want!.host} (--sandbox-allow-lan to open it to the network)`);
      try {
        // With HTTPS asked for and no certificate to serve, it doesn't listen: never plain http instead.
        let setup = null;
        if (wantTls) {
          const ready = tls.prepare(want!.tls!);
          setup = {
            ...ready,
            onConnection: (local: string) => tls.check(local),
            onRefused: (address: string, reason: string) => tls.refusedBy(address, reason),
          };
        } else tls.stop();
        await screens.listen(host, want!.port, setup);
        net.listening = true;
        netLastError = null;
      } catch (err) {
        // Whatever listened before (another certificate, plain http) stops too: the config asks for this one or nothing.
        await screens.close();
        net.error = err instanceof Error ? err.message : String(err);
        // Tried again every minute while HTTPS can't start (a certificate file may show up): said once.
        if (net.error !== netLastError) runtime.log('network-screens', `could not listen on ${host}:${want!.port}: ${net.error}`);
        netLastError = net.error;
      }
      send('config', { rev, by: null });
    });
    return netSync;
  };
  // Every minute: a certificate near its end, files replaced by a renewal, a new address of this computer.
  const tlsTimer = setInterval(() => {
    if (!screens) return;
    if (screens.listening?.secure) {
      const next = tls.check();
      if (next) screens.setContext(next);
    } else if (net.enabled && net.secure && net.error) {
      // HTTPS couldn't start (a certificate file missing, unreadable): try again, it may be there now.
      void syncNet();
    }
  }, o.tlsCheckMs ?? 60_000);
  tlsTimer.unref();
  const onConfigNet = () => void syncNet();
  runtime.on('config', onConfigNet);
  void syncNet();
  const browser = browserApi({
    runtime,
    json,
    body,
    commit: (cfg, by) => commit(normalize(cfg), by),
    state: () => ({ ...net }),
    tls,
    renewAuthority: () => {
      screens?.setContext(tls.renewAuthority());
    },
  });

  function findScreen(cfg: Config, id: string): Screen | undefined {
    return cfg.screens.find((s) => s.id === id);
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const p = url.pathname;
    const m = req.method ?? 'GET';
    // Before the X-Kiosko check: a push carries its own token instead (see push-api.ts).
    if (p.startsWith('/api/push/') && (await push.handle(req, res, url))) return;
    if (m !== 'GET' && req.headers['x-kiosko'] !== '1') return json(res, 403, { error: 'missing X-Kiosko header' });

    // Open to anyone: what answers here and its version (the tray, health checks), the terminal's proof, getting a
    // session, and the public certificate of the network screens.
    const open = (p === '/api/version' && m === 'GET') || (p === '/api/running/proof' && m === 'POST') || p === '/api/auth/session' || (p === '/api/browser/ca.crt' && m === 'GET');
    let who: Principal | null = null;
    if (!open) {
      const pathWithQuery = p + url.search;
      const media = m === 'GET' && (MEDIA_PATH.test(p) || p === '/api/thumbnail' || p === '/api/screens/export');
      who = auth.check(req, pathWithQuery, { allowMedia: media, mediaToken: url.searchParams.get('k') });
      // A push name that may also post alerts (Home Assistant, a script): its token works for /api/alerts.
      if (!who && /^\/api\/alerts(\/|$)/.test(p) && push.alertsToken(req)) who = { kind: 'terminal' };
      if (!who) return json(res, 401, { error: 'sign in: open the editor from the tray or with `kiosko editor`', code: 'unauthorized' });
      if (who.kind === 'session' && who.renew) res.setHeader('x-kiosko-session', who.renew);
    }

    if (p === '/api/auth/session' && m === 'POST') {
      if (auth.throttled()) return json(res, 429, { error: 'too many wrong tries: wait a minute', code: 'throttled' });
      const b = (await body(req, 1024).catch(() => null)) as { credential?: unknown } | null;
      const got = typeof b?.credential === 'string' ? auth.redeem(b.credential) : null;
      if (!got) return json(res, 401, { error: 'this link or code is used, expired or wrong: open the editor again from the tray or with `kiosko editor`', code: 'badCredential' });
      return json(res, 200, got);
    }
    // Whether the editor's session still works, and its media token (the editor asks when it opens).
    if (p === '/api/auth/session' && m === 'GET') {
      const w = auth.check(req, p + url.search);
      if (!w || w.kind !== 'session') return json(res, 401, { error: 'no session', code: 'unauthorized' });
      if (w.renew) res.setHeader('x-kiosko-session', w.renew);
      return json(res, 200, { ok: true, media: auth.media(w.id) });
    }
    // A code to type in the editor (`kiosko editor --code`): the terminal only.
    if (p === '/api/auth/code' && m === 'POST') {
      if (who?.kind !== 'terminal' || req.headers.authorization?.startsWith('Bearer ')) return json(res, 403, { error: 'from the terminal only', code: 'notTerminal' });
      return json(res, 200, auth.newCode());
    }
    // Every session ends (a new editor key): `kiosko editor --sign-out`, or the editor's "Sign out everywhere".
    if (p === '/api/auth/sign-out' && m === 'POST') {
      if (who?.kind !== 'terminal' && who?.kind !== 'session') return json(res, 403, { error: 'not with this credential', code: 'forbidden' });
      try {
        editorKey = writeEditorKey(o.configPath);
      } catch (err) {
        return json(res, 500, { error: `can't write a new editor key: ${err instanceof Error ? err.message : String(err)}` });
      }
      runtime.log('server', 'signed out: every editor session ended');
      return json(res, 200, { ok: true });
    }

    if (p === '/api/state' && m === 'GET') return json(res, 200, state(req));
    // The terminal's check that this is the Kiosko using its config before it sends it secrets (running-proof.ts): from this machine only.
    if (p === '/api/running/proof' && m === 'POST') {
      const from = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
      const self = (req.socket.localAddress ?? '').replace(/^::ffff:/, '');
      if (!isLoopback(from) && from !== self) return json(res, 403, { error: 'only from this machine', code: 'notLocal' });
      if (!runningKey) return json(res, 404, { error: 'no key for this start', code: 'noKey' });
      const b = (await body(req, 1024).catch(() => null)) as { nonce?: unknown } | null;
      if (typeof b?.nonce !== 'string' || !PROOF_NONCE_RE.test(b.nonce)) return json(res, 400, { error: 'nonce: 22 to 128 base64url characters', code: 'badNonce' });
      // Bound to where this request arrived, as this end of the connection says: a relay that passes the nonce on gets a proof for its own address, not the one the terminal reached.
      return json(res, 200, { proof: runningProof(runningKey, b.nonce, { address: req.socket.localAddress ?? '', port: req.socket.localPort ?? 0 }) });
    }

    if (p === '/api/config' && m === 'PUT') {
      const b = (await body(req)) as { config?: unknown; baseRev?: number };
      // Old clients send the bare config; new ones say which revision they edited.
      const raw = b && typeof b === 'object' && 'config' in b ? b.config : b;
      if (typeof b?.baseRev === 'number' && b.baseRev !== rev) return json(res, 409, { error: 'the configuration changed elsewhere', code: 'conflict', rev, config: runtime.config });
      const client = req.headers['x-kiosko-client'];
      // `kiosko config import` saves through here when this Kiosko runs (config-cli.ts).
      commit(normalize(raw), client === 'cli-import' ? { kind: 'cli', command: 'config import', client } : { kind: 'editor', tab: typeof client === 'string' ? client : null });
      return json(res, 200, { ok: true, rev, config: runtime.config });
    }

    if (p === '/api/events' && m === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ version: o.version })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => !res.writableEnded && !res.destroyed && res.write(': ping\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    // Live frame of a screen, as sent to the panel (unrotated).
    let mm = /^\/api\/screens\/([^/]+)\/frame\.(?:jpg|png)$/.exec(p);
    if (mm && m === 'GET') {
      const f = runtime.lastFrame(decodeURIComponent(mm[1]!));
      if (!f) return json(res, 404, { error: 'no frame yet', code: 'noFrame' });
      const buf = await f.image();
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'content-length': String(buf.length), 'x-kiosko-at': String(f.at) });
      return void res.end(buf);
    }

    // Preview of a page being edited (not saved), with demo data where needed.
    if (p === '/api/preview' && m === 'POST') {
      const b = (await body(req)) as { screen: Screen; pageId?: string; forceShown?: Record<string, string>; demo?: boolean };
      const cfg = normalize({ screens: [b.screen] });
      const screen = cfg.screens[0]!;
      const page = screen.pages.find((x) => x.id === b.pageId) ?? screen.pages[0];
      if (!page) return json(res, 400, { error: 'no page', code: 'noPage' });
      const r = runtime.preview(screen, page, { ...(b.forceShown ? { forceShown: b.forceShown } : {}), demo: b.demo ?? true });
      return png(res, r.canvas.toBuffer('image/png'), { 'x-kiosko-tiles': encodeURIComponent(JSON.stringify(r.tiles)) });
    }

    if (p === '/api/thumbnail' && m === 'GET') {
      const type = url.searchParams.get('type') ?? '';
      const w = Math.max(40, Math.min(1920, Number(url.searchParams.get('w')) || 480));
      const h = Math.max(40, Math.min(1080, Number(url.searchParams.get('h')) || 300));
      const look = { theme: url.searchParams.get('theme') || undefined, locale: url.searchParams.get('locale') || undefined };
      const key = `${look.theme ?? runtime.theme().id}|${type}|${w}x${h}|${look.locale ?? runtime.config.locale}|${runtime.config.risesIn}`;
      let buf = thumbs.get(key);
      if (!buf) {
        if (!runtime.registry.widget(type)) return json(res, 404, { error: 'unknown widget', code: 'unknownWidget' });
        buf = runtime.thumbnail(type, w, h, {}, undefined, look);
        thumbs.set(key, buf);
      }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=60' });
      return void res.end(buf);
    }

    mm = /^\/api\/screens\/([^/]+)\/pin$/.exec(p);
    if (mm && m === 'POST') {
      const b = (await body(req)) as { pageId: string | null };
      runtime.pin(decodeURIComponent(mm[1]!), b.pageId ?? null);
      return json(res, 200, { ok: true });
    }
    mm = /^\/api\/screens\/([^/]+)\/interlude$/.exec(p);
    if (mm && m === 'POST') {
      const b = (await body(req)) as { slotId?: string; stop?: boolean; play?: boolean };
      if (b.stop) runtime.stopInterlude(decodeURIComponent(mm[1]!));
      else if (b.slotId) runtime.playInterlude(decodeURIComponent(mm[1]!), b.slotId, !!b.play);
      return json(res, 200, { ok: true });
    }
    // The Play page's buttons, for the interlude being played on that screen: one or several.
    mm = /^\/api\/screens\/([^/]+)\/input$/.exec(p);
    if (mm && m === 'POST') {
      const b = (await body(req)) as { events?: { key: string; pressed: boolean }[] } & { key?: string; pressed?: boolean };
      const events = b.events ?? (b.key ? [{ key: b.key, pressed: !!b.pressed }] : []);
      let taken = false;
      for (const e of events.slice(0, 32)) taken = runtime.press(decodeURIComponent(mm[1]!), e as never) || taken;
      return json(res, 200, { ok: true, playing: taken });
    }
    // A tap on a screen's live picture (touch.ts): in the picture's own coordinates (the page, not turned), on the frame it shows (its `at`).
    mm = /^\/api\/screens\/([^/]+)\/tap$/.exec(p);
    if (mm && m === 'POST') {
      const id = decodeURIComponent(mm[1]!);
      if (!runtime.config.screens.some((s) => s.id === id)) return json(res, 404, { error: 'unknown screen', code: 'unknownScreen' });
      const b = (await body(req, 4096)) as { x?: unknown; y?: unknown; frame?: unknown };
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      const x = n(b?.x), y = n(b?.y), frame = n(b?.frame);
      if (x === null || y === null) return json(res, 400, { error: 'x and y: numbers, in the picture\'s pixels', code: 'badTap' });
      const outcome = await runtime.tap(id, { x, y, space: 'page', ...(frame !== null ? { frameAt: frame } : {}), downAt: Date.now() });
      return json(res, 200, { ok: true, outcome });
    }
    // Alerts: the active ones, one from outside, seen, snoozed, taken away, a screen's test.
    if (p === '/api/alerts' && m === 'GET') return json(res, 200, { alerts: runtime.listAlerts() });
    if (p === '/api/alerts' && m === 'POST') {
      try {
        return json(res, 200, { ok: true, alert: runtime.postAlert(await body(req, 64 * 1024)) });
      } catch (err) {
        if (err instanceof AlertError || err instanceof SyntaxError) return json(res, 400, { error: err.message, code: 'badAlert' });
        throw err;
      }
    }
    mm = /^\/api\/alerts\/([^/]+)(?:\/(ack|snooze))?$/.exec(p);
    if (mm && (m === 'POST' || m === 'DELETE')) {
      const id = decodeURIComponent(mm[1]!);
      const what = mm[2];
      if (m === 'DELETE' && !what) return runtime.removeAlert(id) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'no such alert from outside', code: 'unknownAlert', params: { id } });
      if (m === 'POST' && what) {
        let r;
        if (what === 'ack') r = runtime.ackAlert(id);
        else {
          const b = (await body(req, 4096)) as { minutes?: number };
          const minutes = Number(b.minutes);
          r = runtime.snoozeAlert(id, Number.isFinite(minutes) && minutes > 0 ? Math.min(1440, minutes) * 60_000 : DEFAULT_SNOOZE_MS);
        }
        if (r === 'unknown') return json(res, 404, { error: 'no such alert', code: 'unknownAlert', params: { id } });
        if (r === 'notDismissible') return json(res, 409, { error: 'this alert cannot be dismissed', code: 'notDismissible', params: { id } });
        return json(res, 200, { ok: true, alerts: runtime.listAlerts() });
      }
    }
    mm = /^\/api\/screens\/([^/]+)\/test-alert$/.exec(p);
    if (mm && m === 'POST') {
      const b = (await body(req, 4096)) as { level?: string };
      const level: AlertLevel = ALERT_LEVELS.includes(b.level as AlertLevel) ? (b.level as AlertLevel) : 'critical';
      const a = runtime.testAlert(decodeURIComponent(mm[1]!), level);
      if (!a) return json(res, 404, { error: 'unknown screen', code: 'unknownScreen' });
      return json(res, 200, { ok: true, alert: a });
    }
    // A browser screen's sound test (cues.ts): `cannot` for a screen with no speaker, `noViewer` with no viewer that plays sound.
    mm = /^\/api\/screens\/([^/]+)\/test-sound$/.exec(p);
    if (mm && m === 'POST') {
      const r = runtime.testSound(decodeURIComponent(mm[1]!));
      if (r === 'noScreen') return json(res, 404, { error: 'unknown screen', code: 'unknownScreen' });
      return json(res, 200, { ok: r === 'ok', result: r });
    }
    mm = /^\/api\/widgets\/([^/]+)\/refresh$/.exec(p);
    if (mm && m === 'POST') {
      runtime.refreshWidget(decodeURIComponent(mm[1]!));
      return json(res, 200, { ok: true });
    }

    if (p.startsWith('/api/remote/') || /^\/api\/screens\/[^/]+\/remote\//.test(p)) {
      // A sandbox pairs with, updates or asks no real remote screen unless it may.
      if (sb && !sb.allow.has('remote')) return json(res, 403, { error: 'sandbox: remote screens are off here (--sandbox-allow-remote)', code: 'sandboxRemote' });
      if (await remote(req, res, p, m)) return;
    }
    if ((p === '/api/browser' || p.startsWith('/api/browser/') || /^\/api\/screens\/[^/]+\/browser\//.test(p)) && (await browser(req, res, p, m))) return;

    // Asks `trcc serve` on this machine which panels it drives. It used to take any `url` and a `tokenFile` from the
    // query, on a GET a foreign page can make with an <img>: Kiosko read that file and sent it to that address as a
    // header. Now: the editor's own request only (X-Kiosko), a loopback `trcc serve` only, and the token file only
    // from a trcc screen already saved for that address.
    if (p === '/api/devices/discover' && m === 'GET') {
      if (req.headers['x-kiosko'] !== '1') return json(res, 403, { error: 'missing X-Kiosko header' });
      const url0 = url.searchParams.get('url') ?? 'http://127.0.0.1:8099';
      let target: URL;
      try {
        target = new URL(url0);
      } catch {
        return json(res, 400, { error: 'url: not a URL' });
      }
      const host = target.hostname.replace(/^\[|\]$/g, '');
      if (!/^https?:$/.test(target.protocol) || !isLoopback(host)) return json(res, 400, { error: 'url: trcc serve on this machine only (127.0.0.1, localhost, ::1)' });
      const saved = runtime.config.screens.map((s) => s.device as { driver?: string; url?: string; tokenFile?: string }).find((d) => d.driver === 'trcc' && d.url === url0 && d.tokenFile);
      return json(res, 200, await (o.discover ?? realDiscover)(url0, saved?.tokenFile));
    }

    // The USB devices with a VID:PID plugged in now, serials included, read only (never opened on Linux, never
    // claimed): for a Frame file screen's presence, whose panel another process (its sender) holds.
    if (p === '/api/devices/usb' && m === 'GET') {
      const vendorId = hexId(url.searchParams.get('vendorId') ?? '0416');
      const productId = hexId(url.searchParams.get('productId') ?? '5408');
      if (!Number.isFinite(vendorId) || !Number.isFinite(productId)) return json(res, 400, { error: 'vendorId and productId: 4 hex digits each' });
      return json(res, 200, await (o.usbDevices ?? listUsbDevices)(vendorId, [productId]));
    }

    // Who answers here: the update's handover tells the new Kiosko from the old one by it.
    if (p === '/api/version' && m === 'GET') return json(res, 200, { version: o.version, instance, ...(sandboxInfo ? { sandbox: sandboxInfo } : {}) });

    // Updating Kiosko itself: how it was installed, what to do, and the button's steps.
    if (p === '/api/kiosko/update' && m === 'GET') return json(res, 200, kioskoUpdateState());
    if (p === '/api/kiosko/update' && m === 'POST') {
      const b = (await body(req, 4096)) as { version?: string };
      if (runtime.demoMode) return json(res, 409, { error: 'not in demo mode', code: 'demo' });
      if (blocker) return json(res, 409, { error: `this Kiosko can't update itself (${blocker}): follow the instructions`, code: 'cantUpdateKiosko', params: { why: blocker } });
      const latest = updates?.kiosko?.latest;
      if (!latest || b.version !== latest) return json(res, 409, { error: `no update of Kiosko to ${String(b.version)}`, code: 'noKioskoUpdate', params: { version: String(b.version) } });
      if (updater.busy) return json(res, 409, { error: 'an update is already under way', code: 'updateBusy' });
      // Runs on its own; the steps come as events (and GET /api/kiosko/update).
      updater.start(latest).catch((err) => runtime.log('kiosko-update', String(err instanceof Error ? err.message : err)));
      return json(res, 202, kioskoUpdateState());
    }
    if (p === '/api/kiosko/update/confirm' && m === 'POST') {
      const b = (await body(req, 4096)) as { version?: string };
      try {
        await updater.confirm(String(b.version));
        return json(res, 200, kioskoUpdateState());
      } catch (err) {
        return json(res, 409, { error: err instanceof Error ? err.message : String(err), code: err instanceof UpdateError ? err.code : 'failed' });
      }
    }
    if (p === '/api/kiosko/update/cancel' && m === 'POST') {
      updater.discard();
      return json(res, 200, kioskoUpdateState());
    }

    if (p === '/api/logs' && m === 'GET') return json(res, 200, runtime.logs.slice(-200));
    if (p === '/api/report' && m === 'GET') return json(res, 200, problemReport());

    // Values to offer for an option, from a source's live data (or its demo data before there is any):
    // of the widget's source profile (`profile`), when it reads one.
    if (p === '/api/choices' && m === 'GET') {
      const source = url.searchParams.get('source') ?? '';
      const list = url.searchParams.get('list') ?? '';
      const key = resolveSourceKey(runtime.config, source, url.searchParams.get('profile'), runtime.registry.source(source));
      return json(res, 200, runtime.registry.choices(source, list, runtime.hub.data(key), uiLocale(req)));
    }

    // A source's data paths with a value each, for a context rule (live data, or the demo's before there is any).
    if (p === '/api/source-paths' && m === 'GET') {
      const source = url.searchParams.get('source') ?? '';
      const def = runtime.registry.source(source);
      if (!def) return json(res, 404, { error: `no source ${source}`, code: 'noSource' });
      const live = runtime.hub.data(resolveSourceKey(runtime.config, source, url.searchParams.get('profile'), def));
      let data = live;
      if (data === undefined && def.demo) {
        try {
          data = def.demo({ now: Date.now(), locale: uiLocale(req) });
        } catch {
          data = undefined;
        }
      }
      return json(res, 200, { paths: dataPaths(data), from: live !== undefined ? 'live' : data !== undefined ? 'demo' : 'none' });
    }

    if (p === '/api/plugins/install' && m === 'POST') {
      const b = (await body(req)) as { name?: string };
      const name = String(b.name ?? '').trim();
      try {
        // Only npm package names (optionally scoped) with an optional version: no URLs, no paths, no flags.
        const r = await installPlugin(name, { registry: runtime.registry, runtime });
        if (r.restart) restartNeeded = true;
        rev++;
        send('config', { rev, by: null });
        return json(res, 200, { ok: true, output: r.output, ids: r.ids, problem: r.problem ?? null, rolledBack: !!r.rolledBack, addedPermissions: r.addedPermissions ?? null, restartNeeded, state: state(req) });
      } catch (err) {
        // A plugin for other systems (npm's EBADPLATFORM): said as the store says it, not as npm's log.
        if (err instanceof PlatformError) return json(res, 409, { error: err.message, code: 'cantInstall', params: { id: packageName(name).replace(/^(@[^/]+\/)?kiosko-plugin-/, '') } });
        return json(res, /valid npm/.test(String(err)) ? 400 : 500, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    // The plugin store: the catalogue with what this Kiosko is, a plugin's record, a refresh, and an install of one exact release.
    if (p === '/api/store' && m === 'GET') {
      const st = store.current();
      return json(res, 200, {
        index: st.index && { ...st.index, plugins: st.index.plugins.filter((x) => !x.hidden) },
        from: st.from,
        fetchedAt: st.fetchedAt,
        error: st.error,
        url: store.url,
        online: checking,
        sdk: SDK_VERSION,
        capabilities: SDK_CAPABILITIES,
        platform: process.platform,
        installed: Object.fromEntries(runtime.registry.list().map(({ def }) => [def.id, runtime.registry.versionOf(def.id) ?? def.version])),
      });
    }
    if (p === '/api/store/refresh' && m === 'POST') {
      const st = await store.refresh();
      return json(res, st.error && st.from !== 'network' ? 502 : 200, { from: st.from, fetchedAt: st.fetchedAt, error: st.error });
    }
    mm = /^\/api\/store\/([a-z0-9-]+)$/.exec(p);
    if (mm && m === 'GET') {
      const sheet = await store.sheet(mm[1]!);
      return sheet ? json(res, 200, sheet) : json(res, 404, { error: `no "${mm[1]}" in the store`, code: 'notInStore', params: { id: mm[1]! } });
    }
    if (p === '/api/store/install' && m === 'POST') {
      const b = (await body(req, 4096)) as { id?: string; version?: string; acceptRisk?: boolean };
      const id = String(b.id ?? '');
      const sp = store.current().index?.plugins.find((x) => x.id === id && !x.hidden);
      if (!sp) return json(res, 404, { error: `no "${id}" in the store`, code: 'notInStore', params: { id } });
      const release = sp.releases.find((r) => r.version === b.version);
      if (!release) return json(res, 409, { error: `${sp.package} has no release ${String(b.version)} in the store`, code: 'noRelease', params: { id, version: String(b.version) } });
      if (release.withdrawn) return json(res, 409, { error: `${sp.package}@${release.version} was withdrawn`, code: 'withdrawn', params: { id, version: release.version } });
      const why = releaseProblem({ ...release, platforms: release.platforms ?? sp.platforms }, { sdk: SDK_VERSION, platform: process.platform });
      if (why) {
        const error = why.code === 'sdk' ? `written for the plugin API ${why.range}; this Kiosko has ${SDK_VERSION}` : why.code === 'os' ? `works on ${why.platforms.join(', ')}, not ${process.platform}` : `needs ${why.missing.join(', ')}, which this Kiosko doesn't have${why.kiosko ? ` (Kiosko ${why.kiosko} or later)` : ''}`;
        return json(res, 409, { error, code: 'cantInstall', params: { id } });
      }
      // Nobody from Kiosko has read an unreviewed plugin: the person said they understand.
      if (sp.tier === 'found' && b.acceptRisk !== true) return json(res, 409, { error: `${sp.package} is unreviewed: confirm you accept the risk`, code: 'acceptRisk', params: { id } });
      try {
        const results = await installFromStore(sp, release.version);
        if (results.some((r) => r.restart)) restartNeeded = true;
        rev++;
        send('config', { rev, by: null });
        const problem = results.map((r) => r.problem).filter(Boolean).join('; ') || null;
        return json(res, 200, { ok: !problem, ids: results.flatMap((r) => r.ids), problem, rolledBack: results.some((r) => r.rolledBack), addedPermissions: results.at(-1)?.addedPermissions ?? null, version: release.version, restartNeeded, state: state(req) });
      } catch (err) {
        return json(res, err instanceof IntegrityError ? 409 : 500, { error: err instanceof Error ? err.message : String(err), ...(err instanceof IntegrityError ? { code: 'integrity', params: { id } } : {}) });
      }
    }

    mm = /^\/api\/plugins\/([^/]+)$/.exec(p);
    if (mm && m === 'DELETE') {
      const id = decodeURIComponent(mm[1]!);
      try {
        const r = await removePlugin(id, { registry: runtime.registry, runtime });
        if (!r.removed) return json(res, 409, { error: `can't remove "${id}": ${r.reason}`, code: 'cantRemove', params: { id, why: r.reason } });
        rev++;
        send('config', { rev, by: null });
        return json(res, 200, state(req));
      } catch (err) {
        return json(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (p === '/api/plugins/updates' && m === 'GET') {
      if (url.searchParams.get('refresh') === '1' || !updates) {
        try {
          await refreshUpdates();
        } catch (err) {
          return json(res, 502, { error: err instanceof Error ? err.message : String(err) });
        }
      }
      return json(res, 200, updates);
    }

    // Installs the newest version of a plugin that fits this Kiosko (from the last check).
    mm = /^\/api\/plugins\/([^/]+)\/update$/.exec(p);
    if (mm && m === 'POST') {
      const id = decodeURIComponent(mm[1]!);
      const u = updates?.plugins.find((x) => x.id === id);
      if (!u?.version) return json(res, 409, u?.blocked ? { error: `can't update "${id}": ${u.blocked}`, code: 'cantUpdate', params: { id, why: u.blocked } } : { error: `no update for "${id}"`, code: 'noUpdate', params: { id } });
      try {
        const r = await installPlugin(`${u.package}@${u.version}`, { registry: runtime.registry, runtime });
        if (!r.problem && updates) updates = { ...updates, plugins: updates.plugins.filter((x) => x.id !== id) };
        if (r.restart) restartNeeded = true;
        rev++;
        send('config', { rev, by: null });
        return json(res, 200, { ok: !r.problem, ids: r.ids, problem: r.problem ?? null, rolledBack: !!r.rolledBack, addedPermissions: r.addedPermissions ?? null, version: u.version, state: state(req) });
      } catch (err) {
        return json(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
    }

    mm = /^\/api\/plugins\/([^/]+)\/reload$/.exec(p);
    if (mm && m === 'POST') {
      const id = decodeURIComponent(mm[1]!);
      const problem = await reloadPlugin(id, { registry: runtime.registry, runtime });
      if (problem) return json(res, 409, { error: problem, code: 'reloadFailed', params: { id, why: problem } });
      rev++;
      send('config', { rev, by: null });
      return json(res, 200, state(req));
    }

    // A third-party plugin in a process of its own, or not: saved, and its code loaded again the new way.
    mm = /^\/api\/plugins\/([^/]+)\/isolate$/.exec(p);
    if (mm && m === 'POST') {
      const id = decodeURIComponent(mm[1]!);
      const b = (await body(req)) as { isolate?: unknown };
      if (typeof b.isolate !== 'boolean') return json(res, 400, { error: 'isolate: true or false', code: 'badRequest' });
      if (officialIds.has(id) || runtime.registry.plugin(id)?.origin === 'builtin') return json(res, 409, { error: `${id} is Kiosko's own: it runs in Kiosko's process`, code: 'isolateOwn', params: { id } });
      if (b.isolate && !runtime.registry.isolator?.support?.available) return json(res, 409, { error: runtime.registry.isolator?.support?.reason ?? 'this Kiosko does not isolate plugins', code: 'isolateUnavailable', params: { why: runtime.registry.isolator?.support?.reason ?? '' } });
      const cfg = { ...runtime.config, plugins: { ...runtime.config.plugins, isolate: { ...(runtime.config.plugins.isolate ?? {}), [id]: b.isolate } } };
      // The editors hear of it once its code is loaded again.
      announcesItself.add(cfg);
      commit(cfg, { kind: 'plugin', id, change: 'isolate' });
      const problem = runtime.registry.plugin(id) ? await reloadPlugin(id, { registry: runtime.registry, runtime }) : null;
      send('config', { rev, by: null });
      if (problem) return json(res, 409, { error: problem, code: 'reloadFailed', params: { id, why: problem } });
      return json(res, 200, state(req));
    }

    mm = /^\/api\/plugins\/([^/]+)\/enabled$/.exec(p);
    if (mm && m === 'POST') {
      const id = decodeURIComponent(mm[1]!);
      const b = (await body(req)) as { enabled: boolean };
      const disabled = new Set(runtime.config.plugins.disabled);
      if (b.enabled) disabled.delete(id);
      else disabled.add(id);
      const cfg = { ...runtime.config, plugins: { ...runtime.config.plugins, disabled: [...disabled] } };
      commit(cfg, { kind: 'plugin', id, change: 'enabled' });
      return json(res, 200, state(req));
    }

    // A plugin's background job switched on or off by the user (they are all off until then: see core's jobs.ts).
    mm = /^\/api\/plugins\/([^/]+)\/jobs\/([^/]+)\/enabled$/.exec(p);
    if (mm && m === 'POST') {
      const id = decodeURIComponent(mm[1]!);
      const job = decodeURIComponent(mm[2]!);
      const type = `${id}/${job}`;
      if (!runtime.registry.plugin(id)?.def.jobs?.some((j) => j.id === job)) return json(res, 404, { error: `no job ${type}`, code: 'noJob', params: { type } });
      const b = (await body(req)) as { enabled?: unknown };
      const jobs = { ...(runtime.config.plugins.jobs ?? {}) };
      if (b.enabled === true) jobs[type] = true;
      else delete jobs[type];
      const { jobs: _old, ...rest } = runtime.config.plugins;
      const cfg = { ...runtime.config, plugins: { ...rest, ...(Object.keys(jobs).length ? { jobs } : {}) } };
      // Its log line goes out before the editors hear of the config, as it always did.
      announcesItself.add(cfg);
      commit(cfg, { kind: 'plugin', id, change: 'job', job });
      runtime.log(type, b.enabled === true ? 'background job turned on' : 'background job turned off');
      send('config', { rev, by: null });
      return json(res, 200, state(req));
    }

    if (p === '/api/screens/export' && m === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      const s = findScreen(runtime.config, id);
      if (!s || !safeId(id)) return json(res, 404, { error: 'unknown screen', code: 'unknownScreen' });
      res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="kiosko-${id}.json"` });
      return void res.end(JSON.stringify({ kiosko: 'screen', version: 1, screen: { ...s, device: { driver: 'virtual' } } }, null, 2));
    }

    return json(res, 404, { error: 'not found', code: 'notFound' });
  }

  function serveStatic(res: ServerResponse, pathname: string): void {
    const rel = normPath(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    let file = join(root, rel || 'index.html');
    if (!file.startsWith(root)) return void json(res, 400, { error: 'bad path' });
    // A folder with a page of its own (the reception page, /call/) serves it; anything else, the editor.
    if (existsSync(file) && statSync(file).isDirectory() && existsSync(join(file, 'index.html'))) file = join(file, 'index.html');
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      return void res.end('The editor is not built. Run `npm run web:build`.');
    }
    const ext = extname(file);
    res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'max-age=300' });
    res.end(readFileSync(file));
  }

  const server = createServer((req, res) => {
    const host = req.headers.host ?? '';
    if (!allowedHosts().has(host.toLowerCase())) {
      res.writeHead(421, { 'content-type': 'text/plain' });
      return void res.end('Misdirected request: open Kiosko at this machine\'s address or name');
    }
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', csp);
    res.setHeader('x-frame-options', 'DENY');
    const url = new URL(req.url ?? '/', `http://${host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      api(req, res, url).catch((err) => {
        if (!res.headersSent) json(res, 500, { error: err instanceof Error ? err.message : String(err) });
      });
      return;
    }
    serveStatic(res, url.pathname);
  });

  // This start's key (running-proof.ts), written once the port is ours: a start that can't take it leaves the running one's key alone.
  let runningKey: string | null = null;
  let wroteInfo = false;
  let closed = false;
  server.on('listening', () => {
    const a = server.address();
    if (a && typeof a === 'object') port = a.port;
    if (closed) return;
    try {
      runningKey = writeRunningKey(o.configPath);
    } catch (err) {
      runtime.log('server', `the terminal can't tell this Kiosko apart from anything else on its port (${err instanceof Error ? err.message : String(err)})`);
    }
    // Where it listens, for the terminal and the tray (running-address.ts): the port may not be the config's.
    try {
      writeRunningInfo(o.configPath, { pid: process.pid, host: o.host, port, version: o.version, since: Date.now() });
      wroteInfo = true;
    } catch (err) {
      runtime.log('server', `the terminal and the tray will look for this Kiosko on the config's port only (${err instanceof Error ? err.message : String(err)})`);
    }
  });
  server.listen(o.port, o.host);
  function close() {
    closed = true;
    if (runningKey) {
      try {
        dropRunningKey(o.configPath, runningKey);
      } catch {
        /* it goes with the next start */
      }
      runningKey = null;
    }
    if (wroteInfo) {
      try {
        dropRunningInfo(o.configPath);
      } catch {
        /* a dead process's file is ignored by readers anyway */
      }
      wroteInfo = false;
    }
    clearInterval(statusTimer);
    clearInterval(tlsTimer);
    bridge?.stop();
    push.close();
    for (const t of updateTimers) clearTimeout(t);
    for (const t of storeTimers) clearTimeout(t);
    // The runtime outlives the server (tests, a restart of the editor only): stop hearing it.
    runtime.off('frame', onFrame);
    runtime.off('alerts', onAlerts);
    runtime.off('log', onLog);
    runtime.off('config', onConfigNet);
    offCommit();
    netClosed = true;
    void syncNet();
    for (const c of clients) c.end();
    clients.clear();
    server.close();
  }
  return { server, close, updater, screens, networkScreensReady: () => netSync, auth };
}
