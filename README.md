<img src="brand/mascot/renders/hello.png" align="right" width="150" alt="Kioskito, Kiosko's mascot: a little orange panel with legs, waving" />

# Kiosko

**A widget mosaic for small always-on screens**: USB LCD panels (1920×462
bars, square AIO screens, cheap 320×240 displays), small Wi-Fi screens running
Kiosko's own ESP32 firmware, and any browser on your network: an old phone or
tablet, a TV with a Fire TV Stick or a Chromecast. Lay out widgets on a grid
with a visual editor, stack them so they take turns, and let a tiny daemon
keep every screen up to date.

**No panel? An old phone or tablet is enough**: [start with what you
have](#no-panel-start-with-an-old-phone).

> 🇪🇸 Documento de diseño en castellano: [docs/es/plan.md](docs/es/plan.md)

[![A bar-shaped USB panel on a desk, seen in 3D, its widgets alive: the cats room and a stack of cards taking turns](docs/img/panel-3d.webp)](https://kioskolcd.dev/)

![The Kiosko editor: a 1920×462 panel with the cats room and a stack of cards](docs/img/editor-cats.jpg)

- **Visual editor in your browser.** Drag widgets onto a to-scale picture of
  your panel, resize them on the grid, drop one onto another to stack them.
  What you see is painted by the same code that paints the panel.
- **Plugins all the way down.** Every widget, data source and full-screen
  animation is a plugin with the same small contract. Write one in a single
  file; no build step, no `npm install`.
- **Made for LCDs that stay on.** Event-driven repaints (no fixed frame rate),
  identical frames are never re-sent, pixel shift against burn-in, black
  panel when everything is idle, a semaphore palette where darkness is the
  normal state.
- **Many kinds of screen, one config.** USB panels, ESP32 Wi-Fi screens with
  Kiosko's firmware, and browsers on your network (phones, tablets, TVs),
  paired once with the code they show and fed encrypted frames, over HTTPS
  where the network asks for it. Each screen has its own pages; phones and
  tablets take a tap, and a widget can answer it. See [the
  connections](#quick-start) below.
- **Seen from across the room.** Pages that come up by themselves (a game or
  OBS open, a call, a time window), and full-screen alerts for what can't
  wait (a door left open, a failed print, a service down) that leave the
  panel by themselves after a while and don't come back once seen.
- **The editor runs anywhere, and so does the panel (USB, experimental).** The
  editor, the server and the painting run on Linux, macOS and Windows (Node.js
  and a browser; fonts are bundled so a frame is pixel-identical on every OS),
  and **Windows has an installer** that needs no Node.js ([below](#windows)).
  The **USB** connection drives LY panels (bar-shaped ones such as the
  Thermalright Trofeo Vision 9.16) from Node itself, with no Python and no
  `trcc`; see [docs/usb.md](docs/usb.md) for what each OS needs. The other
  connections (`trcc serve`, frame files) still work and are the ones tested
  on a real panel for months.
- **In five languages.** The editor, the widgets and the user guides speak English,
  Spanish, German and Traditional and Simplified Chinese; rises and falls are
  painted red or green as is the custom where you are.

| | |
|---|---|
| ![AI agent sessions dashboard](docs/img/editor-dashboard.jpg) | ![News page, light editor theme](docs/img/editor-news-light.jpg) |
| ![A 480×480 square panel](docs/img/editor-square.jpg) | ![Plugins page](docs/img/plugins.jpg) |

## No panel? Start with an old phone

Most people have a spare phone or tablet in a drawer, and that is all
Kiosko needs to show something. On the computer that will run it:

```sh
npm install -g kiosko     # Node.js 22.18 or newer
kiosko start --open       # the editor opens at http://127.0.0.1:7420
```

On Windows you can use [the installer](#windows) instead, with no Node.js.
The editor opens on a setup wizard: finish it or skip it, then:

1. In the editor, **Screens → Network screens (browsers)**, and flip its
   switch on. The card shows an address such as `http://192.168.1.20:7429/`
   and its QR code.
2. On the phone, on the same Wi-Fi, open that address (or scan the code).
   It shows a 6-digit code.
3. In the editor, **Screens → Add screen → Browser (tablet, phone…)**, pick
   the phone (the 4 characters under its code tell it apart) and type the
   code. The phone shows its first page at once; tap it to go full screen.
4. Open that screen in the **Editor** and drag widgets onto it: the clock,
   the weather, your calendar, your AI agents, Home Assistant… The phone
   changes as you do.

The phone talks only to a small second server that serves the screen page;
the editor itself stays on this computer. Plug the phone in and leave it on a
stand: it reconnects by itself after it sleeps or the Wi-Fi drops. A TV with
a Fire TV Stick or a Chromecast works the same way. More in
[docs/browser-screens.md](docs/browser-screens.md) (firewall, HTTPS, touch,
sound). USB panels and ESP32 screens come later, in the same editor.

A phone on charge day and night wears its battery: turn on its charge limit
if it has one (80–85 %), or charge it from a smart plug that Home Assistant
switches by the phone's battery level
([battery care](docs/browser-screens.md#battery-care)). On an AMOLED screen,
turn on *Pixel shift* on the screen's **Picture** tab and prefer a dark
theme, so nothing burns in
([AMOLED screens](docs/browser-screens.md#amoled-screens)).

## Meet Kioskito

Kioskito is Kiosko's mascot: a little panel that walks. Every time Kiosko
starts, it switches each panel on. It walks in still asleep, plugs the panel in,
and wakes up as the logo lights. Then it waves.

![Kioskito walks onto a 1920×462 panel, plugs it in, the Kiosko logo lights up and it waves](docs/img/kioskito-boot.webp)

It also greets you in the editor and in the setup wizard. Kioskito comes as
stickers and as a figure you can 3D-print. [brand/mascot](brand/mascot/README.md)
has the character sheet, the files and the rules for using it. Set
`bootAnimation: false` if your panels should go straight to their pages.

## Try it in your browser

**<https://kioskolcd.dev/>** tells it in a minute, in 3D: it opens on every
kind of screen Kiosko shows on, each painted live; scroll and the panel is
left alone, turns, shows the editor composing a page on it and becomes a
stack of three. Drop a `config.json` on that page (yours, or one an assistant
wrote for you) and the panel shows its pages, one panel for each screen; the
file is read in your browser and goes nowhere. Every plugin is in the
[store](https://kioskolcd.dev/store/), and every widget in the
[gallery](https://kioskolcd.dev/gallery/).

**<https://kioskolcd.dev/demo/>**: the real editor, running entirely in your
browser with sample data. Lay out the sample screens, add widgets, switch
themes and languages; nothing is installed and your changes stay in that
browser. What needs a machine (a real panel, plugins from npm, live data) is
switched off there.

**<https://kioskolcd.dev/demo/3d/>**: a panel in 3D with those sample screens
running on it, painted live by the same code, widget animations and
interludes included. Drag to look around; `?panels=3` stacks three,
`?widget=cats/room` shows one widget alone and the *Record* button saves a
video. `scripts/panel3d-film.mjs` takes pictures and films from the command
line, for a plugin's README.

## Try it in 30 seconds

```sh
git clone https://github.com/kiosko-lcd/kiosko && cd kiosko
npm install
npm run web:build
node --conditions=source packages/server/src/cli.ts start --sandbox --sandbox-config examples/showcase.json --demo --open
```

`--demo` paints every widget with sample data and reads nothing from your
machine, so you can explore the editor before connecting a panel. `--sandbox`
keeps everything it writes in a temp folder of its own, away from a Kiosko
you may already run (see [Sandbox mode](docs/sandbox.md)).

## Quick start

```sh
npm install -g kiosko     # Node.js 22.18 or newer
kiosko start --open           # editor at http://127.0.0.1:7420
kiosko service install        # optional: start it with your session
kiosko tray install           # optional: Kioskito in the tray or menu bar (docs/tray.md)
```

### Windows

No Node.js needed: download `Kiosko-Setup-<version>-x64.exe` from the
[latest release](https://github.com/kiosko-lcd/kiosko/releases/latest), run it
(per user, no administrator) and open **Kiosko** from the Start menu. The
installer can start Kiosko when you sign in and add the `kiosko` command to
your `PATH`; uninstalling keeps your settings. It is not code-signed yet, so
SmartScreen may warn: *More info → Run anyway*. Panels over USB need the WinUSB
driver once: see [docs/usb.md](docs/usb.md). `npm install -g kiosko` works on
Windows too.

### Docker

On a home server, a NAS or a Raspberry Pi (Linux, `amd64` or `arm64`):

```sh
docker run -d --name kiosko --restart unless-stopped --network host \
  -v kiosko-data:/data ghcr.io/kiosko-lcd/kiosko:latest
```

The editor is at http://127.0.0.1:7420/ on that machine (over SSH from
yours: `ssh -N -L 7420:127.0.0.1:7420 you@server`). USB panels, Compose,
updating and what a container can't see: [docs/docker.md](docs/docker.md).

From a clone: `npm install && npm run dev`.

### Updating

Kiosko asks npm once a day whether there is a newer Kiosko (and newer
plugins; `KIOSKO_NO_UPDATE_CHECK=1` turns it off). When there is, the editor
says so in its top bar (close it and it stays quiet until the next version)
and **Plugins → Updates** shows what's new (the GitHub release notes; where
GitHub can't be reached, the versions on npm), which plugin updates were
waiting for it, and what to do for the way this Kiosko was installed:

| Installed with | By hand | From the editor |
|---|---|---|
| **npm**, Linux / macOS | `npm install -g kiosko@<version>` (with `--registry` when yours isn't npm's, e.g. npmmirror), then restart | **Update Kiosko** |
| **npm**, Windows | stop Kiosko, `npm install -g kiosko@<version>`, start it | — (Windows keeps a running Kiosko's files open) |
| **Windows installer** | run that version's `Kiosko-Setup-<version>-x64.exe` from the [release](https://github.com/kiosko-lcd/kiosko/releases) | **Update Kiosko** |
| **a clone** | `git pull && npm install && npm run web:build`, then restart | — |
| **Docker** | `docker pull ghcr.io/kiosko-lcd/kiosko:<version>` and recreate the container ([docs/docker.md](docs/docker.md#updating)) | — (a new version is a new image) |

**Update Kiosko** never runs on its own: it starts with your click and runs
one update at a time. With npm it installs that exact version with your npm
and registry into the folder this Kiosko runs from, checks that the new one
starts (`kiosko --version`) and loads your plugins (`kiosko self-check`), and
only then restarts: through `systemctl --user` or `launchctl` when Kiosko is
your session service, otherwise by starting the new one and stopping once it
answers (if it doesn't, the running one carries on). If anything fails, the
version you had is installed again and the editor says why. Started from a
terminal, it installs and asks you to restart it. With the Windows installer
it downloads the release's `.exe`, checks it against the release's `.sha256`
and runs it only after you confirm (silently for a per-user install, with the
options you chose when you installed; the wizard otherwise); the installer
stops Kiosko and starts it again. Every step goes to **Activity**, and the
editor reconnects to the new version by itself.

A first run looks for the panels connected (USB and `trcc serve`) and makes a
screen for each, with what works on any machine with nothing to set up (the
time and date, the computer's vitals; your AI agents and the cats room only if
agents are in use here), so the panels light up at once; with none found, a
virtual screen to play with. Each panel plays a short animation of the Kiosko
mark when Kiosko starts (Settings can turn it off) and, until the setup is
done, a card saying how to open the editor. The editor then opens on a
**setup wizard** (language, your panels, what to show with live previews, place
and theme) that starts from those screens; skip it and set things up yourself,
or run it again from **Settings → General → Setup**. By hand, go to **Screens →
Add screen**, pick your panel model and its connection:

| Connection | When |
|---|---|
| **Virtual** | No hardware: the editor shows it, nothing else. |
| **USB** | LY panels (0416:5408 / 5409) straight from Kiosko: Linux, macOS, Windows. Experimental; [needs a udev rule or the WinUSB driver](docs/usb.md). |
| **trcc serve** | Linux with [thermalright-trcc-linux](https://github.com/Lexonight1/thermalright-trcc-linux) running `trcc serve`. |
| **Frame file** | Kiosko writes `frame.jpg` atomically; an external sender (e.g. one bound to a USB serial number, for several identical panels) pushes it to the glass. With `presence` (a USB serial, or a heartbeat file the sender touches) a screen whose panel is unplugged is paused and costs no CPU: see [docs/usb.md](docs/usb.md#unplugged-panels-pause-their-screen-presence). |
| **Remote screen** | A small Wi-Fi display running [Kiosko's screen firmware](firmware/esp32-screen) (Waveshare ESP32-C6-LCD-1.47 for now): found on the network, paired once with the code it shows, frames over an encrypted session. Experimental; see the [guide](docs/remote-screens.md) and the [protocol](docs/remote-screen.md). |
| **Browser** | Any browser on the LAN (an old phone or tablet, a TV with a Fire TV Stick or a Chromecast with Google TV, a Raspberry Pi) showing a screen full-screen: it opens a page of a second, separate server (off by default; the editor stays on 127.0.0.1), is paired once with the code it shows, and gets frames over an encrypted WebSocket, over HTTPS where the network asks for it; it follows the device's size and orientation, and takes a tap. Experimental; see the [guide](docs/browser-screens.md). |

**Home Assistant**: Kiosko can show up there as a device per screen (over
MQTT), with its page to choose, a switch to turn it off and a button per
interlude, for your automations: see [docs/homeassistant.md](docs/homeassistant.md).

**Any JSON, and pushes from your scripts**: the JSON widgets show a value
from any URL that answers JSON, and `curl -X POST … /api/push/<name>` puts
what a script, cron or CI says on the panel, with no plugin to write: see
[docs/rest-webhook.md](docs/rest-webhook.md).

## Concepts

```
screen      one physical panel (or a virtual one): size, rotation, connection
└─ page     a layout; several pages take turns, one is pinned, or one comes up by itself (a game open, a call)
   └─ tile  a rectangle of grid cells
      └─ widgets  a stack: they take turns; an urgent one keeps the tile (unless you say otherwise)
interlude   a full-screen animation every N minutes (against the wall clock)
source      shared data (agent sessions, CPU, weather…) read once for all widgets
```

The grid is fixed (a panel doesn't scroll): 24×6 cells on a 1920×462 panel,
6×6 on a 480×480. Moving a tile pushes the others along the page's *gravity*
(free, up, or left for wide strips); a move that would push something off the
panel is refused rather than losing a tile. **Auto-arrange** packs everything
masonry-style.

**Pages that come up by themselves.** A page can take the screen over while a
game or OBS is open, while you are in a call, in a time window or when one of
its widgets is urgent, and give it back to the turns afterwards: *Show this
page when…* in the page's settings. See [docs/pages.md](docs/pages.md).

**Portrait panels.** Stand a strip on its side and pick *Screens → Connection →
Orientation → Portrait*: you design a 462×1920 picture (6×24 cells) and Kiosko turns it for
the panel. The pages turn with it: columns become bands, top to bottom, and a
summary strip across the top stays across the top; the page templates have
portrait versions of their own. If the picture comes out upside down, *Turn
180°*. In `config.json` that is `"width": 462, "height": 1920, "rotate": 90`
(or 270): `width` × `height` are the picture as you see it, `rotate` how the
panel is mounted.

## Let an AI write your config

Everything lives in one `config.json`, described by a JSON Schema at a stable
address: **<https://kioskolcd.dev/schema/v1/config.json>**. Kiosko writes it
as `"$schema"` at the top of the file, so editors validate and complete it,
and you can point an AI assistant at it: "write a Kiosko config.json for a
1920×462 panel with my next meeting, GitLab reviews and the news, following
this schema". Then check it and review it before it's used:

```sh
kiosko config validate ai-config.json          # errors with JSON paths, ready to paste back to the AI
kiosko config import ai-config.json            # dry run: changes, a PNG per page, risky values, secrets
kiosko config import ai-config.json --apply    # backs up the current config, then uses the new one
```

The review lists every value that **runs a program, contacts a host or reads
a path**, marking the ones your current config doesn't have; nothing runs
while you look (previews paint sample data). Secrets left empty or as
placeholders keep your current values, and never follow a changed host. With
`--apply`, a running Kiosko takes the new config at once. Details:
[docs/config-schema.md](docs/config-schema.md).

### Several panels on Windows, set up by an agent

An AI agent (Claude Code, Codex…) can take a Windows PC with several Thermalright
panels from nothing to "each panel shows its own screen". One step needs a person
at the keyboard (the USB driver, once per panel); the rest is commands an agent
can run in PowerShell.

1. **Install Kiosko** (agent). Download `Kiosko-Setup-<version>-x64.exe` from the
   [latest release](https://github.com/kiosko-lcd/kiosko/releases/latest) and run it
   silently, with the tasks "start when I sign in" and "add `kiosko` to PATH":

   ```powershell
   .\Kiosko-Setup-0.2.36-x64.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=service,tray,path
   ```

   Open a new terminal afterwards so `kiosko` is on the `PATH` (or use
   `npm install -g kiosko`, Node.js 22.18 or newer). The service starts with a sample
   screen that shows in the editor only, so it holds no panel yet.
2. **Install the WinUSB driver on each panel** (you, once, as administrator).
   Windows' own driver stands between Kiosko and the panel. With
   [Zadig](https://zadig.akeo.ie): *Options → List All Devices*, pick the panel
   (USB ID `0416:5408` or `0416:5409`), choose **WinUSB**, *Replace Driver*. The
   official Thermalright software stops seeing that panel (restore its driver from
   Device Manager if you need it back). An agent can't click this for you.
3. **List the panels** (agent). The serial number is what tells identical panels
   apart, and it follows the panel when you move it to another USB port:

   ```powershell
   kiosko usb
   # LY panel 5408 at 3-7, serial 202592047DAE
   # LY panel 5408 at 3-15, serial 20258AAB7F4F
   ```

   A panel listed as `(unreadable)` or with `LIBUSB_ERROR_NOT_SUPPORTED` still needs
   step 2. If a panel is missing, check the cable and the hub.
4. **Try each panel** (agent), before giving it to a screen. It paints Kiosko's
   sample screen on it for ten seconds and says `ok` once frames go out:

   ```powershell
   kiosko usb test --serial 202592047DAE --rotate 180 --seconds 10
   ```

   The Trofeo Vision wants `--rotate 180`; when a screen's picture would come out upside
   down for what the panel's firmware expects, Kiosko says so in the editor's *Activity*
   log. Standing it on its side (portrait) is a quarter turn from that: 90 or 270.
5. **Write the config** (agent): one `screens[]` entry per panel in
   `%APPDATA%\Kiosko\config.json`, each with `"device": { "driver": "usb", "serial": "…" }`.
   Start from the screen Kiosko wrote on its first run, or from this one (it is
   checked with `kiosko config validate`):

   ```json
   {
     "$schema": "https://kioskolcd.dev/schema/v1/config.json",
     "version": 1,
     "screens": [
       {
         "id": "panel-1", "name": "Panel 1", "width": 1920, "height": 462, "rotate": 180,
         "device": { "driver": "usb", "serial": "2025ECF47BED" },
         "pages": [{ "id": "p1-home", "name": "Home", "tiles": [
           { "id": "p1-clock", "x": 0, "y": 0, "w": 24, "h": 6, "widgets": [{ "id": "p1-clock-w", "type": "core/clock", "options": {} }] }
         ] }]
       },
       {
         "id": "panel-2", "name": "Panel 2", "width": 1920, "height": 462, "rotate": 180,
         "device": { "driver": "usb", "serial": "20258AAB7F4F" },
         "pages": [{ "id": "p2-home", "name": "Home", "tiles": [
           { "id": "p2-note", "x": 0, "y": 0, "w": 24, "h": 6, "widgets": [{ "id": "p2-note-w", "type": "core/text", "options": { "text": "Hello from panel 2" } }] }
         ] }]
       }
     ]
   }
   ```

   Every `id` (screens, pages, tiles and widgets) must be unique in the **whole**
   file, not per screen. `kiosko config schema` prints every widget the installed
   plugins offer, and the [config schema](docs/config-schema.md) explains the rest.
6. **Check and apply** (agent). `validate` exits with an error and JSON paths to
   paste back to the model; `import --apply` backs up the current config and a
   running Kiosko takes the new one at once:

   ```powershell
   kiosko config validate config.json
   kiosko config import config.json --apply
   ```

7. **Make sure it stays up** (agent). `kiosko service install` starts Kiosko at
   sign-in (skip it if the installer already did); `kiosko doctor` lists the panels
   and the screens; the editor, at <http://127.0.0.1:7420/>, shows each screen's
   connection in green once frames are going out. The log is `%APPDATA%\Kiosko\kiosko.log`.

A prompt that works: *"Install Kiosko on this Windows PC with the silent installer
from github.com/kiosko-lcd/kiosko/releases/latest. When I have put the WinUSB
driver on my panels, list them with `kiosko usb`, test each one, and write a
config.json with one screen per panel (serial in `device`, rotate 180), following
https://kioskolcd.dev/schema/v1/config.json. Validate it with
`kiosko config validate` before applying it."*

Good to know: a panel serves **one program at a time** (close the manufacturer's
software and any `trcc` or sender); a serial that isn't plugged in is waited for,
never swapped for another panel; and the firmware drops frames over about 500 KB,
so Kiosko re-encodes bigger ones at a lower JPEG quality (`maxBytes`, per screen).
The USB connection is **experimental**: panel output is verified on Linux, and on
Windows the installer, the service and the panel listing are, but a panel under
WinUSB has not been driven yet. More in [docs/usb.md](docs/usb.md).

### Monitoring GPUs and tokens per second on Windows, set up by an agent

The same agent can put the state of your AI box on a panel: GPU temperature, load
and VRAM (the `gpu` plugin) and tokens per second, loaded models and queues of your
local LLM servers (the `llm` plugin). Both ship with the installer (and come with
`npm install -g kiosko`), so there is nothing extra to install: `kiosko doctor` lists
`gpu` and `llm` on its `plugins` line.

1. **GPUs.** With the default `auto` back end Kiosko runs `nvidia-smi`, which the
   NVIDIA driver installs on Windows. Check it first:

   ```powershell
   nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total --format=csv
   ```

   `rocm-smi`, `amd-smi` and the sysfs readings are Linux only, so **AMD and Intel
   GPUs can't be read locally on Windows**. Read them from another machine instead:
   set `ssh` to a Linux host with key login (`ssh -o BatchMode=yes` is used, so no
   password prompts) or `url` to a Prometheus exporter ([DCGM
   exporter](https://github.com/NVIDIA/dcgm-exporter) or
   [nvidia_gpu_exporter](https://github.com/utkuozdemir/nvidia_gpu_exporter), both
   NVIDIA). Per-process VRAM comes from `nvidia-smi` too and can come out empty on
   Windows.
2. **Tokens per second.** What a server can tell Kiosko depends on the server:

   | Server | `kind` | Usual address | Gives |
   |---|---|---|---|
   | llama.cpp `llama-server --metrics` | `llamacpp` | `http://127.0.0.1:8080` | tokens/s, queue, KV cache, loaded model (rates are computed between reads of its counters) |
   | vLLM | `vllm` | `http://127.0.0.1:8000` | tokens/s, queue, KV cache (from its `/metrics`) |
   | Hugging Face TGI | `tgi` | where you run it | what its metrics expose |
   | Ollama | `ollama` | `http://127.0.0.1:11434` | loaded models, VRAM, keep-alive; **no tokens/s** (Ollama doesn't expose it) |
   | LM Studio, any OpenAI-compatible | `openai` | `http://127.0.0.1:1234` | model list, up or down |

   Check that the server answers (`curl.exe http://127.0.0.1:8080/metrics` for
   llama.cpp). If the user wants tokens/s and only runs Ollama, say so: the widgets
   will show it as loaded but without a rate.
3. **Configure it** (agent). The sources are set once under `sources`, the widgets go
   in a screen's tiles (`gpu/cards`, `gpu/vram`, `gpu/history`; `llm/throughput`,
   `llm/models`, `llm/queue`, `llm/status`). This one is checked with
   `kiosko config validate`; use the serial `kiosko usb` printed (or
   `{ "driver": "virtual" }` to look at it in the editor first):

   ```json
   {
     "$schema": "https://kioskolcd.dev/schema/v1/config.json",
     "version": 1,
     "sources": {
       "gpu/devices": { "backend": "nvidia" },
       "llm/servers": {
         "endpoints": [
           { "name": "ollama", "kind": "ollama", "url": "http://127.0.0.1:11434" },
           { "name": "llama.cpp", "kind": "llamacpp", "url": "http://127.0.0.1:8080" }
         ]
       }
     },
     "screens": [
       {
         "id": "ai-box", "name": "AI box", "width": 1920, "height": 462, "rotate": 180,
         "device": { "driver": "usb", "serial": "2025ECF47BED" },
         "pages": [{
           "id": "ai-home", "name": "AI", "tiles": [
             { "id": "ai-gpu", "x": 0, "y": 0, "w": 12, "h": 6, "widgets": [{ "id": "ai-gpu-w", "type": "gpu/cards", "options": {} }] },
             { "id": "ai-tps", "x": 12, "y": 0, "w": 12, "h": 6, "widgets": [
               { "id": "ai-tps-w", "type": "llm/throughput", "options": {} },
               { "id": "ai-queue-w", "type": "llm/queue", "options": {} }
             ] }
           ]
         }]
       }
     ]
   }
   ```

   Apply it as in steps 6 and 7 above (`kiosko config validate`, then
   `kiosko config import config.json --apply`). The sources' options also live in
   the editor, under **Settings → Data sources**.
4. **See it without looking at the panel.** `kiosko render --page AI --live --out ai.png`
   paints that page with the real data and writes a PNG: an agent can open it to
   check that the GPUs and the rates show up. When something is missing the tile says
   why, in the system's language: on a PC without an NVIDIA GPU the GPU tile reads
   "no GPU: nvidia-smi not found", and each server that doesn't answer is marked
   "down". The editor's *Activity* log has the details.

A prompt that works: *"On this Windows PC, install Kiosko with the silent installer
from github.com/kiosko-lcd/kiosko/releases/latest. I run llama.cpp on port 8080 with
`--metrics` and have an NVIDIA GPU. Write a config.json for my panel (serial from
`kiosko usb`) with the GPU cards and tokens per second, following
https://kioskolcd.dev/schema/v1/config.json, validate it with
`kiosko config validate` and apply it. Then render the page with `--live` and tell
me what it shows."*

What is verified: the `gpu` and `llm` plugins load on Windows (`kiosko doctor` lists
them) and the config above passes `kiosko config validate`. Reading a real NVIDIA GPU
on Windows has not been tried (the test machine had none), and the readers of both
plugins are covered by their own tests on sample output, not by a live run of
llama.cpp or vLLM on Windows.

## Plugins

Two plugins ship inside Kiosko: `core` (clock, calendar day, text note,
list, picture) and `legacy` (runs [aimonitor](https://github.com/Loksly/aimonitor)
custom modules unchanged). The official ones live in their own repositories
and come with `npm install -g kiosko`; add or remove them from the
editor's **Plugins** page or with `kiosko plugins add <id>`.

| Plugin | Gives you |
|---|---|
| [agents](https://github.com/kiosko-lcd/kiosko-plugin-agents) | Claude Code / Gemini CLI sessions as tiles that light up when they need you, a status strip, and the 8-bit runner interlude |
| [cats](https://github.com/kiosko-lcd/kiosko-plugin-cats) | the cats room: each agent session is a cat; whatever needs you walks to the front |
| [usage](https://github.com/kiosko-lcd/kiosko-plugin-usage) | Claude usage, counted incrementally from Claude Code's own logs (no ccusage needed for Claude; ccusage for Codex, Gemini and other agents): limit windows, tokens by model, 5-hour block spend |
| [system](https://github.com/kiosko-lcd/kiosko-plugin-system), [vitals](https://github.com/kiosko-lcd/kiosko-plugin-vitals) | CPU, cores, temperature, RAM, disks, failed units |
| [weather](https://github.com/kiosko-lcd/kiosko-plugin-weather) | current weather and forecast (Open-Meteo, no key) |
| [calendar](https://github.com/kiosko-lcd/kiosko-plugin-calendar) | next meeting countdown and today's agenda from published ICS calendars |
| [news](https://github.com/kiosko-lcd/kiosko-plugin-news) | headlines from RSS feeds with press photos, grouped across outlets |
| [mirror](https://github.com/kiosko-lcd/kiosko-plugin-mirror) | countdown, compliments, tasks, now playing, on this day, air quality, earthquakes, rain radar |
| [gitlab](https://github.com/kiosko-lcd/kiosko-plugin-gitlab) | pipelines and merge requests waiting for your review |
| [github](https://github.com/kiosko-lcd/kiosko-plugin-github) | your Actions runs, the pull requests waiting for your review and your own |
| [calls](https://github.com/kiosko-lcd/kiosko-plugin-calls) | an on-air light while you are in a video call, detected by the open microphone, even muted |
| [timesheet](https://github.com/kiosko-lcd/kiosko-plugin-timesheet) | hours logged in GitLab, yours and your group's, and what is still left to log today |
| [llm](https://github.com/kiosko-lcd/kiosko-plugin-llm) | your local LLM servers: tokens per second (the slow end and the time to first token too), loaded models and request queues |
| [gpu](https://github.com/kiosko-lcd/kiosko-plugin-gpu) | the GPUs of your AI box: temperature, load, VRAM by process and history; local, over ssh or from a Prometheus exporter |
| [homeassistant](https://github.com/kiosko-lcd/kiosko-plugin-homeassistant) | Home Assistant, live: any entity big with its history, lists of entities, what needs you at home, your cameras, the energy flow, what's playing and who is home |

Some official plugins are **optional**: they don't come with Kiosko, and the
**Plugins** page offers them under *Official plugins not installed*.

| Plugin | Gives you |
|---|---|
| [doom](https://github.com/kiosko-lcd/kiosko-plugin-doom) | the game's own demos as an interlude, on Freedoom or your IWAD (GPL, engine in a process of its own) |
| [video](https://github.com/kiosko-lcd/kiosko-plugin-video) | your own videos as an interlude, a clip or a folder of them, decoded by ffmpeg (yours, or one downloaded once) to the panel's size |
| [fractals](https://github.com/kiosko-lcd/kiosko-plugin-fractals) | generative interludes in your theme's colours: a fractal flame that develops like a photo, a morphing Julia set, a Mandelbrot dive, a fern meadow and growing coral |
| [gaming](https://github.com/kiosko-lcd/kiosko-plugin-gaming) | game FPS, 1 % low and frame times (MangoHud, PresentMon) and the cooling: fans, pumps and coolant (liquidctl, lm-sensors, LibreHardwareMonitor) |
| [logs](https://github.com/kiosko-lcd/kiosko-plugin-logs) | live logs: journald, log files, Docker, macOS, Windows, Kubernetes and Loki; errors as they happen, repeats folded, secrets masked |
| [hazards](https://github.com/kiosko-lcd/kiosko-plugin-hazards) | official warnings (NWS, tsunami.gov, CWA, AEMET, Meteoalarm, GDACS) as full-screen alerts on every panel; informational, not a substitute for official alerts |
| [batteries](https://github.com/kiosko-lcd/kiosko-plugin-batteries) | the battery of your Bluetooth headphones, mouse, keyboard, controller, laptop and phone, with a warning before one runs out (UPower/BlueZ, Windows, macOS, KDE Connect) |
| [switchbot](https://github.com/kiosko-lcd/kiosko-plugin-switchbot) | SwitchBot thermometers, door and presence sensors heard straight from the computer's Bluetooth (no hub, account or Home Assistant), with an alert for a door left open (Linux) |
| [electricity](https://github.com/kiosko-lcd/kiosko-plugin-electricity) | the electricity price by the hour: now against the rest of the day, today's and tomorrow's bars, the cheapest hours for the washing machine (Spain's PVPC, from Red Eléctrica, no key; only useful in Spain for now) |
| [network](https://github.com/kiosko-lcd/kiosko-plugin-network) | your connection: latency, jitter and loss to the router and public DNS, Wi-Fi signal, public IP, an occasional speed test, and what Pi-hole or AdGuard Home blocked |
| [clocks](https://github.com/kiosko-lcd/kiosko-plugin-clocks) | clocks with grace: the time in words in every language, binary, Nixie tubes, a workday hourglass and the Game of Life drawing the time; nothing external |
| [art](https://github.com/kiosko-lcd/kiosko-plugin-art) | a public-domain work of art a day from The Met, the Art Institute of Chicago, the Rijksmuseum or the National Palace Museum, fitted to the tile, credit always on screen; also as an interlude |
| [runners](https://github.com/kiosko-lcd/kiosko-plugin-runners) | your CI runners: the GitLab runner container and its jobs, what its cache volumes cost on disk and when the disk runs out, the last cleanup; optionally GitLab's API, GitHub Actions self-hosted runners and the runner's metrics (read-only) |
| [chess](https://github.com/kiosko-lcd/kiosko-plugin-chess) | Lichess's daily puzzle, played on the panel from the Play page; your puzzle rating and the correspondence games waiting for your move, with a token |
| [world](https://github.com/kiosko-lcd/kiosko-plugin-world) | the planet now: the day and night line on a world map, your team's cities and working hours, and the whole Earth by satellite (GOES, Meteosat, Himawari) |
| [ntfy](https://github.com/kiosko-lcd/kiosko-plugin-ntfy) | notifications from your phone, servers and scripts, live: ntfy topics (ntfy.sh or your own server) or a Gotify server; the newest message big, the recent ones, a count per topic and a full-screen alert for urgent ones |
| [share](https://github.com/kiosko-lcd/kiosko-plugin-share) | a link or a short text sent from your phone or computer, shown big with a QR code to scan from across the room: by Kiosko's push API, an ntfy topic (the phone's share menu) or the next call's link from your calendar; Wi-Fi codes become a «join the Wi-Fi» card |
| [board](https://github.com/kiosko-lcd/kiosko-plugin-board) | your kanban board: cards per column with WIP limits, what is assigned to you, what is blocked or stuck, and the sprint's progress (GitHub Projects, GitLab issue boards, Trello or Linear; read-only) |
| [metrics](https://github.com/kiosko-lcd/kiosko-plugin-metrics) | Prometheus, Alertmanager and Grafana: any PromQL query as a big number, a chart of the last hour or traffic lights with thresholds; the alerts firing, the critical ones full screen; Grafana panels drawn by Grafana at the tile's size (also VictoriaMetrics, Thanos and Mimir) |
| [3d-printer](https://github.com/kiosko-lcd/kiosko-plugin-3d-printer) | your 3D printer: the model's picture, progress, time left and when it will be done, layer and temperatures, and its camera; full-screen alerts when a print fails or is done (Klipper with Moonraker, OctoPrint and Bambu Lab in LAN mode, one profile per printer) |
| [photos](https://github.com/kiosko-lcd/kiosko-plugin-photos) | a photo frame: your pictures from a folder or Immich, fitted to the tile's shape (three side by side on a bar, stacked on a phone), the same one on every screen at once, with when and where it was taken; on this day in other years, and a full-screen slideshow for a TV or a tablet |
| [streaming](https://github.com/kiosko-lcd/kiosko-plugin-streaming) | for whoever streams or records: a big red LIVE or REC readable across the room, time on air and scene, viewers on Twitch and YouTube, the chat's pace (never its text) and OBS's health; going live can bring up a page of its own (OBS 28+, Twitch, YouTube) |
| [transit](https://github.com/kiosko-lcd/kiosko-plugin-transit) | your stop's next departures, in real time where the operator publishes it, with line colours, delays and cancellations, and when to leave to catch the next one (worldwide through Transitous, no key) |
| [finance](https://github.com/kiosko-lcd/kiosko-plugin-finance) | stocks, indices, currencies and coins: a quote with the day's curve, a list, a ticker for long bars, which exchanges are open, and a portfolio kept only on this machine; rises in red where that is the custom (ECB rates and CoinGecko with no key; stocks with a free key) |
| [waiting-room](https://github.com/kiosko-lcd/kiosko-plugin-waiting-room) | a call display for waiting rooms: the ticket or patient code called and where to go, huge and calm, and the last calls; codes only, never names, and calls expire (by Kiosko's push API, MQTT or a queue system's JSON) |
| [uptime](https://github.com/kiosko-lcd/kiosko-plugin-uptime) | your websites and services: up or down and since when, response time, the day's uptime and how long each certificate has left; checked from this machine, or read from Uptime Kuma or Gatus |
| [events](https://github.com/kiosko-lcd/kiosko-plugin-events) | what's on around you: concerts, theatre, dance and plans for the coming days and this weekend, filtered by kind, venue and price; the artists you follow, with a countdown and an alert when they announce a date near you or its tickets go on sale (Basque Country and Navarre with no key; anywhere through Ticketmaster, with a free key) |
| [prices](https://github.com/kiosko-lcd/kiosko-plugin-prices) | a watch on products in online shops: paste a link and see the price, its lowest in 30 and 90 days and a chart of its history, with an alert when it reaches your target, drops or is back in stock; read from the price the shop publishes for programs (a shop that blocks them is said to, never got round) |
| [telegram](https://github.com/kiosko-lcd/kiosko-plugin-telegram) | Telegram channels and chats: the latest posts of public channels (deal channels such as Chollometro, news) and, with a bot of yours, its groups' messages; filtered by your words, with the price picked out and a QR code to open the post on your phone |
| [flights](https://github.com/kiosko-lcd/kiosko-plugin-flights) | planes over your home, live: a radar with each plane turned to its heading, the closest one large with its airline, model, altitude and where it comes from and goes to, and a list; set which way your window faces to see the ones you can spot from it, with an alert to look out when one passes low and close (adsb.lol's open ADS-B network with no key, or your own receiver) |
| [kindle](https://github.com/kiosko-lcd/kiosko-plugin-kindle) | old Kindles as e-ink screens: each page drawn in the Kindle's own greys and resolution (from the Kindle 2 to the Paperwhite, Oasis and Scribe, the model found by itself), fetched once a minute over your network, with no flash when only the clock changes and nothing redrawn when nothing does; the Kindle's battery in Kiosko (needs a jailbroken Kindle; in testing) |
| [azure](https://github.com/kiosko-lcd/kiosko-plugin-azure) | is everything all right in Azure? A traffic light per environment (production, pre-production…) with the one to three things that are wrong: container apps, gateways, Redis, Resource Health and Azure Monitor alerts, and your own URLs; read only, with the Azure CLI's sign-in, and an alert on every screen when production goes down |
| [office](https://github.com/kiosko-lcd/kiosko-plugin-office) | your AI agent sessions as office workers in pixel art: typing at their desks, thinking, on a coffee break, queueing at your door when they need you; a different office each weekday, daylight and the live weather in the windows, ranks by model, interns for subagents; and, optionally, you in your glass office (on the phone during a call, away when nobody is home), the server rack following your pipelines, the coffee pot as your AI quota, celebrations when a session finishes or opens a PR and Friday pizza; plus a one-minute visit as an interlude |
| [flow](https://github.com/kiosko-lcd/kiosko-plugin-flow) | your AI agent sessions for productivity: who waits for you (blocked ones first), a lane per session over the last hours (working, blocked on you, finished, stopped), and today's figures: agent time waiting for you, agent hours working, your response time, sessions at once and cost; and a weekly heat map by weekday and hour of when you are the bottleneck |
| [kitchen](https://github.com/kiosko-lcd/kiosko-plugin-kitchen) | your AI agent sessions as the brigade of a restaurant kitchen in pixel art: cooks chop and sauté while they work, what needs you comes to the pass and rings the bell with its order on the rail (the longest waiting first), finished plates go out to the dining room, a pan smokes on an API error and subagents are apprentices; as a widget and as a rush-hour interlude |
| [aquarium](https://github.com/kiosko-lcd/kiosko-plugin-aquarium) | your AI agent sessions as fish in a calm aquarium, drawn in code: they swim while they work, press against the glass with a big tag when they need you, rise for food when they finish, open a treasure chest with a pull request and sleep among the plants when they stop; fry for subagents, light by the real hour; as a widget and as a feeding-time interlude |
| [comics](https://github.com/kiosko-lcd/kiosko-plugin-comics) | today's comic strip, as big as the tile allows, from a bar to a Kindle page: xkcd, Cat and Girl or turnoff.us, with its author and link on the tile (their licences allow non-commercial use) |
| [daily](https://github.com/kiosko-lcd/kiosko-plugin-daily) | one of each a day: a quote, a family-safe joke, a curious fact, a word with its meaning and a quiz question whose answer comes after a tap or a while (Wikiquote, JokeAPI, Wikipedia, Wiktionary, Open Trivia DB; no key) |
| [sports](https://github.com/kiosko-lcd/kiosko-plugin-sports) | Formula 1 for now: the next Grand Prix with a countdown to each session at your local time, and the drivers' and constructors' standings (Jolpica, no key, non-commercial use) |
| [timer](https://github.com/kiosko-lcd/kiosko-plugin-timer) | a timer, a stopwatch, a pomodoro, a scoreboard and reminders to drink water or stretch, the same on every screen; started with a tap (on screens whose taps act) and an alert over every screen when the time is up; nothing on the network |
| [sheet](https://github.com/kiosko-lcd/kiosko-plugin-sheet) | a Google Sheet shared by link, or an Excel or CSV file on the web or on this computer, as a big number with its goal, a short table or a ranking |
| [ups](https://github.com/kiosko-lcd/kiosko-plugin-ups) | your UPS from NUT or apcupsd: on mains or battery, charge, time left and load, with an alert over every screen when the power goes, when the battery runs low and when it is back (self-tests and calibrations ignored) |
| [disks](https://github.com/kiosko-lcd/kiosko-plugin-disks) | disk health at a glance: temperature, wear, errors and the PCIe link of each drive, and the days since the computer last stopped without shutting down; without root, with an alert over every screen when a disk gets worse (Linux) |
| [shortcuts](https://github.com/kiosko-lcd/kiosko-plugin-shortcuts) | buttons that act on this computer with a tap, so an old phone or tablet becomes a button pad: open an app, a file or a web page, run a command, play, pause and skip the music, change the volume, mute the sound or the microphone, lock the screen (on screens whose taps act) |

All of them, and other people's, are in the
[plugin store](https://kioskolcd.dev/store/) (also in the editor: **Plugins →
Store**). Every official widget, painted with its sample data: run `kiosko
gallery` (published to GitHub Pages by the `Gallery` workflow, together with
the [browser demo](https://kioskolcd.dev/demo/)).

## Write a widget

Put this in `~/.config/kiosko/plugins/hello/index.js` (macOS:
`~/Library/Application Support/Kiosko/plugins`, Windows:
`%APPDATA%\Kiosko\plugins`) and restart:

```js
import { definePlugin, defineWidget, t } from '@kiosko/sdk';

export default definePlugin({
  id: 'hello',
  name: 'Hello',
  version: '1.0.0',
  widgets: [
    defineWidget({
      id: 'greeting',
      name: { en: 'Greeting', es: 'Saludo' },
      icon: 'hand', // any Lucide icon
      options: t.object({ who: t.string({ default: 'world', label: 'Who' }) }),
      render(g, { box, options, theme, kit }) {
        kit.drawTracked(g, `Hello, ${options.who}!`, box.x, box.y + 40, {
          size: 36, family: theme.fonts.sans, color: theme.colors.ink,
        });
      },
      demo: () => ({}),
    }),
  ],
});
```

`g` is a standard Canvas 2D context. The options schema gives you the
TypeScript types, validation with defaults, **and the form in the editor**.
See the [plugin guide](docs/plugins.md) for data fetching, shared sources,
urgency, idle, interludes and themes, the shared helpers (list options with
"+N more", item filters, `ctx.fmt` for times and ages, the user's place and
working week) and the [option conventions](docs/plugins.md#option-conventions)
every plugin follows.

Some settings work the same for every widget: in the editor's Inspector,
**Text size** (`zoom`, 0.5–2×), **Keep the tile while urgent** and **Hide when
empty**; in Settings, the **time format** (24 h, 12 h or as the language),
the working week (hours due, days with other hours, holidays) and, under
Data sources, how often each source is read. A source with **profiles** (news
by topic, several accounts) can have several named configurations, and each
tile picks one: see [Data sources and profiles](docs/data-sources.md).

## Command line

```
kiosko start [--port 7420] [--host 127.0.0.1] [--open]
kiosko editor [--print]                        # open the editor of the Kiosko running here
kiosko render [--screen name] [--page name] [--out frame.png] [--live]
kiosko import-aimonitor [--from ~/.aimonitor/config.json] [--write]
kiosko config schema [--out file]              # JSON Schema of config.json, with your plugins
kiosko config validate <file> [--json]
kiosko config import <file> [--apply]
kiosko doctor
kiosko plugins [list|add <id>|link <folder>|remove <id>]
kiosko service install      # start with your session (systemd / launchd / Task Scheduler)
kiosko self-check [--json]  # load the plugins as start would and say what loads
kiosko start --sandbox [dir] [--port N] [--sandbox-config file] [--sandbox-ttl 2h] [--sandbox-exit-with-parent]
                            # a throwaway Kiosko that never touches the real one (docs/sandbox.md)
kiosko sandbox list|stop [all|pid]   # the sandboxes running on this machine
```

## Coming from aimonitor

`kiosko import-aimonitor --write` converts `~/.aimonitor/config.json`: the
dashboard and the cats room become two pages of one screen (pinned or
alternating as before), each extra screen keeps its columns as stacks, the
quarter-hour runner becomes an interlude and your own modules run through the
`legacy` adapter. Calendar URLs are secrets and are **not** copied.

## Questions and bugs

- **Something doesn't work**: in the editor, **Settings → General → Report a problem**. It writes the issue with what Kiosko knows (names, addresses and keys hidden) and opens it on GitHub after you've read it.
- **A question, or your setup to show**: [Discussions](https://github.com/kiosko-lcd/kiosko/discussions).
- **A screen it doesn't drive yet**: [ask for it](https://github.com/kiosko-lcd/kiosko/issues/new?template=new_screen.yml) with its USB ids.

## Security

The editor listens on `127.0.0.1` only, and its API answers nobody without a
session or a signature: `127.0.0.1` is shared by every user of the computer
and by containers with the host's network. The tray and `kiosko editor` open
the editor signed in (a one-use ticket in the address); `kiosko editor
--code` gives a code to type instead; the terminal signs each request with a
key only your user can read. Mutating requests also need an `X-Kiosko: 1`
header (a foreign web page can't send it without a CORS preflight, which is
never granted) and the `Host` header is checked against DNS rebinding. Screens on the network get a second, separate server (off by
default) that serves only the viewer, pairing and encrypted frames. Kiosko's
own plugins run in its process; anyone else's run, by default, in a process
of their own under Node's permission model, limited to what they declare
(see [Isolation](docs/plugins.md#isolation)), and the store says what each
one may do before you install it. `config.json` is written readable by you only (mode 0600; an owner-only ACL
on Windows) because widget options may hold tokens.

## Development

```sh
npm test             # node:test, no extra runner
npm run check        # TypeScript, strict
npm run web:watch    # rebuild the editor on change
node --conditions=source scripts/render-widgets.ts --plugin core --out tmp/w
npm run web:demo     # the static browser demo, into site/demo
npm run web:site     # the whole site (front page, gallery, demo, schema), into site/
scripts/demo-check-docker.sh   # build the site and drive it in Chromium, Firefox and WebKit (Docker)
```

The browser demo is the editor built with `KIOSKO_DEMO`: its API
(`packages/web/src/demo/transport.ts`) runs Kiosko's own runtime and plugins
in a Web Worker (`packages/web/demo/`), with `@napi-rs/canvas` and the
`node:*` modules swapped for browser stand-ins at bundle time. The normal
editor build doesn't carry any of it.

Layout: `packages/sdk` (plugin contract), `packages/core` (grid engine,
runtime, compositor, drivers), `packages/server` (HTTP API, CLI),
`packages/web` (editor, Preact), `plugins/core` and `plugins/legacy`, the
libraries `agent-sessions`, `trcc-client`, `weather-astro` and
`lcd-canvas-kit`, and `contrib/usb-sender` (one USB sender per panel by serial
number, for several identical panels).

To work on Kiosko and the official plugins together, clone them side by side
and link them:

```sh
git clone https://github.com/kiosko-lcd/kiosko
mkdir kiosko-plugins && cd kiosko-plugins
for p in agents cats system vitals usage weather calendar news mirror gitlab github calls timesheet llm gpu homeassistant; do
  git clone https://github.com/kiosko-lcd/kiosko-plugin-$p
done
cd ../kiosko && npm install && npm run dev:link
```

## Roadmap

- **Panels on macOS and Windows**: the USB connection is written (LY
  panels, [docs/usb.md](docs/usb.md)) and byte-compatible with `trcc`, but not
  yet verified on a real panel in each OS. Other Thermalright protocols (SCSI,
  HID, 320×240) are still `trcc serve` only.
- **Packaging**: a Homebrew tap for macOS and a winget package for Windows. The
  Windows installer is out (not code-signed yet).
- **Configure with AI** from the editor: a prompt with what Kiosko detected
  on your machine, the [config schema](docs/config-schema.md) and an
  authoring guide, then `kiosko config import` to review and apply.
- **Touch, next steps**: Kiosko's ESP32 firmware sending taps from touch
  screens, and plugins' own screens taking them
  ([study](docs/es/estudio-tactil.md)).
- **Sound on browser screens**: a chime or a spoken call for a waiting room,
  on the TVs and tablets that can play it.

## License

MIT. Icons: [Lucide](https://lucide.dev) (ISC). Fonts: DejaVu (Bitstream Vera
licence).

Chinese, Japanese and Korean characters on the panel use the system's font
(Microsoft JhengHei/YaHei on Windows, PingFang on macOS, Noto Sans CJK on
Linux; `sudo apt install fonts-noto-cjk` if it is missing). An `.otf` dropped
into the `fonts/` folder of Kiosko's home (`~/.config/kiosko/fonts` on Linux)
is used first. `kiosko doctor` says which one draws them.
