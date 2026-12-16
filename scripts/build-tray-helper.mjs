// Builds the Windows tray helper, kiosko-tray.exe (packages/server/native/windows-tray):
//
//   node scripts/build-tray-helper.mjs [out.exe]
//
// On Windows with the C# compiler of .NET Framework 4 (csc.exe, in every Windows);
// elsewhere with Mono's (`csc` or `mcs` on the PATH, else Docker's mono:6.12 image).
// The program is the same either way: it runs on .NET Framework 4.
// Default out: packages/server/native/windows-tray/bin/kiosko-tray.exe, where
// `kiosko tray` looks for it when it runs from the sources.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TRAY_SOURCE = join(root, 'packages/server/native/windows-tray/KioskoTray.cs');
export const TRAY_ICON = join(root, 'installer/kiosko.ico');
export const TRAY_HELPER_DEFAULT = join(root, 'packages/server/native/windows-tray/bin/kiosko-tray.exe');

const REFS = ['System.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll'];
const FLAGS = ['-nologo', '-target:winexe', '-optimize+', '-platform:anycpu', ...REFS.map((r) => `-reference:${r}`)];

const works = (cmd, args) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

/** Compiles the helper to `out`; returns which compiler did it. Throws when none is at hand. */
export function buildTrayHelper(out = TRAY_HELPER_DEFAULT) {
  mkdirSync(dirname(out), { recursive: true });
  if (process.platform === 'win32') {
    const windir = process.env.WINDIR ?? 'C:\\Windows';
    const csc = ['Framework64', 'Framework'].map((f) => join(windir, 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe')).find(existsSync);
    if (!csc) throw new Error('csc.exe of .NET Framework 4 not found');
    execFileSync(csc, [...FLAGS, `-win32icon:${TRAY_ICON}`, `-out:${out}`, TRAY_SOURCE], { stdio: ['ignore', 'pipe', 'inherit'] });
    return 'csc (.NET Framework)';
  }
  for (const c of ['csc', 'mcs']) {
    if (works(c, ['-help'])) {
      execFileSync(c, [...FLAGS, `-win32icon:${TRAY_ICON}`, `-out:${out}`, TRAY_SOURCE], { stdio: ['ignore', 'pipe', 'inherit'] });
      return `${c} (Mono)`;
    }
  }
  if (!works('docker', ['version'])) throw new Error('no C# compiler: on Windows csc.exe comes with it; elsewhere install Mono or Docker');
  // In a folder of its own, read-only for the compiler but for the output.
  const work = mkdtempSync(join(tmpdir(), 'kiosko-tray-build-'));
  try {
    copyFileSync(TRAY_SOURCE, join(work, basename(TRAY_SOURCE)));
    copyFileSync(TRAY_ICON, join(work, 'kiosko.ico'));
    execFileSync('docker', ['run', '--rm', '--network', 'none', '-v', `${work}:/w`, '-w', '/w', 'mono:6.12', 'csc', ...FLAGS, '-win32icon:kiosko.ico', '-out:kiosko-tray.exe', basename(TRAY_SOURCE)], { stdio: ['ignore', 'pipe', 'inherit'] });
    copyFileSync(join(work, 'kiosko-tray.exe'), out);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return 'csc (Mono, in Docker)';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] ?? TRAY_HELPER_DEFAULT);
  const how = buildTrayHelper(out);
  console.log(`${out} (${how})`);
}
