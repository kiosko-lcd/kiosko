# Changelog

What changed in each Kiosko release, written for the people who use it. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
Kiosko uses [semantic versioning](https://semver.org/). Plugins have their own
version numbers; the plugin releases that went out with a Kiosko release are
listed under it.

The same notes, in five languages, are on the site:
[kioskolcd.dev/docs/whats-new/](https://kioskolcd.dev/docs/whats-new/).

Most measurements quoted here come from the pull requests that made each
change, run on copies of a real setup. "On the maintainer's machine" means
that real Linux setup itself, read before and after updating: three 1920×462
Thermalright panels fed through Frame file screens, an ESP32 Wi-Fi screen and
about 30 plugins. Your numbers will differ with your screens and widgets.

## [Unreleased]

## [0.2.37] - 2027-01-02

### Added

- **The editor warns about burn-in.** When a screen's tiles stay in the
  same place for more than 10 minutes and its pixel shift is small, the
  screen's summary and its **Picture** tab say so, and offer two fixes in
  one click: a mirrored page that takes turns with it every 25 seconds, or a
  6-pixel shift. Kiosko can't tell an OLED from an LCD, so the warning says
  what each one risks.
- **The Kioskito widget** (Essentials): Kioskito's face, surprised while an AI
  agent waits for you, pleased for ten minutes after one finishes, asleep
  outside your work hours, and otherwise smiling. Now and then it blinks or
  winks.
- **Kioskito on your desk**: a 3D-printable figure whose head holds the 1.47"
  Wi-Fi screen, with the widget as its face and its USB-C cable as its tail
  (brand/mascot/desk). It is a design, not printed yet.

### Changed

- **Interludes cost less on a turned screen.** A panel mounted upside down
  (or sideways) used to get a new canvas for every frame of an interlude and
  of the boot animation, turned, plus another for the editor's picture every
  few frames. They now paint over the same two. Measured on a 1920×462 panel
  turned 180° playing at 30 fps: 19 % less CPU a frame (49 → 40 ms) and 60 %
  fewer page faults. On the maintainer's machine the interludes on its three
  panels, every five minutes, took most of Kiosko's CPU.
- **Widgets fill big tiles.** On a whole monitor, a widget made for a
  panel's tile was small print in a corner. A card with no zoom of its own
  is now painted bigger once its tile is well over its preferred size both
  ways, and the rows of lists grow with the tile.
- **The store reads plugins of up to 64 MB unpacked** (it was 20 MB). The
  office plugin, with its pictures for 4K screens, showed without its
  pictures or its audit.

### Security

- **Every release passes a dependency audit.** Known vulnerabilities and
  npm registry signatures of Kiosko's dependencies, and of the plugins its
  Windows installer includes, are checked on every change, every Monday and
  before anything is published: the npm packages, the installer, the screen
  firmware and the Docker image. The first audit found nothing to fix.
- **The Docker image is scanned before it is published**, and the published
  one every week, for known vulnerabilities in its system packages, Node and
  npm. The only findings today are in the npm that comes with Node's image
  (its own tar, glob and minimatch), which no npm release fixes yet; Kiosko
  doesn't use them, except npm itself when it installs a plugin.

## [0.2.36] - 2026-12-19

### Security

- **A web page could make Kiosko send a file from your disk to another
  site.** "Detect panels" asked `trcc serve` at any address given in the
  request, with a token read from any file given in it, and a page you
  visited could make that request with an image tag: Kiosko read the file
  (a one-line one: a token, a credential) and sent it to that address. Now
  only the editor can ask, only a `trcc serve` on this machine, and the token
  file comes only from a trcc screen already saved for that address. Found
  in a security review; no report of it being used.
- **Any program on the computer could drive the editor's API.** Kiosko's
  editor answered whatever reached `127.0.0.1:7420`: another user of the
  machine, a container with the host's network or a stray script could read
  the config with its tokens and passwords, or change it. Now the API wants a
  session: `kiosko start --open`, `kiosko editor` and the tray open the
  editor with a link that signs it in once (it works for a minute, one
  time), and the session lasts a week from the last use. Elsewhere the
  editor asks for a code: `kiosko editor --code` prints one (8 letters, 5
  minutes). `kiosko editor --sign-out` closes every session. Kiosko's own
  commands (`config`, `remote`, `plugins dev`, the tray) sign their requests
  with the key of the running Kiosko, which only your user can read. Pushes
  (`/api/push/…`) work as before with their own tokens.

### Changed

- **Scripts that called the editor's API need a token.** `/api/alerts` takes
  the token of a push name with **This token may also post and take away
  alerts** ticked (`Authorization: Bearer <token>`); Home Assistant's
  `rest_command` in [docs/homeassistant.md](docs/homeassistant.md) shows it.
  The rest of the API is for the editor and Kiosko's commands only. In
  Docker, `docker exec kiosko kiosko editor --print` gives the sign-in link.
- **Kiosko checks the `Host` of every request**, also when it listens on
  the network: its name, `<name>.local` and its addresses are accepted,
  others get `421`.

## [0.2.35] - 2026-12-18

### Added

- **A Docker image** for home servers, NASes and Raspberry Pis:
  `ghcr.io/kiosko-lcd/kiosko`, each release for `amd64` and `arm64`, with
  the fonts for Chinese, Japanese and Korean; everything Kiosko keeps in one
  volume. In the container the editor's **Update Kiosko** stays off and
  says to pull the new image. See [docs/docker.md](docs/docker.md). (#205)
- **shortcuts is an official plugin, optional**: a pad of buttons on a
  touch screen that act on the computer: open a link or a program, run a
  command, play or pause, change the volume, mute the microphone, lock the
  session. Not installed by default; it is in **Plugins** and in the
  [store](https://kioskolcd.dev/store/). (#203)

### Fixed

- **A config.json saved with a BOM no longer stops Kiosko.** Windows
  PowerShell 5.1 (`Set-Content -Encoding utf8`) and some editors write UTF-8
  that way; Kiosko refused the file and didn't start, saying so only in its
  log. `kiosko config validate` and `import` already read it. (#206)
- **The first page no longer shows Claude's usage bar where no agents are in
  use.** On a computer without Claude Code it opened on an error card and
  wrote "no transcripts" to the log every 30 seconds. (#206)
- **Windows: installing a plugin no longer prints a Node warning**
  (DEP0190, "Passing args to a child process with shell option true").
  (#206)

### Plugins

- **New:** **shortcuts 0.1.0** (open, run, media keys, volume, microphone
  and lock, from a tap on the screen; tested on Linux and Windows).

## [0.2.34] - 2026-12-17

### Added

- **Seven more official plugins, optional**: comics, daily, sports, timer,
  sheet, ups and disks. The store showed comics, sports and disks as
  *Unreviewed* although they are Kiosko's own; now they carry the official
  badge, and the other four are new. None is installed by default: they are
  in **Plugins** and in the [store](https://kioskolcd.dev/store/). (#199)

### Changed

- **Installing from npm no longer asks you to allow an install script.**
  npm 12 blocks packages' install scripts and warned about `usb`'s on every
  install. Its prebuilt libusb binding for each system now comes inside the
  `kiosko` package (4.8 MB), so there is nothing to build or allow; USB
  panels work as before. (#198)

### Plugins

- **New:** **comics 0.1.0** (today's strip from xkcd, Cat and Girl or
  turnoff.us, from a bar to a Kindle page), **daily 0.1.0** (a quote, a
  joke, a fact, a word and a quiz question a day), **sports 0.1.0**
  (Formula 1: the next Grand Prix with a countdown to each session, and the
  standings), **timer 0.1.0** (timer, stopwatch, pomodoro, scoreboard and
  reminders, the same on every screen), **sheet 0.1.0** (a Google Sheet,
  Excel or CSV file as a number with its goal, a table or a ranking) and
  **ups 0.1.0** (your UPS from NUT or apcupsd, with an alert when the power
  goes).
- **weather 0.3.0**: sun and moon widgets worked out locally, and *Today in
  context* (is today normal for the season, what to wear) and *Rain soon*.
- **calendar 0.5.0**: birthdays (from your contacts or a birthday calendar) and public
  holidays, with the bridge days worth taking.
- **uptime 0.2.0**: the public status pages of the providers you depend on,
  with an alert when one has an incident.
- **flights 0.2.0**: airport weather (METAR and TAF) decoded into words,
  with the flight category and the forecast as a coloured line.
- **mirror 0.3.0**: *Days without* and *Upkeep* cards, both tappable.

## [0.2.33] - 2026-12-16

### Added

- **Kioskito in the tray, on Linux, Windows and macOS.** `kiosko tray` puts
  Kioskito's head next to the clock (or in the menu bar). A click opens the
  editor, wherever Kiosko listens; the face smiles while Kiosko runs, shows
  a dot of the alert's colour while an alert is on, and sleeps in grey while
  no Kiosko answers; each alert comes once as a notification that opens the
  editor (on Linux, also *Snooze* and *Seen*). `kiosko tray install` starts
  it with every session: an XDG autostart entry on Linux, a "Kiosko Tray"
  logon task through `kioskow.exe` on Windows, a LaunchAgent on macOS. The
  Windows installer has a ticked box for it. On Linux it is a
  StatusNotifierItem over D-Bus (GNOME needs the AppIndicator extension,
  which Ubuntu ships); on Windows and macOS a small helper of Kiosko's own
  draws it (`kiosko-tray.exe` on .NET Framework 4, `kiosko-tray.app` in
  AppKit, signed ad hoc), with no PowerShell or script host for Defender to
  mistake. See [docs/tray.md](docs/tray.md). (#193, #195, #196)
- **Kiosko moves to a free port when its own is taken.** If another program
  holds 7420 when Kiosko starts, it takes the next free one (up to 20 on)
  and says so, instead of failing. It writes where it listens next to its
  config (`config.json.running.json`), and the tray, `kiosko editor`,
  `kiosko remote`, `kiosko config import` and `kiosko plugins dev` find it
  there. A port given with `--port` is never moved: if it is taken, Kiosko
  stops and says that another program is using it. (#192)

### Fixed

- **The browser tab shows Kiosko's orange icon**, not the blue one of old
  versions, which browsers kept from their cache. Every icon link now
  carries the drawing's hash, and a test keeps it in step. (#191)
- **The editor no longer flashes before Kioskito's welcome.** The page was
  drawn, covered by the animation, and shown again; the cover is now there
  from the first frame. (#194)

## [0.2.32] - 2026-12-13

### Security

- **A plugin's icon can no longer run code in the editor.** A widget's icon
  may be an inline SVG, and the editor used to put it in the page as HTML: an
  icon such as `<svg><image href=x onerror=…>` ran script there, with the
  editor's full access to Kiosko (install plugins, change the config). No
  official plugin uses an inline SVG icon. Such icons are now drawn as
  pictures, which run nothing (`currentColor` shows black in them), and the
  editor's server sends a Content-Security-Policy that blocks inline script
  anyway. A plugin's source link only opens `http(s)` addresses, and
  `kiosko plugins check` warns of icons with scripts, handlers or links. (#165)
- **`kiosko config import --apply` sends your config, secrets included, only
  to the Kiosko that proves it is the one using that file.** Each start of
  Kiosko writes a fresh key next to its config, readable only by you; the
  terminal asks for a proof made with it and bound to the address it
  connected to. Before, whatever answered on Kiosko's port, such as another
  user's program while Kiosko was stopped, got the config. (#172)
- **Importing a config with another MQTT broker no longer sends your current
  password to it.** An empty password in the imported file kept the current
  one even though the broker changed; now it is emptied and listed to fill
  in again. `kiosko plugins check` warns a plugin with a secret next to an
  unmarked server field. (#167)

### Fixed

- **Going back to an older Kiosko no longer loses settings.** An older
  version that loaded a config written by a newer one dropped the fields it
  didn't know, and lowered the config's version, on its next save. They are
  kept now. (#168)
- **The store's pictures show from the first second.** The catalogue that
  comes with Kiosko pointed at 52 pictures the site never had, so the editor
  showed them broken offline, in a sandbox or until it downloaded a fresh
  catalogue. It is now taken from the site, which keeps the pictures of
  earlier versions too. (#169)
- A config key named like a JavaScript built-in (`__proto__`, `constructor`)
  is now checked as unknown, and the import review no longer misses a secret
  kept under one. (#170)

## [0.2.31] - 2026-12-13

### Fixed

- **Windows: Microsoft Defender no longer flags Kiosko as a trojan.** Defender
  now takes the way Kiosko started with your session (a logon task running
  `wscript.exe` on a VBScript in AppData) for `Trojan:Win32/Commando.C!ml`. It
  stopped the task from being created, so Kiosko did not start after a reboot,
  and the user saw a trojan warning. Every version since 0.2.0 was affected.
  Now the task is given as XML and runs `kioskow.exe`, a copy of Kiosko's own
  `node.exe` that opens no console window, as `pythonw.exe` does for Python.
  No script is involved, and the Start menu shortcut works the same way. The
  installer moves an existing install over on its next update. With Kiosko
  installed from npm on Windows, run `kiosko service install` once more.

### Plugins

- **kitchen 0.1.1**: the waiter walks behind whoever is in front of it and no
  longer goes through the wall, the pillar or the pass.

## [0.2.30] - 2026-12-12

### Added

- **Kioskito, Kiosko's mascot.** A little LCD panel that walks: its head
  is the panel, its face is on the screen, its tail a USB-C cable. One 3D
  model feeds all of it, and `brand/mascot` has the character, its
  colours, stickers, an A4 sheet and a 3D-printable figure.
- **The panels switch on with Kioskito.** At start each panel plays it
  walking in asleep with its cable's plug, plugging the logo in, and
  waking up as the logo lights up in the theme's colours (about four
  seconds; a square or standing screen gets a shorter version, e-paper a
  still). `bootAnimation: false` still turns it off.
- **Kioskito on the first-run card**, pointing at the editor's address,
  and in the editor at the few moments worth it: asleep with no panel or
  an unplugged one, surprised by a new Kiosko, an empty search or a
  service that can't be reached, in love when a plugin installs. It also
  greets you in the setup wizard and when the editor opens.
- **The Windows installer has Kiosko's icon** (installer, Start menu,
  Apps) and Kioskito on its pages.

- **Report a problem**, in Settings → General and in Activity: it builds
  the technical part of a bug report (version, system, how Kiosko is
  installed, screens by kind and size, plugins, what is failing, the last
  activity) and hides names, folders, e-mails and credentials before
  showing it. You read it, then copy it or open the issue on GitHub.
  Nothing is sent on its own (#161).
- **Seven more official plugins, optional**: **flights** (planes over your
  home, live, and an alert to look out when one passes low and close,
  #173), **kindle** (a jailbroken Kindle as an e-ink screen, in testing,
  #174), **azure** (a traffic light per Azure environment, #178),
  **office** (your AI agent sessions as pixel-art office workers, #179),
  **flow** (who waits for you, and how long, across your agent sessions,
  #180), **kitchen** and **aquarium** (#183). Install them from
  **Plugins → Store**.
- **A screen's touch mode in the editor**: Screens has a **Touch** tab with
  Off / Navigate / Everything, the widgets whose taps act, and the wait
  after a change (#177).

### Changed

- **Kiosko is orange now**, Kioskito's colour, instead of violet and
  cyan: the editor, the site, the store and the logo. Cyan stays for
  links. The site's blacks are warm. Panel themes don't change.
- **Text on orange is near-black** (6 to 8.5:1) instead of white, which
  was 2.4 to 3.2:1 and below WCAG AA. The editor's light theme writes in
  a deeper orange and red so they stay readable on white.
- **Screen firmware 0.1.7**: its own pages (the pairing code, hold BOOT,
  setup) in the same colours. Kiosko offers it to paired screens.

### Fixed

- **Taps on tiles that repaint by themselves** (a running stopwatch) were
  mostly dropped as "changed meanwhile": what a tap means is compared now,
  not its picture. `ctx.touch` is true for a widget with `tapActs` only
  where its taps arrive (#177).
- **Text no longer pokes out of its tile**: the canvas kit fits text by its
  ink (`measureInk`, `ink: true`), not its advance, and plugin tests paint
  with the panel's fonts. `core/date`, `core/image`, `core/json` and
  `core/push` no longer paint outside their tile. An isolated plugin no
  longer shows another profile's picture for a few seconds at start
  (#176).
- **One version per plugin**: the editor, the store and `kiosko plugins
  list` show the version of the plugin's `package.json` where it has one,
  as the update check does (#162).
- **Raw and PNG frames** are held to a size limit only when their device
  declares one; the limit for LY panels applies to JPEG only (#163).
- **`kiosko plugins check` no longer runs out of memory with heavy
  widgets.** It painted every size, theme and language in one go without
  letting go of the canvases it had painted, so a plugin with a 3D scene
  climbed past 4 GB and was killed (cats 0.3.0). It now uses the new
  `checkPluginAsync` from `@kiosko/sdk/testing`, which finds the same
  problems but frees that memory as it goes, and both reuse one canvas per
  size. `checkPlugin`, which the plugins' own tests call, works as before.

### Plugins

- **usage 0.4.1**: it loads in a browser again, so the site's demo and 3D
  view start with it.

## [0.2.29] - 2026-12-04

### Added

- **Three new official plugins, optional**: they are offered in the store
  and the editor as Kiosko's own, and installed only when you choose them
  (#157).
  - **events**: concerts, theatre, dance and plans near your place for the
    coming days and this weekend, filtered by kind, venue, price and words,
    and the artists you follow with a countdown and an alert when they
    announce a date near you. The Basque Country and Navarre with no key,
    anywhere through Ticketmaster with a free key.
  - **prices**: paste a product's link and see its price, its lowest in 30
    and 90 days and its history, with alerts when it reaches your target,
    drops or is back in stock. It reads the price the shop publishes for
    programs; a shop that blocks them is said to, never got round.
  - **telegram**: the latest posts of public channels (deal channels, news)
    with no account and, with a bot of yours, its groups' messages; filtered
    by your words, with the price picked out and a QR code to open the post
    on your phone.

### Changed

- **No data for pages that can't come on a panel.** Kiosko fetched every
  page of every screen, to have fresh data when the page changes. Now it
  fetches only the pages that can come on: the one on now, the rotation,
  the context pages, and the ones a tap reaches on a screen that takes
  taps. A page a pin hides on a screen without touch, a page or a screen
  that is switched off, fetches nothing. What can raise an alert keeps its
  data anywhere. On the maintainer's machine, a pinned Wi-Fi screen's other
  page stopped downloading and decoding a traffic map, a camera picture, a
  rain radar and air quality every 5 to 30 minutes (#159).
- **An isolated plugin sleeps while nothing uses it.** After two minutes
  with no request, its process stops and takes no memory; the Plugins page
  says *asleep · starts when needed*. The next request (a widget, a source,
  a job) starts it again in about half a second. On the maintainer's
  machine, three third-party plugins with nothing on the screens held about
  350 MB between them (#159).

### Fixed

- **The plugin store on a phone**: the category chips were squeezed to
  their icons, their names under the next chip, and the bar under the
  filters broke each part into two lines (in German at 360 px the page
  scrolled sideways). The chips keep their names and the row scrolls; the
  sort order goes under the count when it doesn't fit (#158).

### Plugins

- **events 0.1.0**, **prices 0.1.0** and **telegram 0.1.0**, new (#157).

## [0.2.28] - 2026-12-04

### Added

- **Put your screens in order.** Drag a screen by the grip at the left of
  its row (with a mouse, a finger or a pen), press Alt+↑ / Alt+↓ on its row,
  or use **Move up** / **Move down** in the screen's new **More** menu. It is
  the order of the editor's screen pills, Home Assistant's list and the Play
  page, and the editor opens on the first screen (#153).
- **Duplicate a screen**, from the **More** menu. The copy has the same
  pages, look and settings, with new ids, and opens right after its
  original with its name ready to type. It stays virtual until you choose
  its connection, so it never fights its original over a panel or a
  pairing (#153).
- **Undo and redo in the Screens view**: two buttons in the top bar, and
  Ctrl/⌘+Z, Ctrl/⌘+⇧+Z or Ctrl+Y outside text fields (in a text field the
  keys stay the browser's). Each step is read out (#153).

### Changed

- **Settings in six tabs**: **Panels**, **Location and hours**, **Data
  sources**, **Integrations**, **General** and **Advanced**, each with its
  address (`#/settings/<section>`); `#/settings` opens the one you were on
  last. **Data sources** has a filter, and its tab shows "!" when a source
  fails (so does **Integrations** when Home Assistant fails). Help folds to
  one line, and the browser's Find still looks in every section. At
  1440×900 the page was about 6,100 px tall; every section but Data sources
  now fits the window (#152).
- **A source's profiles and the setup's panels are tabs** that the arrow
  keys move through, and only the chosen one is built. The Plugins page's
  **Installed**, **Store** and **Updates** are links, as they behave (#150).
- **No more controls that act as soon as they change**: **Add a day…** in
  work hours is a menu button, holidays have an **Add** button (Enter adds
  too), and a new profile is made with a **+** button next to the profile
  picker (#150).
- **The keyboard in the setup and the Editor**: the setup's choices
  (language, orientation, starting pages, theme) and the browsers waiting to
  be paired are radio groups, one Tab stop each, that the arrow keys move
  through. The Editor's page cards are buttons (Enter or Space shows the
  page), and **New page** is a menu (#155).
- **The Editor's screen pills say there are more**: where the strip goes
  on, its end fades and an arrow scrolls to it; a mouse wheel scrolls it
  sideways, and the chosen pill always comes into sight (#149).
- **Screens on a phone**: entering a screen leaves its tabs in sight; the
  live picture is at most 120 px tall and the summary takes one line per
  fact (#149).
- **A new `npm install -g kiosko`, or the Windows installer, takes each
  bundled plugin's current release.** They were all given `^0.2.0`, which
  never takes a 0.3.x, so agents, usage, calendar, news, gitlab, github,
  llm and homeassistant were installed one or two minor versions behind.
  Installs made before keep theirs until updated from **Plugins** (#151).

### Fixed

- **An edit made just before switching a plugin or a job was lost**, and
  the editor then said "The configuration changed in another tab". Saves
  now go one after another, each with the revision of the one before, and a
  change made on the server's side waits for the edit (#148).
- **Contrast**: the faintest text is 4.7:1 or more on every background of
  both themes, and a switch that is off stands out from its card (3:1 or
  more) (#149).
- **German**: the question about changing a paired screen's connection,
  and "Ruhezeit" in the alerts summary (#149).
- **Changing a plugin's device to another kind lost what was set for it**
  without a word, even from the arrow keys on a closed list (Chrome on
  Windows). Now it asks first and names what it forgets, and "No" puts the
  list back; a device with only its defaults changes without asking (#155).
- **Add screen and the Editor's keys close with Esc**, or a click
  elsewhere, and give the focus back to their button. A click on the stage
  closes an open menu, and the arrows or Esc in a menu no longer move or let
  go of the selected tile (#155).
- **The store's safety check read plugins' documentation**: it flagged
  agents 0.3.1 for a script in its `docs/` that you copy into OpenCode and
  Kiosko never runs. The store and `kiosko plugins audit` now both leave
  `docs/` and `examples/` out, unless the plugin's own code loads from them
  (#154).
- **The plugin guide and What's new said background jobs are turned on in
  Settings → Plugins**; they are on the plugin's card, in **Plugins**
  (#154).

### Plugins

- **agents 0.3.2** declares the six environment variables it reads to find
  an agent's folder when it was moved from its default.

## [0.2.27] - 2026-12-04

### Changed

- **The Screens page shows one screen at a time.** Your screens are listed
  on the left, each with its state; the chosen one is on the right, with its
  name, state, live picture (now at most 200 px tall) and a summary always
  in sight, and its settings in five tabs: **Connection**, **Picture**,
  **Alerts**, **Interludes** and **Advanced**. The tab stays when you pick
  another screen, so a setting can be compared from one screen to the next,
  and the address keeps both (`#/screens/<id>/<tab>`). Long help folds to a
  line with a "?", and the browser's Find also looks in the hidden tabs.
  **Network screens (browsers)** has its own row in the list. On a phone,
  the list comes first and a screen opens on its own. With five screens of
  different kinds, the page was about 11,500 px tall at 1440×900; now it
  fits the window (#146).

### Fixed

- **Changing how a paired screen connects asks first.** Moving a Wi-Fi or
  browser screen to another kind of connection forgets its pairing, and a
  frame-file screen forgets how it knows its panel is plugged in, so the
  editor now asks before doing it. Clicking the connection a screen already
  has no longer resets its fields. Deleting a screen names it and says how
  many pages go with it (#146).
- **Every control on the Screens page has a name** for screen readers,
  including the switches; segmented choices say which one is on, the
  screen's switch says **Enabled**, and the keyboard focus can be seen
  across the editor (#146).
- **A new screen opens selected**, on **Connection**, with its name ready
  to type, instead of being added at the bottom of a long page (#146).

## [0.2.26] - 2026-12-04

### Added

- **Browser screens can be heard.** A screen opened in a browser can play
  a chime, or a chime and a sentence read aloud in Kiosko's language ("A 42,
  room 3"), when an alert takes it over or a widget asks for it. **Sound:
  chimes and spoken calls** on the screen's card turns it on (off by
  default), with its volume and a test; it is silent in the screen's quiet hours and while it is switched
  off, except for a critical alert. Browsers play nothing before a touch,
  so the page asks for one first. USB panels and Wi-Fi screens have no
  speaker and are never asked. A page opened before 0.2.26 plays nothing
  until it is reloaded, and its card says so. For plugin authors: an
  alert's `sound` (`chime` or `speak`), a widget's `cues(ctx)` and the
  `sound` capability; see "Sound" in [Writing plugins](docs/plugins.md)
  (#141).
- **Pushes from another computer.** With **Pushes from the network** on
  (Network screens card, off by default), the network-screens port also
  takes `POST`/`PUT /api/push/<name>`, with each push's own token and
  nothing else of the API. Ten wrong tokens from one address in a minute
  are refused for a while, and with HTTPS on, a push never travels in the
  clear (#141).
- **A reception page** at `/call/`: "Call next", "Call again" and "Cancel
  the call" for a waiting-room queue, by its push. Codes only: it has no
  field for names (#141).
- **Plugins say what they cost to run.** A plugin, or one of its widgets,
  can declare the memory and processor it needs (`resources`). The editor
  shows it on the plugin's card, and warns when you add a widget only if
  this machine has less than four times that free; the store page shows it
  too. `kiosko plugins check --resources` measures it: each widget painted
  for half an hour of simulated time, three runs, with what to declare
  when the figure is too low and a warning when memory keeps growing. See
  "What it costs to run" in [Writing plugins](docs/plugins.md) (#140).

### Changed

- **An isolated plugin's memory cap follows what it needs**: 256 MB plus
  twice what it declares, at most 2 GB or a quarter of the machine,
  instead of 256 MB for every plugin. The Plugins page shows it (#140).

### Fixed

- **Photos, isolated, no longer restarts over and over** with large
  pictures: scaling an image works in the isolated process, and the full
  picture is let go at once. Twelve 12 MP photos on a 1920×462 panel now
  peak around 250 MB, under a 376 MB cap (#140).

### Security

- **Kiosko's own HTTPS certificates name their keys with SHA-256**
  instead of SHA-1. An authority made by 0.2.24 or 0.2.25 keeps working:
  the new server certificates take its name from it. HTTPS on the network
  screens already negotiates a post-quantum key exchange
  (X25519MLKEM768) with any browser that offers it, and a test now makes
  sure it stays so (#143).

### Plugin releases

- **homeassistant 0.4.1**: the Visits widget no longer stays on "Reading
  its history…" when Kiosko connects while Home Assistant is still
  starting (right after the machine boots): the history of entities that
  appear late is read when they appear, and a refused read is tried again.
- **photos 0.1.1**: a tap brings the next photo, at once.
- **finance 0.1.1**: rises and falls in the theme's own colours, following
  **Rises in**.
- **waiting-room 0.1.1**: recent calls in the same size on every row, and
  an optional heading.
- Memory figures as measured with `kiosko plugins check --resources`, for
  isolation to follow: **batteries 0.1.1**, **chess 0.1.2**, **clocks
  0.1.1**, **disks 0.1.1**, **electricity 0.1.2**, **network 0.1.2**,
  **ntfy 0.1.1**, **runners 0.1.3**, **share 0.1.2**, **switchbot 0.2.2**
  and **world 0.1.2** (and the three above).

## [0.2.25] - 2026-12-03

### Security

- **What goes to your screens stays private from tomorrow's quantum
  computers.** Pairing and every
  session with an ESP32 Wi-Fi screen or a browser screen now add ML-KEM-768
  (FIPS 203) to the elliptic-curve exchange (protocol 2), so traffic recorded
  today can't be opened later by breaking P-256. Each session gets a fresh
  ML-KEM secret of its own. Wi-Fi screens need firmware 0.1.6: *Update
  firmware to 0.1.6* on the screen's card. A screen still on older firmware keeps
  working with protocol 1 until then, and Kiosko's log says so; a screen
  paired with protocol 2 never falls back to it. Screens and browsers paired
  before keep their keys, and their sessions are protected from now on; pair
  them again (BOOT on a Wi-Fi screen, then *Pair again*) to make the key itself
  quantum-safe. An open browser page reloads itself to the new viewer.

### Deprecated

- **Protocol 1 of Wi-Fi screens, until 2027-02-03.** It is the protocol
  without ML-KEM, still spoken to screens on firmware before 0.1.6. The first
  release after 2027-02-03 drops it, and those screens stop connecting until
  their firmware is updated. Until then Kiosko's log warns about each one.

### Fixed

- **Network screens over HTTPS with an encrypted private key and no
  passphrase set** now say so in the editor ("passphrase"), instead of
  OpenSSL asking for it on the terminal or failing as "invalid".

## [0.2.24] - 2026-12-03

### Added

- **A tap reaches the widget under the finger** (touch, second step). A
  widget can answer a tap on a browser screen: show another view of itself
  (a small state that goes back after `viewMs`, a minute by default), fetch
  its data again, or let the tap go on to the tile and the page as before.
  What the finger touched is what is answered: the data and view of the
  frame on the glass, and a tap on something that had just changed by
  itself doesn't reach it (the same 0.7 s as before). Kiosko's **List**
  pages through what doesn't fit, and **Image** brings the next picture of
  its folder or fetches its address again. The editor's **Tap** says what
  the widget did. It works for screens in their own threads and for
  isolated plugins. For plugin authors: `tap`, `viewMs`, `tapActs` and
  `ctx.view`, the `touch` capability, and `tapWidget` and `checkTaps` in
  `@kiosko/sdk/testing`; see "Taps" in [Writing plugins](docs/plugins.md)
  (#135).
- **Rises and falls in your colours.** Settings has **Rises in**:
  automatic, green or red. Automatic paints rises red in Chinese (as in
  China and Taiwan) and green elsewhere; errors and warnings keep their
  colours. Every theme has rise and fall colours of its own, separate from
  the status ones, and the JSON widgets get **Rise** and **Fall** tones
  that follow the setting. For plugin authors: `theme.colors.up` and
  `down`, already swapped, and the `trend-colors` capability; a variation
  is painted with them and an arrow or a sign, never with `ok`/`alert`
  (#134).
- **Alerts leave the panel by themselves.** In each screen's alert
  settings, Info and Warning alerts leave the panel by themselves after 15
  minutes by default, counted from when they first came; critical ones stay
  until seen unless you set a time for them too. A closed alert
  stays in the editor's list, not on the panel (#136).
- **Browser screens over HTTPS**, for networks where nothing may travel in
  the clear: Kiosko's own certificate, from a small authority of its own
  fenced to this computer's names and local addresses, or your
  organisation's (PEM or PKCS#12, read again when it is renewed). Off by
  default; **Encryption (HTTPS)** on the editor's Network screens card. A
  page left open on http follows the switch by itself. See "HTTPS" in
  [browser-screens.md](docs/browser-screens.md) (#130).
- **A TV as a screen**: "A TV with a Fire TV Stick or a Chromecast" in
  [browser-screens.md](docs/browser-screens.md): which sticks work, Fully
  Kiosk Browser on each, the screensaver, the TV's timers and burn-in
  (#129).

### Fixed

- **Old alerts no longer come back as new.** Kiosko forgot that an alert
  had been seen as soon as its plugin stopped returning it for a moment (a
  Bluetooth door sensor heard every few minutes), and after a restart. Now
  it remembers each alert for a day after it was last returned, also
  across restarts, so a seen or closed alert stays so while it is the same
  event (#136).

### Plugin releases

Seven new optional official plugins, offered in the store and the editor
(#132, #133):

- **3d-printer 0.1.0**: your 3D printer (Klipper with Moonraker, OctoPrint,
  Bambu Lab in LAN mode): the model's picture, progress, time left, layer,
  temperatures and the camera; alerts when a print fails or is done.
- **photos 0.1.0**: a photo frame from a folder or Immich, fitted to the
  tile's shape and the same on every screen; on this day, and a slideshow
  interlude.
- **streaming 0.1.0**: an on-air light and the stream's numbers from OBS,
  Twitch and YouTube, never the chat's text; going live can bring up a
  page of its own.
- **transit 0.1.0**: your stop's next departures through Transitous, in
  real time where the operator publishes it, and when to leave.
- **finance 0.1.0**: currencies (ECB) and coins (CoinGecko) with no key,
  stocks with a free key; a quote with the day's curve, a list, a ticker,
  which exchanges are open and a portfolio kept on this machine.
- **waiting-room 0.1.0**: a call display for waiting rooms, codes only,
  by Kiosko's push API, MQTT or a queue system's JSON.
- **uptime 0.1.1**: websites, ports and certificates checked from this
  machine, or read from Uptime Kuma or Gatus.

And:

- **switchbot 0.2.1**: a door's alert holds while its sensor is heard late,
  and says how old the reading is.

## [0.2.23] - 2026-12-02

### Added

- **Touch: a tap on a browser screen** (an old phone, a tablet, a touch
  monitor). A tap dismisses the alert (a critical one asks for a second
  tap), wakes a screen that is asleep or dimmed for the night, cuts an
  interlude short, shows the next widget of the tile's stack, or else goes
  to the next page; the page then stays for a minute. If what was under the
  finger had just changed by itself (less than 0.7 s before), the tap brings
  back what was there. The screen's live picture in the editor has a **Tap**
  toggle to try it with the mouse, and `POST /api/screens/<id>/tap` does the
  same. Settings under `screen.touch`; see "Touch" in
  [browser-screens.md](docs/browser-screens.md). Wi-Fi screens don't send
  taps yet (#126).
- **An old phone or tablet as a screen**: a guide in
  [browser-screens.md](docs/browser-screens.md) with which devices work,
  what each page costs, Chrome or Fully Kiosk Browser, Android and iPad
  settings, battery care (charge limits, or a smart plug driven by Home
  Assistant) and AMOLED burn-in (#127).

### Changed

- **Browser screens are lighter on old devices.** The viewer draws parts
  straight onto the canvas and keeps at most 8 Mpx of decoded pictures
  waiting; its crypto is faster in 32-bit integers. On an emulated tablet
  with a CPU 4× slower, decoded pictures peak at 26 MB instead of 185 MB,
  and a full-screen interlude takes about a third less of its time (#127).
- **Browser screens come back by themselves**: within half a second of
  the network returning, about 6 s after Kiosko restarts, and after 10 s
  hidden they let go so Kiosko pauses the screen. A page left open when
  Kiosko is updated loads again once, by itself, from the next update on
  (#127).

### Fixed

- **Animations inside a tile are no longer cut** on browser and Wi-Fi
  screens. Frames sent ahead counted as parts waiting, so Kiosko sent a
  whole frame that dropped the rest of the animation: 0.6 fps instead of
  about 12. It happened most on a phone in portrait (#127).

## [0.2.22] - 2026-12-02

### Added

- **Screens get only what changed.** Browser screens, and Wi-Fi screens
  with firmware 0.1.5, are sent the rectangles that changed since the last
  frame (on a grid of 16 px) instead of the whole frame. A seconds clock on
  a 960 × 540 browser page is about 2 KB a second instead of about 29 KB;
  on the ESP32 a tick decodes in 2–3 ms instead of 66–82 ms. A screen that
  comes back (a reload, a new session) gets the picture rebuilt at once from
  what Kiosko kept. Older viewers and firmware get whole frames as before.
  The protocol is in [remote-screen.md](docs/remote-screen.md#frames-in-parts)
  (#122).
- **A clock every screen shares.** Kiosko learns each screen's clock
  (within a few milliseconds on a LAN) and shows each part at its moment.
  Animations inside a tile go out ahead of time, each frame with the moment
  it is shown, so a screen plays them on time whatever the network does: on
  the ESP32, a 12 fps animation plays at about 11.6 fps with no frame
  skipped (#122).
- **Animations together on every screen** (SDK, `animationSync`, capability
  `animation-sync`). A widget that opts in is asked for its animations at
  the same moments on every screen that shows it with the same options,
  with the same random numbers, and plays them from the same instant on
  Kiosko's clock, on several Kiosko too when their clocks are synced. See
  "Together on every screen" in [Writing plugins](docs/plugins.md) (#124).
- **Screen firmware 0.1.5** for the Waveshare ESP32-C6-LCD-1.47: frames in
  parts and the shared clock. The screen's card offers it (*Update
  firmware to 0.1.5*), and so does the web installer (#123).

### Fixed

- **Wi-Fi screens: a frame no longer covers the pairing window** until its
  once-a-minute repaint, and a status page drawn just after a frame asks
  for the frame again (#123).

### Plugin releases

- **cats 0.2.5**: the same room on several screens plays the same gesture
  at the same moment (with Kiosko 0.2.22; older ones ignore it), and a LEGO
  set built on two screens at once is one trophy, not two.

## [0.2.21] - 2026-12-01

### Added

- **A widget can fetch at its tile's size and in its screen's look** (SDK,
  `fetchSize`). Its `fetch` gets `ctx.size`: the box `render` will get, its
  zoom and whether the screen's theme is dark (`isDarkTheme`, new, from the
  theme's background), as the screen laid the tile out and paints it (from
  a screen's thread too, and in an isolated plugin's process). A new size
  (the tile resized, its zoom or the screen's text size changed) or a
  theme switch, by the time of day too, is a new fetch, showing the old
  data meanwhile; the same widget in tiles of two sizes, or on screens of
  two themes, fetches once for each. For data made elsewhere at a size and
  in a look, like a picture a server renders: the Grafana panel of
  `metrics` uses it. See `fetchSize` in [Writing plugins](docs/plugins.md)
  (#117, #119).

### Plugin releases

- **metrics 0.1.0** (new): Prometheus, Alertmanager and Grafana on the
  panel. Any PromQL query as a big number with its last hour, a chart or
  traffic lights with thresholds (also VictoriaMetrics, Thanos and Mimir,
  several servers at once); the alerts firing, the critical ones full
  screen, and a dismissed one stays dismissed; Grafana panels as Grafana
  draws them, at the tile's own size and zoom and in Grafana's light or
  dark theme as the screen's (with Kiosko 0.2.21; 480 × 300 and dark
  before); under the image renderer's minimum, drawn at it in the tile's
  shape and shrunk. Install it with `kiosko plugins add metrics`.

## [0.2.20] - 2026-11-30

Tried on a real Mac (Apple Silicon, macOS 26) with a Thermalright USB
panel: it installs from npm, isolated plugins are fenced, and the panel
shows Kiosko's pages, the right way up. These are the fixes that came out
of it.

### Fixed

- **Log times are local.** The log printed times in UTC (`[15:13:00]`
  while the panels said 16:13); they are now in the computer's time zone.
- **The service on macOS uses `launchctl bootstrap`** instead of the
  deprecated `launchctl load -w`, and `kiosko service print` run inside a
  sandbox prints the real service, without the sandbox's port or folders.
- **The restart hint fits the system.** After `kiosko plugins link`, Kiosko
  said to run `systemctl --user restart kiosko` everywhere; it now gives the
  command for macOS, Linux, Windows or the sandbox you are in.
- **`kiosko plugins link`, `add` and `remove` work next to a running
  sandbox.** They took the `--port` a sandbox adds for a plugin name.
- **`kiosko doctor` in a sandbox no longer looks for screens on the local
  network,** which a sandbox never does.
- **Installing a plugin made for another system says so** ("kiosko-plugin-disks
  works on linux, not darwin") instead of failing with npm's raw log.
- **A dismissed alert from an isolated plugin stays dismissed.** Each time
  an isolated plugin's source read new data (the disks plugin, every
  minute), its alerts went missing for a moment while its process
  answered; Kiosko took them for gone, forgot they had been seen, and
  showed them again as new. Until the new answer comes, the last one now
  stands in (#115).

### Plugin releases

- **system 0.2.4**: on macOS, memory in use is measured as Activity
  Monitor does (from `vm_stat`); it showed about 95 % used on a Mac with
  most of its memory free.
- **switchbot 0.2.0**: a macOS reader, through a small CoreBluetooth helper
  the plugin builds on first use (needs the Command Line Tools, and asks
  for Bluetooth permission as "Kiosko SwitchBot"). Devices keep the names
  you gave them on Linux, since their address travels in what they
  broadcast. Not yet tried with real devices from a Mac.

## [0.2.19] - 2026-11-30

### Added

- **The theme can change with the time of day.** In **Settings**, below the
  panel themes, **Change with the time of day** takes a list of changes: at
  a clock time, or at sunrise or sunset with an offset in minutes
  (`sunset+30`), each to a theme. The latest change before now holds, across
  midnight; the theme picked above is the one used when no row is valid.
  Each screen can have its own list, and a screen with a fixed theme or a
  screen of few colours (e-ink) is left alone. The switch shows on the
  minute, without a restart, repainting every widget, including the ones
  that never redraw. Sunrise and sunset use your location in Settings
  (07:00 and 20:00 without one, and the editor says so). In the config file
  it is `themeSchedule`; see
  [The theme by time of day](docs/config-schema.md).

### Fixed

- After a theme change, a widget of an isolated plugin that never redraws
  no longer keeps the old theme's colours.

### Plugin releases

- **homeassistant 0.4.0**: a **Visits** widget counts how often a motion
  sensor or an event fires (a cat's litter box, a door): today's count big,
  the last one, the average of the last days, and a warning when today is
  far from what is usual by this time of day.
- **disks 0.1.0** (new): disk health without root: temperature against the
  drive's limits, wear, errors and spare per disk; days without a crash from
  the system journal, with the PCIe link and power-saving settings of each
  NVMe drive; and alerts when something gets worse. Linux only.

## [0.2.18] - 2026-11-30

### Added

- **Three more official plugins: ntfy, share and board.** They are now
  offered on the Plugins page and in the store as optional official plugins
  (never installed by default): notifications from ntfy or Gotify, a link or
  short text sent from your phone shown big with a QR code, and a kanban
  board from GitHub Projects, GitLab, Trello or Linear. The store lists all
  34 official plugins.

### Fixed

- **An isolated plugin's widget no longer stays on "Starting…".** When a
  widget asked an isolated plugin for live data while the plugin's process
  was still starting (at boot, or after it was restarted), the request was
  refused and never made again. It is now kept and set up as soon as the
  process is ready. Two related bugs went with it: a request stopped while
  the process was down came back with the next process, and after a restart
  a source that reads other sources got the values it had at first, not the
  current ones.
- **Alert titles fit on small screens.** On a 480×320 panel an alert such
  as "In Progress 5/3" was cut to "In Prog…" (and to "In Pr…" on a 172×320
  ESP32 screen). The title now takes the largest size at which it fits whole
  on one, two or, on tall screens, three lines, and is only cut when nothing
  else fits.
- **A `file` screen in `/proc` or `/sys` no longer hangs Kiosko.** On
  Node.js 22 and 24, creating a folder under `/proc` never returns, so a
  `file` screen pointed there froze Kiosko. Such folders (also through a
  symbolic link, or wherever those filesystems are mounted) are now refused,
  and the screen says why. Plugins' own data and cache folders get the same
  check.

### Plugin releases

- **homeassistant 0.3.2**: the camera widget counts a picture's age from
  when the camera took it, when the camera says (Blink does), instead of
  from when Kiosko first saw it: a two-week-old Blink picture no longer
  reads "9 min ago". A new **Show when it was taken** option adds the clock
  time, with the date when it is not from today.

## [0.2.17] - 2026-11-29

### Added

- **Third-party plugins run fenced, in a process of their own.** A plugin
  that is not Kiosko's own (built in or official) now runs, by default, in a
  separate Node.js process started with Node's permission model, so what it
  declares is all it can do: it reads its own folders and what it declares,
  writes only its data and cache folders, runs programs or uses the network
  only if it says so, and gets only the environment variables it declares
  (never your tokens). Its memory is capped at 256 MB, and it is started
  again if it stops. Kiosko's own plugins run as before. Each third-party
  plugin has an **Isolated** switch on the Plugins page, which also says
  what it is let do: if one stops working, turn the switch off for it. Not
  available on Windows yet (the plugin then runs in Kiosko's process, and
  the Plugins page says so); the network
  can only be fenced on Node.js 25 and later. Each isolated plugin costs
  about 140 MB resident (about 38 MB of its own; the rest is shared with
  Kiosko), and a picture painted there takes 3–4.5 ms instead of under
  0.2 ms, off the frame's path. Plugins that bring screens stay in Kiosko's
  process. See [Isolation](docs/plugins.md#isolation).
- **Kiosko reads a plugin's code and says what it does.** The audit reads a
  plugin's published code without running it and compares what it can do
  (contact the network, run programs, read files outside its folders, run
  code made from text, read environment variables, load native code) with
  what it declares. The Plugins page shows the result on third-party
  plugins, the store flags releases that use something they don't declare,
  and `kiosko plugins audit <folder|package|file.tgz>` runs it from a
  terminal (it is also part of `kiosko plugins check`). No official plugin
  gets a warning. A read like this can miss what code hides.
- **Background jobs.** A plugin can now do scheduled work while no widget
  shows it (keep an offline copy of a calendar, prune a cache). Every job is
  off until you turn it on in **Settings → Plugins**, on the plugin's card,
  which shows its schedule, its last run and how it went, and the next one.
  A job runs at most once a minute, one run at a time, with a timeout, and a
  failing one is retried later and later. No official plugin has one yet.
- **For plugin authors**, documented in [Writing Kiosko plugins](docs/plugins.md):
  - **Capabilities**: a plugin asks for what it uses by name
    (`requires: ['jobs']`, or `hasCapability('jobs')` at run time) instead
    of guessing from the version. A Kiosko without one refuses the plugin
    before any of its code runs and says why; the store shows "Needs Kiosko
    0.2.17 or later" instead of offering it, and the update check offers the
    newest version this Kiosko can run. Kiosko 0.2.16 and older don't know
    capabilities: for a plugin that must not load half on them, raise `sdk`
    to `">=0.2.17"` too.
  - **Sources that read other sources** (`sources`): kept alive while the
    source that reads them is, woken shortly after they change, and refused
    when they would make a circle. Example: `examples/leave-now`, "leave at
    8:35 for Standup" from the calendar and a travel time.
  - **Screens from plugins** (`defineDevice`, `permissions.screens`): a
    plugin can add a kind of screen, push or pull, and Kiosko adapts frames
    to screens with few colours (ordered, Floyd–Steinberg or Atkinson
    dithering), with an `ink` theme for them. The Frame file screen now runs
    on the same API and writes exactly the same bytes. Example: an e-ink
    simulator with two screens, one that pulls its picture the way TRMNL
    does, in `examples/device-plugins`.
- **What's new, on the site and in GitHub releases.** This changelog, a
  [What's new](https://kioskolcd.dev/docs/whats-new/) page in five languages
  (linked from the site's footer), and GitHub releases that take their notes
  from here.

### Changed

- **Seven more official plugins.** art, chess, clocks, electricity, network,
  runners and world (new in 0.2.12) are now official optional plugins:
  offered on the Plugins page, not installed with Kiosko. The store
  catalogue that comes with Kiosko lists 31 official plugins, all with texts
  in the five languages (it had 19, many only in English and Spanish).
  electricity is marked "Only useful in Spain": it is shown everywhere, and
  hidden only by the store's **Useful where I am** filter.
- **A quieter system journal.** Routine lines, such as each animation
  played, are still shown on the editor's **Activity** page but are no
  longer written to the systemd journal on disk; `KIOSKO_DEBUG=1` prints
  them too.

### Plugin releases

- **cats 0.2.4**: the painted cats and rooms are kept in the plugin's RAM
  cache (up to 32 MB, never on disk), so a new screen thread reads them
  instead of painting them again: the first picture after a restart takes
  53–63 ms instead of 240 ms. The pictures are exactly the same.
- **mirror 0.2.4**: **Now playing** asks the media players only when one
  says something changed (it listens with `gdbus monitor`) instead of every
  time it is read: from 2 `gdbus` runs a minute to none in the measured
  setup. It goes back to asking where the monitor can't run.
- **gitlab 0.3.1**: when `glab` isn't logged in, it no longer starts `glab`
  every minute only to hear that again; it tries again after 5 minutes.
  Network failures are still retried every minute.

New on npm, not yet in the official list: install them from **Plugins →
Install from npm**.

- **kiosko-plugin-ntfy 0.1.0**: notifications from your phone, servers and
  scripts, from ntfy topics (ntfy.sh or your own server) or a Gotify server:
  the latest one big, a list of recent ones, a count per topic, and a
  full-screen alert for urgent ones. Home Assistant, Uptime Kuma, Grafana,
  GitHub Actions, Proxmox, cron scripts and the ntfy app already send to it.
- **kiosko-plugin-share 0.1.0** ("Pásalo al panel"): send a link or a short
  text from your phone or computer and the panel shows it big, with a QR
  code another device can scan from across the room; from Kiosko's push API,
  an ntfy topic (your phone's share menu) or the next video call in your
  calendar. Wi-Fi codes become a "Join the Wi-Fi" card.
- **kiosko-plugin-board 0.1.0**: your kanban board at a glance, from GitHub
  Projects, GitLab issue boards, Trello or Linear: cards per column with
  work-in-progress limits, what is assigned to you, and what is blocked or
  stuck. Read access only; several boards as source profiles.

## [0.2.16] - 2026-11-29

### Changed

- **Kiosko uses about half the memory.** On Linux (glibc, Node.js 23.11 or
  newer), `kiosko start` now tunes the system's memory allocator for itself
  when it starts (same process, so
  systemd and launchers notice nothing; about half a second more to start).
  On the maintainer's machine Kiosko went from about 1.1 GB to about 0.55 GB.
  In a 2-hour test with a copy of that setup: about 855 MB before, 528 MB
  after, with the same CPU use. If you already set `MALLOC_*` variables or
  preload another allocator, Kiosko leaves them alone; `KIOSKO_MALLOC=system`
  turns this off.
- **Screens that paint in their own thread no longer pile up old pictures.**
  A thread used to keep the last 256 pictures it had been sent, whether or not
  anything still showed them; a rain radar, for example, sends a new one every
  10 minutes, so after a couple of days that could reach about 270 MB. Now a
  picture is kept only while some widget's data shows it.

### Plugin releases

- **news 0.3.2**: news photos now appear on screens that paint in their own
  thread (they showed a plain band where the photo goes), and stories no
  longer keep their feeds' text in memory. Photos are shrunk to fit 1920 px
  per side and the main process keeps no decoded photos.

## [0.2.15] - 2026-11-27

### Added

- **Any browser can be a screen.** An old tablet or a spare phone on your
  network can show one Kiosko screen full-screen. Turn on **Network screens**
  in the editor (off by default), open the address it shows (there is a QR
  code), and type the 6-digit code the browser displays. The picture follows
  the device's size and turns when it turns; after a reload or a Wi-Fi drop it
  reconnects without pairing again. Pictures travel encrypted, only paired
  browsers get them, and the editor itself stays reachable only from your own
  computer. Experimental: not yet tried on real old Android WebViews or iPad
  Safari. See [Browser screens](docs/browser-screens.md).
- **Sandbox mode, for developers and testers.** `kiosko start --sandbox`
  runs a throwaway Kiosko that cannot touch your real one: its settings, cache,
  home folder, temp folder and Frame files all live inside the sandbox; USB
  panels, Wi-Fi screens and the Home Assistant MQTT link are off unless you
  allow them; it refuses the real port 7420, and it stops by itself after 2
  hours (by default). The editor shows a SANDBOX badge. `kiosko sandbox list` and
  `kiosko sandbox stop` find and stop the ones still running. See
  [Sandbox mode](docs/sandbox.md).
- **Context rules can read one profile of a source.** A rule that brings a
  page up from a source's value (for example, "more than 5 tech stories") can
  now pick which of the source's profiles it reads. The editor has a
  **Profile** picker under **Source**.

### Changed

- **Tiles skip widgets with nothing to show.** In a tile with several widgets
  taking turns, a widget that is empty, still loading or failing now passes
  its turn to the others, so the tile shows something useful instead of
  "loading" or an error. If none has anything, the first is shown as before;
  tiles with a single widget behave exactly as before. Each widget has a new
  setting, **When it has nothing to show**: "Pass its turn" (the default),
  "Hide" or "Always show". Turns no longer flicker when a widget comes and
  goes: whatever comes stays at least half a turn.
- **Less CPU.** Each screen reuses the same canvases instead of making a new
  one for every frame (the time spent cleaning up memory fell from 2.4 % to
  1.1 % of a core); far fewer helper programs are started (about 30 a minute
  down to about 9); text widgets reuse the letter widths they already measured,
  so they paint faster after a restart. In a test with a copy of the
  maintainer's setup, Kiosko went from about 10.4 % to 7.1 % of a core.
- **A screen whose panel has been gone for a minute gives its thread back.**
  That frees about 45 MB per screen; when the panel comes back, the first
  picture takes about a second longer.
- Together with 0.2.13 and 0.2.14: on the maintainer's machine, Kiosko went
  from about 23 % of a core (0.2.12, with two of the three panels unplugged)
  to about 2 % (0.2.15).

### Fixed

- **Short card tiles show their widget again.** On a short card with a title
  (about 50 px tall or less), the title and padding took the whole height and
  the widget showed only its name. Now the title is left out when it would
  leave the widget no room for a line of text. Every other size looks exactly
  the same.
- **ESP32 screens no longer report odd round-trip times or drop out when the
  computer's clock jumps** (for example when the time is set at boot).

### Plugin releases

Most of these teach a widget to say when it has nothing to show, so it passes
its turn in a shared tile (see above).

- **agents 0.3.1**: the sessions widget is "loading", not "empty", before its
  source answers.
- **art 0.1.2**: never shows a box, a cover or a frame instead of a
  picture (some museum entries are photos of an album's case); the work
  widget passes its turn until the picture has arrived.
- **calendar 0.4.1**: the week-load widget passes its turn when there are no
  working days to show.
- **chess 0.1.1**, **electricity 0.1.1**, **gaming 0.1.1** (cooling),
  **github 0.3.1** (while GitHub isn't set up), **gpu 0.2.4** (no GPU),
  **homeassistant 0.3.1**, **logs 0.1.2**, **network 0.1.1**, **usage 0.3.1**
  and **world 0.1.1**: their widgets pass their turn when they have nothing to
  show.
- **runners 0.1.2**: widgets pass their turn when no runner is set up; a tall
  tile keeps room for the caches and free disk lines.
- **switchbot 0.1.2**: asks Bluetooth once per scan instead of every 2 seconds
  (less CPU).
- **system 0.2.3**: the health widget checks for failed services every 3
  minutes instead of on every refresh (less CPU).

## [0.2.14] - 2026-11-27

### Changed

- **No work for frames nobody will see.** A frame that looks the same as the
  one the panel already shows is no longer encoded or sent at all; a clock
  without seconds repaints once a minute instead of every second; and two
  copies of the same widget with the same options now share one fetch. In a
  test with a copy of the maintainer's setup, Kiosko went from 16.9 % to about
  10 % of a core, with exactly the same pictures on the panels. The news
  screen, for example, went from 63 encoded frames a minute (of which only 5
  were new) to 5.5.
- **The USB sender in `contrib/usb-sender` sleeps until there is a new
  frame.** It used to check the frame file 200 times a second. On a test
  panel its CPU went from 1.7 % to 0.1 % of a core, and a new frame reaches
  the panel sooner (about 0.4 ms instead of 2.9 ms). Reinstall it with the
  `install` line in its README to get this.

## [0.2.13] - 2026-11-27

### Added

- **Screens pause when their panel isn't there.** A screen whose panel is
  unplugged, offline or switched off is no longer painted, encoded or sent,
  and the data only it needs stops being fetched. It resumes by itself, with
  a fresh full picture, the moment the panel is back. This works on its own
  for USB panels and ESP32 Wi-Fi screens; a Frame file screen gets a new
  option, **Pause when its panel is unplugged**, which watches the USB device
  (by its serial), a heartbeat file the sender touches, or a command you give.
  The editor shows «Panel disconnected · paused (saving CPU)», and
  **Detect serials** lists the USB panels plugged in. With three screens and
  only one panel plugged in, Kiosko went from about 22 % to about 7 % of a
  core in testing.
- `kiosko doctor` shows whether each Frame file screen's panel is present.
- The USB sender in `contrib/usb-sender` touches a heartbeat file while its
  panel is connected, so Kiosko can tell when it isn't.

## [0.2.12] - 2026-11-27

### Added

- **Pages that come up by context.** A page can now come to the screen by
  itself when a program is running (a game, for example), when a source's
  value crosses a threshold, during a time window, or when one of its widgets
  is urgent, and go away again afterwards. Rules have priorities and a short
  hold so pages don't flicker; the editor shows why a page is on screen
  ("fixed by: game open (steam)"). Configs without rules rotate exactly as
  before. See [Pages](docs/pages.md).
- **Source profiles.** A data source can now run several configurations side
  by side: two news decks with different feeds, separate calendars, several
  GitHub or GitLab accounts, several Home Assistant homes. Each tile picks the
  profile it shows; **Settings → Data sources** shows them as tabs. See
  [Data sources](docs/data-sources.md).
- **JSON widgets and pushes from your own scripts.** New widgets show a value
  (with thresholds and a history curve), a list or a line of text from any
  JSON address, without writing a plugin. Or push data from a script, a cron
  job or a home-automation tool with `POST /api/push/<name>` and a token you
  create in **Settings → Push**. See [JSON widgets and push](docs/rest-webhook.md).
- **Night mode for ESP32 screens.** Each Wi-Fi screen can dim its backlight
  during the hours you choose, and the backlight goes off while Kiosko shows
  the screen black (switched off, asleep or disabled). Alerts always light it.
  Needs the screen's firmware 0.1.4.
- **Firmware updates offered from the editor.** When a newer firmware is
  available for an ESP32 screen, its card offers **Update firmware to …**. It
  downloads the image from Kiosko's GitHub release, checks it, and updates
  the screen over Wi-Fi. It is never automatic.
- **Web installer for ESP32 screens** at
  [kioskolcd.dev/flash](https://kioskolcd.dev/flash/), in five languages:
  flash a new board from Chrome or Edge over USB, nothing to install.

### Plugin releases

New plugins, in the store (**Plugins → Store**):

- **art 0.1.0**: a public-domain work of art of the day from The Met, the Art
  Institute of Chicago, the Rijksmuseum or Taiwan's National Palace Museum,
  fitted to the tile, always with its title, artist, museum and credit. No
  keys.
- **chess 0.1.0**: the Lichess daily puzzle, solved from Kiosko's Play page
  with a game controller or the keyboard; with a Lichess token, your puzzle
  rating and the games waiting for your move.
- **clocks 0.1.0**: the time in words in five languages, a binary clock, Nixie
  tubes, an hourglass that empties with your working day, and the Game of Life
  drawing the time. No network.
- **electricity 0.1.0**: the electricity price by the hour (Spain's regulated
  PVPC tariff, from Red Eléctrica, no key), today's and tomorrow's bars, and
  the cheapest hours.
- **network 0.1.0**: latency, jitter and packet loss to your router and the
  internet, Wi-Fi signal, public IP, an optional speed test (off by default),
  what Pi-hole or AdGuard Home blocked, and an alert when the connection
  drops.
- **runners 0.1.0**: your CI runners: whether the GitLab runner is up and its
  jobs, how much disk its caches take and how fast they grow, free space, and
  optionally GitLab, GitHub Actions and Prometheus figures. Read only.
- **world 0.1.0**: a world map with day and night as they are, your team's
  cities and whether they are at work, and the whole Earth from the weather
  satellites (GOES, Meteosat, Himawari) every 10 minutes. No keys.

Updated plugins:

- **calendar 0.4.0**: new **Your week in meetings** widget (meeting time
  against free time for each working day, and your next free 2-hour block);
  separate calendars as source profiles.
- **github 0.3.0** and **gitlab 0.3.0**: several accounts, as source profiles.
- **homeassistant 0.3.0**: several homes, as source profiles.
- **news 0.3.0**: several news decks as source profiles, and a per-tile
  **topics** filter (words to include, `!word` to leave out).

[0.2.37]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.36...v0.2.37
[0.2.36]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.35...v0.2.36
[0.2.35]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.34...v0.2.35
[0.2.34]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.33...v0.2.34
[0.2.33]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.32...v0.2.33
[0.2.32]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.31...v0.2.32
[0.2.31]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.30...v0.2.31
[0.2.30]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.29...v0.2.30
[0.2.29]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.28...v0.2.29
[0.2.28]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.27...v0.2.28
[0.2.27]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.26...v0.2.27
[0.2.26]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.25...v0.2.26
[0.2.25]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.24...v0.2.25
[0.2.24]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.23...v0.2.24
[0.2.23]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.22...v0.2.23
[0.2.22]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.21...v0.2.22
[0.2.21]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.20...v0.2.21
[0.2.20]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.19...v0.2.20
[0.2.19]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.18...v0.2.19
[0.2.18]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.17...v0.2.18
[0.2.17]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.16...v0.2.17
[0.2.16]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.15...v0.2.16
[0.2.15]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.14...v0.2.15
[0.2.14]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.13...v0.2.14
[0.2.13]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.12...v0.2.13
[0.2.12]: https://github.com/kiosko-lcd/kiosko/compare/v0.2.11...v0.2.12
