/**
 * `kiosko tray`: Kioskito in the desktop's tray, for the Kiosko of this
 * config. A click opens the editor wherever Kiosko listens (running-address.ts),
 * an alert comes as a notification, and the face says how things are.
 *
 *   kiosko tray              run it (it lives with your desktop session)
 *   kiosko tray install      start it with every desktop session
 *   kiosko tray uninstall    stop starting it
 *
 * Linux (tray-linux.ts), Windows and macOS (tray-helper.ts).
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kioskoHome, systemLocale, type ActiveAlert } from '@kiosko/core';
import { utf16File, windowsLogonTask } from '../service.ts';
import { ensureLauncher } from '../win-launcher.ts';
import { followKiosko, trayTexts, type TrayView } from './tray-core.ts';
import { editorLink } from '../editor-link.ts';
import { signedFetch } from '../signed-fetch.ts';

const say = (line: string) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);

function openUrl(url: string): void {
  try {
    const [bin, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    spawn(bin, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
  } catch {
    say(`tray: open ${url} in your browser`);
  }
}

async function act(configPath: string, url: string, alert: ActiveAlert, action: 'snooze' | 'ack'): Promise<void> {
  try {
    const r = await signedFetch(configPath, new URL(url).origin, `/api/alerts/${encodeURIComponent(alert.id)}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!r.ok) say(`tray: ${action} ${alert.id}: HTTP ${r.status}`);
  } catch (err) {
    say(`tray: ${action} ${alert.id}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The XDG autostart entry that starts the tray with the desktop session. */
