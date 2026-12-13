# The config schema, `validate` and `import`

Kiosko keeps everything in one file, `config.json` (`~/.config/kiosko` on
Linux, `~/Library/Application Support/Kiosko` on macOS, `%APPDATA%\Kiosko` on
Windows). Its shape is described by a JSON Schema, so an editor can check and
complete it, and an AI assistant can write one for you. Kiosko then reviews
that file before using it.

## The schema

The stable address is **<https://kioskolcd.dev/schema/v1/config.json>**
(JSON Schema draft 2020-12, with the official plugins). Kiosko writes it at
the top of every config it saves:

```json
{
  "$schema": "https://kioskolcd.dev/schema/v1/config.json",
  "version": 1,
  …
}
```

so VS Code and other editors validate and complete the file on their own.

What it describes:

- the structure: `screens` → `pages` → `tiles` → `widgets`, plus `devices`,
  `grid`, `interludes`, `sources`, `plugins`, `theme`, `themeSchedule`, `locale`,
  `timeFormat`, `risesIn`, `location`, `workday` and `server`, with defaults and
  descriptions;
- one branch per widget type (`"type": "core/clock"`), whose `options` come
  from the plugin's own option schema, with titles, descriptions and the
  panel size the widget needs (`x-size`, in pixels);
- one property per shared source under `sources`, and one branch per
  interlude;
- `x-secret: true` on secrets (tokens, private calendar addresses): leave them
  empty or as a placeholder such as `"<token>"`; Kiosko keeps the value it has
  or asks for it in the editor;
- `x-risk` on values that **run programs** (`exec`), **contact hosts**
  (`network`) or **read local paths** (`path`);
- `x-filter: true` on lists of name patterns (see below), and `x-ui` hints
  (labels in English and Spanish, units, steps, sliders, advanced fields) on
  everything the editor shows as a form.

Settings every widget or source shares, whatever its plugin:

