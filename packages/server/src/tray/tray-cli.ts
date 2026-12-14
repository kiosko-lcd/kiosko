/**
 * `kiosko tray`: Kioskito in the desktop's tray, for the Kiosko of this
 * config. A click opens the editor wherever Kiosko listens (running-address.ts),
 * an alert comes as a notification, and the face says how things are.
 *
 *   kiosko tray              run it (it lives with your desktop session)
 *   kiosko tray install      start it with every desktop session
 *   kiosko tray uninstall    stop starting it
 *
 * Linux only for now; on Windows and macOS it says so.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { systemLocale, type ActiveAlert } from '@kiosko/core';
import { followKiosko, trayTexts } from './tray-core.ts';

const say = (line: string) => console.log(`[${new Date().toLocaleTimeString()}] ${line}`);

function openUrl(url: string): void {
  try {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  } catch {
    say(`tray: open ${url} in your browser`);
  }
}

async function act(url: string, alert: ActiveAlert, action: 'snooze' | 'ack'): Promise<void> {
  try {
    const r = await fetch(new URL(`api/alerts/${encodeURIComponent(alert.id)}/${action}`, url), { method: 'POST', headers: { 'x-kiosko': '1', 'content-type': 'application/json' }, body: '{}' });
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

/** Exit code. */
export async function trayCommand(argv: string[], o: { configPath: string; explicitConfig: boolean }): Promise<number> {
  // The subcommand is the first word that is not an option (--config file, --port N…) or its value.
  const words = argv.filter((a, i) => !a.startsWith('-') && !(i > 0 && argv[i - 1]!.startsWith('--') && !argv[i - 1]!.includes('=')));
  const sub = words[0] ?? 'run';
  if (process.platform !== 'linux') {
    console.error('kiosko tray: Linux only for now (Windows and macOS are coming). Open the editor with: kiosko editor');
    return 2;
  }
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
  if (!process.env.DBUS_SESSION_BUS_ADDRESS && !process.env.XDG_RUNTIME_DIR) {
    console.error('kiosko tray: no desktop session here (no D-Bus session bus)');
    return 1;
  }
  const locale = systemLocale();
  const texts = trayTexts(locale);
  const { linuxTray } = await import('./tray-linux.ts');
  let quit = () => {};
  const ended = new Promise<void>((done) => {
    quit = done;
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(sig, () => done());
  });
  const tray = await linuxTray({ open: openUrl, act: (u, a, w) => void act(u, a, w), texts, quit: () => quit(), cacheDir: join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'kiosko-tray'), log: say });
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
