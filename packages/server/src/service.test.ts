import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restartHint, serviceOptions, servicePlan } from './service.ts';

const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const CLI = 'C:\\Users\\Ana Gómez\\AppData\\Roaming\\npm\\node_modules\\kiosko\\cli.js';
const win = (o: Parameters<typeof servicePlan>[0] = {}) =>
  servicePlan({ os: 'win32', node: NODE, cli: CLI, home: 'C:\\Users\\Ana Gómez\\AppData\\Roaming\\Kiosko', localAppData: 'C:\\Users\\Ana Gómez\\AppData\\Local', user: 'PC\\Ana Gómez', exists: () => false, ...o });

test('windows: the logon task is given as XML and runs kioskow.exe, not wscript, a script or node.exe', () => {
  const p = win();
  assert.equal(p.kind, 'schtasks');
  assert.match(p.file!, /kiosko-task\.xml$/);
  assert.deepEqual(p.enable, [['schtasks', '/Create', '/F', '/TN', 'Kiosko', '/XML', p.file], ['schtasks', '/Run', '/TN', 'Kiosko']]);
  // What Microsoft Defender takes for a trojan (Trojan:Win32/Commando.C!ml): never again.
  assert.ok(!/wscript|cscript|\.vbs|WindowStyle/i.test(JSON.stringify(p.enable) + p.content));
  assert.ok(!p.enable.flat().includes('/TR'), 'no command line for the task: the XML has it');
  assert.match(p.content, /<Command>C:\\Users\\Ana Gómez\\AppData\\Local\\Kiosko\\kioskow\.exe<\/Command>/);
  assert.match(p.content, /<Arguments>"C:\\Users\\Ana Gómez\\.*cli\.js" "launch" "--node" "C:\\Program Files\\nodejs\\node\.exe"<\/Arguments>/);
  assert.equal(p.utf16, true, 'non-ASCII user names: the XML says UTF-16 and is written so');
});

