/**
 * Turns every folder in ../kiosko-plugins into a publishable plugin repo:
 * package.json, esbuild build, tsconfig, CI, licence, .gitignore and a README
 * generated from the plugin definition itself (widgets, sources, options,
 * screenshots rendered with demo data). Safe to run again: it overwrites only
 * the files it owns.
 *
 *   node --conditions=source scripts/scaffold-plugin-repos.ts [--owner Loksly]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Registry, composeWidget, normalize, pluginManifest } from '@kiosko/core';
import { localize, themeById, type Field, type PluginDefinition } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';

const args = process.argv.slice(2);
const oi = args.indexOf('--owner');
const owner = oi >= 0 && args[oi + 1] ? args[oi + 1]! : 'Loksly';
const root = resolve(import.meta.dirname, '..');
const pluginsRoot = resolve(root, '../kiosko-plugins');
const L = (x: Parameters<typeof localize>[0]) => localize(x, 'en');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
const VERSION = rootPkg.version;
/** The plugin API range official plugins are written for: this minor version. */
const SDK_RANGE = `^${VERSION.split('.').slice(0, 2).join('.')}.0`;

/** What a plugin declares it does, in words, for its README. */
function permissionLines(def: PluginDefinition): string[] {
  const p = def.permissions ?? {};
  const what = (v: string) => (v === 'user' ? 'the ones you set in its options' : v === 'lan' ? 'your local network' : `\`${v}\``);
  const out: string[] = [];
  if (p.network?.length) out.push(`**Internet**: contacts ${p.network.map(what).join(', ')}.`);
  if (p.exec?.length) out.push(`**Runs**: ${p.exec.map(what).join(', ')}.`);
  if (p.files?.length) out.push(`**Reads**: ${p.files.map(what).join(', ')}.`);
  if (p.devices?.length) out.push(`**Devices**: ${p.devices.join(', ')}.`);
  if (p.env?.length) out.push(`**Environment**: ${p.env.map(what).join(', ')}.`);
  if (!out.length) out.push('Nothing outside Kiosko: no network, no programs, no files of yours.');
  // Inside Kiosko, but said too, as the store says them.
  if (p.sources?.length) out.push(`**Other plugins' data**: ${p.sources.map(what).join(', ')}.`);
  if (p.screens?.length) out.push(`**Screens**: drives ${p.screens.map(what).join(', ')} screens.`);
  return out;
}

/** The test every official plugin carries: each widget paints with its demo data everywhere without throwing. */
const checkTest = `// Written by kiosko's scripts/scaffold-plugin-repos.ts: every widget paints with
// its demo data at several sizes, in every theme and language, without throwing.
// \`kiosko plugins check\` shows the rest (spills, slow paints, conventions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlugin } from '@kiosko/sdk/testing';
import plugin from './index.ts';

test('every widget paints with its demo data, at every size, theme and language, without throwing', () => {
  assert.deepEqual(checkPlugin(plugin).filter((i) => /threw/.test(i.problem)), []);
});
`;