| Where | Key | |
|---|---|---|
| top level | `timeFormat` | `"auto"` (the language's habit), `"24h"` or `"12h"`: how every widget writes clock times |
| top level | `risesIn` | `"auto"` (red in Chinese, Japanese and Korean, green elsewhere), `"green"` or `"red"`: the colour of a rise in widgets that show variations (`theme.colors.up`); a fall gets the other. Errors and warnings keep their colours |
| top level | `threads` | `"auto"` (default), `"always"` or `"never"`: paint each screen in a thread of its own (auto: with two or more screens on and a core to spare for each; never: all on the main thread, as before) |
| top level | `setup` | `"pending"` as the first run writes it (the panels say how to open the editor), then `"done"` or `"skipped"`: the editor's first-run setup has been gone through (or skipped) and is not offered on its own again; Settings → General → Setup runs it any time. Missing: offered while the config is still the first run's |
| top level | `theme` | the panels' colour theme: `midnight` (default), `graphite`, `aurora`, `phosphor`, `paper` or `ink` |
| top level | `themeSchedule` | the theme by time of day: `[{ "at": "sunrise", "theme": "paper" }, { "at": "sunset+30", "theme": "midnight" }]` (see [The theme by time of day](#the-theme-by-time-of-day)) |
| a screen | `theme`, `themeSchedule` | this screen's own theme, or theme by time of day; they go before the top-level ones |
| top level | `bootAnimation` | `false` turns off the short animation of the Kiosko mark on every panel at start (on by default) |
| a screen | `thread` | `"always"` or `"never"`: this screen in a thread of its own or on the main thread, whatever `threads` says |
| a screen | `touch` | what a tap does on a screen with touch (a browser): `mode` (`"navigate"` default, `"off"`, `"all"`: widgets whose tap acts, `tapActs`, take it too), `holdMs` (60000: how long a page or widget a tap chose stays), `wakeMs` (30000), `settleMs` (700: a tap right after what it lands on changed by itself brings back what was there; a widget that only repaints as time passes hasn't changed; 0 off), `alerts` (`"dismiss"` or `"none"`), `feedback` (`true`: the screen marks the point). `mode` and `settleMs` are also in the editor, Screens → Touch. See [Browser screens](browser-screens.md#touch) |
| a screen | `sound` | a browser screen's sound: `on` (`false` default) and `volume` (0-100, default 70). Chimes and sentences read aloud for alerts with `sound` and widgets that ask (a waiting room's calls); silent in the screen's quiet hours, except critical alerts. See [Browser screens](browser-screens.md#sound) |
| `networkScreens` | `pushes` | `true` also takes pushes (`POST /api/push/<name>`, each name's token) and serves the reception page (`/call/`) on the network-screens server, from other computers; nothing else of the API. Default `false`; use it with `tls`. See [Pushes from another computer](rest-webhook.md#from-another-computer) |
| `workday` | `days`, `start`, `end` | working days (0 = Sunday) and hours, for `"when": "work"`/`"off"` and for plugins |
| `workday` | `hours` | hours due on a working day (timesheets), default 8 |
| `workday` | `holidays` | days off, `"YYYY-MM-DD"` |
| `workday` | `byDay` | other hours on some weekdays: `{ "5": { "end": "15:00", "hours": 6 } }` |
| a widget | `zoom` | 0.5–2, default 1: the widget painted bigger (1.25: bigger letters, fewer rows) or denser (0.8); the tile must be its minimum size times the zoom |
| a widget | `takeOver` | only on widgets that can be urgent: keep the tile while urgent (the widget's default, usually `true`) |
| a widget | `hideWhenEmpty` | what the widget does when it has nothing to show (empty, no data yet, its source failing). Missing (the default since 0.2.15): passes its turn when its tile has another widget with something to show; `false`: never skipped; `true`: also hidden while empty when alone in its tile (see [Pages](pages.md#widgets-in-a-tile-take-turns)) |
| a widget | `profile` | only on widgets that read a source with profiles: the id of the profile it reads (`sourceProfiles`); missing or gone: the default one |
| `sources["plugin/source"]` | `intervalMs` | how often a polled source is read, at least its own minimum (`minimum` in the schema) |
| `sources["plugin/source"]` | `timeoutMs` | how long one read may take before it counts as failed (default 2 min) |
| `sources["plugin/source"]` | `background` | only on sources that may run with no widget (they declare `background` and `alerts`): `true` runs it, and asks its alerts, even when no tile uses it; default `false` |
| `sourceProfiles["plugin/source"][id]` | `name`, `options` | more named configurations of a source that has profiles (`profiles: true`), each read on its own; `options` are as in `sources["plugin/source"]`. A widget reads one with its `profile` (see [Data sources and profiles](data-sources.md)) |
| list widgets' `options` | `rows`, `layout` | rows to show (0 = as many as fit, up to 30; what doesn't fit is "+N more") and, where the widget has two, `"auto"`, `"one-line"` or `"detailed"` |
| some widgets' `options` | `projects`, `repos`… | patterns: `[]` = all, `"web"` (by full name or last part), `"acme/*"`, `"!*-old"` to leave out |

### The theme by time of day

`themeSchedule` changes the panels' theme through the day: a light one by
day and Midnight at night, say. Each point switches to its `theme` at its
`at`, and the latest point at or before now holds. The list wraps across
midnight: before the first point of a day, the last one of the day before
still holds. The order of the list doesn't matter, only the times.

```json
"themeSchedule": [
  { "at": "sunrise-15", "theme": "paper" },
  { "at": "sunset+30", "theme": "midnight" }
]
```

`at` is a local time, `"HH:MM"` (24 h), or `"sunrise"` or `"sunset"`, with
an optional offset in minutes up to 720 (`"sunset+30"`, `"sunrise-15"`).
Sunrise and sunset are worked out for the `location` in Settings → Location and
hours, day by day. With no location, sunrise is taken as 07:00 and sunset as
20:00 (the editor and `kiosko config validate` say so); the same happens on a
day when the sun doesn't rise or set, near the poles. A point with an `at` or a
theme Kiosko doesn't know is an error for `validate` and is skipped on the
panels; a schedule with no valid point, or an empty one, is as if there
were none.

Which theme a screen shows, the first that applies:

1. the screen's own `themeSchedule`;
2. the screen's own `theme`;
3. on a screen of few colours (e-ink, black and white), the high-contrast
   `ink` theme;
4. the top-level `themeSchedule`;
5. the top-level `theme`.

So `theme` stays what it was: the theme all day without a schedule, and the
one used when a schedule has no valid point. The switch shows at its minute,
with no restart, everywhere the theme is used: the frames, alerts,
interludes, isolated plugins and the editor's previews and thumbnails. Each
schedule is worked out once per switch point, not on every frame.

In the editor, both are under **Change with the time of day**: in
**Settings → Panels**, below the panel themes, and on each screen, below its
theme. They show the theme now and the next change.

`kiosko config schema` prints the same schema with the plugins installed on
your machine, third-party ones included. If you use plugins of your own,
save it and point `$schema` at that file instead:

```sh
kiosko config schema --out ~/.config/kiosko/config.schema.json
```

## Checking a config: `kiosko config validate`

```sh
kiosko config validate ai-config.json          # or - to read stdin
kiosko config validate ai-config.json --json   # for tools
```

It checks the file against the schema and against what Kiosko would make of
it (tiles that don't fit the grid or overlap, repeated ids, tiles too small
for their widget, option names no plugin knows). Errors exit with status 1;
warnings don't. Each line is a JSON path and what to change, so it can be
pasted back to the AI that wrote the file:

```
ai-config.json: 3 errors, 1 warning

Errors (Kiosko would misread these):
  screens[0].width: must be a whole number; got the text "1920"
  screens[0].pages[0].tiles[0].widgets[0].type: unknown type "core/clok" (did you mean "core/clock"?)
  screens[0].pages[0].tiles[1].widgets[0].options.showSeconds (core/clock): must be true or false; got the text "yes"

Warnings (harmless, but worth a look):
  screens[0].pages[0].tiles[1].widgets[0].options.timezone: is not an option of core/clock (did you mean "timeZone"?), so it is ignored. Its options: showSeconds, timeFormat, showDate, dateFormat, timeZone, color, align
```

A file pasted from a chat inside a ```` ```json ```` block is read anyway.

## Using it: `kiosko config import`

```sh
kiosko config import ai-config.json            # dry run: shows, writes nothing
kiosko config import ai-config.json --apply    # backs up, then uses it
```

The dry run validates the file, then shows:

- **Changes**: screens, pages and tiles added, removed or changed, sources
  and settings changed (option names, never their values);
- **Preview**: a PNG of every page, painted with sample data, in a temporary
  folder (`--preview dir` to choose it, `--no-preview` to skip);
- **Values to review**: every value that runs programs, contacts hosts or
  reads paths, grouped that way; `NEW` marks the ones your current config
  doesn't have;
- **Secrets**: which are kept from your current config and which are left to
  fill in the editor.

```
Changes: 2 settings changed, 2 sources added, 1 screen changed, 1 page removed, 1 page added, 1 interlude removed
  ~ theme: "midnight" → "aurora"
  ~ location: unset → {"latitude":40.4168,"longitude":-3.7038,"name":"Madrid"}
  + source gitlab/merge-requests (host, token)
  + source news/deck (feeds)
  ~ screen "Desk"
    - page "Home": 4 tiles (agents/sessions, core/clock, weather/forecast, mirror/compliments, usage/rail, vitals/vitals, +1 more)
    + page "Work": 4 tiles (core/clock, calendar/next, gitlab/reviews, news/headline)
    - interlude agents/runner every 15 min (off)
  kept from your current config (the file leaves them out): locale, workday, plugins, server

Preview (sample data: nothing was read, run or fetched)
  /tmp/kiosko-import-20261109-130412/1-desk--1-work.png  Desk › Work, 1920×462

Values to review (2 new; NEW = not in your current config)
  Runs programs (exec): none
  Contacts hosts (network)
         sources["calendar/events"].urls[0] = https://outlook.office365.com/… (secret, rest hidden)
    NEW  sources["news/deck"].feeds[0].url = "https://feeds.bbci.co.uk/news/rss.xml"
    NEW  sources["gitlab/merge-requests"].host = "gitlab.example.com"
  Reads paths (path): none

Secrets
  kept from your current config:
    sources["calendar/events"].urls[0] (ICS address)
  to fill in the editor (left empty):
    sources["gitlab/merge-requests"].token (Access token)
```

With `--apply` the current file is first copied to
`config.json.bak-<date>-<time>`. If a running Kiosko serves that config (it
is looked for at the port it wrote in `config.json.running.json`, else at the
`server` address of the config, or `--host`/`--port`),
the new one goes through its API, so the editor and the panels update at
once; otherwise the file is written and Kiosko picks it up when it starts.
The config (secrets in it) goes only to a Kiosko that proves it is the one
running with that file: each start writes a new random key next to it
(`config.json.running-key`, readable by you only) and the import checks that
what answers on the port can sign with it the address and port it was reached
at. The import connects to an address, never to a name: a name such as
`localhost` is resolved first, and only the addresses of this machine are
tried. Anything else there that claims that config, such as another user's
program while Kiosko is stopped, or one on the other address of `localhost`
passing the question on to the real Kiosko, gets nothing, and the import stops
without writing the file.

## The safety model

A config is not code, but it can make Kiosko run a program (`bin` of the
GitLab or ccusage sources, an ssh host for GPU readings, an aimonitor module),
contact a host (feeds, calendars, API hosts, URLs) or read a file. Importing
is built so you see all of that before it happens:

- **Nothing runs during the review.** Validation and the diff only read the
  two files; the preview paints sample data and leaves out background
  images, so no source, fetch, program or URL is touched.
- **Every risky value is listed**, marked `NEW` when your current config
  doesn't already have it. Plugins mark these options with `risk` (see
  [plugins](plugins.md#options-schema-t)); defaults a plugin ships, such as
  the `glab` command, are not repeated.
- **Secrets stay where they are.** An empty or placeholder secret (`""`,
  `<…>`, `${…}`, `TODO`, `CHANGEME`, `your-token`…) keeps your current value
  for the same field, matched by widget, screen or interlude id or by source
  type, so moving a widget doesn't lose its token. It is kept only while the
  host or URL next to it is unchanged, so a token never follows a new address
  to another server; otherwise it is left empty for you to fill in. Secrets
  are shown by host only.
- **What the file leaves out is kept**: location, server address, locale,
  work hours, disabled plugins and the options of sources it doesn't mention.
- **Nothing is written without `--apply`**, and an invalid file is never
  applied. The previous config is always one copy away.
