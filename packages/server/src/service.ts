/**
 * `kiosko service install|uninstall|print`: start Kiosko with the session,
 * the native way on each OS.
 *
 *   Linux    systemd user unit  ~/.config/systemd/user/kiosko.service
 *   macOS    LaunchAgent        ~/Library/LaunchAgents/dev.kiosko.plist
 *   Windows  Scheduled task "Kiosko" at logon (schtasks /XML) running
 *            kioskow.exe, a windowed copy of node.exe (win-launcher.ts) that
 *            starts Kiosko hidden; log in %APPDATA%\Kiosko\kiosko.log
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
import { LAUNCHER_EXE, ensureLauncher } from './win-launcher.ts';

export interface ServicePlan {
  kind: 'systemd' | 'launchd' | 'schtasks';
  file?: string;
  content: string;
  /** Write `file` as UTF-16 with a BOM (what Windows Script Host reads without guessing the code page). */
  utf16?: boolean;
  /** Windows: the windowed launcher to make from node.exe before `enable` (and remove on uninstall). */
  launcher?: { from: string; to: string };
  /** Files an older Kiosko wrote that this one no longer uses: removed on install and uninstall. */
  stale?: string[];
  /** Run before `enable`, failures ignored: clears what an earlier install left loaded. */
  before?: string[][];
  enable: string[][];
  disable: string[][];
}

/** The LaunchAgent's label on macOS (also its file name). */
export const LAUNCHD_LABEL = 'dev.kiosko';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Windows: a scheduled task that runs at logon, in the user's session, as
 * them, with no more rights than they have, never timed out: the task's XML
 * (registered with `schtasks /XML`) and the windowed launcher it runs
 * (kioskow.exe next to node.exe, as the installer ships it, else one made
 * from node.exe in `%LOCALAPPDATA%\Kiosko`).
 */
export function windowsLogonTask(o: {
  name: string;
  description: string;
  /** Where the XML is written. */
  file: string;
  /** The launcher's arguments (node's: the CLI and its command). */
  args: string[];
  node: string;
  userHome: string;
  user?: string;
  localAppData?: string;
  exists?: (path: string) => boolean;
}): { file: string; content: string; launcher: string; made: string } {
  const exists = o.exists ?? existsSync;
  const beside = win32.join(win32.dirname(o.node), LAUNCHER_EXE);
  const made = win32.join(o.localAppData ?? process.env.LOCALAPPDATA ?? win32.join(o.userHome, 'AppData', 'Local'), 'Kiosko', LAUNCHER_EXE);
  const launcher = exists(beside) ? beside : made;
  const q = (a: string) => `"${a}"`;
  const user = o.user ?? (process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${userInfo().username}` : userInfo().username);
  const content = `<?xml version="1.0" encoding="UTF-16"?>
<!-- Starts ${xml(o.name)} with your session. Written by Kiosko. -->
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${xml(o.description)}</Description><URI>\\${xml(o.name)}</URI></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(user)}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(launcher)}</Command><Arguments>${xml(o.args.map(q).join(' '))}</Arguments></Exec></Actions>
</Task>
`.replace(/\n/g, '\r\n');
  return { file: o.file, content, launcher, made };
}

/** The bytes of a task's XML as Task Scheduler reads them: UTF-16 with a BOM. */
export const utf16File = (content: string): Buffer => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')]);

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
    /** Windows: the account the logon task is for (default `DOMAIN\user` of this process). */
    user?: string;
    /** Windows: `%LOCALAPPDATA%`, where a launcher made from node.exe goes. */
    localAppData?: string;
    /** Windows: whether a file exists (tests). */
    exists?: (path: string) => boolean;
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
    // A task that runs `node.exe` shows a console window for as long as Kiosko lives. The task
    // runs kioskow.exe instead, a windowed copy of node.exe (see win-launcher.ts), which starts
    // `node.exe cli.js start` hidden, logging to kiosko.log, and exits. The task is given as XML:
    // no script host, and no command line for a scanner to match.
    const home = o.home ?? kioskoHome();
    const task = windowsLogonTask({ ...o, node, userHome, name: 'Kiosko', description: 'Kiosko: widgets for USB LCD panels', file: win32.join(home, 'kiosko-task.xml'), args: [...nodeArgs, cli, 'launch', '--node', node, ...(o.args ?? [])] });
    const { file, content, launcher, made } = task;
    return {
      kind: 'schtasks',
      file,
      content,
      utf16: true,
      ...(launcher === made ? { launcher: { from: node, to: made } } : {}),
      // What Kiosko 0.2.30 and earlier left: the VBScript the task ran.
      stale: [win32.join(home, 'kiosko-start.vbs')],
      enable: [['schtasks', '/Create', '/F', '/TN', 'Kiosko', '/XML', file], ['schtasks', '/Run', '/TN', 'Kiosko']],
      // `schtasks /End` ends only what the task started (the launcher, gone already): end
      // node.exe by its command line.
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
export function restartHint(o: { os?: NodeJS.Platform; uid?: number; sandbox?: { dir: string; pid?: number } | null; container?: boolean } = {}): string {
  const q = (a: string) => (/[\s"'$`\\]/.test(a) ? `"${a.replace(/(["$`\\])/g, '\\$1')}"` : a);
  if (o.sandbox) {
    const start = `kiosko start --sandbox ${q(o.sandbox.dir)}`;
    return `restart the sandbox to load them: ${o.sandbox.pid ? `kiosko sandbox stop ${o.sandbox.pid} && ${start}` : start}`;
  }
  // Kiosko's Docker image: the container is what gets restarted.
  if (o.container ?? process.env.KIOSKO_CONTAINER === '1') return 'restart the container to load them: docker restart kiosko (or docker compose restart)';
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
  const script = `Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq '${LAUNCHER_EXE}' -or $_.Name -eq 'cmd.exe') -and $_.CommandLine -like '*${like}*' -and $_.ProcessId -ne $PID -and $_.ProcessId -ne ${process.pid} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  return ['powershell', '-NoProfile', '-NonInteractive', '-Command', script];
}

export function runService(action: string, plan: ServicePlan): void {
  if (action === 'print') {
    if (plan.file) console.log(`# ${plan.file}`);
    console.log(plan.content);
    if (plan.launcher) console.log(`# ${plan.launcher.to}: made from ${plan.launcher.from} (a windowed copy)`);
    for (const c of plan.before ?? []) console.log(`$ ${c.join(' ')}    # may fail: nothing loaded yet`);
    for (const c of plan.enable) console.log(`$ ${c.join(' ')}`);
    return;
  }
  // A sandbox (kiosko start --sandbox) never registers, replaces or removes the real service.
  if (inSandbox()) throw new Error(`kiosko service ${action}: not in a sandbox (it would change the service of the real Kiosko)`);
  if (action === 'install') {
    if (plan.file) {
      mkdirSync(dirname(plan.file), { recursive: true });
      writeFileSync(plan.file, plan.utf16 ? utf16File(plan.content) : plan.content);
      console.log(`written ${plan.file}`);
    }
    if (plan.launcher && ensureLauncher(plan.launcher.from, plan.launcher.to)) console.log(`written ${plan.launcher.to}`);
    for (const f of plan.stale ?? []) rmSync(f, { force: true });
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
    for (const f of [plan.file, plan.launcher?.to, ...(plan.stale ?? [])]) if (f) rmSync(f, { force: true });
    console.log('removed');
    return;
  }
  console.log('usage: kiosko service install|uninstall|print');
}
