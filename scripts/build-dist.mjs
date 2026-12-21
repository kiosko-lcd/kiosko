// Builds the publishable npm package in dist/kiosko:
//
//   cli.js            the daemon, the server and every built-in plugin, bundled
//   screen-thread.js  a screen's own thread (the same, without the server)
//   plugin-process.js an isolated plugin's process (see core/isolation/)
//   sdk.js, kit.js…   what third-party plugins import (see core/sdk-resolver.ts)
//   web/              the editor
//   vendor/usb/       libusb for the `usb` driver: the `usb` package's JavaScript and its prebuilt
//                     binaries, without its install script (npm 12 blocks those, and warns)
//   tray/             kiosko-tray.exe and kiosko-tray.app: Kioskito in Windows' notification area and
//                     macOS's menu bar (scripts/build-tray-helper.mjs)
//   assets/           the plugin store's catalogue at release time (refresh it first, from the site:
//                     node --conditions=source scripts/store/snapshot.ts)
//   package.json      `kiosko` binary; only native/data packages stay as dependencies
//
//   node scripts/build-dist.mjs && cd dist/kiosko && npm pack
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_PLUGIN_IDS } from '../packages/server/src/official.ts';
import { bundledPluginRanges } from '../packages/server/src/bundled-ranges.ts';
import { execFileSync } from 'node:child_process';
import { buildMacTrayHelper, buildTrayHelper, fetchMacTrayHelper } from './build-tray-helper.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'kiosko');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = rootPkg.version ?? '0.2.36';

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

execFileSync(process.execPath, [join(root, 'packages/web/build.mjs')], { stdio: 'inherit' });
cpSync(join(root, 'packages/web/dist'), join(out, 'web'), { recursive: true });

// Native or data packages stay outside the bundle.
// `x11`: the D-Bus library's way to find a session bus from an X window, required only inside that function and
// never used by the tray (it takes DBUS_SESSION_BUS_ADDRESS, or the bus in XDG_RUNTIME_DIR), so it isn't shipped.
const external = ['@napi-rs/canvas', 'dejavu-fonts-ttf', 'x11'];
// `usb` comes inside the package (vendor/usb, below): its imports point there.
const vendorUsb = { name: 'vendor-usb', setup: (b) => b.onResolve({ filter: /^usb$/ }, () => ({ path: './vendor/usb/dist/index.js', external: true })) };
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  conditions: ['source'],
  external,
  plugins: [vendorUsb],
  legalComments: 'linked',
  // ESM bundles still meet CommonJS-style requires in some deps.
  banner: { js: "import { createRequire as __kioskoRequire } from 'node:module'; const require = __kioskoRequire(import.meta.url);" },
  logLevel: 'warning',
};

// The screens' threads (see core's threads/) start from screen-thread.js, next to cli.js.
await build({ ...common, entryPoints: { cli: join(root, 'packages/server/src/cli.ts'), 'screen-thread': join(root, 'packages/server/src/screen-thread.ts'), 'plugin-process': join(root, 'packages/server/src/plugin-process.ts') }, outdir: out, banner: common.banner });
await build({
  ...common,
  entryPoints: {
    sdk: join(root, 'packages/sdk/src/index.ts'),
    kit: join(root, 'packages/lcd-canvas-kit/src/index.ts'),
    'weather-astro': join(root, 'packages/weather-astro/src/index.ts'),
  },
  outdir: out,
});

