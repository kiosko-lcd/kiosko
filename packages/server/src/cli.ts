#!/usr/bin/env node
/**
 * `kiosko` command line.
 *
 *   kiosko start [--port 7420] [--host 127.0.0.1] [--config file] [--open] [--demo]
 *   kiosko editor [--print] [--port 7420] [--host 127.0.0.1] [--config file]
 *   kiosko render [--screen id|name] [--page id|name] [--out frame.png] [--live]
 *   kiosko import-aimonitor [--from ~/.aimonitor/config.json] [--with-secrets] [--write]
 *   kiosko config schema|validate|import …   (see config-cli.ts)
 *   kiosko doctor
 *   kiosko usb [list|test]
 *   kiosko remote [list|pair|ota|logs|unpair]   (see remote-cli.ts)
 *   kiosko start --sandbox [dir] …, kiosko sandbox list|stop   (see sandbox-cli.ts)
 */
// First of all: on Linux, `start` starts again with malloc tuned (before a sandbox makes its folder).
import './malloc-boot.ts';
// Then a sandbox points every path at its folder before any module reads one.
import { boot } from './sandbox-boot.ts';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Registry, Runtime, cjkFontStatus, commitConfig, kioskoHome, createIsolator, discoverRemote, installSdkResolver, presenceNow, scriptFontStatus, systemLocale, listUsb, loadConfig, paths, resolveLocale, type Config } from '@kiosko/core';
import { hanScript } from '@kiosko/sdk';
import { BUILTIN_PLUGINS, OFFICIAL_PLUGINS } from './builtin.ts';
import { configCommand } from './config-cli.ts';
import { editorCommand } from './editor-cli.ts';
import { pluginsCommand } from './plugins-cli.ts';
import { remoteCommand } from './remote-cli.ts';
import { writePreview } from './preview.ts';
import { buildGallery } from './gallery.ts';
import { importAimonitor } from './import-aimonitor.ts';
import { runService, serviceOptions, servicePlan } from './service.ts';
import { LAUNCHER_EXE, startHidden } from './win-launcher.ts';
import { realDiscover, startServer } from './server.ts';
import { PORT_TRIES, pickPort, runningPort, servesConfig } from './running-address.ts';
import { editorLink } from './editor-link.ts';
import { agentTraces, starterConfig, starterPanels } from './starter.ts';
import { SandboxRefusal, sandboxBanner, sandboxCommand, sandboxConfig, sandboxListen, sandboxTtl } from './sandbox-cli.ts';
import { listSandboxes, registerSandbox, sandboxLifetime, sandboxRegistryDir, unregisterSandbox } from '@kiosko/core/sandbox';

const VERSION = '0.2.36';
const USAGE = `Kiosko ${VERSION}: a widget mosaic for USB LCD panels

  kiosko start [--port 7420] [--host 127.0.0.1] [--config file] [--open] [--demo]
  kiosko editor [--print]                    open the editor of the Kiosko running here
  kiosko streamdeck                         your AI agents on a Stream Deck Mini: their state, their permission prompts (Linux)
             [--voice-model ggml.bin] [--whisper whisper-cli]   and talk to them, with whisper.cpp on this computer
  kiosko tray [install|uninstall]            Kioskito in the desktop's tray: opens the editor, tells the alerts (Linux)
  kiosko render [--screen id|name] [--page id|name] [--out frame.png] [--live]
  kiosko import-aimonitor [--from ~/.aimonitor/config.json] [--with-secrets] [--write]
  kiosko config schema [--out file]          JSON Schema of config.json, with your plugins
  kiosko config validate <file> [--json]     check a config (e.g. one an AI wrote)
  kiosko config import <file> [--apply]      review it (changes, preview, risky values) and use it
  kiosko doctor
  kiosko usb [list]                          the LY panels libusb sees, with their serial numbers
  kiosko usb test [--serial S] [--seconds 10] [--size 1920x462] [--rotate 180]
                                             drive a panel with the sample screen (experimental)
  kiosko remote [list]                       Kiosko remote screens on the network (mDNS)
  kiosko remote pair <uid|host> [--screen id]   pair one (type the code it shows)
  kiosko remote ota|logs|unpair <screen> [firmware.bin]
  kiosko gallery [--out gallery] [--locale en | --all-languages] [--theme midnight] [--pages config.json]
  kiosko plugins [list|add <id>…|link <folder>…|remove <id>…]
  kiosko service install|uninstall|print   (start with your session)
  kiosko launch [--open] [--node node.exe]   start Kiosko in the background unless it runs, logging to kiosko.log
                                             (Windows: what the logon task and the Start menu run, through kioskow.exe)
  kiosko self-check [--json]                 load the plugins as start would and say what loads (the updater's dry run)
  kiosko version

Sandbox: a throwaway Kiosko for tests and trying things out, that never touches the real one
  kiosko start --sandbox [dir]               everything it writes goes in dir (default: a new temp folder,
                                             removed when it ends; --sandbox-keep keeps it); also KIOSKO_SANDBOX=dir
      --port N                               not 7420 unless --sandbox-force-port (default: a free one)
      --sandbox-config file                  start from a copy of file (never written back)
      --sandbox-ttl 2h                       ends by itself after this (30m, 1d, off; default 2h)
      --sandbox-exit-with-parent             ends when the process that started it does
      --sandbox-allow-usb|-remote|-lan       real USB/trcc panels, remote screens, listening on the LAN
  kiosko sandbox list [--json]               the sandboxes running on this machine
  kiosko sandbox stop all|<pid>… [--force]   stop them`;