/** What each plugin needs outside Kiosko, said once in its README. */
const REQUIREMENTS: Record<string, string[]> = {
  agents: ['Codex CLI, Qwen Code and Kimi CLI sessions are read from their own folders with nothing to set up (working, done, waiting for an answer); to see when they wait for your permission, add their hook (see *Supported agents* below).', 'Claude Code and Gemini CLI: add `agent-sessions-hook` (from [`@loksly/agent-sessions`](https://github.com/kiosko-lcd/kiosko/tree/main/packages/agent-sessions)) to their hooks (`--provider gemini` for Gemini); sessions land in `~/.aimonitor/sessions` by default.', 'OpenCode, iFlow CLI or anything else: a small hook that writes status files to `~/.config/kiosko/agents` (ready-to-paste snippets below).'],
  cats: ['The `agents/sessions` source from [kiosko-plugin-agents](../kiosko-plugin-agents) (each session is a cat).', 'Optional: `weather/current` from [kiosko-plugin-weather](../kiosko-plugin-weather) for the sky in the window.'],
  usage: ['For `usage/ccusage`: nothing; it reads Claude Code\'s transcripts (`~/.claude/projects`, or `$CLAUDE_CONFIG_DIR`). [`ccusage`](https://github.com/ccusage/ccusage) only if you choose *Run ccusage* or *Check against ccusage daily*.', 'For `usage/agents`: [`ccusage`](https://github.com/ccusage/ccusage) 20 or newer on the `PATH` (`npm install -g ccusage`).', 'For `usage/accounts`: an API key of each provider you want to see (see *Providers* below). Nothing is asked of a provider without a key.'],
  gitlab: ['[`glab`](https://gitlab.com/gitlab-org/cli) logged in, or a personal access token with `read_api` in the source options.'],
  github: ['[`gh`](https://cli.github.com) logged in (`gh auth login`), or a token in the source options: fine-grained with read access to Actions, Pull requests and Metadata, or classic with `repo` and `read:org` (plus `notifications` for the unread count). GitHub Enterprise Server: set the host.'],
  timesheet: ['[`glab`](https://gitlab.com/gitlab-org/cli) logged in, or a personal access token with `read_api` in the `timesheet/timelogs` source options.', 'For *Left to log*: the `calendar/events` source from [kiosko-plugin-calendar](../kiosko-plugin-calendar) for meetings, and the activity log the aimonitor agent hook writes to `~/.aimonitor/actividad` for agent work.'],
  llm: ['One or more inference servers reachable over HTTP: Ollama, llama.cpp `llama-server` (start it with `--metrics` for tokens/s, queue and KV cache; `/slots` for per-slot state), vLLM, TGI or any OpenAI-compatible server (LM Studio…).', 'Ollama and LM Studio keep no speed figures a monitor can read: for tokens/s, time to first token and the low, turn on the [measuring proxy](#measuring-proxy-ollama-lm-studio) and point your apps at it. Without it, Ollama servers show their loaded models, size, VRAM, context and keep-alive countdown; LM Studio its loaded models.'],
  gpu: ['A GPU and its tool: `nvidia-smi` (NVIDIA driver), `rocm-smi` or `amd-smi` (ROCm), or the amdgpu / i915 / xe drivers for sysfs readings. For another machine: key-based `ssh` to it (the CLIs run there), or a Prometheus URL serving [DCGM exporter](https://github.com/NVIDIA/dcgm-exporter) or [nvidia_gpu_exporter](https://github.com/utkuozdemir/nvidia_gpu_exporter) metrics.'],
  system: ['Works everywhere; CPU temperature and failed units are read on Linux only.'],
  batteries: ['Nothing to set up: whatever the system has is read, the rest is skipped.', 'Linux: UPower (`upower.service`, in every desktop distribution) read with `busctl` (systemd 240 or newer) or the `upower` command; BlueZ for Bluetooth devices UPower misses; `/sys/class/power_supply` for the rest. For the phone: [KDE Connect](https://kdeconnect.kde.org) paired with it, its Battery plugin on.', 'Windows 10 or 11: Windows PowerShell 5.1 (built in). Bluetooth devices show when Windows itself shows their level in Settings → Bluetooth & devices.', 'macOS: `ioreg`, `pmset` and `system_profiler`, built in.'],
  switchbot: ['Linux with BlueZ (`bluetoothd`, in every desktop distribution) and a Bluetooth adapter that does Bluetooth Low Energy (4.0 or newer), turned on; `bluetoothctl` and `busctl` (systemd 240 or newer), both already there. No pairing, hub, SwitchBot account or Home Assistant.', 'The sensors within Bluetooth range of the computer (about 10–20 m indoors, less through walls). macOS: with the Command Line Tools (`xcode-select --install`), and Bluetooth allowed for "Kiosko SwitchBot" in System Settings → Privacy & Security → Bluetooth. Windows: not yet.'],
  electricity: ["Today one provider: Spain's PVPC. Internet access to `apidatos.ree.es` (Red Eléctrica's public REData API, no key). Optionally a free ESIOS token, as a fallback.", "The PVPC is Spain's 2.0TD regulated tariff (most homes on the regulated rate, up to 10 kW). More countries can be added as providers (see *Providers* below)."],
  network: ["Nothing to install: the system's own `ping` (or TCP connections where it can't be used), and `ip`/`iw`/`nmcli` on Linux, `route`/`airport`/`system_profiler` on macOS, `route`/`netsh` on Windows, which usually come with the system (without them the Wi-Fi line is left out).", 'Optional: a Pi-hole (v5 or v6) or AdGuard Home on your network, for the DNS blocker widget.'],
  art: ['Internet access to the museum chosen (see *What it does on your machine*). No keys or accounts: The Met, the Art Institute of Chicago, the Rijksmuseum and the National Palace Museum all open their collections without one.'],
  runners: ['For the runner on this machine: the `docker` (rootful or rootless) or `podman` command, and permission to use it. On Linux, `systemctl` for the cleanup timer.', "Optional: a GitLab access token with `read_api`, a GitHub token, or the runner's metrics endpoint (`listen_address`), for the API figures."],
  chess: ['Nothing to install. A Lichess account is optional (for your rating and your games); the daily puzzle needs none.'],
  world: ['Nothing for the map and the clocks: they are computed on your machine. For the satellite images, internet access to the satellite chosen (see *What it does on your machine*); no keys or accounts.'],
  ntfy: ['An ntfy server: [ntfy.sh](https://ntfy.sh) (nothing to install or sign up for) or your own, and one or more topics; or a [Gotify](https://gotify.net) server and a client token.', 'Something that sends to it: `curl`, Home Assistant, Uptime Kuma, Grafana, GitHub Actions, Proxmox, the ntfy app on your phone… (see *Recipes* below).'],
  share: ["Any of these three, or all of them together. **Kiosko's push API** (Kiosko 0.2.12 and later): a push name made in **Settings → Push**, and something that POSTs to it: `curl`, an iOS Shortcut, Android's HTTP Shortcuts or Tasker (see *Recipes*).", "**An ntfy topic** on [ntfy.sh](https://ntfy.sh) or your own ntfy server, and the ntfy app on your phone, whose share menu sends to it. The ntfy plugin doesn't need to be installed.", '**The Calendar plugin** (`kiosko-plugin-calendar`), for the next call\'s link, when its events carry one (see *The next call\'s link*).'],
  board: ['A board on GitHub Projects, GitLab (a group\'s or a project\'s issue board, gitlab.com or self-managed), Trello or Linear, and read-only access to it: a token, or the `gh` or `glab` command already logged in (see *Getting a token, with the least it needs*).'],
  metrics: [
    'A Prometheus reachable from this machine, or anything that answers its HTTP API: VictoriaMetrics, Thanos Query, Mimir, Cortex. A token, or a user and password, when it sits behind a proxy that asks for one.',
    "For the alerts: Alertmanager (API v2), Mimir's or Cortex's too.",
    "For Grafana panels: Grafana with its image renderer (the `grafana-image-renderer` plugin or service) and a service account token with the Viewer role. The other widgets don't need Grafana.",
  ],
  '3d-printer': [
    'A 3D printer reachable from this machine on your network, running **Klipper with Moonraker** (nothing to set up if this machine is in Moonraker\'s `trusted_clients`; otherwise an API key), **OctoPrint** (an API key from *Settings → Application Keys*) or a **Bambu Lab** printer in LAN only mode (and Developer mode on recent firmware), with its IP address, serial number and LAN access code.',
  ],
  photos: [
    'A folder of JPEG, PNG or WebP photos (subfolders too), or **Immich**: its address and an API key with only `asset.read`, `asset.view`, `album.read` and `memory.read`.',
  ],
  streaming: [
    'Any of the three: **OBS Studio 28 or later** with its WebSocket server on (Tools → WebSocket Server Settings); **Twitch**: the channel, and for live, title and viewers an application of yours at dev.twitch.tv (Client ID and Client Secret; no login of yours); **YouTube**: the channel and a YouTube Data API v3 key.',
  ],
  transit: ['Nothing to sign up for: your place in Settings and one to three stops, picked from the ones around it or by name. Coverage is [Transitous](https://transitous.org)\'s (in Madrid, for example, no Metro de Madrid nor EMT buses).'],
  finance: ['Nothing for currencies (the ECB through Frankfurter) and coins (CoinGecko). For stocks and indices, a provider: a free key from Twelve Data or Finnhub, or Yahoo Finance (no key, but not an official API).'],
  'waiting-room': ['Something that sends the calls: Kiosko\'s push API on this computer (Settings → Push), an MQTT broker, or a queue system that lists its calls as JSON. No sound: screens have none.'],
  uptime: ['Nothing to install: the addresses to check, reachable from this machine; optionally an Uptime Kuma public status page or a Gatus, read as they are.'],
  events: ['Your place in Settings. In the Basque Country and Navarre, nothing to sign up for (Kulturklik and the Basque tourism agenda); anywhere else, and for when tickets go on sale, a free Ticketmaster Discovery API key.'],
  prices: ['Nothing to install, no account, no key: the links of the products to watch, in shops that publish their price in the page\'s structured data. Some shops block programs (behind Cloudflare or Akamai); the plugin says so and never gets round it.'],
  telegram: ['Public channels: nothing (no account, no key). Groups and chats: a bot of yours from @BotFather, its token, and the bot added to them (with Group Privacy off for groups). Your own Telegram account is not used.'],
  flights: ['Your place in Settings, and nothing to sign up for: adsb.lol\'s open ADS-B network with no key (500 questions a day, so the radar estimates positions between them). Optionally a free adsb.lol key for fresher data, or your own ADS-B receiver (readsb, dump1090-fa or tar1090) on the local network.'],
  kindle: ['A jailbroken Kindle on the same network, with a small client that fetches its picture once a minute (see the protocol in docs/protocol.md). Plugged in, for a screen always on.'],
  azure: ['The Azure CLI (`az`) signed in (`az login`) on the computer Kiosko runs on, with read access to the subscriptions to watch. Nothing else: it borrows the CLI\'s token and only reads.'],
  office: ['The agents plugin (its `agents/sessions` source), and optionally the weather plugin for the windows. Model, cost and interns need kiosko-plugin-agents 0.4.0 or later.', 'Optional, each for one thing: kiosko-plugin-calls (you on the phone), kiosko-plugin-homeassistant or kiosko-plugin-switchbot (whether you are home), kiosko-plugin-gitlab or kiosko-plugin-runners (the rack), kiosko-plugin-usage (the coffee pot).'],
  flow: ['The agents plugin (its `agents/sessions` source); cost, tokens and model need kiosko-plugin-agents 0.4.0 or later. Its two-day history lives in RAM and starts again after a reboot; the weekly heat map keeps an hourly summary on disk.'],
  kitchen: ['The agents plugin (its `agents/sessions` source); model, cost and pull requests need kiosko-plugin-agents 0.4.0 or later. Optional: the weather plugin for the window, the calls plugin for the chef on the phone.'],
  aquarium: ['The agents plugin (its `agents/sessions` source); model, cost and pull requests need kiosko-plugin-agents 0.4.0 or later. Optional: the weather plugin (darker water when it rains), the calls plugin.'],
  comics: ['Nothing to install, no account, no key: the strips come from xkcd, Cat and Girl and turnoff.us, whose licences allow showing them, non-commercially, with their author and a link.'],
  daily: ['Nothing to install, no account, no key: Wikiquote, JokeAPI, Wikipedia, Wiktionary and Open Trivia DB, each asked once a day.'],
  sports: ['Nothing to install, no account, no key: Formula 1 from Jolpica (non-commercial use only).'],
  timer: ['Nothing: no network, no account. Its taps start, pause and reset, so they act only on screens whose touch mode is "all" (a finger, the editor\'s Tap or the tap API alike).'],
  sheet: ['A Google Sheet shared by link or published (no account), or an .xlsx or .csv file on the web or on this computer.'],
  ups: ['A UPS watched by NUT (upsd, port 3493) or apcupsd (port 3551) on this computer or on your network, which lets this computer read it.'],
  disks: ['Linux. UDisks2 (in every desktop distribution) gives SMART without root; for *Days without a crash*, a persistent systemd journal and a user in the `adm` or `systemd-journal` group. Optional: `smartctl` for drives UDisks2 does not cover.'],
  shortcuts: ['Nothing to install for opening apps, files and web pages, running commands or locking the screen: the system\'s own `xdg-open` and `loginctl` (Linux), `open` and `pmset` (macOS), `cmd` and `rundll32` (Windows).', 'Music and volume. Linux: `playerctl` (or a player that speaks MPRIS, reached with `gdbus`) and PipeWire\'s `wpctl` or PulseAudio\'s `pactl`. macOS: Spotify or Music, through `osascript`. Windows: the media keys, pressed through Windows PowerShell 5.1 (built in).', 'Muting the microphone: Linux and macOS (not yet on Windows).', 'A touch screen (or a phone or tablet as a browser screen) whose taps act: **Screens → Touch → Everything**.'],
  vitals: ['The `system/vitals` source from [kiosko-plugin-system](../kiosko-plugin-system).'],
  weather: ['Your location in Kiosko → Settings (Open-Meteo, no key needed).'],
  calendar: ['The ICS address of a published calendar (Outlook: *Settings → Calendar → Shared calendars → Publish*; Google: *Secret address in iCal format*). Treat it as a password.'],
  news: ['Internet access to the RSS feeds (Spanish outlets by default; any RSS/Atom feed with images works).'],
  mirror: ['Location in Kiosko → Settings for air quality, earthquakes and the rain radar. *Now playing* reads MPRIS (Linux).'],
  homeassistant: ['Home Assistant reachable from this machine, and a long-lived access token: in Home Assistant, your profile → *Security* → *Long-lived access tokens* → *Create token*. A user that is not an administrator is enough.', 'Node 22 or newer (its built-in WebSocket); no other dependency.'],
  calls: ['Linux with PulseAudio or PipeWire (`pipewire-pulse`) and `pactl`. Elsewhere the source reports `available: false` and the widget says "Calls unavailable".'],
};

