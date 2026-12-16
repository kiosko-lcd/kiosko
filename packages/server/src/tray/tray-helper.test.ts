import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ActiveAlert } from '@kiosko/core';
import { trayTexts, viewFor } from './tray-core.ts';
import { helperTray, line, locateHelper, menuLine } from './tray-helper.ts';

/** Waits (up to 10 s) until `ok` holds: the helper is another process. */
async function until(ok: () => boolean): Promise<void> {
  for (let t = Date.now(); !ok(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() - t > 10_000) throw new Error('timed out');
}
const unb64 = (s: string) => Buffer.from(s, 'base64').toString('utf8');
const texts = trayTexts('es');

// A stand-in for kiosko-tray.exe: it writes what it is told to a file, says
// ready, and plays the clicks the test leaves in its input file's lines.
const FAKE = `
const fs = require('node:fs');
const readline = require('node:readline');
const [log] = process.argv.slice(2);
process.stdout.write('ready\\n');
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  fs.appendFileSync(log, l + '\\n');
  if (l.startsWith('play\\t')) process.stdout.write(Buffer.from(l.slice(5), 'base64').toString() + '\\n');
  if (l === 'quit') process.exit(0);
}).on('close', () => process.exit(0));
`;

async function withFake(run: (o: { tray: Awaited<ReturnType<typeof helperTray>>; said: () => string[][]; opened: string[]; quits: () => number; play: (l: string) => Promise<void> }) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-tray-win-'));
  const fake = join(dir, 'fake.cjs');
  const log = join(dir, 'said.log');
  writeFileSync(fake, FAKE);
  writeFileSync(log, '');
  const opened: string[] = [];
  let quits = 0;
  const tray = await helperTray({ open: (u) => opened.push(u), texts, quitLabel: texts.quitTaskbar, quit: () => quits++, command: [process.execPath, fake, log] });
  const said = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split('\t'));
  const settle = () => new Promise((r) => setTimeout(r, 150));
  try {
    await run({
      tray,
      said,
      opened,
      quits: () => quits,
      // The fake echoes it back on its output, as the helper would send it; done once the fake logged it.
      play: async (l) => {
        const n = said().length;
        tray.raw(`play\t${Buffer.from(l).toString('base64')}\n`);
        await until(() => said().length > n);
        await settle();
      },
    });
  } finally {
    tray.close();
    await settle();
    rmSync(dir, { recursive: true, force: true });
  }
}

const alert = (o: Partial<ActiveAlert> = {}): ActiveAlert => ({ id: 'disk', level: 'warn', title: 'Disco casi lleno', text: '92 % usado', since: 1, dismissible: true, ...o }) as ActiveAlert;

test('protocol lines: fields by tabs, text in base64, menu ids by position', () => {
  assert.equal(line('quit'), 'quit\n');
  const m = menuLine([{ label: 'Abrir el editor' }, { separator: true }, { label: 'Sin avisos', enabled: false }]).trim().split('\t');
  assert.equal(m[0], 'menu');
  assert.deepEqual(m.slice(1).map(unb64), ['0\u001f\u001fAbrir el editor', '-', '2\u001fd\u001fSin avisos']);
});

test('the helper is found from KIOSKO_TRAY_HELPER, or nowhere', () => {
  assert.equal(locateHelper({ KIOSKO_TRAY_HELPER: 'C:\\k\\kiosko-tray.exe' }, (p) => p === 'C:\\k\\kiosko-tray.exe', 'win32'), 'C:\\k\\kiosko-tray.exe');
  assert.equal(locateHelper({}, () => false, 'win32'), null);
  // On macOS the program inside the app.
  const slashes = (p: string) => p.replace(/\\/g, '/');
  assert.match(slashes(locateHelper({}, (p) => slashes(p).endsWith('/kiosko-tray.app/Contents/MacOS/kiosko-tray'), 'darwin') ?? ''), /tray\/kiosko-tray\.app\/Contents\/MacOS\/kiosko-tray$/);
  assert.equal(locateHelper({}, () => true, 'linux'), null);
});

