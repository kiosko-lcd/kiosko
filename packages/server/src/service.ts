/**
 * `kiosko service install|uninstall|print`: start Kiosko with the session,
 * the native way on each OS.
 *
 *   Linux    systemd user unit  ~/.config/systemd/user/kiosko.service
 *   macOS    LaunchAgent        ~/Library/LaunchAgents/dev.kiosko.plist
 *   Windows  Scheduled task "Kiosko" at logon (schtasks) running a hidden
 *            launcher, %APPDATA%\Kiosko\kiosko-start.vbs; log in kiosko.log
 *
 * The command line is built from the running Node and CLI paths, so it keeps
 * working with nvm, Homebrew or a portable Node.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform, userInfo } from 'node:os';
import { dirname, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inSandbox, kioskoHome } from '@kiosko/core';

export interface ServicePlan {
  kind: 'systemd' | 'launchd' | 'schtasks';
  file?: string;
  content: string;
  /** Write `file` as UTF-16 with a BOM (what Windows Script Host reads without guessing the code page). */
  utf16?: boolean;
  /** Run before `enable`, failures ignored: clears what an earlier install left loaded. */
  before?: string[][];
  enable: string[][];
  disable: string[][];
}

/** The LaunchAgent's label on macOS (also its file name). */
export const LAUNCHD_LABEL = 'dev.kiosko';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function servicePlan(
  o: {
    node?: string;
    cli?: string;
    args?: string[];
    env?: Record<string, string>;
    os?: NodeJS.Platform;
    /** Kiosko's folder (Windows: where the launcher and kiosko.log go). */
    home?: string;
    /** The user's home folder (default `os.homedir()`). */
    userHome?: string;
    /** systemd's user config folder (default `$XDG_CONFIG_HOME`, else `<userHome>/.config`). */
    configHome?: string;
    /** The user id for launchctl's `gui/<uid>` domain (default this process's). */
    uid?: number;
  } = {},
): ServicePlan {
  const userHome = o.userHome ?? homedir();
  const node = o.node ?? process.execPath;
  const cli = o.cli ?? resolve(process.argv[1] ?? fileURLToPath(import.meta.url));
  // Running from source needs the `source` condition; the bundle doesn't care.
  const nodeArgs = cli.endsWith('.ts') ? ['--conditions=source'] : [];
  const args = [...nodeArgs, cli, 'start', ...(o.args ?? [])];
  const os = o.os ?? platform();
  // Services don't read your shell profile: give them a PATH where plugins
  // find the CLIs they call (glab, ccusage, docker, trcc…) and node itself.
  const sep = os === 'win32' ? ';' : ':';
  // Paths in the plan follow the target system, not the one running this (tests plan every OS anywhere).
  const { dirname, join } = os === 'win32' ? win32 : posix;
  const path = [dirname(node), join(userHome, '.local', 'bin'), ...(os === 'darwin' ? ['/opt/homebrew/bin'] : []), '/usr/local/bin', '/usr/bin', '/bin'].join(sep);
  const env = { ...(os === 'win32' ? {} : { PATH: path }), ...(o.env ?? {}) };
  if (os === 'darwin') {
    const file = join(userHome, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
    const log = join(userHome, 'Library', 'Logs', 'kiosko.log');
    const content = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${[node, ...args].map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
    // `launchctl load -w` / `unload -w` are deprecated: bootstrap into (and boot out of) the session's
    // gui/<uid> domain. `enable` clears a "disabled" left by an old `unload -w`; bootstrap refuses a
    // label that is already loaded, so an earlier install is booted out first.
    const target = `gui/${o.uid ?? process.getuid?.() ?? 0}`;
    return {
      kind: 'launchd',
      file,
      content,
      before: [['launchctl', 'bootout', `${target}/${LAUNCHD_LABEL}`]],
      enable: [['launchctl', 'enable', `${target}/${LAUNCHD_LABEL}`], ['launchctl', 'bootstrap', target, file]],
      disable: [['launchctl', 'bootout', `${target}/${LAUNCHD_LABEL}`]],
    };
  }
  if (os === 'win32') {
    // A task that runs `node.exe` shows a console window for as long as Kiosko
    // lives. A tiny VBScript starts it hidden instead (window style 0) and
    // appends its output to a log, which also stands in for the journal.
    const home = o.home ?? kioskoHome();
    const file = win32.join(home, 'kiosko-start.vbs');
    const log = win32.join(home, 'kiosko.log');
    const q = (a: string) => `"${a}"`;
    const inner = `${[node, ...args].map(q).join(' ')} >> ${q(log)} 2>&1`;
    const vbs = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const content = `' Starts Kiosko without a console window. Written by \`kiosko service install\`.\r\nCreateObject("WScript.Shell").Run ${vbs(`cmd.exe /d /s /c "${inner}"`)}, 0, False\r\n`;
    const tr = `wscript.exe //B //Nologo "${file}"`;
    return {
      kind: 'schtasks',
      file,
      content,
      utf16: true,
      enable: [['schtasks', '/Create', '/F', '/SC', 'ONLOGON', '/RL', 'LIMITED', '/TN', 'Kiosko', '/TR', tr], ['schtasks', '/Run', '/TN', 'Kiosko']],
      // `schtasks /End` stops the launcher but leaves node.exe (and the cmd.exe
      // that holds the log open) running: end them by their command line.
      disable: [['schtasks', '/End', '/TN', 'Kiosko'], stopProcesses(cli), ['schtasks', '/Delete', '/F', '/TN', 'Kiosko']],
    };
  }
  const file = join(o.configHome ?? process.env.XDG_CONFIG_HOME ?? join(userHome, '.config'), 'systemd', 'user', 'kiosko.service');
  const q = (a: string) => (/[\s"\\]/.test(a) ? `"${a.replace(/(["\\])/g, '\\$1')}"` : a);
  const content = `[Unit]
Description=Kiosko: widgets for USB LCD panels
After=network-online.target

[Service]
Type=simple
ExecStart=${[node, ...args].map(q).join(' ')}
${Object.entries(env).map(([k, v]) => `Environment=${k}=${q(v)}`).join('\n')}
# Logs go to the journal: journalctl --user -u kiosko
Restart=always
RestartSec=5
# Painting is cheap but bursty; keep it from competing with your work.
Nice=10

[Install]
WantedBy=default.target
`;
  return { kind: 'systemd', file, content, enable: [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', 'kiosko.service']], disable: [['systemctl', '--user', 'disable', '--now', 'kiosko.service']] };
}

/**
 * What `kiosko service` puts in the plan from this command line and environment.
 * A service is always the real Kiosko's: in a sandbox (where `print` is the one
 * action allowed) none of the sandbox's options or folders get in, not its
 * `--port`, `--config`, `KIOSKO_HOME` nor its `HOME`; the user's real home
 * comes from the account (`os.userInfo()`), which a sandbox doesn't change.
 */
export function serviceOptions(o: {
  sandbox: boolean;
  /** `--port`, `--host`, `--config` as given (or added for the sandbox). */
  flags: Partial<Record<'--port' | '--host' | '--config', string | undefined>>;
  env: NodeJS.ProcessEnv;
  /** The system's locale (`en-GB`), for when the shell has no LANG. */
  systemLocale: string;
  os?: NodeJS.Platform;
  realHome?: string;
}): { args: string[]; env: Record<string, string>; userHome?: string; configHome?: string; home?: string } {
  const env: Record<string, string> = {};
  // A service starts without the session's language (launchd sets no LANG): Kiosko would speak
  // English. Pass on the one this shell has, or the system's.
  const lang = o.env.LC_ALL || o.env.LANG || `${o.systemLocale.replace(/-/g, '_')}.UTF-8`;
  if (o.sandbox) {
    const realHome = o.realHome ?? userInfo().homedir;
    const os = o.os ?? platform();
    if (lang && !/^(C|POSIX)(\.|$)/.test(lang)) env.LANG = lang;
    return { args: [], env, userHome: realHome, configHome: (os === 'win32' ? win32 : posix).join(realHome, '.config'), ...(os === 'win32' ? { home: win32.join(realHome, 'AppData', 'Roaming', 'Kiosko') } : {}) };
  }
  const args = (['--port', '--host', '--config'] as const).flatMap((f) => (o.flags[f] ? [f, o.flags[f]!] : []));
  if (o.env.KIOSKO_HOME) env.KIOSKO_HOME = o.env.KIOSKO_HOME;
  if (lang && !/^(C|POSIX)(\.|$)/.test(lang)) env.LANG = lang;
  return { args, env };
}

/**
 * How to restart Kiosko so it loads new plugins, for the message after `kiosko plugins add|link|remove`:
 * the sandbox's own way in a sandbox, else the service's way on each OS.
 */
export function restartHint(o: { os?: NodeJS.Platform; uid?: number; sandbox?: { dir: string; pid?: number } | null } = {}): string {
  const q = (a: string) => (/[\s"'$`\\]/.test(a) ? `"${a.replace(/(["$`\\])/g, '\\$1')}"` : a);
  if (o.sandbox) {
    const start = `kiosko start --sandbox ${q(o.sandbox.dir)}`;
    return `restart the sandbox to load them: ${o.sandbox.pid ? `kiosko sandbox stop ${o.sandbox.pid} && ${start}` : start}`;
  }
  const os = o.os ?? platform();
  const cmd =
    os === 'darwin'
      ? `launchctl kickstart -k gui/${o.uid ?? process.getuid?.() ?? 0}/${LAUNCHD_LABEL}`
      : os === 'win32'
        ? // Ending the scheduled task leaves node.exe running; uninstall stops it, install starts it again.
          'kiosko service uninstall && kiosko service install'
        : 'systemctl --user restart kiosko';
  return `restart Kiosko to load them (as a service: ${cmd})`;
}

/**
 * PowerShell that ends the node.exe / cmd.exe processes running this CLI
 * (Windows), except this very process: `kiosko service uninstall` runs the
 * same cli.js and must live to delete the task afterwards.
 */
function stopProcesses(cli: string): string[] {
  const like = cli.replace(/'/g, "''").replace(/[[\]`*?]/g, '`$&');
  const script = `Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe') -and $_.CommandLine -like '*${like}*' -and $_.ProcessId -ne $PID -and $_.ProcessId -ne ${process.pid} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  return ['powershell', '-NoProfile', '-NonInteractive', '-Command', script];
}

export function runService(action: string, plan: ServicePlan): void {
  if (action === 'print') {
    if (plan.file) console.log(`# ${plan.file}`);
    console.log(plan.content);
    for (const c of plan.before ?? []) console.log(`$ ${c.join(' ')}    # may fail: nothing loaded yet`);
    for (const c of plan.enable) console.log(`$ ${c.join(' ')}`);
    return;
  }
  // A sandbox (kiosko start --sandbox) never registers, replaces or removes the real service.
  if (inSandbox()) throw new Error(`kiosko service ${action}: not in a sandbox (it would change the service of the real Kiosko)`);
  if (action === 'install') {
    if (plan.file) {
      mkdirSync(dirname(plan.file), { recursive: true });
      writeFileSync(plan.file, plan.utf16 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(plan.content, 'utf16le')]) : plan.content);
      console.log(`written ${plan.file}`);
    }
    for (const c of plan.before ?? []) {
      try {
        execFileSync(c[0]!, c.slice(1), { stdio: 'ignore' });
      } catch {
        /* nothing loaded yet */
      }
    }
    for (const c of plan.enable) execFileSync(c[0]!, c.slice(1), { stdio: 'inherit' });
    console.log('Kiosko will start with your session. Editor: http://127.0.0.1:7420/');
    return;
  }
  if (action === 'uninstall') {
    for (const c of plan.disable) {
      try {
        execFileSync(c[0]!, c.slice(1), { stdio: 'inherit' });
      } catch {
        /* already gone */
      }
    }
    if (plan.file && existsSync(plan.file)) rmSync(plan.file);
    console.log('removed');
    return;
  }
  console.log('usage: kiosko service install|uninstall|print');
}