/** Modules every plugin gets from the Kiosko that loads it (see core/sdk-resolver.ts): never bundled. */
const HOST = ['@kiosko/sdk', '@loksly/lcd-canvas-kit', '@loksly/weather-astro', '@napi-rs/canvas'];

function importsOf(dir: string): Set<string> {
  const out = new Set<string>();
  const walk = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) walk(join(d, f.name));
      else if (f.name.endsWith('.ts')) for (const m of readFileSync(join(d, f.name), 'utf8').matchAll(/(?:from|import\()\s*'(@[\w.-]+\/[\w.-]+|[a-z][\w.-]*)(?:\/[\w./-]+)?'/g)) out.add(m[1]!);
    }
  };
  walk(join(dir, 'src'));
  return out;
}

const VERSIONS: Record<string, string> = {
  '@kiosko/sdk': `^${VERSION}`,
  '@kiosko/core': `^${VERSION}`,
  '@loksly/agent-sessions': '^0.2.0',
  '@loksly/lcd-canvas-kit': '^0.2.0',
  '@loksly/weather-astro': '^0.2.0',
  '@napi-rs/canvas': '^1.0.10',
  'dejavu-fonts-ttf': '^2.37.3',
  'ical.js': '^2.2.1',
};

function optionRows(f: Field | undefined, prefix = ''): string[] {
  if (!f || f.kind !== 'object') return [];
  const rows: string[] = [];
  for (const [k, sub] of Object.entries(f.props as Record<string, Field>)) {
    const name = `${prefix}${k}`;
    const def = sub.kind === 'string' && sub.secret ? '*(secret)*' : `\`${JSON.stringify(sub.default)}\``;
    const kind = sub.kind === 'enum' ? (sub.values as readonly string[]).map((v) => `\`${v}\``).join(' \\| ') : sub.kind === 'number' && sub.unit === 'ms' ? 'duration (ms)' : sub.kind;
    const label = [L(sub.label), L(sub.help)].filter(Boolean).join('. ');
    if (sub.kind === 'object') rows.push(...optionRows(sub, `${name}.`));
    else rows.push(`| \`${name}\` | ${kind} | ${def.length > 60 ? '…' : def} | ${label.replace(/\|/g, '\\|')} |`);
  }
  return rows;
}

