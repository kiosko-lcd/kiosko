// Builds the tray helpers that `kiosko tray` drives (packages/server/src/tray/tray-helper.ts):
//
//   node scripts/build-tray-helper.mjs [windows|macos] [out]
//
// Windows: kiosko-tray.exe (native/windows-tray), with the C# compiler of .NET
// Framework 4 (csc.exe, in every Windows); elsewhere with Mono's (`csc` or `mcs`
// on the PATH, else Docker's mono:6.12 image). It runs on .NET Framework 4 either way.
//
// macOS: kiosko-tray.app (native/macos-tray), with swiftc, for Apple silicon and
// Intel, signed ad hoc. Only a Mac builds it: elsewhere `fetchMacTrayHelper`
// takes the one the CI built from these very sources (.github/workflows/tray-macos.yml),
// found by the sources' hash.
//
// Default out: packages/server/native/<windows|macos>-tray/bin/, where `kiosko tray`
// looks for them when it runs from the sources.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

export const MAC_SOURCE = join(root, 'packages/server/native/macos-tray/KioskoTray.swift');
export const MAC_HELPER_DEFAULT = join(root, 'packages/server/native/macos-tray/bin/kiosko-tray.app');
const SCRIPT = fileURLToPath(import.meta.url);
const REPO = 'kiosko-lcd/kiosko';

/** What the macOS helper is built from: its source and this script. The CI's artifact carries it in its name. */
export function macSourceHash() {
  const h = createHash('sha256');
  for (const f of [MAC_SOURCE, SCRIPT]) h.update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
  return h.digest('hex').slice(0, 16);
}
export const macArtifactName = () => `kiosko-tray-macos-${macSourceHash()}`;

const PLIST = (version) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>dev.kiosko.tray</string>
  <key>CFBundleName</key><string>Kiosko</string>
  <key>CFBundleDisplayName</key><string>Kiosko</string>
  <key>CFBundleExecutable</key><string>kiosko-tray</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHumanReadableCopyright</key><string>Kiosko contributors, MIT licence</string>
</dict>
</plist>
`;

/** Builds kiosko-tray.app at `out` (a Mac only): both architectures, Kiosko's icon, signed ad hoc. */
export async function buildMacTrayHelper(out = MAC_HELPER_DEFAULT) {
  if (process.platform !== 'darwin') throw new Error('the macOS tray helper is built on a Mac (elsewhere: fetchMacTrayHelper)');
  const work = mkdtempSync(join(tmpdir(), 'kiosko-tray-mac-'));
  try {
    const app = join(work, 'kiosko-tray.app');
    const macos = join(app, 'Contents', 'MacOS');
    const res = join(app, 'Contents', 'Resources');
    mkdirSync(macos, { recursive: true });
    mkdirSync(res, { recursive: true });
    const bins = [];
    for (const arch of ['arm64', 'x86_64']) {
      const bin = join(work, `kiosko-tray-${arch}`);
      execFileSync('swiftc', ['-O', '-swift-version', '5', '-target', `${arch}-apple-macos11.0`, '-o', bin, MAC_SOURCE], { stdio: ['ignore', 'inherit', 'inherit'] });
      bins.push(bin);
    }
    execFileSync('lipo', ['-create', '-output', join(macos, 'kiosko-tray'), ...bins]);
    writeFileSync(join(app, 'Contents', 'Info.plist'), PLIST('1.0.0'));
    // Kiosko's icon, for the notifications: the SVG drawn at each size of an .iconset, then iconutil.
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    const img = await loadImage(readFileSync(join(root, 'packages/web/public/icon.svg')));
    const set = join(work, 'AppIcon.iconset');
    mkdirSync(set);
    for (const pt of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const px = pt * scale;
        const c = createCanvas(px, px);
        c.getContext('2d').drawImage(img, 0, 0, px, px);
        writeFileSync(join(set, `icon_${pt}x${pt}${scale === 2 ? '@2x' : ''}.png`), c.encodeSync('png'));
      }
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', join(res, 'AppIcon.icns')], { stdio: 'inherit' });
    execFileSync('codesign', ['--force', '--sign', '-', '--timestamp=none', app], { stdio: 'inherit' });
    rmSync(out, { recursive: true, force: true });
    mkdirSync(dirname(out), { recursive: true });
    cpSync(app, out, { recursive: true, verbatimSymlinks: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return 'swiftc (arm64 + x86_64), signed ad hoc';
}

/**
 * Takes the kiosko-tray.app the CI built on main from these sources (the artifact
 * named by their hash) and puts it at `out`. Needs `gh`, signed in. The artifact holds a
 * .tar.gz, which keeps the program's mode and the signature's files as they were.
 */
export function fetchMacTrayHelper(out = MAC_HELPER_DEFAULT) {
  const name = macArtifactName();
  const list = JSON.parse(execFileSync('gh', ['api', `repos/${REPO}/actions/artifacts?name=${name}&per_page=10`], { encoding: 'utf8' }));
  // Only a build of main in this repository, by this workflow, pushed or run by hand: anyone's pull request
  // runs the workflow too (with its own code), and could leave an artifact of the same name.
  const trusted = (a) => {
    const w = a.workflow_run;
    if (a.expired || !w || w.head_branch !== 'main' || w.head_repository_id !== w.repository_id) return false;
    const run = JSON.parse(execFileSync('gh', ['api', `repos/${REPO}/actions/runs/${w.id}`], { encoding: 'utf8' }));
    return run.path === '.github/workflows/tray-macos.yml' && ['push', 'workflow_dispatch'].includes(run.event) && run.repository?.full_name === REPO;
  };
  const art = (list.artifacts ?? []).find(trusted);
  if (!art) throw new Error(`no build of the macOS tray helper from main for these sources (${name}): merge them, or run the workflow on main (gh workflow run tray-macos.yml --ref main)`);
  const work = mkdtempSync(join(tmpdir(), 'kiosko-tray-fetch-'));
  try {
    writeFileSync(join(work, 'a.zip'), execFileSync('gh', ['api', `repos/${REPO}/actions/artifacts/${art.id}/zip`], { maxBuffer: 64 << 20 }));
    execFileSync('unzip', ['-q', join(work, 'a.zip'), '-d', join(work, 'z')]);
    const tgz = readdirSync(join(work, 'z')).find((f) => f.endsWith('.tar.gz'));
    if (!tgz) throw new Error(`${name}: no .tar.gz inside`);
    mkdirSync(join(work, 'x'));
    execFileSync('tar', ['-xzf', join(work, 'z', tgz), '-C', join(work, 'x')]);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(dirname(out), { recursive: true });
    cpSync(join(work, 'x', 'kiosko-tray.app'), out, { recursive: true, verbatimSymlinks: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return `the CI's build ${name} (run ${art.workflow_run?.id ?? '?'})`;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT) {
  const [what = process.platform === 'darwin' ? 'macos' : 'windows', o] = process.argv.slice(2);
  if (what === 'hash') console.log(macArtifactName());
  else if (what === 'macos') {
    const out = resolve(o ?? MAC_HELPER_DEFAULT);
    console.log(`${out} (${process.platform === 'darwin' ? await buildMacTrayHelper(out) : fetchMacTrayHelper(out)})`);
  } else {
    const out = resolve(o ?? TRAY_HELPER_DEFAULT);
    console.log(`${out} (${buildTrayHelper(out)})`);
  }
}