export function autostartEntry(o: { node?: string; cli?: string; configPath?: string } = {}): string {
  const node = o.node ?? process.execPath;
  const cli = o.cli ?? resolve(process.argv[1] ?? fileURLToPath(import.meta.url));
  const q = (s: string) => `"${s.replace(/(["`$\\])/g, '\\$1')}"`;
  const args = [node, ...(cli.endsWith('.ts') ? ['--conditions=source'] : []), cli, 'tray', ...(o.configPath ? ['--config', o.configPath] : [])];
  return ['[Desktop Entry]', 'Type=Application', 'Name=Kiosko', 'Comment=Kioskito in the tray: opens the editor, tells the alerts', `Exec=${args.map(q).join(' ')}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', 'NoDisplay=true', ''].join('\n');
}

export const autostartPath = (configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')): string => join(configHome, 'autostart', 'kiosko-tray.desktop');

/** The scheduled task's name on Windows. */
export const TRAY_TASK = 'Kiosko Tray';

/** Windows: the logon task that starts the tray (through kioskow.exe: no console window). */
export function trayTask(o: { node?: string; cli?: string; configPath?: string; home?: string; userHome?: string; user?: string; localAppData?: string; exists?: (p: string) => boolean } = {}) {
  const node = o.node ?? process.execPath;
  const cli = o.cli ?? resolve(process.argv[1] ?? fileURLToPath(import.meta.url));
  const args = [...(cli.endsWith('.ts') ? ['--conditions=source'] : []), cli, 'tray', ...(o.configPath ? ['--config', o.configPath] : [])];
  return windowsLogonTask({ ...o, node, userHome: o.userHome ?? homedir(), name: TRAY_TASK, description: 'Kiosko: Kioskito in the notification area', file: win32.join(o.home ?? kioskoHome(), 'kiosko-tray-task.xml'), args });
}

function windowsInstall(o: { configPath: string; explicitConfig: boolean }, sub: 'install' | 'uninstall'): number {
  const task = trayTask(o.explicitConfig ? { configPath: o.configPath } : {});
  if (sub === 'install') {
    mkdirSync(win32.dirname(task.file), { recursive: true });
    writeFileSync(task.file, utf16File(task.content));
    if (task.launcher === task.made) ensureLauncher(process.execPath, task.made);
    execFileSync('schtasks', ['/Create', '/F', '/TN', TRAY_TASK, '/XML', task.file], { stdio: 'inherit' });
    execFileSync('schtasks', ['/Run', '/TN', TRAY_TASK], { stdio: 'inherit' });
    console.log('Kioskito is in the notification area, and will be at every sign-in.');
    return 0;
  }
  // The task runs the tray itself (kioskow.exe is node): ending it ends the tray, and with it the helper.
  for (const c of [['/End', '/TN', TRAY_TASK], ['/Delete', '/F', '/TN', TRAY_TASK]]) {
    try {
      execFileSync('schtasks', c, { stdio: 'ignore' });
    } catch {
      /* not there */
    }
  }
  rmSync(task.file, { force: true });
  console.log('The tray no longer starts with your session.');
  return 0;
}

/** macOS's LaunchAgent label for the tray (also its file name). */
export const TRAY_AGENT = 'dev.kiosko.tray';

const xml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * macOS: the LaunchAgent that starts the tray at login, in the user's graphical
 * session. Started again only if it crashes: «Remove from the menu bar» ends it
 * for the session.
 */
export function trayAgent(o: { node?: string; cli?: string; configPath?: string; userHome?: string } = {}): { file: string; content: string } {
  const node = o.node ?? process.execPath;
  const cli = o.cli ?? resolve(process.argv[1] ?? fileURLToPath(import.meta.url));
  const args = [node, ...(cli.endsWith('.ts') ? ['--conditions=source'] : []), cli, 'tray', ...(o.configPath ? ['--config', o.configPath] : [])];
  const home = o.userHome ?? homedir();
  const log = posix.join(home, 'Library', 'Logs', 'kiosko-tray.log');
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${TRAY_AGENT}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
  return { file: posix.join(home, 'Library', 'LaunchAgents', `${TRAY_AGENT}.plist`), content };
}

function macInstall(o: { configPath: string; explicitConfig: boolean }, sub: 'install' | 'uninstall'): number {
  const agent = trayAgent(o.explicitConfig ? { configPath: o.configPath } : {});
  const target = `gui/${process.getuid?.() ?? 0}`;
  const quiet = (args: string[]) => {
    try {
      execFileSync('launchctl', args, { stdio: 'ignore' });
    } catch {
      /* not loaded */
    }
  };
  quiet(['bootout', `${target}/${TRAY_AGENT}`]);
  if (sub === 'install') {
    mkdirSync(join(agent.file, '..'), { recursive: true });
    writeFileSync(agent.file, agent.content);
    quiet(['enable', `${target}/${TRAY_AGENT}`]);
    execFileSync('launchctl', ['bootstrap', target, agent.file], { stdio: 'inherit' });
    console.log(`Kioskito is in the menu bar, and will be at every login (${agent.file}).`);
    return 0;
  }
  rmSync(agent.file, { force: true });
  console.log('The tray no longer starts with your session.');
  return 0;
}

/** Exit code. */
export async function trayCommand(argv: string[], o: { configPath: string; explicitConfig: boolean }): Promise<number> {
  // The subcommand is the first word that is not an option (--config file, --port N…) or its value.
  const words = argv.filter((a, i) => !a.startsWith('-') && !(i > 0 && argv[i - 1]!.startsWith('--') && !argv[i - 1]!.includes('=')));
  const sub = words[0] ?? 'run';
  if (!['linux', 'win32', 'darwin'].includes(process.platform)) {
    console.error('kiosko tray: Linux, Windows and macOS only. Open the editor with: kiosko editor');
    return 2;
  }
  if (process.platform === 'win32' && (sub === 'install' || sub === 'uninstall')) return windowsInstall(o, sub);
  if (process.platform === 'darwin' && (sub === 'install' || sub === 'uninstall')) return macInstall(o, sub);
  if (sub === 'install') {
    const file = autostartPath();
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, autostartEntry(o.explicitConfig ? { configPath: o.configPath } : {}));
    console.log(`Kioskito will be in the tray with every desktop session (${file}).`);
    console.log('Start it now with: kiosko tray &');
    return 0;
  }
  if (sub === 'uninstall') {
    const file = autostartPath();
    const had = existsSync(file);
    rmSync(file, { force: true });
    console.log(had ? `Removed ${file}: the tray no longer starts with your session.` : 'The tray was not set to start with your session.');
    return 0;
  }
  if (sub !== 'run') {
    console.error(`kiosko tray: unknown "${sub}" (run, install, uninstall)`);
    return 2;
  }
  if (process.platform === 'linux' && !process.env.DBUS_SESSION_BUS_ADDRESS && !process.env.XDG_RUNTIME_DIR) {
    console.error('kiosko tray: no desktop session here (no D-Bus session bus)');
    return 1;
  }
  const locale = systemLocale();
  const texts = trayTexts(locale);
  let quit = () => {};
  const ended = new Promise<void>((done) => {
    quit = done;
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(sig, () => done());
  });
  // The editor opens signed in: a ticket for this Kiosko goes with the address (editor-link.ts).
  const open = (url: string) => openUrl(editorLink(url, o.configPath));
  let tray: { show: (v: TrayView) => Promise<void>; notify: (a: ActiveAlert, url: string) => Promise<void>; close: () => void };
  if (process.platform === 'win32' || process.platform === 'darwin') {
    const { helperTray } = await import('./tray-helper.ts');
    try {
      tray = await helperTray({ open, texts, quitLabel: process.platform === 'darwin' ? texts.quitMenuBar : texts.quitTaskbar, quit: () => quit(), log: say });
    } catch (err) {
      console.error(`kiosko tray: ${err instanceof Error ? err.message : String(err)}`);
      return 1;
    }
  } else {
    const { linuxTray } = await import('./tray-linux.ts');
    tray = await linuxTray({ open, act: (u, a, w) => void act(o.configPath, u, a, w), texts, quit: () => quit(), cacheDir: join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'kiosko-tray'), log: say });
  }
  const follow = followKiosko({
    configPath: o.configPath,
    locale,
    log: say,
    onView: (v) => void tray.show(v),
    onAlert: (a, url) => void tray.notify(a, url),
  });
  await ended;
  follow.stop();
  tray.close();
  return 0;
}