function optionsTable(f: Field | undefined): string {
  const rows = optionRows(f);
  return rows.length ? `| Option | Type | Default | |\n|---|---|---|---|\n${rows.join('\n')}\n` : '*No options.*\n';
}

const ciYml = `name: CI

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

# The plugin is tested against the current Kiosko (SDK, drawing kit, libs),
# checked out next to it the same way plugin development is set up locally:
#   kiosko/  and  kiosko-plugins/<this repo>/
jobs:
  test:
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
    runs-on: \${{ matrix.os }}
    defaults:
      run:
        working-directory: kiosko-plugins/\${{ github.event.repository.name }}
    steps:
      - uses: actions/checkout@v4
        with:
          path: kiosko-plugins/\${{ github.event.repository.name }}
      - uses: actions/checkout@v4
        with:
          repository: \${{ github.repository_owner }}/kiosko
          path: kiosko
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm install --no-audit --no-fund
        working-directory: kiosko
      - run: npm run dev:link
        working-directory: kiosko
      - run: npm run check
      - run: npm test
      - run: npm run build
`;

const auditYml = `name: Audit

# Known vulnerabilities and registry signatures of this plugin's dependencies,
# installed with Kiosko next to it as in development; Kiosko's
# scripts/audit.mjs says what fails. On every pull request and push to main,
# every Monday (a new advisory can appear with no change here), and before
# every npm publish (prepublishOnly).
on:
  push:
    branches: [main]
  pull_request:
  schedule:
    - cron: '23 6 * * 1'
  workflow_dispatch:

permissions:
  contents: read

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          path: kiosko-plugins/\${{ github.event.repository.name }}
      - uses: actions/checkout@v7
        with:
          repository: \${{ github.repository_owner }}/kiosko
          path: kiosko
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm install --no-audit --no-fund --ignore-scripts
        working-directory: kiosko
      - run: node scripts/audit.mjs
        working-directory: kiosko
`;