const argv = boot.argv;
const sandbox = boot.sandbox;
// Flags alone mean `start` (`kiosko --demo --open`), except the ones that are commands of their own.
const FLAG_COMMANDS = new Set(['--help', '-h', '--version', '-v']);
// `kiosko <command> --help` shows the help instead of running the command (`gallery --help` wrote a gallery).
const cmd = argv.includes('--help') || argv.includes('-h') ? 'help' : argv[0] && (!argv[0].startsWith('-') || FLAG_COMMANDS.has(argv[0])) ? argv[0] : 'start';
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** The entry point of the screens' threads: next to this file, compiled in the published bundle or not here. */
const SCREEN_THREAD = ['./screen-thread.js', './screen-thread.ts'].map((f) => new URL(f, import.meta.url)).find((u) => existsSync(u));
const THREADS = SCREEN_THREAD ? { threadEntry: SCREEN_THREAD } : {};

/** The entry point of an isolated plugin's process: next to this file, compiled in the published bundle or not here. */
const PLUGIN_PROCESS = ['./plugin-process.js', './plugin-process.ts'].map((f) => new URL(f, import.meta.url)).find((u) => existsSync(u));

/**
 * Third-party plugins run in a process of their own, fenced by what they
 * declare (core's isolation/), unless the config's `plugins.isolate` says
 * no for one; Kiosko's own run here. `config` is the config now (the
 * runtime's, once there is one).
 */
function isolator(config: () => Config, log: (scope: string, message: string) => void): ReturnType<typeof createIsolator> {
  const official = new Set(OFFICIAL_PLUGINS.map((o) => o.id));
  return createIsolator({
    wants: (id) => !official.has(id) && (config().plugins.isolate?.[id] ?? true),
    config,
    ...(PLUGIN_PROCESS ? { processEntry: PLUGIN_PROCESS } : {}),
    log,
  });
}

async function registry(o: { isolator?: Registry['isolator'] } = {}): Promise<Registry> {
  // The official plugins, installed with npm next to this CLI, import the SDK and the canvas:
  // point them at ours. (`loadDir` does it too, but only when the user's plugins folder exists,
  // which on a fresh install it doesn't.)
  installSdkResolver();
  const r = new Registry();
  if (o.isolator) r.isolator = o.isolator;
  for (const p of BUILTIN_PLUGINS) r.add(p);
  // The plugins folder first: a linked checkout overrides the bundled copy.
  await r.loadDir(paths.plugins);
  for (const o of OFFICIAL_PLUGINS) {
    if (r.plugin(o.id)) continue;
    try {
      const url = import.meta.resolve(o.npm);
      const mod = (await import(url)) as { default?: Parameters<Registry['add']>[0] };
      // With its module, so a screen's thread can load it too.
      if (mod.default) r.add(mod.default, `npm:${o.npm}`, url);
    } catch {
      /* not installed: the editor offers it */
    }
  }
  for (const pr of r.problems) console.warn(`plugin ${pr.origin}: ${pr.message}`);
  return r;
}