const deps = {};
// node-gyp-build: what the vendored `usb` loads its binary with (plain JavaScript, no install script).
for (const name of ['@napi-rs/canvas', 'dejavu-fonts-ttf', 'node-gyp-build']) {
  deps[name] = JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version.replace(/^/, '^');
}
// The official plugins version on their own: each bundled one is asked for with a caret on its
// newest release in the store catalogue that fits this Kiosko (server/src/bundled-ranges.ts), so
// a fresh install gets agents 0.3.x or calendar 0.4.x, not the last 0.2.x of each.
const catalogue = JSON.parse(readFileSync(join(root, 'packages/server/assets/store-index.json'), 'utf8'));
const pluginRanges = bundledPluginRanges(BUNDLED_PLUGIN_IDS, catalogue.plugins, version);
const pkg = {
  name: 'kiosko',
  version,
  description: 'A widget mosaic for small always-on screens: USB LCD panels, ESP32 Wi-Fi screens and any browser on your network. Visual editor, plugins, Linux, macOS and Windows.',
  type: 'module',
  license: 'MIT',
  bin: { kiosko: './cli.js' },
  exports: { './sdk': './sdk.js' },
  // A published package passes the dependency audit (dist/kiosko sits two levels under the
  // repository), and has both tray helpers (build-dist may have gone without them).
  scripts: { prepublishOnly: "node ../../scripts/audit.mjs --fresh && node -e \"for (const f of ['tray/kiosko-tray.exe', 'tray/kiosko-tray.app/Contents/MacOS/kiosko-tray']) if (!require('fs').existsSync(f)) { console.error('missing ' + f + ': see scripts/build-tray-helper.mjs'); process.exit(1) }\"" },
  files: ['*.js', '*.LEGAL.txt', 'web', 'vendor', 'tray', 'assets', 'README.md', 'LICENSE', 'examples'],
  engines: { node: '>=22.18' },
  keywords: ['lcd', 'dashboard', 'widgets', 'usb-display', 'esp32', 'self-hosted', 'home-assistant', 'claude-code', 'ai-agents', 'system-monitor', 'kiosk', 'aio', 'thermalright', 'trofeo-vision'],
  repository: { type: 'git', url: 'git+https://github.com/kiosko-lcd/kiosko.git' },
  homepage: 'https://kioskolcd.dev',
  bugs: { url: 'https://github.com/kiosko-lcd/kiosko/issues', email: 'info@kioskolcd.dev' },
  author: 'Loksly <info@kioskolcd.dev> (https://kioskolcd.dev)',
  dependencies: deps,
  // The official plugins live in their own repos; installing Kiosko brings
  // them along. Optional, so a missing one never breaks the install.
  optionalDependencies: { ...pluginRanges },
};
writeFileSync(join(out, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
for (const f of ['README.md', 'LICENSE']) cpSync(join(root, f), join(out, f));
// The plugin store's catalogue as it was at release (the store works offline from the first start) and its schema.
mkdirSync(join(out, 'assets'), { recursive: true });
cpSync(join(root, 'packages/server/assets/store-index.json'), join(out, 'assets/store-index.json'));
cpSync(join(root, 'packages/core/schema/store-index.json'), join(out, 'assets/store-index.schema.json'));
// Kioskito's boot animation for the panels (core's welcome.ts reads it from assets/, next to the bundle).
for (const f of ['kioskito-boot.webp', 'kioskito-boot.json', 'kioskito-card.webp', 'kioskito-card.json']) cpSync(join(root, 'packages/core/assets', f), join(out, 'assets', f));
cpSync(join(root, 'examples'), join(out, 'examples'), { recursive: true });
// libusb (the `usb` package, MIT): what runs, and its licence. Its binaries are for every platform it ships; one
// without (FreeBSD…) has no `usb` driver, as before when building it failed.
const usbSrc = join(root, 'node_modules', 'usb');
const usbOut = join(out, 'vendor', 'usb');
const usbPkg = JSON.parse(readFileSync(join(usbSrc, 'package.json'), 'utf8'));
for (const d of ['dist', 'prebuilds']) cpSync(join(usbSrc, d), join(usbOut, d), { recursive: true, filter: (f) => !f.endsWith('.map') && !f.endsWith('.d.ts') });
cpSync(join(usbSrc, 'LICENSE'), join(usbOut, 'LICENSE'));
writeFileSync(join(usbOut, 'package.json'), `${JSON.stringify({ name: 'usb', version: usbPkg.version, description: `${usbPkg.description} (vendored by Kiosko, without its install script)`, license: usbPkg.license, main: 'dist/index.js', repository: usbPkg.repository }, null, 2)}\n`);
// The tray helpers. Windows': built here whatever the system (Mono builds it elsewhere). macOS's: built on a
// Mac, else the one the CI built from the same sources. CI runners skip the ones they don't build natively:
// the package is published from a full build.
// Without one the package still works (the tray says what is missing), and `npm publish` refuses it.
const helper = async (name, make) => {
  try {
    console.log(`tray/${name}: ${await make()}`);
  } catch (err) {
    console.warn(`tray/${name}: NOT BUILT (${err instanceof Error ? err.message : String(err)}); npm publish will refuse this package`);
  }
};
if (process.env.CI && process.platform !== 'win32') console.log('tray/kiosko-tray.exe: skipped on this CI runner');
else await helper('kiosko-tray.exe', () => buildTrayHelper(join(out, 'tray', 'kiosko-tray.exe')));
const macApp = join(out, 'tray', 'kiosko-tray.app');
if (process.platform === 'darwin') await helper('kiosko-tray.app', () => buildMacTrayHelper(macApp));
else if (process.env.CI) console.log('tray/kiosko-tray.app: skipped on this CI runner');
else await helper('kiosko-tray.app', () => fetchMacTrayHelper(macApp));
console.log(`built ${out} (kiosko ${version})`);
