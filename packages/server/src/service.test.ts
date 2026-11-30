import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restartHint, serviceOptions, servicePlan } from './service.ts';

const win = () => servicePlan({ os: 'win32', node: 'C:\\Program Files\\nodejs\\node.exe', cli: 'C:\\Users\\Ana Gómez\\AppData\\Roaming\\npm\\node_modules\\kiosko\\cli.js', home: 'C:\\Users\\Ana Gómez\\AppData\\Roaming\\Kiosko' });

test('windows: the task runs a hidden launcher, not node.exe (no console window)', () => {
  const p = win();
  assert.equal(p.kind, 'schtasks');
  assert.match(p.file!, /kiosko-start\.vbs$/);
  const create = p.enable[0]!;
  assert.equal(create[0], 'schtasks');
  assert.equal(create[create.indexOf('/TR') + 1], `wscript.exe //B //Nologo "${p.file}"`);
  assert.match(p.content, /Run .*, 0, False/, 'window style 0 = hidden');
});

test('windows: the launcher quotes every path, doubles quotes for VBScript and logs to kiosko.log', () => {
  const c = win().content;
  assert.match(c, /cmd\.exe \/d \/s \/c """"C:\\Program Files\\nodejs\\node\.exe"" ""C:\\Users\\Ana Gómez\\.*cli\.js"" ""start"" >> ""C:\\Users\\Ana Gómez\\AppData\\Roaming\\Kiosko\\kiosko\.log"" 2>&1"""/);
  assert.equal(win().utf16, true, 'non-ASCII user names need UTF-16');
});

test('windows: uninstall ends the task, stops the processes left behind, and deletes the task', () => {
  const d = win().disable;
  assert.deepEqual(d.map((c) => c.slice(0, 2).join(' ')), ['schtasks /End', 'powershell -NoProfile', 'schtasks /Delete']);
  const script = d[1]!.at(-1)!;
  assert.match(script, /Win32_Process/);
  assert.ok(script.includes('node.exe') && script.includes('cmd.exe'));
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
  for (const os of ['linux', 'darwin', 'win32'] as const) {
    const h = restartHint({ os, uid: 501, sandbox: { dir: '/tmp/sb', pid: 4242 } });
    assert.equal(h, 'restart the sandbox to load them: kiosko sandbox stop 4242 && kiosko start --sandbox /tmp/sb');
    assert.ok(!/systemctl|launchctl|schtasks/.test(h));
  }
  assert.equal(restartHint({ sandbox: { dir: '/Users/ana/my sb' } }), 'restart the sandbox to load them: kiosko start --sandbox "/Users/ana/my sb"');
});