async function config(reg: Registry, path: string): Promise<Config> {
  const { config: cfg, exists, error } = loadConfig(path);
  if (error) {
    console.error(`config ${path} is not valid JSON (${error}); not touching it. Fix it or move it away.`);
    process.exit(1);
  }
  if (exists) return cfg;
  // A first run: a screen for each panel connected, with what works on any machine with nothing to set up.
  const found = await realDiscover('http://127.0.0.1:8099');
  const panels = starterPanels(found);
  const starter = starterConfig(reg, { locale: Intl.DateTimeFormat().resolvedOptions().locale, panels, agents: agentTraces(), weather: false });
  commitConfig(starter, { path, by: { kind: 'cli', command: 'start' } });
  console.log(`created ${path} with ${panels.length ? `a screen for each panel found: ${panels.map((p) => `${p.name} (${p.width}×${p.height})`).join(', ')}` : 'a starter screen (no panel found)'}`);
  return starter;
}

function openBrowser(url: string): void {
  const [bin, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    spawn(bin, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
  } catch {
    /* no browser: the URL is printed anyway */
  }
}

/** A refusal ends the command with its message and exit code 2. */
function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

async function main(): Promise<void> {
  if (cmd === 'sandbox') {
    process.exitCode = await sandboxCommand(argv.slice(1), { registry: sandboxRegistryDir(), log: (l) => console.log(l) });
    return;
  }
  let path = opt('--config') ?? paths.config;
  if (sandbox) {
    try {
      // Only `start` copies a config in; every command refuses a config outside the sandbox.
      const copyFrom = cmd === 'start' ? opt('--sandbox-config') : undefined;
      path = sandboxConfig(sandbox, { own: paths.config, ...(opt('--config') ? { config: opt('--config')! } : {}), ...(copyFrom ? { copyFrom } : {}) });
    } catch (err) {
      refuse(err instanceof SandboxRefusal ? err.message : `--sandbox-config: ${(err as Error).message}`);
    }
    if (cmd === 'service' && argv[1] && argv[1] !== 'print') refuse(`kiosko service ${argv[1]}: not in a sandbox (it would change the service of the real Kiosko)`);
    if (cmd === 'usb' && argv[1] === 'test' && !sandbox.allow.has('usb')) refuse('kiosko usb test: a sandbox leaves the real panels alone (--sandbox-allow-usb)');
    if (cmd === 'remote' && !sandbox.allow.has('remote')) refuse('kiosko remote: a sandbox talks to no remote screen (--sandbox-allow-remote)');
    // Commands that talk to "the running Kiosko" talk to this sandbox's, never to the one on the config's port (7420).
    if (cmd !== 'start' && !opt('--port')) {
      const running = listSandboxes(sandbox.registry).find((e) => e.dir === sandbox.dir);
      if (running) argv.push('--port', String(running.port));
      else if (cmd === 'editor' || (cmd === 'plugins' && argv[1] === 'dev')) refuse(`kiosko ${cmd}: no sandboxed Kiosko is running in ${sandbox.dir} (start it first, or give --port)`);
    }
  }
  switch (cmd) {
    case 'start': {
      // A sandbox decides where it listens before anything starts: refused here, nothing was touched.
      const sbStart = sandbox
        ? await (async () => {
            try {
              const ttlMs = sandboxTtl(opt('--sandbox-ttl'));
              const where = await sandboxListen(sandbox, { host: opt('--host'), ...(opt('--port') ? { port: opt('--port')! } : {}), force: flag('--sandbox-force-port') });
              return { ...where, ttlMs, exitWithParent: flag('--sandbox-exit-with-parent') || process.env.KIOSKO_SANDBOX_EXIT_WITH_PARENT === '1' };
            } catch (err) {
              return refuse((err as Error).message);
            }
          })()
        : null;
      // The isolator reads the config as it is now: the file's before the runtime starts, the runtime's after.
      let rtNow: Runtime | null = null;
      const fileCfg = loadConfig(path).config;
      const iso = isolator(() => rtNow?.config ?? fileCfg, (scope, message) => (rtNow ? rtNow.log(scope, message) : process.env.KIOSKO_QUIET === '1' ? undefined : console.log(`${scope}: ${message}`)));
      const reg = await registry({ isolator: iso });
      const cfg = await config(reg, path);
      const host = sbStart?.host ?? opt('--host') ?? cfg.server.host;
      const wantedPort = sbStart?.port ?? Number(opt('--port') ?? cfg.server.port);
      // The config's port may be held by another program: then the next free one (running-address.ts), which the
      // terminal and the tray find. A port asked for with --port (or a sandbox's) is that one or none.
      let port = wantedPort;
      let portNote: string | null = null;
      if (!sbStart && !opt('--port')) {
        const picked = await pickPort(host, wantedPort);
        if (!picked) refuse(`kiosko start: ports ${wantedPort}–${wantedPort + PORT_TRIES - 1} are all taken on ${host}: free one, or set another (kiosko start --port N, or server.port in the config)`);
        port = picked.port;
        if (picked.moved) portNote = `port ${wantedPort} is taken by another program: the editor is on ${port} instead (kiosko editor finds it)`;
      }
      // The address it really listens on (--host/--port win over the config), for the first run's card on the panels.
      const shown = host === '0.0.0.0' || host === '::' || !host ? '127.0.0.1' : host;
      const editorAt = `http://${shown.includes(':') ? `[${shown}]` : shown}:${port}`;
      const rt = new Runtime(reg, cfg, { demo: flag('--demo'), welcome: true, editorUrl: editorAt, textWidths: paths.cache('kiosko'), jobsState: join(paths.home, 'jobs.json'), alertsState: join(paths.home, 'alerts.json'), ...THREADS });
      rtNow = rt;
      if (flag('--demo')) console.log('demo mode: every widget shows sample data, nothing is read');
      rt.start();
      const expires = sbStart?.ttlMs ? Date.now() + sbStart.ttlMs : null;
      const srv = startServer({ runtime: rt, host, port, configPath: path, version: VERSION, ...(sandbox ? { sandbox: { ...sandbox, expires } } : {}) });
      const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/`;
      console.log(`Kiosko ${VERSION} — editor at ${url}`);
      console.log(`config: ${path}`);
      if (portNote) {
        console.warn(portNote);
        rt.log('server', portNote);
      }
      if (!sandbox) {
        // Taken between the check and the listen, or not ours to take: say so, rather than an unhandled error.
        srv.server.once('error', (err: NodeJS.ErrnoException) => {
          const why = err.code === 'EADDRINUSE' ? 'another program is using it' : err.code === 'EACCES' ? 'this user may not use it' : err.message;
          console.error(`kiosko start: can't listen on ${host}:${port}: ${why}`);
          rt.stop();
          process.exit(1);
        });
      }
      let endSandbox = () => {};
      if (sandbox && sbStart) {
        const temporary = sandbox.created && !flag('--sandbox-keep');
        for (const n of sbStart.notes) console.warn(n);
        // In the log (which the console shows too, unless KIOSKO_QUIET) and so in the editor's Log.
        const say = (l: string) => {
          if (process.env.KIOSKO_QUIET === '1') console.log(l);
          rt.log('sandbox', l);
        };
        for (const l of sandboxBanner(sandbox, { url, ttlMs: sbStart.ttlMs, exitWithParent: sbStart.exitWithParent, temporary })) say(l);
        srv.server.once('listening', () => registerSandbox(sandbox.registry, { pid: process.pid, port, host, dir: sandbox.dir, started: Date.now(), expires, version: VERSION, temporary }));
        const cancel = sandboxLifetime({
          ttlMs: sbStart.ttlMs,
          exitWithParent: sbStart.exitWithParent,
          onEnd: (why) => {
            say(`SANDBOX — ending: ${why}`);
            stop();
          },
        });
        let ended = false;
        endSandbox = () => {
          if (ended) return;
          ended = true;
          cancel();
          unregisterSandbox(sandbox.registry, process.pid);
          // Its own temp folder goes with it; a folder it was given stays (to look into).
          if (temporary && basename(sandbox.dir).startsWith('kiosko-sandbox-')) rmSync(sandbox.dir, { recursive: true, force: true, maxRetries: 3 });
        };
        process.once('exit', endSandbox);
        srv.server.once('error', (err) => {
          console.error(`SANDBOX — cannot listen on ${host}:${port}: ${err.message}`);
          rt.stop();
          endSandbox();
          process.exit(1);
        });
      }
      const locale = resolveLocale(cfg);
      if (hanScript(locale)) {
        const fonts = cjkFontStatus(locale);
        if (!fonts.ok) console.warn(`fonts: ${fonts.line}`);
      }
      const other = scriptFontStatus(locale);
      if (other && !other.ok) console.warn(`fonts: ${other.line}`);
      // Once it listens: then this start's key is written, and the editor opens signed in (editor-link.ts).
      if (flag('--open')) {
        if (srv.server.listening) openBrowser(editorLink(url, path));
        else srv.server.once('listening', () => openBrowser(editorLink(url, path)));
      }
      function stop() {
        rt.stop();
        srv.close();
        endSandbox();
        process.exit(0);
      }
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return;
    }
    case 'tray': {
      if (sandbox) refuse('kiosko tray: not in a sandbox (the tray follows the real Kiosko)');
      const { trayCommand } = await import('./tray/tray-cli.ts');
      process.exitCode = await trayCommand(argv.slice(1), { configPath: path, explicitConfig: !!opt('--config') });
      return;
    }
    case 'streamdeck': {
      if (sandbox) refuse('kiosko streamdeck: not in a sandbox (it drives real hardware)');
      const { streamDeckCommand } = await import('./streamdeck/streamdeck-cli.ts');
      process.exitCode = await streamDeckCommand({ configPath: path, whisper: opt('--whisper'), voiceModel: opt('--voice-model') });
      return;
    }
    case 'editor': {
      // Only reads the config: no starter is written for a Kiosko that was never started.
      const { config: cfg } = loadConfig(path);
      process.exitCode = await editorCommand({ server: { ...cfg.server, port: runningPort(path) ?? cfg.server.port }, configPath: path, flags: { host: opt('--host'), port: opt('--port'), print: flag('--print'), code: flag('--code'), signOut: flag('--sign-out') }, open: openBrowser, log: (l) => console.log(l) });
      return;
    }
    case 'render': {
      process.env.KIOSKO_QUIET ??= '1';
      const reg = await registry();
      const cfg = loadConfig(path).config;
      const want = opt('--screen');
      const screen = cfg.screens.find((s) => !want || s.id === want || s.name === want) ?? starterConfig(reg).screens[0]!;
      const wantPage = opt('--page');
      const page = screen.pages.find((p) => !wantPage || p.id === wantPage || p.name === wantPage) ?? screen.pages[0]!;
      const rt = new Runtime(reg, cfg, THREADS);
      if (flag('--live')) {
        // Let the data come in for a few seconds before painting.
        rt.apply(cfg);
        const until = Date.now() + Number(opt('--wait') ?? 4000);
        while (Date.now() < until) {
          rt.hub.tick(cfg, Date.now());
          rt.fetches.tick(cfg, Date.now());
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      const out = opt('--out') ?? 'frame.png';
      const problems = writePreview(rt, screen, page, out, { demo: !flag('--live') });
      rt.stop();
      console.log(`${out}  ${screen.width}×${screen.height}  page "${page.name}"`);
      for (const p of problems) console.log(`  ${p}`);
      return;
    }
    case 'import-aimonitor': {
      const from = opt('--from') ?? `${process.env.HOME ?? ''}/.aimonitor/config.json`;
      if (!existsSync(from)) {
        console.error(`not found: ${from}`);
        process.exit(1);
      }
      const reg = await registry();
      const modePath = join(dirname(from), 'modo');
      const modeOverride = existsSync(modePath) ? readFileSync(modePath, 'utf8') : null;
      const { config: imported, notes } = importAimonitor(JSON.parse(readFileSync(from, 'utf8')), reg, modeOverride, { withSecrets: flag('--with-secrets') });
      if (modeOverride) notes.push(`mode from ${modePath}: ${modeOverride.trim()}`);
      for (const n of notes) console.log(`- ${n}`);
      if (flag('--write')) {
        if (existsSync(path)) writeFileSync(`${path}.bak`, readFileSync(path));
        commitConfig(imported, { path, by: { kind: 'cli', command: 'import-aimonitor' } });
        console.log(`written ${path}${existsSync(`${path}.bak`) ? ` (previous one in ${path}.bak)` : ''}`);
      } else {
        console.log(JSON.stringify(imported, null, 2));
        console.log('\n(dry run: add --write to save it)');
      }
      return;
    }
    case 'usb': {
      if (argv[1] === 'test') {
        process.env.KIOSKO_QUIET ??= '1';
        const reg = await registry();
        const [w, h] = (opt('--size') ?? '1920x462').split('x').map(Number) as [number, number];
        const cfg = starterConfig(reg, { width: w || 1920, height: h || 462 });
        const screen = cfg.screens[0]!;
        screen.device = { driver: 'usb', ...(opt('--serial') ? { serial: opt('--serial')! } : {}) };
        screen.rotate = Number(opt('--rotate') ?? 0) as 0 | 90 | 180 | 270;
        const rt = new Runtime(reg, cfg, { demo: true, ...THREADS });
        rt.start();
        const seconds = Number(opt('--seconds') ?? 10);
        let ok = false;
        for (let i = 0; i < seconds; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          const d = rt.status().screens[0]?.device;
          ok ||= !!d?.ok;
          console.log(`${String(i + 1).padStart(2)} s  ${d?.ok ? 'ok ' : 'ERR'}  ${d?.message ?? ''}  frames ${d?.framesSent ?? 0}`);
        }
        rt.stop();
        process.exitCode = ok ? 0 : 1;
        return;
      }
      const usb = await listUsb();
      if (!usb.ok) console.log(`usb not available: ${usb.error}`);
      else if (!usb.panels.length) console.log('no LY panel (0416:5408/5409) plugged in');
      for (const p of usb.panels) console.log(`LY panel ${p.pid.toString(16)} at ${p.location}, serial ${p.serial ?? '(unreadable)'}${p.error ? `  ✗ ${p.error}` : ''}`);
      return;
    }
    case 'doctor': {
      const reg = await registry();
      const { config: cfg, exists, error } = loadConfig(path);
      console.log(`Kiosko ${VERSION} on ${process.platform}/${process.arch}, Node ${process.version}`);
      console.log(`config  ${path} ${exists ? (error ? `INVALID: ${error}` : 'ok') : '(not created yet)'}`);
      console.log(`plugins ${reg.list().map((p) => p.def.id).join(', ')}`);
      const fonts = cjkFontStatus(resolveLocale(cfg));
      console.log(`fonts   ${fonts.ok ? '' : '✗ '}${fonts.line}`);
      const other = scriptFontStatus(resolveLocale(cfg));
      if (other) console.log(`fonts   ${other.ok ? '' : '✗ '}${other.line}`);
      for (const p of reg.problems) console.log(`  ✗ ${p.origin}: ${p.message}`);
      const usb = await listUsb();
      if (!usb.ok) console.log(`usb     not available: ${usb.error}`);
      else if (!usb.panels.length) console.log('usb     no LY panel (0416:5408/5409) plugged in');
      for (const p of usb.panels) console.log(`usb     LY panel ${p.pid.toString(16)} at ${p.location}, serial ${p.serial ?? '(unreadable)'}${p.error ? `  ✗ ${p.error}` : ''}`);
      // A sandbox asks nothing on the network unless allowed (docs/sandbox.md), the doctor included.
      const askRemote = !sandbox || sandbox.allow.has('remote');
      const remote = askRemote ? await discoverRemote(2000) : [];
      if (!askRemote) console.log('remote  not asked: a sandbox sends no mDNS question (--sandbox-allow-remote)');
      else if (!remote.length) console.log('remote  no Kiosko remote screen answered on this network (mDNS)');
      for (const r of remote) {
        const used = cfg.screens.find((s) => s.device.driver === 'remote' && s.device.uid === r.uid);
        console.log(`remote  ${r.id} (${r.model} ${r.width}×${r.height}, fw ${r.fw}, uid ${r.uid}) at ${r.address}, ${r.paired ? 'paired' : 'not paired'}${used ? `, screen "${used.name}"` : ''}`);
      }
      for (const s of cfg.screens) if (s.device.driver === 'remote' && !s.device.key) console.log(`remote  ✗ screen "${s.name}" is not paired: Screens → Detect panels → Pair`);
      for (const s of cfg.screens) {
        const missing = s.pages.flatMap((p) => p.tiles.flatMap((t) => t.widgets.filter((w) => !reg.widget(w.type)).map((w) => w.type)));
        console.log(`screen  ${s.name} ${s.width}×${s.height} ${s.device.driver}${missing.length ? `  ✗ unknown widgets: ${[...new Set(missing)].join(', ')}` : ''}`);
        // A Frame file screen's presence: whether its sender's panel is plugged in now (paused while it isn't).
        if (s.device.driver === 'file' && s.device.presence) {
          const p = await presenceNow(s.device.presence, s.device.dir);
          console.log(`        presence ${p.state === 'absent' ? '✗ absent: paused' : p.state}: ${p.why}`);
        }
      }
      return;
    }
    case 'remote': {
      process.env.KIOSKO_QUIET ??= '1';
      process.exitCode = await remoteCommand(argv.slice(1), { configPath: path, port: Number(opt('--port')) || runningPort(path) || loadConfig(path).config.server.port, registry });
      return;
    }
    case 'launch': {
      // Run by kioskow.exe (a windowed node.exe) on Windows: it has no console, so it starts the
      // console node.exe hidden and leaves. Anywhere else it is a plain background start.
      if (sandbox) refuse('kiosko launch: not in a sandbox (use kiosko start --sandbox)');
      // Where this config's Kiosko is: the port it wrote (running-address.ts), else the config's. Only a Kiosko that
      // serves this config counts as up: another program answering on the port must not stop this one starting.
      const urlNow = () => `http://127.0.0.1:${Number(opt('--port')) || runningPort(path) || loadConfig(path).config.server.port}/`;
      const up = () => servesConfig(urlNow(), path);
      if (!(await up())) {
        const beside = join(dirname(process.execPath), 'node.exe');
        const node = opt('--node') ?? (basename(process.execPath).toLowerCase() === LAUNCHER_EXE && existsSync(beside) ? beside : process.execPath);
        const args = (['--port', '--host', '--config'] as const).flatMap((f) => (opt(f) ? [f, opt(f)!] : []));
        startHidden({ node, execArgv: process.execArgv, cli: process.argv[1]!, args, log: join(kioskoHome(), 'kiosko.log') });
        if (flag('--open')) for (let i = 0; i < 40 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500));
      }
      if (flag('--open')) openBrowser(editorLink(urlNow(), path));
      return;
    }
    case 'service': {
      // In a sandbox only `print` gets here, and it prints the real Kiosko's service: never the sandbox's port, config or folders.
      if (sandbox) console.error('# sandbox: this is the real Kiosko\'s service, without the sandbox\'s --port, --config or folders; kiosko service install refuses here');
      const so = serviceOptions({ sandbox: !!sandbox, flags: { '--port': opt('--port'), '--host': opt('--host'), '--config': opt('--config') }, env: process.env, systemLocale: systemLocale() });
      runService(argv[1] ?? 'print', servicePlan(so));
      return;
    }
    case 'gallery': {
      process.env.KIOSKO_QUIET ??= '1';
      const reg = await registry();
      const out = opt('--out') ?? 'gallery';
      const sample = opt('--pages');
      const n = buildGallery(reg, { out, locale: opt('--locale') ?? 'en', languages: flag('--all-languages'), theme: opt('--theme') ?? 'midnight', ...(sample ? { pages: JSON.parse(readFileSync(sample, 'utf8')) as Config } : {}) });
      console.log(`${n} widgets → ${out}/index.html`);
      return;
    }
    case 'plugins': {
      process.env.KIOSKO_QUIET ??= '1';
      await pluginsCommand(argv.slice(1), registry);
      return;
    }
    case 'config': {
      process.env.KIOSKO_QUIET ??= '1';
      process.exitCode = await configCommand(argv.slice(1), { registry, configPath: path });
      return;
    }
    case 'self-check': {
      // The editor's "Update Kiosko" runs this from the new install before restarting into it:
      // the plugins load (nothing starts, no panel is touched), and it says which did.
      process.env.KIOSKO_QUIET ??= '1';
      const reg = await registry();
      const report = { kiosko: 'self-check', version: VERSION, node: process.version, plugins: reg.list().map((p) => ({ id: p.def.id, version: p.def.version })), problems: reg.problems, refused: reg.refused };
      if (flag('--json')) console.log(JSON.stringify(report));
      else {
        console.log(`Kiosko ${VERSION}, Node ${process.version}: ${report.plugins.length} plugins load (${report.plugins.map((p) => p.id).join(', ')})`);
        for (const pr of report.problems) console.log(`  ✗ ${pr.origin}: ${pr.message}`);
      }
      // A plugin's timers must not keep the dry run alive.
      process.exit(0);
    }
    case 'help':
    case '--help':
    case '-h':
      console.log(USAGE);
      return;
    case 'version':
    case '--version':
    case '-v':
      console.log(VERSION);
      return;
    default:
      console.log(USAGE);
  }
}

await main();