const buildMjs = `// Bundles the plugin into dist/index.js. What Kiosko itself provides to
// every plugin (the SDK, the drawing kit, the canvas) stays external: the
// host resolves those imports to its own copies at load time.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  conditions: ['source'],
  external: ${JSON.stringify(HOST)},
  legalComments: 'linked',
  banner: { js: "import { createRequire as __pluginRequire } from 'node:module'; const require = __pluginRequire(import.meta.url);" },
  logLevel: 'warning',
});
console.log('dist/index.js');
`;

const tsconfig = {
  compilerOptions: {
    target: 'ES2023',
    module: 'nodenext',
    moduleResolution: 'nodenext',
    lib: ['ES2023'],
    strict: true,
    noUncheckedIndexedAccess: true,
    verbatimModuleSyntax: true,
    erasableSyntaxOnly: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    skipLibCheck: true,
    types: ['node'],
    customConditions: ['source'],
  },
  include: ['src/**/*.ts'],
};

const registry = new Registry();
registry.add(core);
const loaded: { dir: string; def: PluginDefinition }[] = [];
for (const name of readdirSync(pluginsRoot).sort()) {
  const dir = join(pluginsRoot, name);
  if (!name.startsWith('kiosko-plugin-') || !existsSync(join(dir, 'src', 'index.ts'))) continue;
  // A plugin under another licence (kiosko-plugin-doom: GPL, with its own
  // engine build) keeps its package.json, build, LICENSE and README.
  const license = existsSync(join(dir, 'package.json')) ? (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { license?: string }).license : undefined;
  if (license && license !== 'MIT') {
    console.log(`${name}: ${license}, left as it is`);
    continue;
  }
  const def = (await import(pathToFileURL(join(dir, 'src', 'index.ts')).href)).default as PluginDefinition;
  registry.add(def, dir);
  loaded.push({ dir, def });
}