test('show sends the face at several sizes, the tooltip and the menu; a click opens the editor', async () => {
  await withFake(async ({ tray, said, opened, play }) => {
    await tray.show(viewFor('http://127.0.0.1:7421/', [alert()], 'es'));
    await until(() => said().some((l) => l[0] === 'menu'));
    await play('click');
    await until(() => opened.length > 0);
    const lines = said();
    const icon = lines.find((l) => l[0] === 'icon')!;
    assert.equal(icon.length - 1, 9, 'nine sizes');
    assert.deepEqual([...Buffer.from(icon[1]!, 'base64').subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG');
    assert.equal(unb64(lines.find((l) => l[0] === 'tip')![1]!), 'Kiosko\n1 aviso. Pulsa para abrir el editor.');
    const menu = lines.find((l) => l[0] === 'menu')!.slice(1).map(unb64);
    assert.deepEqual(menu, ['0\u001f\u001fAbrir el editor', '-', '2\u001f\u001f⚠ Disco casi lleno', '-', '4\u001f\u001fQuitar de la barra de tareas']);
    assert.deepEqual(opened, ['http://127.0.0.1:7421/']);
  });
});

test('menu entries run by id: open, and remove from the taskbar', async () => {
  await withFake(async ({ tray, opened, quits, play }) => {
    await tray.show(viewFor('http://127.0.0.1:7420/', [], 'es'));
    await play(`menu\t${Buffer.from('0').toString('base64')}`);
    await play(`menu\t${Buffer.from('4').toString('base64')}`);
    await until(() => opened.length > 0 && quits() > 0);
    assert.deepEqual(opened, ['http://127.0.0.1:7420/']);
    assert.equal(quits(), 1);
  });
});

test('an alert is a balloon that opens the editor; with no Kiosko a click says how to start it', async () => {
  await withFake(async ({ tray, said, opened, play }) => {
    await tray.notify(alert({ level: 'critical', detail: 'sda1', source: 'system' }), 'http://127.0.0.1:7420/');
    await until(() => said().some((l) => l[0] === 'balloon'));
    const b = said().find((l) => l[0] === 'balloon')!;
    assert.deepEqual([unb64(b[2]!), unb64(b[3]!), b[4]], ['Disco casi lleno', '92 % usado\nsda1\nsystem', 'critical']);
    await play(`balloon\t${b[1]}`);
    await until(() => opened.length > 0);
    assert.deepEqual(opened, ['http://127.0.0.1:7420/']);

    await tray.show(viewFor(null, null, 'es'));
    await play('click');
    await until(() => said().filter((l) => l[0] === 'balloon').length > 1);
    const off = said().filter((l) => l[0] === 'balloon')[1]!;
    assert.deepEqual([unb64(off[2]!), unb64(off[3]!)], ['Kiosko no está en marcha', 'Arráncalo con: kiosko start']);
    // Its click opens nothing; an older balloon's no longer does either.
    await play(`balloon\t${off[1]}`);
    await play(`balloon\t${b[1]}`);
    assert.deepEqual(opened, ['http://127.0.0.1:7420/']);
  });
});

test('the tray ends when its helper does', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-tray-win-'));
  try {
    const fake = join(dir, 'gone.cjs');
    writeFileSync(fake, "process.stdout.write('ready\\n'); setTimeout(() => process.exit(3), 100);");
    let quits = 0;
    await helperTray({ open: () => {}, texts, quitLabel: texts.quitTaskbar, quit: () => quits++, command: [process.execPath, fake] });
    await until(() => quits > 0);
    assert.equal(quits, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The real helper, on Windows (the CI's runner): built with the C# compiler Windows has, it starts,
// takes every command, and ends when its input closes. No desktop is needed for that.
test('kiosko-tray.exe takes the protocol and ends with its input', { skip: process.platform !== 'win32' }, async () => {
  const { buildTrayHelper } = (await import(new URL('../../../../scripts/build-tray-helper.mjs', import.meta.url).href)) as { buildTrayHelper: (out: string) => string };
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-tray-exe-'));
  try {
    const exe = join(dir, 'kiosko-tray.exe');
    buildTrayHelper(exe);
    const child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    const exited = new Promise<number | null>((r) => child.once('exit', r));
    const { trayPng } = await import('./tray-icon.ts');
    const png = (await trayPng({ kind: 'ok' }, 32)).toString('base64');
    child.stdin.write(`icon\t${png}\n`);
    child.stdin.write(line('tip', Buffer.from('Kiosko\nSin avisos. Pulsa para abrir el editor.').toString('base64')));
    child.stdin.write(menuLine([{ label: 'Abrir el editor' }, { separator: true }, { label: 'Sin avisos', enabled: false }]));
    child.stdin.write(line('balloon', Buffer.from('1').toString('base64'), Buffer.from('Disco').toString('base64'), '', 'warn'));
    child.stdin.write('nonsense\n');
    await new Promise((r) => setTimeout(r, 1500));
    child.stdin.end();
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('still running'), 10_000))]);
    if (code === 'still running') child.kill();
    assert.equal(code, 0);
    const lines = out.split(/\r?\n/).filter(Boolean);
    assert.equal(lines[0], 'ready');
    // Only the unknown command is an error.
    assert.deepEqual(
      lines.filter((l) => l.startsWith('error')).map((l) => unb64(l.split('\t')[1]!)),
      ['unknown: nonsense'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the LaunchAgent runs this Kiosko\'s tray at login, again only after a crash', async () => {
  const { trayAgent, TRAY_AGENT } = await import('./tray-cli.ts');
  const a = trayAgent({ node: '/opt/node/bin/node', cli: '/opt/kiosko/cli.js', configPath: '/Users/a & b/k.json', userHome: '/Users/ana' });
  assert.equal(a.file, `/Users/ana/Library/LaunchAgents/${TRAY_AGENT}.plist`);
  assert.match(a.content, /<string>\/opt\/node\/bin\/node<\/string>\n {4}<string>\/opt\/kiosko\/cli.js<\/string>\n {4}<string>tray<\/string>\n {4}<string>--config<\/string>\n {4}<string>\/Users\/a &amp; b\/k.json<\/string>/);
  assert.match(a.content, /<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
  assert.match(a.content, /<key>LimitLoadToSessionType<\/key><string>Aqua<\/string>/);
});

// The real helper, on a Mac (the CI's runner): built with swiftc as an app signed ad hoc, it starts,
// takes every command, and ends when its input closes.
test('kiosko-tray.app takes the protocol and ends with its input', { skip: process.platform !== 'darwin' }, async () => {
  const { buildMacTrayHelper } = (await import(new URL('../../../../scripts/build-tray-helper.mjs', import.meta.url).href)) as { buildMacTrayHelper: (out: string) => Promise<string> };
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-tray-app-'));
  try {
    const app = join(dir, 'kiosko-tray.app');
    await buildMacTrayHelper(app);
    // The signature holds (ad hoc), and the program has both architectures.
    assert.equal(spawnSync('codesign', ['--verify', '--strict', app]).status, 0);
    assert.match(spawnSync('lipo', ['-archs', join(app, 'Contents/MacOS/kiosko-tray')], { encoding: 'utf8' }).stdout, /x86_64 arm64|arm64 x86_64/);
    const child = spawn(join(app, 'Contents/MacOS/kiosko-tray'), [], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    const exited = new Promise<number | null>((r) => child.once('exit', r));
    await until(() => out.startsWith('ready'));
    const { trayPng } = await import('./tray-icon.ts');
    const pngs = await Promise.all([18, 36].map(async (s) => (await trayPng({ kind: 'ok' }, s)).toString('base64')));
    child.stdin.write(`icon\t${pngs.join('\t')}\n`);
    child.stdin.write(line('tip', Buffer.from('Kiosko\nSin avisos.').toString('base64')));
    child.stdin.write(menuLine([{ label: 'Abrir el editor' }, { separator: true }, { label: 'Sin avisos', enabled: false }]));
    child.stdin.write('nonsense\n');
    await until(() => out.includes(Buffer.from('unknown: nonsense').toString('base64')));
    child.stdin.end();
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('still running'), 10_000))]);
    if (code === 'still running') child.kill();
    assert.equal(code, 0);
    const errors = out
      .split('\n')
      .filter((l) => l.startsWith('error'))
      .map((l) => unb64(l.split('\t')[1]!))
      // A runner may have notifications off for a new app: that is not the protocol's business.
      .filter((e) => !e.startsWith('notifications are off'));
    assert.deepEqual(errors, ['unknown: nonsense']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
