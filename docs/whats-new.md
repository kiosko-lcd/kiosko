# What's new in Kiosko

The latest releases, newest first: what you will notice, and what to do to
get it. Update with `npm install -g kiosko` (or the Windows installer from the
[releases page](https://github.com/kiosko-lcd/kiosko/releases)), then restart
Kiosko. Updated plugins come from **Plugins** in the editor. The full list,
with every fix, is in [CHANGELOG.md](../CHANGELOG.md).

Numbers below come from the measurements made for each change. "On the
maintainer's machine" means one real Linux setup with three USB panels, an
ESP32 screen and about 30 plugins; yours will differ.

## 0.2.37: Kioskito's face, and lighter interludes

- **The Kioskito widget** (Essentials): Kioskito's face, surprised while an
  AI agent waits for you, pleased for ten minutes after one finishes, asleep
  outside your work hours, and otherwise smiling. Now and then it blinks or
  winks. There is also a 3D-printable figure whose head holds the 1.47"
  Wi-Fi screen (brand/mascot/desk), a design not printed yet.
- **The editor warns about burn-in** when a screen's tiles stay in place for
  more than 10 minutes with a small pixel shift, and offers two fixes in one
  click: a mirrored page that takes turns with it, or a 6-pixel shift.
- **Interludes cost less on a panel mounted upside down or sideways**: 19 %
  less CPU a frame on a 1920×462 panel turned 180°. On the maintainer's
  machine the interludes, every five minutes, took most of Kiosko's CPU.
- **Widgets fill big tiles**: on a whole monitor, cards are painted bigger
  and list rows grow with the tile.
- **Every release passes a dependency audit**, and the Docker image is
  scanned for known vulnerabilities before it is published and every week.

## 0.2.36: the editor asks who you are

- **Only you can use the editor.** Until now any program on the computer
  could read Kiosko's config (with its tokens and passwords) or change it.
  Now `kiosko editor`, `kiosko start --open` and the tray open the editor
  with a link that signs you in once; the session lasts a week from the last
  use. In another browser, `kiosko editor --code` gives a code to type in.
  `kiosko editor --sign-out` closes every session.
- **If a script or Home Assistant posts alerts** (`/api/alerts`): make a
  push name with **This token may also post and take away alerts** ticked
  and send its token (`Authorization: Bearer <token>`), as in
  [Home Assistant](homeassistant.md). Pushes, like the waiting room's,
  work as before.
- **Detect panels no longer reads a file at a web page's request** and sends
  it elsewhere. Found in a security review; no report of it being used.

## 0.2.35: Kiosko in Docker, and a pad of shortcuts

- **Run Kiosko in a container** on a home server, a NAS or a Raspberry Pi:
  `ghcr.io/kiosko-lcd/kiosko`, for `amd64` and `arm64`. Everything it keeps
  goes in one volume; to update, pull the new image. How to give it your USB
  screens is in [Docker](docker.md).
- **shortcuts is an official plugin** (optional): buttons on a touch screen
  that open a link or a program, run a command, play or pause, change the
  volume, mute the microphone or lock the computer. Find it in **Plugins**.
- **Fixes from a clean install on Windows and Linux**: a `config.json` saved
  with a BOM (as Windows PowerShell does) no longer stops Kiosko; the first
  page shows Claude's usage bar only where agents are used; installing a
  plugin on Windows no longer prints a Node warning.

## 0.2.34: seven more official plugins

- **comics, daily, sports, timer, sheet, ups and disks are official**
  (optional, none installed by default): the day's comic strip; a quote,
  joke, fact, word and quiz a day; Formula 1; timers and a scoreboard; a
  spreadsheet as a number, table or ranking; your UPS; and your disks'
  health. Find them in **Plugins** or the
  [store](https://kioskolcd.dev/store/).
- **Updated plugins**: weather 0.3.0 (sun and moon, is today normal, rain
  soon), calendar 0.5.0 (birthdays and holidays), uptime 0.2.0 (your
  providers' status pages), flights 0.2.0 (airport weather) and mirror 0.3.0
  (days without, upkeep). Update them from **Plugins**.
- **No more install-script warning from npm.** The USB library now comes
  inside the package, so `npm install -g kiosko` has nothing to ask you to
  allow.

## 0.2.33: Kioskito in the tray

- **Kioskito sits next to your clock**, on Linux, Windows and macOS. A click
  opens the editor; its face tells you whether Kiosko is running and whether
  an alert is on, and each alert comes as a notification. Run
  `kiosko tray install` once; on Windows the installer does it for you (a
  ticked box). Windows hides new icons behind the arrow by the clock at
  first: drag Kioskito next to the clock. Details in
  [the tray guide](tray.md).
- **A busy port no longer stops Kiosko.** If another program holds port
  7420, Kiosko takes the next free one and tells you; the tray and
  `kiosko editor` find it.
- **The browser tab shows Kiosko's orange icon**, not the old blue one.
- **The editor no longer flashes** before Kioskito's welcome.

## 0.2.32: safer config and plugins

- **A plugin's icon can no longer run code in the editor.** A plugin could
  give its widget an icon written as SVG with a script inside, and the
  editor ran it with full access to Kiosko. No official plugin did. Such
  icons are now drawn as pictures, and the editor blocks scripts in the page
  anyway.
- **`kiosko config import --apply` sends your config only to your own
  Kiosko.** Before, whatever program answered on Kiosko's port got it, with
  its passwords. Now the running Kiosko has to prove it uses that file.
- **Importing a config with another MQTT broker no longer sends your
  password to it.** The password is emptied, and the import asks you to fill
  it in again.
- **Going back to an older Kiosko no longer loses settings** that a newer
  one wrote.
- **The store's pictures show at once**, also offline, instead of 52
  broken ones until the catalogue was downloaded.

## 0.2.31: Windows without a false trojan warning

- **Microsoft Defender no longer takes Kiosko for a trojan.** On Windows,
  Defender had started flagging the way Kiosko starts with your session as
  `Trojan:Win32/Commando.C!ml`. Kiosko then did not start after a reboot.
  Kiosko now starts through `kioskow.exe`, a copy of its own Node.js that
  opens no window, with no script involved. Update with the installer from
  the releases page, which moves your install over. If you installed with
  npm on Windows, run `kiosko service install` again afterwards.
- **kitchen 0.1.1**: the waiter no longer walks through the wall. Update it
  from **Plugins**.

## 0.2.30: Kioskito switches your panels on

- **Meet Kioskito, Kiosko's mascot**: a little LCD panel that walks. When
  Kiosko starts, each panel plays it walking in asleep with its cable's
  plug, plugging the logo in and waking up as the logo lights up in your
  theme's colours. On a first run it points at the editor's address. To
  start without it, set `bootAnimation: false`.
- **Kiosko is orange**, Kioskito's colour: the editor, the site and the
  store. Text on orange is dark now, so buttons read well. Your panels'
  themes don't change.
- **Seven new plugins, optional**: **flights** (planes over your home),
  **kindle** (a jailbroken Kindle as an e-ink screen, in testing),
  **azure**, **office**, **flow**, **kitchen** and **aquarium**. Install
  them from **Plugins → Store**.
- **Report a problem** (Settings → General, or Activity) builds a bug
  report with the technical details, with names, folders and credentials
  already hidden. You read it before anything leaves.
- **Screens → Touch** sets a screen's touch mode from the editor. Taps on
  tiles that keep moving (a running stopwatch) are no longer dropped.
- **The screen firmware is 0.1.7**, in the new colours: Kiosko offers it
  to your paired ESP32 screens.

## 0.2.29: Concerts, prices and Telegram; nothing spent on what isn't shown

- **Three new plugins, optional**: **events** (concerts, theatre and plans
  near you, and the artists you follow), **prices** (a watch on products in
  online shops, with an alert when the price drops) and **telegram** (public
  channels such as deal channels, and your bot's groups). Install them from
  **Plugins → Store**.
- **Kiosko no longer fetches data for pages no panel can show**: a page
  hidden by a pin on a screen without touch, a page or a screen that is
  switched off. What can raise an alert still gets its data.
- **A third-party plugin that nothing uses sleeps**: its process stops after
  two minutes and takes no memory, and starts again by itself when a widget,
  a source or a job needs it. The Plugins page says *asleep*.
- **The plugin store on kioskolcd.dev looks right on a phone.**

## 0.2.28: Settings in tabs, screens in order

- **Settings is in six tabs**, like Screens: **Panels**, **Location and
  hours**, **Data sources**, **Integrations**, **General** and
  **Advanced**. Data sources has a filter, and its tab shows "!" when a
  source fails. At 1440×900 the page was about 6,100 px of scrolling; now
  each section fits the window, but for Data sources.
- **Screens can be put in order** (drag a row, Alt+↑ / Alt+↓, or the
  **More** menu) **and duplicated**: the copy stays virtual until you choose
  its connection. The Screens view has **undo and redo** (Ctrl/⌘+Z).
- **An edit made just before switching a plugin or a job is kept.** It was
  lost, and the editor said the configuration had changed in another tab.
- **A new install gets the current bundled plugins.** `npm install -g
  kiosko` installed agents, calendar, homeassistant and five more one or two
  versions behind. If you installed before, update them from **Plugins →
  Updates**.

## 0.2.27: the Screens page, one screen at a time

- **Screens shows one screen at a time**: your screens listed on the left
  with their state, and the chosen one on the right with its live picture,
  a summary and five tabs (**Connection**, **Picture**, **Alerts**,
  **Interludes**, **Advanced**). The tab stays when you pick another
  screen, so the same setting is one click away on each. With five screens
  it went from about 11,500 px of scrolling to one window.
- **Changing how a paired Wi-Fi or browser screen connects asks first**,
  since it forgets the pairing. Deleting a screen says which one.

## 0.2.26: screens that call aloud, plugins that say what they cost

- **A browser screen can call aloud**: a chime, or a chime and the call
  read aloud ("A 42, room 3"), when an alert takes it over or a widget asks
  for it, as a waiting room's calls do. Turn on **Sound: chimes and spoken
  calls** on the screen's card, and touch the screen once: browsers play
  nothing before a touch.
- **Call the next ticket from another computer**: with **Pushes from the
  network** on, the reception page (`/call/`) and pushes from other
  computers on your network reach Kiosko, each with its own token.
- **Plugins say what they cost to run**: memory and processor on each
  plugin's card, and a warning when you add a widget, only if this machine
  is short of it. An isolated plugin gets a memory cap to match instead of
  256 MB for all: the Photo frame no longer restarts over and over with
  big pictures.
- **Home Assistant's Visits** no longer stays on "Reading its history…"
  after the machine restarts.

## 0.2.25: screens safe from tomorrow's quantum computers

- **What goes to your ESP32 and browser screens stays private** even from a
  future quantum computer: pairing and every session add ML-KEM-768. An ESP32
  screen needs firmware 0.1.6: **Update firmware to 0.1.6** on its card.
  Then press BOOT on the screen and **Pair again**, so that its key is
  quantum-safe too. Open browser screens reload themselves.
- **The old protocol of Wi-Fi screens goes in the first release after
  3 February 2027**: until then Kiosko's log names each screen on older
  firmware.

## 0.2.24: widgets that answer a tap, alerts that go, seven new plugins

- **Tap a widget**: on a phone or tablet, Kiosko's List turns its page and
  Image shows the next picture; plugins can answer a tap too. Try it with
  **Tap** on a screen's live picture in the editor.
- **Alerts leave the panel by themselves** after 15 minutes (Info and
  Warning ones; critical ones stay until you see them), and one you have
  seen doesn't come back, not even after a restart. Change it in each
  screen's alert settings.
- **Rises in green or red**: Settings → Rises in. Automatic paints rises red
  in Chinese and green elsewhere.
- **Browser screens over HTTPS**, with Kiosko's own certificate or yours:
  "HTTPS" in [browser screens](browser-screens.md). And a guide for a TV
  with a Fire TV Stick or a Chromecast.
- **Seven new plugins** in **Plugins → Store**: a 3D printer, a photo
  frame, streaming (OBS, Twitch, YouTube), public transport, markets, a
  waiting room call display and your services' uptime.

## 0.2.23: an old phone that you can tap

- **Tap a browser screen**: a tap dismisses the alert, wakes a sleeping
  screen, shows the next widget of a tile or goes to the next page, which
  then stays for a minute. Try it with the mouse: **Tap** on the screen's
  live picture in the editor. See "Touch" in
  [browser screens](browser-screens.md).
- **An old phone or tablet as a screen**: a lighter viewer (a sixth of the
  memory on a slow tablet) that comes back by itself after a network cut or
  a restart, and a guide: "An old phone or tablet as a screen" in
  [browser screens](browser-screens.md).
- **Fixed**: animations inside a tile were cut on browser and Wi-Fi
  screens, most of all on a phone in portrait.
- **Once after updating**, reload the browser screens that are open, to
  get the new viewer. From now on they do it by themselves.

## 0.2.22: only what changes, and on time

- **Browser and Wi-Fi screens get only what changed**: a ticking clock is a
  few KB instead of a whole picture, and an ESP32 draws it in 2–3 ms
  instead of about 80. A reloaded tablet shows its picture again at once.
  Wi-Fi screens need firmware 0.1.5: *Update firmware to 0.1.5* on the
  screen's card.
- **Animations play on time**: each frame goes out ahead with the moment it
  is shown, on a clock every screen shares.
- **cats 0.2.5**: the same room on two screens gestures together. Update it
  from **Plugins**.
- **For plugin authors**: `animationSync` plays a widget's animations
  together on every screen that shows it.

## 0.2.21: your metrics on the panel

- **New plugin, metrics**: Prometheus, Alertmanager and Grafana. A PromQL
  query as a big number, a chart or traffic lights; the alerts firing, the
  critical ones full screen; and Grafana panels drawn by Grafana itself at
  the exact size of their tile, light or dark as your theme. Install it with `kiosko plugins add
  metrics`.
- **For plugin authors**: `fetchSize` tells a widget's `fetch` the size of
  its tile and whether its screen's theme is dark, for pictures made
  elsewhere to fit it.

## 0.2.20: tried on a Mac

- **Kiosko on macOS, tried for real** on an Apple Silicon Mac with a USB
  panel. Fixes from it: the service uses `launchctl bootstrap`, log times
  are local, and the restart hints fit each system.
- **A dismissed alert stays dismissed.** An alert from an isolated plugin
  (like disks' "It stopped without shutting down") came back every minute
  after you marked it Seen.
- **Plugin updates**: system 0.2.4 measures memory on macOS as Activity
  Monitor does; switchbot 0.2.0 reads SwitchBot sensors on macOS too.

## 0.2.19: the theme follows the time of day

- **The theme can change with the time of day**: in **Settings**, below the
  panel themes, turn on **Change with the time of day** and add changes at a
  clock time or at sunrise or sunset (± minutes). For example, Graphite at
  sunrise and Midnight at sunset. Each screen can have its own.
- **Plugin updates**: homeassistant 0.4.0 counts visits (a litter box, a
  door) and warns when a day is unusual; the new **disks** plugin shows
  disk health, temperature and days without a crash, without root (Linux).

## 0.2.18: fixes, three more official plugins

- **ntfy, share and board are official plugins** now, offered on the
  Plugins page and in the store (never installed by default).
- **An isolated plugin's widget no longer gets stuck on "Starting…"** when
  it asked for live data while the plugin was starting or restarting.
- **Alert titles fit on small screens**: "In Progress 5/3" is no longer cut
  to "In Prog…" on a 480×320 panel; long titles take two or three lines.
- **A `file` screen in `/proc` or `/sys` no longer freezes Kiosko**: the
  screen says the folder can't be used.
- **Plugin update**: homeassistant 0.3.2 shows when a camera picture was
  taken (Blink says so), and can show its time.

## 0.2.17: plugins fenced in, background jobs

- **Third-party plugins run fenced in.** A plugin that is not Kiosko's own
  now runs in a process of its own, where it can do only what it declares:
  read its folders, and use the network or run programs only if it says so.
  It never sees your tokens, and its memory is capped at 256 MB. Kiosko's
  own plugins run as before. If a third-party plugin stops working, turn off
  its **Isolated** switch on the Plugins page. Each isolated plugin takes
  about 140 MB (about 38 MB of its own). Not on Windows yet. See [Isolation](plugins.md#isolation).
- **Kiosko reads a plugin's code and tells you what it does**: the Plugins
  page shows, on third-party plugins, whether their code uses the network,
  programs, files or environment variables they don't declare, and the store
  flags such releases. `kiosko plugins audit` does it from a terminal.
- **Background jobs**: plugins can now do scheduled work while no widget
  shows it. Each job is off until you switch it on from its plugin's card
  on the **Plugins** page, which shows when it last ran, how it went and
  when it runs next.
- **Seven more official plugins**: art, chess, clocks, electricity, network,
  runners and world are now offered on the Plugins page as optional
  official plugins, and the store that comes with Kiosko lists all 31
  official plugins in the five languages. electricity is marked "Only useful
  in Spain".
- **A quieter system journal**: routine lines, such as each animation, are
  shown on the editor's **Activity** page only; `KIOSKO_DEBUG=1` prints
  them too.
- **For plugin authors**: capabilities (`requires`, `hasCapability`),
  sources that read other sources, and screens from plugins, with frames
  adapted to e-ink. See [Writing Kiosko plugins](plugins.md).
- **Plugin updates**: cats 0.2.4 paints its first picture after a restart
  in about 60 ms instead of 240 ms; mirror 0.2.4 (**Now playing**) and
  gitlab 0.3.1 start far fewer programs.

**Three new plugins on npm**, not yet in the store: install them from
**Plugins → Install from npm**.

- **kiosko-plugin-ntfy**: notifications from ntfy or Gotify, with a
  full-screen alert for urgent ones. Home Assistant, Uptime Kuma, Grafana,
  GitHub Actions and cron scripts already send to it.
- **kiosko-plugin-share**: send a link or a short text from your phone and
  the panel shows it big, with a QR code to scan from across the room.
- **kiosko-plugin-board**: your kanban board from GitHub Projects, GitLab,
  Trello or Linear: cards per column, work-in-progress limits, what is yours
  and what is stuck.

## 0.2.16: half the memory

- **About half the memory.** On Linux, Kiosko now tunes the system's memory
  allocator for itself when it starts. On the maintainer's machine it went
  from about 1.1 GB to about 0.55 GB, with the same CPU use. Nothing to set
  up; `KIOSKO_MALLOC=system` turns it off.
- **Screens with their own thread let go of old pictures** that nothing
  shows any more (a rain radar sends a new one every 10 minutes).
- **News 0.3.2**: news photos now appear on screens that paint in their own
  thread, and the plugin keeps less in memory.

## 0.2.15: any browser as a screen

- **An old tablet or phone as a screen.** Turn on **Network screens** in the
  editor, open the address it shows on the tablet (or scan its QR code) and
  type the code the tablet displays. The picture fits the device and turns
  with it, and it comes back by itself after a reload or a Wi-Fi drop. See
  [Browser screens](browser-screens.md). Experimental.
- **Tiles skip widgets with nothing to show.** When several widgets take
  turns in a tile, one that is empty, still loading or failing passes its
  turn, so you no longer see "loading" or an error while another widget has
  something to show. Each widget has a new choice, **When it has nothing to
  show**: "Pass its turn" (the default), "Hide" or "Always show".
- **Less CPU.** Screens reuse their canvases, far fewer helper programs are
  started (about 30 a minute down to 9), and text paints faster after a
  restart. A screen whose panel has been gone for a minute also frees its
  thread (about 45 MB). From 0.2.12 to 0.2.15, Kiosko on the maintainer's
  machine went from about **23 % of a core to about 2 %**.
- **Context rules can read one profile of a source**, picked in the editor
  under **Source**.
- **Short card tiles show their widget again**: on a card about 50 px tall
  or less, the title is left out when it would leave the widget no room.
- **Sandbox mode, for developers.** `kiosko start --sandbox` runs a
  throwaway Kiosko that never touches your real one, and stops by itself
  after 2 hours. See [Sandbox mode](sandbox.md).
- **Plugin updates**: most official plugins now tell Kiosko when they have
  nothing to show (agents, art, calendar, chess, electricity, gaming, github,
  gpu, homeassistant, logs, network, runners, usage, world); system and
  switchbot use less CPU.

## 0.2.14: no work for frames nobody sees

- A frame that looks like the one already on the panel is no longer encoded
  or sent; a clock without seconds repaints once a minute; two copies of the
  same widget share one fetch. In a test with the maintainer's setup, CPU
  went from 16.9 % to about 10 % of a core, with the same pictures on the
  panels.
- The USB sender in `contrib/usb-sender` sleeps until there is a new frame:
  1.7 % to 0.1 % of a core on a test panel. Reinstall it from its README to
  get this.

## 0.2.13: screens pause when their panel is away

- A screen whose panel is unplugged, offline or switched off is no longer
  painted, and the data only it needs stops being fetched. It comes back by
  itself, with a full picture, when the panel returns.
- USB panels and ESP32 screens do this on their own. For a Frame file
  screen, turn on **Pause when its panel is unplugged** and choose how Kiosko
  tells: the panel's USB serial (**Detect serials** lists them), a heartbeat
  file from the sender, or a command.
- With three screens and one panel plugged in: about 22 % of a core before,
  about 7 % after.

## 0.2.12: pages by context, source profiles, JSON widgets

- **Pages that come up by themselves** while a program runs, when a value
  crosses a threshold, in a time window or when a widget is urgent. The
  editor says why a page is on screen. See [Pages](pages.md).
- **Source profiles**: two news decks, separate calendars, several GitHub,
  GitLab or Home Assistant accounts, each tile showing the one you pick. See
  [Data sources](data-sources.md).
- **JSON widgets and push**: show a value, a list or a line of text from any
  JSON address, or push data from your own scripts with a token from
  **Settings → Push**. See [JSON widgets and push](rest-webhook.md).
- **ESP32 screens**: a night mode that dims the backlight in the hours you
  choose (firmware 0.1.4), the editor offers firmware updates (never
  automatic), and a web installer at
  [kioskolcd.dev/flash](https://kioskolcd.dev/flash/) flashes a new board
  from Chrome or Edge.

**Seven new plugins**, in the store: **Plugins → Store**.

- **art**: a public-domain work of art of the day from four great museums.
- **chess**: the Lichess daily puzzle, solved with a game controller or the
  keyboard.
- **clocks**: the time in words, binary, Nixie tubes, an hourglass for your
  working day, the Game of Life.
- **electricity**: the electricity price by the hour and the cheapest hours
  (Spain's PVPC tariff for now).
- **network**: latency, packet loss, Wi-Fi, public IP, Pi-hole or AdGuard
  Home, and an alert when the connection drops.
- **runners**: your CI runners, their jobs and how much disk their caches
  take.
- **world**: day and night on a world map, your team's cities, and the Earth
  from the weather satellites.

**Updated plugins**: calendar 0.4.0 adds **Your week in meetings**; news,
calendar, github, gitlab and homeassistant support source profiles; news gets
a per-tile topics filter.