test('windows: the task is for this user only, at their logon, without elevation, and never stopped', () => {
  const c = win().content;
  assert.match(c, /<LogonTrigger><Enabled>true<\/Enabled><UserId>PC\\Ana Gómez<\/UserId><\/LogonTrigger>/);
  assert.match(c, /<LogonType>InteractiveToken<\/LogonType><RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(c, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/, 'Task Scheduler stops tasks after 72 h by default');
  assert.match(c, /<DisallowStartIfOnBatteries>false<\/DisallowStartIfOnBatteries>/);
  assert.ok(c.includes('\r\n'), 'Windows line ends');
});

test('windows: the launcher is the installer\'s next to node.exe, or one made from node.exe in LOCALAPPDATA', () => {
  const made = win();
  assert.deepEqual(made.launcher, { from: NODE, to: 'C:\\Users\\Ana Gómez\\AppData\\Local\\Kiosko\\kioskow.exe' });
  const installed = win({ node: 'C:\\Users\\ana\\AppData\\Local\\Programs\\Kiosko\\node.exe', exists: (f) => f === 'C:\\Users\\ana\\AppData\\Local\\Programs\\Kiosko\\kioskow.exe' });
  assert.equal(installed.launcher, undefined, 'the installer owns its copy: nothing to make, nothing to delete');
  assert.match(installed.content, /<Command>C:\\Users\\ana\\AppData\\Local\\Programs\\Kiosko\\kioskow\.exe<\/Command>/);
});

test('windows: install and uninstall clear the VBScript of Kiosko 0.2.30 and earlier', () => {
  assert.deepEqual(win().stale, ['C:\\Users\\Ana Gómez\\AppData\\Roaming\\Kiosko\\kiosko-start.vbs']);
});

test('windows: a source checkout keeps the source condition, and --port goes to the launch', () => {
  const c = win({ cli: 'C:\\k\\packages\\server\\src\\cli.ts', args: ['--port', '7430'] }).content;
  assert.match(c, /<Arguments>"--conditions=source" "C:\\k\\packages\\server\\src\\cli\.ts" "launch" "--node" "C:\\Program Files\\nodejs\\node\.exe" "--port" "7430"<\/Arguments>/);
});

test('windows: uninstall ends the task, stops the processes left behind, and deletes the task', () => {
  const d = win().disable;
  assert.deepEqual(d.map((c) => c.slice(0, 2).join(' ')), ['schtasks /End', 'powershell -NoProfile', 'schtasks /Delete']);
  const script = d[1]!.at(-1)!;
  assert.match(script, /Win32_Process/);
  assert.ok(script.includes('node.exe') && script.includes('kioskow.exe') && script.includes('cmd.exe'));
  assert.ok(script.includes('cli.js'), 'matches this installation only, by its CLI path');
  assert.ok(script.includes(`-ne ${process.pid}`), 'never kills the process running uninstall');
});

test('linux and macOS plans are unchanged in shape', () => {
  assert.equal(servicePlan({ os: 'linux', node: '/usr/bin/node', cli: '/x/cli.js' }).kind, 'systemd');
  assert.equal(servicePlan({ os: 'darwin', node: '/usr/bin/node', cli: '/x/cli.js' }).kind, 'launchd');
});

const mac = (o: Parameters<typeof servicePlan>[0] = {}) => servicePlan({ os: 'darwin', node: '/Users/ana/.nvm/versions/node/v24.1.0/bin/node', cli: '/Users/ana/kiosko/cli.js', userHome: '/Users/ana', uid: 501, ...o });

test('macOS: the LaunchAgent is bootstrapped into gui/<uid>, not loaded with the deprecated load -w', () => {
  const p = mac();
  assert.equal(p.file, '/Users/ana/Library/LaunchAgents/dev.kiosko.plist');
  assert.deepEqual(p.before, [['launchctl', 'bootout', 'gui/501/dev.kiosko']], 'an earlier install is booted out first (bootstrap refuses a loaded label)');
  assert.deepEqual(p.enable, [['launchctl', 'enable', 'gui/501/dev.kiosko'], ['launchctl', 'bootstrap', 'gui/501', '/Users/ana/Library/LaunchAgents/dev.kiosko.plist']]);
  assert.deepEqual(p.disable, [['launchctl', 'bootout', 'gui/501/dev.kiosko']]);
  assert.ok(![...p.enable, ...p.disable].flat().some((a) => a === 'load' || a === 'unload' || a === '-w'));
});

test('macOS: the plist runs node with the CLI, logs to ~/Library/Logs and escapes XML', () => {
  const c = mac({ args: ['--config', '/Users/ana/a&b <x>.json'], env: { LANG: 'es_ES.UTF-8' } }).content;
  assert.match(c, /<key>Label<\/key><string>dev\.kiosko<\/string>/);
  assert.match(c, /<string>\/Users\/ana\/\.nvm\/versions\/node\/v24\.1\.0\/bin\/node<\/string>\n {4}<string>\/Users\/ana\/kiosko\/cli\.js<\/string>\n {4}<string>start<\/string>/);
  assert.ok(c.includes('<string>/Users/ana/a&amp;b &lt;x&gt;.json</string>'));
  assert.ok(c.includes('<key>StandardOutPath</key><string>/Users/ana/Library/Logs/kiosko.log</string>'));
  assert.ok(c.includes('<key>LANG</key><string>es_ES.UTF-8</string>'));
  assert.match(c, /<key>PATH<\/key><string>\/Users\/ana\/\.nvm\/versions\/node\/v24\.1\.0\/bin:\/Users\/ana\/\.local\/bin:\/opt\/homebrew\/bin:/);
});

test('linux: the unit goes in the given config folder', () => {
  const p = servicePlan({ os: 'linux', node: '/usr/bin/node', cli: '/x/cli.js', userHome: '/home/ana', configHome: '/home/ana/.config' });
  assert.equal(p.file, '/home/ana/.config/systemd/user/kiosko.service');
  assert.match(p.content, /^ExecStart=\/usr\/bin\/node \/x\/cli\.js start$/m);
});

test('serviceOptions: outside a sandbox, --port/--host/--config, KIOSKO_HOME and LANG pass on', () => {
  const o = serviceOptions({ sandbox: false, flags: { '--port': '7500', '--config': '/c.json' }, env: { KIOSKO_HOME: '/k', LANG: 'es_ES.UTF-8' }, systemLocale: 'en-GB' });
  assert.deepEqual(o, { args: ['--port', '7500', '--config', '/c.json'], env: { KIOSKO_HOME: '/k', LANG: 'es_ES.UTF-8' } });
  assert.equal(serviceOptions({ sandbox: false, flags: {}, env: {}, systemLocale: 'es-ES' }).env.LANG, 'es_ES.UTF-8', 'no LANG: the system locale');
  assert.equal(serviceOptions({ sandbox: false, flags: {}, env: { LANG: 'C.UTF-8' }, systemLocale: 'en-US' }).env.LANG, undefined);
});

test('serviceOptions: in a sandbox the service inherits none of its arguments or folders', () => {
  const sbEnv = { KIOSKO_SANDBOX: '/Users/ana/sb', KIOSKO_HOME: '/Users/ana/sb/kiosko', HOME: '/Users/ana/sb/home', XDG_CONFIG_HOME: '/Users/ana/sb/xdg/config', LANG: 'es_ES.UTF-8' };
  const o = serviceOptions({ sandbox: true, flags: { '--port': '51234', '--config': '/Users/ana/sb/kiosko/config.json' }, env: sbEnv, systemLocale: 'es-ES', os: 'darwin', realHome: '/Users/ana' });
  assert.deepEqual(o.args, []);
  assert.deepEqual(o.env, { LANG: 'es_ES.UTF-8' });
  const p = mac({ ...o, node: '/usr/local/bin/node', cli: '/opt/kiosko/cli.js' });
  assert.equal(p.file, '/Users/ana/Library/LaunchAgents/dev.kiosko.plist', 'the real LaunchAgents folder, not the sandbox home');
  assert.ok(!p.content.includes('/Users/ana/sb'), 'nothing of the sandbox in the plist');
  assert.ok(!p.content.includes('51234') && !p.content.includes('--port'));
  const linux = servicePlan({ ...serviceOptions({ sandbox: true, flags: { '--port': '51234' }, env: sbEnv, systemLocale: 'es-ES', os: 'linux', realHome: '/home/ana' }), os: 'linux', node: '/usr/bin/node', cli: '/x/cli.js' });
  assert.equal(linux.file, '/home/ana/.config/systemd/user/kiosko.service');
  assert.ok(!linux.content.includes('--port') && !linux.content.includes('KIOSKO_HOME'));
  const w = serviceOptions({ sandbox: true, flags: {}, env: sbEnv, systemLocale: 'es-ES', os: 'win32', realHome: 'C:\\Users\\ana' });
  assert.equal(w.home, 'C:\\Users\\ana\\AppData\\Roaming\\Kiosko');
});

test('restartHint: the right command per platform, and the sandbox its own', () => {
  assert.equal(restartHint({ os: 'linux' }), 'restart Kiosko to load them (as a service: systemctl --user restart kiosko)');
  assert.equal(restartHint({ os: 'darwin', uid: 501 }), 'restart Kiosko to load them (as a service: launchctl kickstart -k gui/501/dev.kiosko)');
  assert.match(restartHint({ os: 'win32' }), /kiosko service uninstall && kiosko service install/);
  assert.equal(restartHint({ os: 'linux', container: true }), 'restart the container to load them: docker restart kiosko (or docker compose restart)');
  for (const os of ['linux', 'darwin', 'win32'] as const) {
    const h = restartHint({ os, uid: 501, sandbox: { dir: '/tmp/sb', pid: 4242 } });
    assert.equal(h, 'restart the sandbox to load them: kiosko sandbox stop 4242 && kiosko start --sandbox /tmp/sb');
    assert.ok(!/systemctl|launchctl|schtasks/.test(h));
  }
  assert.equal(restartHint({ sandbox: { dir: '/Users/ana/my sb' } }), 'restart the sandbox to load them: kiosko start --sandbox "/Users/ana/my sb"');
});
