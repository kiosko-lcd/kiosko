# What's new in Kiosko

The latest releases, newest first: what you will notice, and what to do to
get it. Update with `npm install -g kiosko` (or the Windows installer from the
[releases page](https://github.com/kiosko-lcd/kiosko/releases)), then restart
Kiosko. Updated plugins come from **Plugins** in the editor. The full list,
with every fix, is in [CHANGELOG.md](../CHANGELOG.md).

Numbers below come from the measurements made for each change. "On the
maintainer's machine" means one real Linux setup with three USB panels, an
ESP32 screen and about 30 plugins; yours will differ.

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

**Seven new plugins**, on npm: install them from **Plugins → Install from
npm**.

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
