/**
 * The tray on Windows and macOS: Kioskito drawn by a small program of its own
 * that this drives over its standard input and output, the same protocol on
 * both (see the helpers' sources):
 *
 *   Windows  kiosko-tray.exe (native/windows-tray/KioskoTray.cs, .NET Framework 4,
 *            which every Windows has): in the notification area; a click opens
 *            the editor, the right button shows the menu.
 *   macOS    kiosko-tray.app (native/macos-tray/KioskoTray.swift, AppKit): in
 *            the menu bar; a click shows the menu, as menu bar items do.
 *
 * An alert comes as a notification that opens the editor. Neither PowerShell
 * nor a script host on Windows: Microsoft Defender reads those as droppers
 * (win-launcher.ts tells that story).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { ActiveAlert } from '@kiosko/core';
import { trayEntries, type MenuEntry, type TrayView } from './tray-core.ts';
import { trayPng, type TrayFace } from './tray-icon.ts';

/** The helper, per system: where it is beside the bundle and in the sources, and the program to run in it. */
const HELPERS: Partial<Record<NodeJS.Platform, { file: string; source: string; program: string }>> = {
  win32: { file: 'kiosko-tray.exe', source: 'windows-tray', program: '' },
  darwin: { file: 'kiosko-tray.app', source: 'macos-tray', program: 'Contents/MacOS/kiosko-tray' },
};

/** The helper's name on this system. */
export const trayHelperName = (os: NodeJS.Platform = process.platform): string => HELPERS[os]?.file ?? 'kiosko-tray';

/**
 * The helper's program: `KIOSKO_TRAY_HELPER`, next to the bundle (`tray/` beside
 * cli.js, in the npm package and the installer), or where
 * scripts/build-tray-helper.mjs leaves it when Kiosko runs from its sources.
 */
export function locateHelper(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync, os: NodeJS.Platform = process.platform): string | null {
  const h = HELPERS[os];
  if (!h) return null;
  const inside = (dir: string) => (h.program ? `${dir}/${h.program}` : dir);
  const candidates = [env.KIOSKO_TRAY_HELPER, inside(fileURLToPath(new URL(`./tray/${h.file}`, import.meta.url))), inside(fileURLToPath(new URL(`../../native/${h.source}/bin/${h.file}`, import.meta.url)))];
  return candidates.find((p): p is string => !!p && exists(p)) ?? null;
}

/** The sizes the face is sent at: Windows' notification area at 100 % to 250 % scale, the menu bar's 18 pt at 1× and 2×. */
const SIZES = [16, 18, 20, 24, 32, 36, 40, 48, 64];

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const unb64 = (s: string | undefined) => Buffer.from(s ?? '', 'base64').toString('utf8');

/** A protocol line: the command and its fields, text fields in base64. */
export function line(cmd: string, ...fields: string[]): string {
  return [cmd, ...fields].join('\t') + '\n';
}

/** The `menu` line for these entries: entry i has id i. */
export function menuLine(entries: readonly MenuEntry[]): string {
  return line('menu', ...entries.map((e, i) => b64(e.separator ? '-' : [String(i), e.enabled === false ? 'd' : '', e.label ?? ''].join('\u001f'))));
}

export interface HelperTrayOptions {
  /** Open a page (the editor) in the browser. */
  open: (url: string) => void;
  texts: { open: string; none: string; off: string; offHow: string };
  /** The menu's last entry: «Remove from the taskbar», «… menu bar». */
  quitLabel: string;
  /** That entry, or the helper ended: the tray ends. */
  quit: () => void;
  log?: (line: string) => void;
  /** The helper's command line (tests give a stand-in). Default: this system's helper. */
  command?: [string, ...string[]];
}

/** Puts Kioskito in the notification area or the menu bar. Resolves once the helper is ready. */
export async function helperTray(o: HelperTrayOptions) {
  const TRAY_HELPER = trayHelperName();
  const command = o.command ?? [locateHelper() ?? ''];
  if (!command[0]) throw new Error(`${TRAY_HELPER} not found next to Kiosko (build it with: node scripts/build-tray-helper.mjs)`);
  const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  let url: string | null = null;
  let entries: MenuEntry[] = [];
  let closing = false;
  const balloons = new Map<string, string | null>();
  let nextBalloon = 1;

  const send = (text: string) => {
    if (!child.stdin.writable) return;
    child.stdin.write(text);
  };
  const balloon = (title: string, text: string, level: string, at: string | null) => {
    const id = String(nextBalloon++);
    balloons.set(id, at);
    // Only the last one can still be clicked: forget the older.
    for (const k of balloons.keys()) if (k !== id) balloons.delete(k);
    send(line('balloon', b64(id), b64(title), b64(text), level));
  };
  const off = () => balloon(o.texts.off, o.texts.offHow, 'info', null);

  const ready = new Promise<void>((ok, fail) => {
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (l) => {
      const [what, ...f] = l.split('\t');
      if (what === 'ready') ok();
      else if (what === 'click') {
        if (url) o.open(url);
        else off();
      } else if (what === 'menu') entries[Number(unb64(f[0]))]?.run?.();
      else if (what === 'balloon') {
        const id = unb64(f[0]);
        if (!balloons.has(id)) return;
        const at = balloons.get(id);
        if (at) o.open(at);
      } else if (what === 'error') o.log?.(`tray: ${unb64(f[0])}`);
    });
    child.once('error', fail);
    child.once('exit', (code) => {
      fail(new Error(`${TRAY_HELPER} ended (${code})`));
      if (!closing) {
        o.log?.(`tray: ${TRAY_HELPER} ended (${code})`);
        o.quit();
      }
    });
  });
  await ready;

  const pictures = new Map<string, string>();
  const picture = async (face: TrayFace) => {
    const key = JSON.stringify(face);
    let p = pictures.get(key);
    if (!p) {
      p = (await Promise.all(SIZES.map(async (s) => (await trayPng(face, s)).toString('base64')))).join('\t');
      pictures.set(key, p);
    }
    return p;
  };
  const texts = { ...o.texts, quit: o.quitLabel };

  return {
    /** Show a view: face, tooltip, menu, and where a click goes. */
    async show(v: TrayView) {
      url = v.url;
      entries = trayEntries(v, texts, o);
      send(`icon\t${await picture(v.face)}\n`);
      send(line('tip', b64(`${v.title}\n${v.text}`)));
      send(menuLine(entries));
    },
    /** Tell an alert: a notification that opens the editor when clicked. */
    async notify(alert: ActiveAlert, at: string) {
      balloon(alert.title, [alert.text, alert.detail, alert.source].filter(Boolean).join('\n'), alert.level, at);
    },
    /** A line as it is, to the helper (tests). */
    raw(text: string) {
      send(text);
    },
    close() {
      closing = true;
      send(line('quit'));
      child.stdin.end();
    },
  };
}