const cfg = normalize({ locale: 'en', theme: 'midnight', location: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid' } });
const theme = themeById('midnight');
const now = Date.parse('2026-11-05T10:42:00');

for (const { dir, def } of loaded) {
  const id = def.id;
  const repo = basename(dir);
  const imports = importsOf(dir);
  const devDependencies: Record<string, string> = { '@kiosko/sdk': VERSIONS['@kiosko/sdk']!, '@types/node': '^24.0.0', esbuild: '^0.25.0', typescript: '^5.9.3' };
  for (const m of imports) if (VERSIONS[m] && m !== '@kiosko/sdk') devDependencies[m] = VERSIONS[m]!;
  // Its tests paint (@kiosko/sdk/testing, the generated check): they need the canvas and the drawing kit.
  devDependencies['@napi-rs/canvas'] = VERSIONS['@napi-rs/canvas']!;
  devDependencies['@loksly/lcd-canvas-kit'] = VERSIONS['@loksly/lcd-canvas-kit']!;
  // And the panel's own fonts, which they paint with.
  devDependencies['dejavu-fonts-ttf'] = VERSIONS['dejavu-fonts-ttf']!;
  const old = existsSync(join(dir, 'package.json')) ? (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { description?: string }) : {};
  const pkg = {
    name: repo,
    version: VERSION,
    description: old.description ?? L(def.description),
    type: 'module',
    license: 'MIT',
    author: 'Loksly',
    keywords: ['kiosko', 'kiosko-plugin', 'lcd', 'widgets', ...new Set((def.widgets ?? []).map((w) => w.category ?? 'info'))],
    homepage: `https://github.com/${owner}/${repo}#readme`,
    repository: { type: 'git', url: `git+https://github.com/${owner}/${repo}.git` },
    bugs: { url: `https://github.com/${owner}/${repo}/issues` },
    exports: { '.': { source: './src/index.ts', default: './dist/index.js' } },
    // Read before its code runs: an incompatible Kiosko (or system) refuses it.
    kiosko: { plugin: './dist/index.js', id, sdk: def.sdk ?? SDK_RANGE, ...(def.languages ? { languages: def.languages } : {}), manifest: './kiosko-manifest.json' },
    ...(def.platforms ? { os: def.platforms } : {}),
    files: ['dist', 'docs', 'kiosko-manifest.json', 'README.md', 'LICENSE'],
    engines: { node: '>=22.18' },
    scripts: {
      build: 'node build.mjs',
      test: 'node --conditions=source --test "src/**/*.test.ts"',
      check: 'tsc -p tsconfig.json',
      prepublishOnly: 'node ../../kiosko/scripts/audit.mjs --fresh && npm run build',
    },
    peerDependencies: { '@kiosko/sdk': def.sdk ?? SDK_RANGE },
    devDependencies: Object.fromEntries(Object.entries(devDependencies).sort()),
  };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(dir, 'build.mjs'), buildMjs);
  writeFileSync(join(dir, 'tsconfig.json'), `${JSON.stringify(tsconfig, null, 2)}\n`);
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\ndist/\n*.log\n.DS_Store\n');
  writeFileSync(join(dir, 'LICENSE'), readFileSync(join(root, 'LICENSE'), 'utf8'));
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), ciYml);
  writeFileSync(join(dir, '.github', 'workflows', 'audit.yml'), auditYml);
  writeFileSync(join(dir, 'src', 'kiosko-check.test.ts'), checkTest);

  // Screenshots, painted with demo data by Kiosko's own compositor.
  mkdirSync(join(dir, 'docs'), { recursive: true });
  const shots: string[] = [];
  for (const w of def.widgets ?? []) {
    const pref = w.size?.preferred ?? { w: 480, h: 300 };
    const width = Math.min(1920, pref.w);
    const height = Math.min(720, pref.h);
    const r = composeWidget({ cfg, registry, theme, type: `${id}/${w.id}`, width, height, now, ...(w.chrome === 'bare' ? {} : { title: L(w.name) }) });
    writeFileSync(join(dir, 'docs', `${w.id}.png`), r.canvas.toBuffer('image/png'));
    shots.push(`![${L(w.name)}](docs/${w.id}.png)`);
  }

  const widgets = (def.widgets ?? []).map((w) => `### ${L(w.name)} — \`${id}/${w.id}\`

${L(w.description)}

![${L(w.name)}](docs/${w.id}.png)

${w.sources?.length ? `Uses: ${w.sources.map((s) => `\`${s}\``).join(', ')}.\n\n` : ''}${optionsTable(w.options)}`);
  const sources = (def.sources ?? []).map((s) => `### ${L(s.name)} — \`${id}/${s.id}\`

${L(s.description)}${s.intervalMs ? ` Read every ${s.intervalMs >= 60_000 ? `${s.intervalMs / 60_000} min` : `${s.intervalMs / 1000} s`} while a widget uses it.` : ''} Options are set once in Kiosko → Settings → Data sources.

${optionsTable(s.options)}`);
  const interludes = (def.interludes ?? []).map((i) => `### ${L(i.name)} — \`${id}/${i.id}\`

${L(i.description)} Add it in Kiosko → Screens → Interludes.

${optionsTable(i.options)}`);
  // The store's record, next to package.json (`kiosko plugins manifest` writes the same).
  const screenshots = Object.fromEntries((def.widgets ?? []).map((w) => [w.id, `docs/${w.id}.png`]));
  writeFileSync(join(dir, 'kiosko-manifest.json'), `${JSON.stringify(pluginManifest(def, { pkg, screenshots }), null, 2)}\n`);
  const req = REQUIREMENTS[id] ?? [];
  // Hand-written notes the definition can't say (how gestures work, an API key's limits): kept as they are.
  const extra = existsSync(join(dir, 'docs', 'README-extra.md')) ? readFileSync(join(dir, 'docs', 'README-extra.md'), 'utf8').trim() : '';
  const needs = [...(def.requires ?? []).map((t) => `- Needs \`${t}\` from [kiosko-plugin-${t.split('/')[0]}](../kiosko-plugin-${t.split('/')[0]}).`), ...(def.optional ?? []).map((t) => `- Uses \`${t}\` from [kiosko-plugin-${t.split('/')[0]}](../kiosko-plugin-${t.split('/')[0]}) when it is there.`)];
  const readme = `# ${repo}

${L(def.description)}

A plugin for [Kiosko](https://github.com/${owner}/kiosko), the widget mosaic for small USB LCD panels.

${shots[0] ?? ''}

## Install

In Kiosko, **Plugins → Install from npm** → \`${repo}\`, then restart Kiosko. Or from a terminal:

\`\`\`sh
npm install --prefix ~/.config/kiosko/plugins ${repo}
\`\`\`

(macOS: \`~/Library/Application Support/Kiosko/plugins\`, Windows: \`%APPDATA%\\Kiosko\\plugins\`.)
${req.length ? `\n## Requirements\n\n${req.map((r) => `- ${r}`).join('\n')}\n` : ''}
## What it does on your machine

${permissionLines(def).map((l) => `- ${l}`).join('\n')}
${needs.length ? `\n${needs.join('\n')}\n` : ''}
${widgets.length ? `## Widgets\n\n${widgets.join('\n')}` : ''}
${sources.length ? `## Data sources\n\n${sources.join('\n')}` : ''}
${interludes.length ? `## Interludes\n\n${interludes.join('\n')}` : ''}
${extra ? `${extra}\n` : ''}
## Development

\`\`\`sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
\`\`\`

To try it in a running Kiosko without publishing: \`kiosko plugins link .\` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(\`kiosko/\` and \`kiosko-plugins/${repo}/\`) and run \`npm install\` in
\`kiosko/\`; its workspaces link every plugin found in \`../kiosko-plugins\`.

## License

MIT
`;
  writeFileSync(join(dir, 'README.md'), readme.replace(/\n{3,}/g, '\n\n'));
  console.log(`${repo}: ${(def.widgets ?? []).length} widgets, ${(def.sources ?? []).length} sources, ${(def.interludes ?? []).length} interludes`);
}
