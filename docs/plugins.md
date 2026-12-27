# Writing Kiosko plugins

A plugin is one ES module whose default export is `definePlugin({...})`. It can
contribute **widgets** (paint inside a tile), **sources** (shared data),
**interludes** (full-screen animations) and **page templates**. Built-in
plugins use exactly the same contract, so `plugins/*` in this repository are
the best examples.

The quickest start:

```sh
kiosko plugins new solar-meter     # a widget, a source, tests and a build, ready to run
cd kiosko-plugin-solar-meter && npm install && npm test
npm run kiosko:check               # Kiosko's conventions; every widget at several sizes, themes and languages
npm run build && npm run dev       # link it into your Kiosko and reload it on every build
```

## Where plugins live

| OS | Folder |
|---|---|
| Linux | `~/.config/kiosko/plugins/` (or `$XDG_CONFIG_HOME/kiosko/plugins`) |
| macOS | `~/Library/Application Support/Kiosko/plugins/` |
| Windows | `%APPDATA%\Kiosko\plugins\` |

Each plugin is a folder with an `index.js` (or a `package.json` whose
`"kiosko": { "plugin": "./entry.js" }` or `main` points at it), or a package
installed there with npm named `kiosko-plugin-*`. Plugins installed from the
editor (**Plugins → Install from npm**) load at once; a folder you copy there by
hand loads on the next start, or with **Reload** once it is there. `import … from '@kiosko/sdk'` (and `@loksly/lcd-canvas-kit`,
`@loksly/weather-astro`, `@napi-rs/canvas`) resolve to Kiosko's own copies, so
a plugin needs no `npm install` of its own.

## The plugin

```js
export default definePlugin({
  id: 'crypto',                       // lowercase, digits, dashes; configs refer to it
  name: { en: 'Crypto', es: 'Cripto' },
  version: '1.0.0',
  description: { en: 'Coin prices.', es: 'Cotizaciones.' },
  sdk: '^0.2.0',                      // the plugin API it is written for
  permissions: { network: ['api.coingecko.com'] },
  requires: [],                       // other plugins' sources/widgets it needs (['agents/sessions']) and capabilities of Kiosko (['jobs'])
  optional: ['weather/current'],      // …and the ones it uses when they are there
  platforms: ['linux', 'darwin', 'win32'],
  languages: ['en', 'es'],            // the languages its texts come in
  widgets: [price],
  sources: [],
  templates: [],                      // page layouts, see Page templates
});
```

| Field | |
|---|---|
| `sdk` | The plugin API range it works with, as npm writes ranges. A Kiosko outside it doesn't load the plugin and says why. Put the same in package.json (`"kiosko": { "sdk": "^0.2.0" }`): that one is read **before** the plugin's code runs. |
| `permissions` | What it does on the machine, shown on the Plugins page and in the store before anyone installs it: `network` (hosts it contacts; `user` for the ones the user types, `lan` for the local network), `exec` (programs it runs), `files` (files or folders it reads besides its own `dataDir`/`cacheDir`), `devices` (`usb`, `audio`, `mpris`…; `native` for a native addon of its own), `env` (environment variables it reads besides the system's own `HOME`, `PATH`…: `GITHUB_TOKEN`), `sources` (other plugins' sources its own sources read, see *Sources that read other sources*: this one Kiosko does enforce), `screens` (the kinds of screen it brings: see *Screens from plugins*). A promise, and checked: `kiosko plugins audit` reads the built code without running it and says what it uses undeclared (the store and the Plugins page show it), and a third-party plugin run isolated can do only what it declares (see "Isolation" below). Keep it honest. |
| `requires`, `optional` | Types of other plugins (`plugin/source`). The editor says what `requires` is missing and offers to install it. `requires` also takes **capabilities** of Kiosko, without a slash (`jobs`, `source-deps`): see *Capabilities*. |
| `jobs` | Background jobs, off until the user turns each on: see *Background jobs*. |
| `platforms` | Operating systems it works on (`linux`, `darwin`, `win32`); omitted, all. npm's `os` in package.json says the same before running. |
| `languages` | The languages its texts come in, as BCP 47 tags, English first: `['en', 'es', 'zh-Hant', 'zh-Hans']`. Chinese by script: `zh-Hant` (Taiwan, Hong Kong) and `zh-Hans` (mainland China), never a bare `zh`. Every text then comes in all of them: the linter names the ones that don't, and the ones in a language it doesn't list. `kiosko plugins check` paints every widget in each. Put the same in package.json (`"kiosko": { "languages": [...] }`), so a catalogue knows without running it. Omitted, the ones its texts use. |
| `templates` | Starting page layouts the editor offers under **New page** (see below). |
| `repository`, `homepage`, `author`, `license` | Shown on the Plugins page and in the store. |

### Page templates

```js
templates: [{
  id: 'dashboard',
  name: { en: 'Prices', es: 'Cotizaciones' },
  icon: 'bitcoin',
  wide: [                                          // fractions of the page, 0..1
    { x: 0, y: 0, w: 0.6, h: 1, widgets: ['price'], chrome: 'bare' },
    { x: 0.6, y: 0, w: 0.4, h: 1, widgets: [['core/clock', { showDate: true }], 'weather/forecast'] },
  ],
  square: [ /* … */ ],   // for square-ish panels; defaults to wide
  tall: [ /* … */ ],     // for portrait panels; defaults to wide turned a quarter
}],
```

Bare ids are the plugin's own (`price` → `crypto/price`). Widgets of plugins
that aren't installed are left out, and so is a tile left empty.

### The manifest

`kiosko plugins manifest` writes `kiosko-manifest.json` next to package.json
(`"kiosko": { "manifest": "./kiosko-manifest.json" }`): the record a plugin
store reads without running anything. Identity and authorship, versions and
the plugin API, platforms, the languages it declares (`languages`), categories and
tags, permissions, the options that run, connect or read (`risk`) and the
secret ones, what it needs, and every widget with its sizes, options (as JSON
Schema) and screenshot (`docs/<widget>.png`, painted with its demo data).
Ratings and reviews belong to the store, not to the manifest.

Besides, for the store (all optional; `kiosko plugins check` validates them):

```ts
definePlugin({
  // …
  markets: { only: ['ES'], note: { en: 'Needs a Red Eléctrica account' } }, // ISO 3166-1 alpha-2 codes or 'EU'
  support: { issues: 'https://…', discussions: 'https://…', docs: 'https://…' }, // default: package.json's bugs and homepage
  pricing: { model: 'free' },           // the only model for now
  funding: 'https://github.com/sponsors/you',  // also package.json's `funding`
  resources: { memoryMb: 40, cpu: 'low' },
  category: 'fun',                      // only for plugins without widgets (interludes only)
  interludes: [{ /* … */ preview: { poster: 'docs/show.jpg', video: 'docs/show.webm' } }],
});
```

The licence is read as an SPDX expression (`MIT`, `GPL-3.0-or-later`,
`MIT OR Apache-2.0`). The manifest's JSON Schema is
`packages/core/schema/manifest.json`, published at
https://kioskolcd.dev/store/v1/schema/manifest.json.

### What it costs to run (`resources`)

A plugin says what it costs before anyone adds it: the memory it adds to
Kiosko while it paints (`memoryMb`, its code, its data and what its widgets
keep, not Kiosko itself), how busy it keeps the processor (`cpu`: `low`,
`medium` or `high`) and, if it helps, a `note` in its languages. A widget
that costs much more than the rest of its plugin says its own; the plugin's
figure is for all of it, so it is never lower than a widget's.

```ts
definePlugin({
  // …
  resources: { memoryMb: 60, cpu: 'low', note: { en: 'Photos are kept at the size they are shown at', es: '…' } },
  widgets: [{ id: 'live', /* … */ resources: { memoryMb: 55, cpu: 'medium' } }],
});
```

Measure, don't guess: `kiosko plugins check --resources [folder]` paints
each widget with its sample data once a second for half an hour of
simulated time (its animations too, as it asks for them; a few minutes of
real time), each in a process of its own with malloc as `kiosko start`
sets it, and says what it holds once settled, its peak, its import, what
it still grew in the second half, and how long its paints take (first,
median, 95th percentile); then all of them together, which is the
plugin's figure. Each is the median of three runs (`--runs`), `--seconds`
changes the half hour (five minutes is too short for a widget that keeps a
history or a cache: it is still filling it) and `--json` prints it for a
script. It ends with a line to declare (the figure plus a quarter,
rounded up to 5 MB) and says when what is declared is too low, and when a
widget still grows in the second half (a cache with no bound: give it one,
or measure longer). Its sample data is not the user's: a widget that shows
what it fetches (a photo library, a long feed) can hold more with real
data; round up, and say why in `note`.

Kiosko shows it on the plugin's card (Plugins page) and the store's page,
and, when a widget is added in the editor, warns only if the machine has
less than four times its figure free (on macOS, which doesn't tell what is
free, half of all its memory stands for it), with the figure and what to
do; on a machine with plenty it says nothing. An isolated plugin's memory
cap follows it (see *Isolation*). `kiosko plugins check` rejects a figure
that isn't one, a `cpu` it doesn't know and a note missing a language.

## A widget

```js
import { definePlugin, defineWidget, t } from '@kiosko/sdk';

const bitcoin = defineWidget({
  id: 'price',                                   // type becomes `crypto/price`
  name: { en: 'Price', es: 'Cotización' },
  description: { en: 'A coin price with its 24 h change.' },
  icon: 'bitcoin',                               // any https://lucide.dev icon
  category: 'info',                              // agents|system|time|productivity|dev|info|media|scene|fun
  size: { min: { w: 200, h: 100 }, preferred: { w: 400, h: 200 } },  // panel pixels
  options: t.object({
    coin: t.string({ default: 'bitcoin', label: 'Coin id (CoinGecko)' }),
    currency: t.enum(['usd', 'eur'], { label: 'Currency' }),
  }),
  intervalMs: 5 * 60_000,                        // how often fetch runs (the user can change it)
  async fetch({ options, signal }) {
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${options.coin}&vs_currencies=${options.currency}&include_24hr_change=true`;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    return { price: j[options.coin][options.currency], change: j[options.coin][`${options.currency}_24h_change`] };
  },
  render(g, { box, data, options, theme, kit }) {
    if (!data) return;                           // first frame before fetch: draw nothing (or a hint)
    const color = data.change >= 0 ? theme.colors.ok : theme.colors.alert;
    const text = `${Math.round(data.price)} ${options.currency.toUpperCase()}`;
    const size = kit.fitSize(g, text, box.w, { size: box.h * 0.55, family: theme.fonts.sansBold }, 12);
    kit.drawTracked(g, text, box.x, box.y + size, { size, family: theme.fonts.sansBold, color: theme.colors.ink });
    kit.drawTracked(g, `${data.change.toFixed(1)}% 24h`, box.x, box.y + size * 1.6, { size: size * 0.35, family: theme.fonts.sans, color });
  },
  urgent: ({ data }) => !!data && Math.abs(data.change) > 10,  // takes its tile over on a big move
  demo: () => ({ data: { price: 64250, change: 2.4 } }),       // gallery and editor without network
});

export default definePlugin({ id: 'crypto', name: 'Crypto', version: '1.0.0', widgets: [bitcoin] });
```

### The contract

| Field | |
|---|---|
| `id`, `name`, `description`, `icon`, `category`, `tags` | Identity and how it appears in the library. Texts can be `{ en, es, … }`. |
| `size` | `min` is enforced by the editor; `preferred` is the size it's dropped at. Panel pixels. |
| `chrome` | `'card'` (default: surface, edge and optional title) or `'bare'` (edge to edge: scenes, photos). |
| `options` | A schema built with `t` (see below). Validated, typed, and turned into the editor form. |
| `sources` | Ids of shared sources (`'system/vitals'`, `'agents/sessions'`, `'weather/current'`…) whose data arrives in `ctx.sources`. |
| `fetch(ctx)` | Async, in Node, per widget instance, every `intervalMs`. Never blocks a frame. Throw on failure: the last good data stays. `ctx.signal` aborts after `timeoutMs` (default 2 min). It runs while its page can come on a panel (the page shown, the rotation's, a context page, one a tap reaches), not for a page no panel can show: another page pinned on a screen without touch, a disabled page or screen, a panel that is missing. A widget with `alerts` or `cues` fetches all the same on any page of an enabled screen. |
| `fetchSize` | `true` when what `fetch` gets is made at a size (a picture a server renders, a chart drawn elsewhere): `ctx.size` is `{ width, height, zoom, dark }`, the box `render` will get and its zoom (draw a picture `width * zoom` × `height * zoom` pixels into it and it stays sharp), and whether the screen's theme is dark (`isDarkTheme`, from its background), for a picture in a matching look; a theme switch, the time-of-day ones too, is a new fetch. It comes from the screen once the tile is laid out, so the first fetch may come without it: have a size of your own to fall back on (also for Kiosko before 0.2.21). A new size (the user resized the tile, changed its zoom or the screen's text size) is a new fetch too, showing the old data meanwhile; the same widget with the same options in two tiles of different sizes, or on screens of different themes, fetches once for each. |
| `intervalOf({ options, data })` | Only when the interval depends on the options or the data (a module that declares its own): asked after every fetch, `undefined` keeps `intervalMs`, never under 5 s. An interval the user sets on the instance wins. Declare it after `fetch`. |
| `render(g, ctx)` | Synchronous and fast. Paint inside `ctx.box`; the tile is clipped for you. |
| `redraw` | `'never'` (default: only when data changes), `'minute'`, `'second'` or `{ everyMs }`, or a function of `{ options, data, now }` returning one of those. Fewer frames are fewer USB transfers; `{ everyMs: 250 }` is a cheap way to animate, but it repaints the whole page each time (for real animations see `animation`). |
| `visible(ctx)` | `false` when the widget shouldn't be on at all right now (nothing playing): it leaves its tile's rotation, even alone in it (the tile then shows nothing). For "nothing to list", declare `empty` instead. |
| `urgent(ctx)` | `true` while it needs the user: it keeps its tile, unless the user turns the widget's **Keep the tile while urgent** switch off (`takeOver` on the instance). `takeOver: false` on the definition makes off the default. |
| `empty(ctx)` | `true` when the widget has genuinely nothing useful to show (no reviews, no prices because the provider is down). **Declare it whenever your widget can have nothing to show**: in a tile with other widgets, an empty one passes its turn to them (Kiosko 0.2.15); alone, or when none has anything, it paints its empty message (`drawEmpty`). "Nothing to show", not "nothing urgent": a healthy idle thing worth seeing is not empty. Kiosko skips a widget whose data hasn't come yet or whose fetch or source is failing by itself. The user decides with the instance's *When it has nothing to show* switch (`hideWhenEmpty`: missing = pass its turn, `false` = always show, `true` = also hide when alone); `hideWhenEmpty` on the definition sets its default. |
| `alerts(ctx)` | Alerts to show **full-screen**, from the data like `urgent`: `[]` when there is nothing. See *Alerts* below. |
| `idle(ctx)` | `true` when there's nothing worth lighting the panel for (with *sleep when idle*, the panel goes black when every widget agrees). |
| `animation(ctx)` | A short animation inside the tile, or `null`. Returns a plan `{ id, frames, fps, params?, interruptible?, hold? }`; the runtime paints every frame by calling `render` with `ctx.anim = { plan, i, t }` (`t` is 0..1; the first and last frame are the still picture and are not sent), then plays them at `min(fps, screen maxFps)` and ends with a real still repaint. Any widget on show may ask, as if it were alone; how many play together on a screen is the runtime's decision (one for now: the others wait their turn, longest wait first). Asked with `ctx.trigger`: `'idle'` now and then (see `animationGap`, default 20-60 s, random in the range) or `'data'` when the instance's data or one of its sources changed (`ctx.prev` has the old ones; see `animationCooldownMs`). Use `ctx.rnd()` instead of `Math.random`. See *Animations* below. |
| `animationGap`, `animationCooldownMs` | `{ minMs, maxMs }` between the `idle` questions; and the least time from the end of an animation to a `data` one. |
| `animationSync` | `true`: every screen that shows the widget with the same options is asked at the same moments, with the same `ctx.rnd`, and plays the answer from the same instant. Kiosko 0.2.22; older ones ignore it. See *Animations*. |
| `tap(ctx)`, `viewMs`, `tapActs` | What a tap on the widget does, on a screen with touch: a new view, fresh data, or passed on to the tile. Kiosko 0.2.24; older ones ignore them. See *Taps*. |
| `cues(ctx)` | Sounds for the widget's screens that play them (a chime, a sentence read aloud): `[]` when there is nothing new. Kiosko 0.2.26; older ones ignore it. See *Sound*. |
| `demo(ctx)` | `{ data?, sources?, options? }` sample content. Make it look real; it's what people see first. |

### The render context

`ctx.box` `{x,y,w,h}` · `ctx.options` · `ctx.data` · `ctx.sources` · `ctx.now` ·
`ctx.theme.colors` (`bg surface surfaceEdge ink inkDim inkFaint accent alert
warn info ok up down`) · `ctx.theme.fonts` (`sans sansBold mono monoBold`) ·
`ctx.kit` (text with tracking and small caps, `truncate`, `fitSize`,
`wrapLines`, `measureInk`, `sparkBars`, weather and moon icons…) · `ctx.canvas`
(`createCanvas`, `loadImage`) · `ctx.locale` and `ctx.t({ en, es })` ·
`ctx.fmt` (times and ages, below) · `ctx.location` (the user's place, if
set) · `ctx.workday` (the user's working week) · `ctx.preview` (true in the
editor) · `ctx.working` (work hours) · `ctx.view` (the view a tap chose, see
*Taps*) · `ctx.touch` (a tap on the widget reaches it here). `visible`, `urgent`, `idle`,
`empty` and `redraw` get `options`, `data`, `sources`, `now`, `working`,
`workday`, `location` and `view`.

**Times and ages.** `ctx.fmt` writes them the same way in every widget, in
the user's language and with the clock of Settings → Panels → Time format:

```js
ctx.fmt.time(meeting.start)                 // "09:05" or "9:05 AM" ("9:05 a. m.")
ctx.fmt.time(now, { seconds: true })        // "09:05:07"
ctx.fmt.ago(mr.createdAt)                   // "5 min ago", "3 h ago", "2 wk ago" ("hace 5 min")
ctx.fmt.ago(mr.createdAt, { suffix: false })// "5 min", "3 h": for a meta line
ctx.fmt.duration(now - call.since)          // "12 min", "1 h 05", "2 d 3 h"
ctx.fmt.duration(start - now, { round: 'up' }) // countdowns: never "0 min" before it starts
ctx.fmt.hour12                              // true on a 12-hour clock
```

`ago` takes a time (epoch ms, `Date` or ISO string) and measures from
`ctx.now`. Outside a context (tests), `createFormatters({ locale, timeFormat,
now })` builds the same object.

**Place and schedule.** `ctx.location` (`{ latitude, longitude, name? }`) is
the place of Settings; use it by default and offer a place of your own only
where a second one makes sense, with `...locationOptions()` (advanced
`latitude`, `longitude`, `placeName`; 0,0 means "Settings") and
`placeOf(options, ctx.location)` to pick. `ctx.workday` is the
working week of Settings: `days`, `start`, `end`, `hours` due per day,
`holidays` and `byDay` (other hours on some weekdays, a short Friday).
`scheduleOn(ctx.workday, now)` gives one day's (`working`, `holiday`,
`start`, `end`, `hours`), `isWorkingAt` and `weeklyHours` the rest.

**Zoom.** The user can paint any widget bigger or smaller (Inspector → Text
size, `zoom` on the instance, 0.5–2). The compositor hands the widget a box
`zoom` times smaller and scales the drawing, so there is nothing to do but
size everything from `ctx.box`, which every widget should do anyway.

**Big tiles.** On a whole monitor a widget designed for 400×200 would be
small print in a corner. While the user sets no zoom, Kiosko paints a card
bigger once its tile is over 1.25 times its `size.preferred` both ways, up to
3 times: `render` gets a box not much bigger than `preferred`, so declare the
size it looks best at. Two kinds are left as they are, because they grow by
themselves: `chrome: 'bare'` widgets (scenes, photos), and lists with the
shared `rows` option, which show more rows, or taller ones (`listLayout`).
`size: { …, grow: false }` opts a card out (a map or a table that shows more
in more room), `grow: true` opts one in. Look at yours at 1904×1064 and in a
column (446×900), not only at the size it is dropped at.

Rules of thumb that come from running these panels 24/7:

- **Darkness is the normal state.** Use `ink`/`inkDim` for information and spend
  `alert`/`warn` only on what needs the user.
- **A rise or a fall is `up` or `down`**, never `ok`/`alert`: a price, a
  score or a count against yesterday is a variation, not good or bad news.
  Kiosko swaps them where rises are red (China, Taiwan, Japan, Korea; the
  user's **Settings → Panels → Rises in**), so paint `up` for a rise and let it
  be. Never colour alone: an arrow or a sign next to the number says it too, on
  an e-ink screen (where both are the ink) and for colour-blind readers.
  `up`/`down` came with Kiosko 0.2.24 (capability `trend-colors`); for older
  ones, `ctx.theme.colors.up ?? <your own green>`.
- **Decode images in `fetch`**, keep them in a module-level cache, paint them
  in `render`. Use `ctx.canvas.loadImage`, never your own `@napi-rs/canvas`.
- **Fit text, don't overflow it**: `kit.fitSize`, `kit.truncate`,
  `kit.wrapLines`. Test the smallest size you declare.
- **Fit it by its ink on a tile's edge.** The kit measures a text by its
  advance, but some letters paint past it: a "T", "J" or "j" before its
  start, a bold "t" or "r" after its end, a pixel or more that the panel
  cuts off. Pass `ink: true` in the text options and `drawTracked`,
  `measureTracked`, `truncate`, `fitSize`, `drawClipped` and `wrapLines`
  place and fit the text by what it paints (`x` is where its ink starts;
  aligned right, where it ends); `kit.measureInk` gives the numbers,
  above and below the baseline too, for text painted another way. Kiosko
  0.2.30; older ones ignore `ink` and fit by the advance, as before:

  ```js
  const f = { size: 18, family: theme.fonts.sans, color: theme.colors.ink, ink: true };
  kit.drawTracked(g, kit.truncate(g, title, box.w, f), box.x, box.y + 18, f);
  ```
- **Fonts have no emoji.** Draw icons with `kit` or canvas paths.
- **Chinese, Japanese and Korean just work.** Kiosko puts a CJK font behind
  every font you set (`ctx.font`, `kit`, any canvas), picked for the user's
  language: Traditional for Taiwan and Hong Kong, Simplified for mainland
  China, since the same character is drawn differently. Use
  `ctx.theme.fonts`; don't register CJK fonts of your own. Bold CJK comes
  out bold with `sansBold`/`monoBold`.

## Options schema (`t`)

```js
t.string({ default, label, help, placeholder, multiline, secret, format: 'url'|'path'|'time'|'date', risk })
t.number({ default, min, max, step, unit, slider })   t.integer({...})
t.duration({ default })            // milliseconds, edited as s/min/h
t.boolean({ default })
t.enum(['a', 'b'], { labels: { a: 'First' } })
t.color({ default: '#ff8800' })
t.list(item, { max })              t.object({ ...fields })      t.map()   // string → string
t.filter({ label })                // patterns for matchFilter: ["web", "acme/*", "!*-old"]
...listOptions({ layouts })        // rows and layout, see Lists
```

A text field or a filter can offer values from a source's live data, so the
user picks instead of typing ids: `t.string({ choices: { source:
'homeassistant/states', list: 'entities' } })`, `t.filter({ choices })`. The
source makes the list (see Shared sources); the field stays free text.

Every field takes `label`, `help` and `advanced` (hidden behind "Advanced").
`secret: true` masks the value in the editor. Unknown keys in the user's config
are kept, wrong types fall back to the default; `validate` never throws.

Mark with `risk` the options whose value makes Kiosko act on the user's
behalf: `'exec'` runs a program or loads code (a command, an ssh host),
`'network'` contacts a host (a URL, an API host, a feed), `'path'` reads a
local file or folder; a list such as `['network', 'path']` when it depends on
the value (an image path or URL). They become `x-risk` in the
[config schema](config-schema.md), and `kiosko config import` lists every such
value before applying a config someone else (or an AI) wrote. Switches that
turn on a fixed tool (read git status) don't need it.

Keep a secret in the same object as the field that says where it is sent,
and mark that field `'network'`: `kiosko config import` keeps a secret a file
leaves empty only while that field stays the same, so a token never follows a
changed URL to another server, and it lists the field before applying.
`kiosko plugins check` warns of a field named like a server (`host`, `url`,
`broker`, `apiUrl`…) or with `format: 'url'`, next to a secret and not marked
`'network'`. A key for one fixed service, with no server next to it, is fine.

## Lists

A widget that lists things (pipelines, reviews, tasks, disks…) uses the
shared list options, so every list behaves and looks the same:

```js
import { defineWidget, drawEmpty, drawMore, listLayout, listOptions, matchFilter, t } from '@kiosko/sdk';

export const reviews = defineWidget({
  id: 'reviews',
  options: t.object({
    ...listOptions({ layouts: ['one-line', 'detailed'] }),  // rows (0 = auto), layout (auto | one-line | detailed)
    projects: t.filter({ label: { en: 'Projects', es: 'Proyectos' } }),
  }),
  empty: ({ options, sources }) => !itemsOf(sources, options).length,  // passes its turn in a stack while empty
  render(g, ctx) {
    const items = itemsOf(ctx.sources, ctx.options);       // filtered with matchFilter(item.project, options.projects)
    if (!items.length) return drawEmpty(g, ctx, ctx.t({ en: 'Nothing to review', es: 'Nada que revisar' }));
    const plan = listLayout(ctx.box, items.length, ctx.options, {
      sizes: { 'one-line': { min: 22, max: 46 }, detailed: { min: 40, max: 84 } },  // row heights in px of the box
      auto: (box, n) => (box.h / n >= 50 ? 'detailed' : 'one-line'),               // what `auto` picks
    });
    plan.rows.forEach((row, i) => drawItem(g, ctx, items[i], row, plan));           // row = { x, y, w, h: plan.rowH }; plan.textSize
    drawMore(g, ctx, plan, { indent: 12 });                                         // "+3 more" / "+3 más", if any
  },
});
```

- `listOptions({ rows, layouts, layout })` adds `rows` (integer 0–30, 0 =
  as many as fit; `rows` is its default) and, when `layouts` names two,
  `layout` (`auto` plus those). One layout: no `layout` option.
- `listLayout(box, count, options, spec)` returns `{ layout, rowH, rows,
  shown, hidden, more, textSize, detailSize }`. Rows are never taller than
  the layout's `max` nor shorter than its `min` (in a box over 480×260 `max`
  grows with it, up to 3 times: `rowGrowth(box)`); they start at the top of
  the box and whatever is left stays empty below them. With `rows` 0 they
  are `box.h / count` (`minRows` sizes for at least that many), as many as
  fit. With `rows` N, N items in rows of `box.h / N`; fewer when N don't fit
  at `min`. Items left out are counted in a compact "+N more" line (`more`,
  `moreHeight(rowH)` tall) right under the last row, reserved only then; a
  box with room for one row always gets it, with the line squeezed or left
  out. `textSize` and `detailSize` are suggested font sizes for the row's
  main and secondary text, from `rowH`, so they stop growing with it.
- `drawMore(g, ctx, plan, { indent, align })` paints "+N more" there;
  `drawEmpty(g, ctx, message)` paints an empty list's message. Use them
  rather than your own, so overflow and empty lists look the same everywhere.
- `plugins/core` `list` is the reference implementation.

## Filters

`t.filter({ label })` is a list of patterns, edited in one line ("web,
acme/*, !*-old"); `matchFilter(value, filter)` applies it: empty lets
everything through, names match by their full path or their last `/`
segment without case, `*` matches anything (`/` too), `?` one character, and
a leading `!` leaves out. `value` can be several names of one item (a repo
and its alias): `matchFilter([repo.fullName, alias], options.repos)`.

## Shared sources

```js
import { defineSource } from '@kiosko/sdk';

export const queue = defineSource({
  id: 'queue',
  name: 'Build queue',
  options: t.object({ url: t.string({ format: 'url' }) }),   // edited once, in Settings → Data sources
  intervalMs: 15_000,                                       // default; the user can change it
  minIntervalMs: 5_000,                                     // the floor the user can't go under (API limits, CPU)
  timeoutMs: 20_000,                                        // default; one read longer than this is aborted
  async read({ options, signal, timeoutMs }) { /* return data; pass `signal` to fetch and child processes */ },
  // or push-based: watch(ctx, emit) { const w = fs.watch(…, () => emit(…)); return () => w.close(); }
  demo: () => ({ jobs: [] }),
});
```

A source runs only while some enabled widget declares it, once for all of
them (or always, if it may run in the background and the user turned that
on: see *Alerts*). Every polled source (one with `read`) also accepts `intervalMs` and
`timeoutMs` in `sources["plugin/source"]`, shown in Settings → Data sources
and in the config schema: Kiosko clamps the interval to `minIntervalMs`
(default 5 s, or `intervalMs` if shorter), and aborts `ctx.signal` when a
read takes longer than `timeoutMs` (default 2 min); the read then counts as
failed and is retried within a minute. Don't add options of your own for
either; `ctx.intervalMs` and `ctx.timeoutMs` tell you the values in use. (A
source that still has an option with one of these names keeps it, with its
own meaning, and Kiosko uses the definition's value instead: drop the option
to hand it over.)

A source can also make **lists of values** for options, from its latest data
(or its demo data before there is any):

```js
choices: {
  entities: (data) => Object.values(data.entities).map((e) => ({ value: e.id, label: e.name, group: e.domain })),
},
```

Fields ask for one with `choices: { source: 'homeassistant/states', list:
'entities' }`. Keep them quick: they run when the editor opens a form.

### Profiles: several configurations of one source

A source whose options make sense more than once (two GitHub accounts, news
feeds by topic, a work and a personal calendar) declares `profiles: true`.
The user then keeps named **profiles** of it next to the default
configuration, and each widget picks one in its inspector (Kiosko adds the
picker and the instance's `profile`; the widget declares nothing):

```js
export const deck = defineSource({
  id: 'deck',
  name: 'News deck',
  profiles: true,                       // Kiosko 0.2.12+; older ones ignore it (see Capabilities)
  options: t.object({ feeds: t.list(feedItem) }),
  async read(ctx) {
    // ctx.profile: undefined for the default profile, else its id. Keep files apart with it.
    const file = join(ctx.cacheDir, ctx.profile ? `deck-${ctx.profile}.json` : 'deck.json');
    …
  },
});
```

Each profile runs as a source of its own (`news/deck#tech` in the status and
the logs): its own options, data, interval, errors, background switch and
alerts. A widget still reads `ctx.sources['news/deck']` and gets the data of
its profile, in `render`, `fetch` and `alerts`; `choices` are made from the
data of the profile the form is for. Two profiles may read the same thing
(the same feed, the same API): if that is expensive, share it inside the
plugin (a short cache by URL), because Kiosko reads each profile on its own.

Leave `profiles` off for sources that read something unique to the machine
(a battery, a USB sensor, the local agents): there is nothing to configure
twice. See [Data sources and profiles](data-sources.md) for what the user
sees.

### Sources that read other sources

A source can be made from others instead of reading the same thing again:
"leave now for the meeting" from the calendar and a travel time, "the
washing machine is done and power is cheap" from two sensors. It lists them
in `sources`, like a widget, and gets their latest data in `ctx.sources`:

```js
export const leave = defineSource({
  id: 'leave',
  name: 'When to leave',
  sources: ['calendar/events', 'leave-now/travel'],   // Kiosko 0.2.17+ (capability `source-deps`)
  intervalMs: 60_000,
  async read({ sources, options, now }) {
    const next = sources['calendar/events']?.find((m) => m.startsAt > now);
    const trip = sources['leave-now/travel']?.minutes;
    return next && trip !== undefined ? { title: next.title, leaveAt: next.startsAt - trip * 60_000 } : null;
  },
});
```

- **Kept alive while needed.** The sources it reads run while it runs, and
  theirs in turn; when no widget (or rule, or background switch) needs it
  any more, they stop too, unless something else reads them. A screen
  paused because its panel is missing needs nothing, so neither the derived
  source nor what it reads keeps running for it.
- **Woken when they change.** Besides its own `intervalMs`, Kiosko reads it
  again shortly (0.3 s) after one of them brings new data; several changes
  close together make one read. Its first read waits a few seconds for them
  to bring something; after that, one that has nothing yet (or is failing)
  is `undefined` in `ctx.sources`: handle it. Use `read`: a `watch` gets
  `ctx.sources` read live but is not woken.
- **Profiles.** A derived profile reads each dependency's profile of the
  same id, when that source has profiles and the user made one; otherwise
  its default profile.
- **Another plugin's data must be declared** in `permissions.sources`
  (`['calendar/events']`, or `['calendar/*']` for all of that plugin's),
  and is listed in the store as "Reads data of". Undeclared, Kiosko doesn't
  start it for you nor hand it over, and says so in Activity. Your own
  plugin's sources need nothing. List them in `requires` (or `optional`) too.
- **No circles.** Sources that read each other, however far round, are not
  started: the status says `reads sources that read it back (a → b → a)`. A
  circle inside one plugin refuses the plugin when it loads.
- It all runs on the main thread, as every source does: a screen painted in
  a thread of its own gets the derived data like any other.

The whole example, with a fake travel time and a job, is in
[examples/leave-now](../examples/leave-now/index.js).

### Talking to APIs

`createHttp` gives every plugin the same polite client:

```js
import { createHttp } from '@kiosko/sdk';
const http = createHttp({ agent: 'kiosko-plugin-crypto/1.0.0' });
// in read() or fetch():
const { data } = await http.json(url, { signal: ctx.signal });
```

It sends back each URL's ETag / Last-Modified and returns the remembered body
on a 304; on a 429 or 503 it throws an `HttpError` with `retryAt` (from
`Retry-After`, or GitHub's rate-limit headers) and leaves that host alone
until then; it passes the signal on; and it names your plugin and Kiosko in
the User-Agent, never the person.

## Option conventions

Rules for every plugin, so the same idea has the same name, unit and control
everywhere: a user who learns one widget knows them all, and an AI writing a
config guesses right. Kiosko has no compatibility layer for options: follow
these when you add or rename one.

- **Thresholds** come in pairs: `…Warn` paints amber (`colors.warn`) and
  `…Alert` red (`colors.alert`), named after what they measure (`tempWarn`,
  `tempAlert`, `diskWarn`, `diskAlert`); bare `warn`/`alert` only for a
  widget's single measure. Never `Crit`, `Critical` or `Max` for a colour
  change, and never a level derived in code ("warn − 15"): if it colours, it's
  an option.
  - **Percentages are integers 0–100**, `t.integer({ min: 0, max: 100, unit: '%' })`,
    never ratios 0–1, even when the source gives a ratio.
  - **Temperatures are °C** (`unit: '°C'`), integers.
  - Durations used as thresholds follow the duration rule (`warnMs`, `alertMs`).
- **Rises and falls** are `colors.up` and `colors.down` with an arrow or a
  sign, never `ok`/`alert` (see *The render context*). Which colour a rise is
  belongs to the user (**Settings → Panels → Rises in**, the config's
  `risesIn`), not to a plugin: no option of your own for it on Kiosko 0.2.24 and
  later (`hasCapability('trend-colors')`).
- **Durations** are milliseconds with `t.duration()` and a name ending in
  `Ms` (`rotateMs`, `staleMs`, `holdMs`, `historyMs`, `maxAgeMs`). The editor
  shows them in s, min or h, so there is no reason for `…Min`, `…Minutes` or
  `…Hours`. 0 means "off" or "no limit" where that makes sense (say so in
  `help`). Calendar spans counted in whole days are counts, not durations:
  integers named `days` or `…Days` (`horizonDays`, `lookbackDays`).
- **Counts**: `rows` is the length of a list, always through `listOptions`.
  Any other cap is `max<Things>` (`maxProcesses`, `maxTiles`, `maxMentions`),
  and an amount to show is a plain count (`hours`, `days` in a forecast)
  where 0 hides it. Never a boolean for what is really a number (`tomorrow`
  → `days`).
- **Booleans**: `show<Part>` shows or hides a part of the widget
  (`showSeconds`, `showDate`, `showMoon`), `hide<Items>` / `include<Items>`
  drop or add kinds of items (`hideApproved`, `hidePassing`,
  `includeDrafts`), and `only<Condition>` limits when the widget shows at all
  (`onlyWhenRaining`, `onlyDuringCall`). No bare nouns (`seconds`, `moon`,
  `cores`) and no `…Only` suffix (`latestOnly` → `onlyLatest`).
- **`takeOver`** (keep the tile while urgent) is not a plugin option: it is
  the instance's switch, shown for any widget with `urgent`. Declare
  `takeOver: false` on the definition if the widget should not keep the tile
  by default, and don't test an option inside `urgent`.
- **`hideWhenEmpty`** is not a plugin option either: declare `empty(ctx)`
  when you have nothing to show, and the widget passes its turn in a stack;
  every instance has the switch. `hideWhenEmpty: true` on the definition
  only for widgets that should hide when empty even alone in their tile.
  Leave in `visible` only the conditions that are not "the list is empty".
- **Lists** use `listOptions`, `listLayout`, `drawMore` and `drawEmpty`
  (see Lists), with the widget's current row heights as `min`/`max` and
  `rows` defaulting to 0, unless the widget had a fixed count (then that).
  Overflow is always "+N more", never a silent cut nor a bare "+N".
- **Filters** are `t.filter()` options named after what they filter, in
  the plural (`projects`, `repos`, `calendars`, `servers`, `gpus`,
  `outlets`, `people`), applied with `matchFilter`.
- **Zoom** needs nothing: size everything from `ctx.box`, never from the
  panel or a constant, and draw offscreen canvases at `box` size.
- **Refresh and timeouts** are not options: declare `intervalMs`,
  `minIntervalMs` and `timeoutMs` on the source (or `intervalMs` and
  `timeoutMs` on a widget with `fetch`), and pass `ctx.signal` on.
- **Time, language, place and schedule**: `ctx.fmt.time`, `ctx.fmt.ago` and
  `ctx.fmt.duration` (no `hhmm` helpers, `toLocaleTimeString` or "ago"
  functions of your own); `ctx.t` for every text (never
  `locale.startsWith('es')`); `ctx.location` and `ctx.workday` by default,
  with a place or schedule of your own only as an advanced override where a
  second one makes sense.
- **Texts** are `{ en, es }`, plus any language you can offer, and the
  plugin lists them all in `languages`. Chinese goes by script: `zh-Hant`
  (Taiwan, Hong Kong) and `zh-Hans` (mainland China), never a bare `zh`,
  which is read as Simplified and so never shown in Taiwan. `align` offers `left`, `center` and `right`.

| Today | Convention |
|---|---|
| `tempCrit`, `vramCrit` | `tempAlert`, `vramAlert` |
| `warn: 0.85`, `alert: 0.95` (ratios) | `warn: 85`, `alert: 95` (`%`) |
| `tempWarn` alone, amber at `tempWarn − 15` | `tempWarn` and `tempAlert` |
| `greyMin`, `warnMin`, `alertMin`, `holdMin` | `greyMs`, `warnMs`, `alertMs`, `holdMs` |
| `zombieMinutes`, `historyMinutes`, `minutes`, `maxAgeHours` | `zombieMs`, `historyMs`, `historyMs`, `maxAgeMs` |
| `max` (countdown), `rows` 1–8 | `rows` via `listOptions({ rows: 4 })` |
| `seconds`, `moon`, `cores`, `latestOnly` | `showSeconds`, `showMoon`, `showCores`, `onlyLatest` |
| `takeOver` option, `urgent: ({ options }) => options.takeOver && …` | instance switch; `takeOver: false` on the definition if off by default |
| `visible: () => list.length > 0` | `empty: () => !list.length` (and `hideWhenEmpty: true` only to keep hiding it when alone) |
| a source's own `intervalMs` or `timeoutMs` option | `intervalMs`, `minIntervalMs`, `timeoutMs` on the definition |
| `hhmm(ms)`, `age(iso, now, locale)`, `elapsed(ms)` | `ctx.fmt.time`, `ctx.fmt.ago`, `ctx.fmt.duration` |
| `start`, `end`, `hours`, `holidays` per widget | `ctx.workday`, `scheduleOn(ctx.workday, now)` |
| `latitude`, `longitude` per widget | `ctx.location`; an override only via `locationOptions()` + `placeOf` |
| a list of repos as free text | `repos: t.filter({ label })` + `matchFilter` |

## Interludes

```js
import { defineInterlude } from '@kiosko/sdk';

export const fireworks = defineInterlude({
  id: 'fireworks',
  name: 'Fireworks',
  fps: 12,
  async prepare({ width, height, seed, theme }) {
    // Heavy work here, before playing.
    return { frames: 120, draw(g, i) { /* paint frame i on a width×height canvas */ } };
  },
  skip: ({ sources }) => false,   // true to stay out of the way (someone waits for a permission…)
});
```

Screens schedule interludes against the wall clock (every 15 min = at :00,
:15, :30, :45), once per slot, capped at `maxSeconds`.

### Interludes you can play

An interlude with `input: true` is offered on the editor's **Play** page
(Kiosko 0.2.7 and later): someone picks a screen and plays it with the
keyboard, a game controller or a phone's touch pad. Started from there,
`prepare` gets `ctx.input`, and the interlude lasts while they play: no
`maxSeconds`, `frames` may be `Infinity`, and a minute without a button
ends it. At its time slot it plays as any other, without `ctx.input`.

```js
defineInterlude({
  id: 'game',
  name: 'A game',
  fps: 30,
  input: true,
  async prepare(ctx) {
    const game = startGame({ demo: !ctx.input });
    ctx.input?.on(({ key, pressed }) => game.key(key, pressed)); // 'up' 'down' 'left' 'right' 'a' 'b' 'x' 'y' 'l' 'r' 'start' 'select'
    return { frames: ctx.input ? Infinity : 30 * 60, draw: (g, i) => game.paint(g) };
  },
});
```

The buttons are a game controller's (`PadKey`): the page maps the keyboard
(arrows or W S, A D, Space or Ctrl, E, Shift, Esc, Enter, Tab) and a
controller in the standard mapping to them. `kiosko-plugin-doom` is the
example.

## Alerts

What must be seen from across the room (most panels have no sound): smoke, a
leak, the doorbell, a call, `main` broken, a typhoon warning. A widget or a
source returns alerts from its data (Kiosko 0.2.7 and later; older ones
ignore `alerts`); Kiosko decides how they are shown:

```js
defineWidget({
  id: 'smoke',
  // …
  alerts: ({ data, now }) => data?.smoke
    ? [{ id: `smoke-${data.since}`, level: 'critical', title: { en: 'Smoke in the kitchen', es: 'Humo en la cocina' }, text: data.sensor, icon: 'flame' }]
    : [],
});

defineSource({
  id: 'quakes',
  // …
  background: true,   // may run with no widget, if the user turns it on
  alerts: ({ data, options, now }) => (data?.reports ?? []).filter((r) => r.magnitude >= options.minMagnitude)
    .map((r) => ({ id: r.id, level: 'warn', title: r.place, text: `M${r.magnitude}`, source: 'IGN', icon: 'activity', ttlMs: 30 * 60_000 })),
});
```

| Field | |
|---|---|
| `id` | Stable while it is the same event, new for a new one (`smoke-<since>`, `pipeline-4711`). Once the user has seen it, it stays hidden while you keep returning that id, and for a day after you stop (a sensor that drops out of range for a while and comes back is the same event, still seen and as old as it was; Kiosko keeps this across restarts). Kiosko puts the widget's or source's type in front (`home/smoke:smoke-…`): two instances returning the same id are one alert. |
| `level` | `info` (blue, pulses), `warn` (amber) or `critical` (red): these two flash for a few seconds, then pulse. Each screen says from which level an alert takes it over, and its quiet hours let only `critical` through. A screen also lets `info` and `warn` alerts go by themselves after 15 min, counted from when Kiosko first saw them (`closeAfterMs` in the screen's `alerts`; `criticalCloseAfterMs` for `critical`, off by default): they stay in their tile and the editor's band. |
| `title` | A few words, `Localized`: painted as big as the panel allows. |
| `text` | One short line under it. |
| `source` | Who published it, a few letters (`IGN`, `NWS`, `AEMET`, `气象署`), painted small in the corner with the time. Name the authority when the alert is someone else's: their licences ask for it, and the user must know where it comes from. Optional. |
| `detail` | A second line under `text`, in the level's colour: the authority's own instruction as it is ("Move away from the coast and go to high ground"). Painted as far as it fits, after `text`. Optional. |
| `icon` | A Lucide name the panel draws: `triangle-alert`, `octagon-alert`, `info`, `bell`, `bell-ring`, `flame`, `droplet`, `phone`, `phone-incoming`, `activity`, `zap`, `cloud-lightning`, `wind`, `waves`, `thermometer`, `siren`, `shield-alert`, `door-open`, `git-branch`, `circle-x`, `bug`, `mail`; or one or two characters (`震`). Anything else: the level's. |
| `expiresAt` / `ttlMs` | When it stops on its own: a time, or how long from when Kiosko first sees it. |
| `dismissible` | Default `true`. `false`: "Seen" and snooze can't hide it; it stays while you return it. |
| `sound` | `chime` or `speak`: on a screen with sound (browser screens, see *Sound*), a chime when the alert takes it over, and with `speak` its title read aloud too. Not in the screen's quiet hours, except a `critical` one. Kiosko 0.2.26; older ones ignore it. |

`alerts` is asked for every instance on any page of an enabled screen (not
only the page shown), whenever its data changes and every few seconds; a
source's while the source runs (while some widget uses it, even on a page no
panel can show now). Keep it cheap and decide from the data alone. Nothing
runs in demo mode.

**With no widget.** Alerts that matter whether or not a tile shows them
(official warnings, earthquake reports) come from a source that declares
`background: true` next to its `alerts`. Settings → Data sources then
offers that source a switch, **Watch for alerts without a widget**
(`sources["plugin/source"].background`), off by default: while it is on and
the plugin is enabled, Kiosko reads (or watches) the source at its interval
and asks its `alerts` even if no tile uses it. Without `alerts`, or with an
option of its own named `background`, there is no switch (`kiosko plugins
check` says so). Older Kiosko ignores `background`: the source runs only
while a widget uses it.

An alert goes over everything: pages, interludes (a game too), animations,
and a panel asleep. The frame flashes at most once a second (WCAG 2.3.1)
and the text stands still; several at once show the highest and `+N`. After
a while it leaves the panel by itself (15 min for `info` and `warn` unless
the screen says otherwise; `critical` stays), so an alert about something
long past never comes back to the panel hours later. The
user dismisses it from the editor's band (**Seen** or **Snooze**), Home
Assistant (**Acknowledge alerts**), or the API:

| | |
|---|---|
| `GET /api/alerts` | The active ones, highest first (snoozed ones with `snoozedUntil`). |
| `POST /api/alerts` | One from outside (a webhook, a script, a Home Assistant automation): the same fields, `id` optional (letters, digits, `.`, `_`, `-`), plus `screens: ["id"]` to show it only there; `source` and `detail`, if given, must be text (or texts by language). Posting the same id again replaces it. |
| `DELETE /api/alerts/<id>` | Takes away one posted from outside (its cause is over). |
| `POST /api/alerts/<id>/ack` | "Seen". 409 if it isn't `dismissible`. |
| `POST /api/alerts/<id>/snooze` | Hidden for `{ "minutes": 10 }` (1 to 1440), then back if it's still there. |
| `POST /api/screens/<id>/test-alert` | `{ "level": "critical" }`: how one looks on that screen, for 20 s, whatever its settings. |

From a script or Home Assistant, use the token of a push name that may post
alerts (**Settings → Integrations → Push**, **This token may also post and
take away alerts**): the rest of the API answers only the editor and the
terminal. Mutating requests also need the `X-Kiosko: 1` header:

```sh
curl -X POST -H 'X-Kiosko: 1' -H 'Authorization: Bearer <token>' -H 'content-type: application/json' \
  -d '{"id":"door","level":"info","title":"Someone at the door","icon":"bell-ring","ttlMs":60000}' \
  http://127.0.0.1:7420/api/alerts
```

In tests, `widgetAlerts(widget, { data, options })` and
`sourceAlerts(source, { data, options, now })` from `@kiosko/sdk/testing` ask
`alerts` the way Kiosko does (with the demo data when `data` isn't given):

```js
import { sourceAlerts } from '@kiosko/sdk/testing';

const [a] = sourceAlerts(quakes, { data: { reports: [{ id: 'es2026abc', place: 'Alborán Sur', magnitude: 5.2 }] }, options: { minMagnitude: 4 } });
assert.equal(a.source, 'IGN');
assert.deepEqual(sourceAlerts(quakes, { data: { reports: [] } }), []);
```

## Sound

Browser screens can play sound ([browser-screens.md](browser-screens.md#sound)):
a short chime, made by the page, and a sentence read aloud by the browser's
own voice. The user turns it on per screen, with a volume; quiet hours
silence it. USB panels and Wi-Fi screens have no speaker and ignore it.

Two ways to ask for one (Kiosko 0.2.26 and later, capability `sound`; older
ones ignore both):

- An **alert** with `sound: 'chime'` or `'speak'` (see *Alerts*): it sounds
  when it takes a screen over, `speak` reads its title.
- A widget's **`cues(ctx)`**, for an event that is not an alert: the waiting
  room's new call. Asked with the same context as `alerts`, as often:
  return the events of the last moments, each with a stable id; Kiosko plays
  each id once per screen that shows the widget.

```js
defineWidget({
  id: 'board',
  // …
  cues: ({ data }) => (data?.calls ?? []).map((c) => ({
    id: `call-${c.key}-${c.n}`,          // the second call of A-042 is a new id
    at: c.at,                            // when it happened: a cue more than a minute old is not played
    chime: 'dingdong',                   // 'ding', 'dingdong' (the default), 'soft', or null for none
    say: { en: `Ticket ${c.spoken}, ${c.to}`, es: `Turno ${c.spoken}, ${c.to}` },
  })),
});
```

| Field | |
|---|---|
| `id` | Stable for one event, new for a new one. Played once per screen; Kiosko keeps the ids for a day after they stop coming. |
| `at` | When it happened (epoch ms). More than a minute old: not played, so a restart or a screen that comes back doesn't replay what was said. Without it, Kiosko counts from when it first sees the cue, and cues already there at its first ask are not played. Give it. |
| `chime` | `ding`, `dingdong` (default) or `soft`; `null` for only the sentence. |
| `say` | A short sentence, `Localized`, read in Kiosko's language (at most 200 characters). Without it, only the chime. **Never a person's name**: the whole room hears it. Spell codes as they should be heard ("A 42", not "A-042"). |

At most three play at once on a screen (the latest); the rest are dropped.
Kiosko adds the screen's volume and language; the page waits for the first
touch if the browser asks for one. `cues` is not offered to plugins that
run [isolated](#isolation) (their alerts' `sound` is).

## Capabilities: asking instead of guessing

Each Kiosko says what it can do for plugins as a list of **capabilities**:
`SDK_CAPABILITIES`, also in `/api/state`. A plugin asks for what it needs
instead of guessing from the version number:

| Capability | What | Since |
|---|---|---|
| `capabilities` | this list, `hasCapability` and capabilities in `requires` | 0.2.17 |
| `animation` | `animation` / `animationEnded` inside a tile | 0.2.0 |
| `choices` | option values offered from a source (`choices`) | 0.2.6 |
| `image-scaled` | `canvas.loadImageScaled` | 0.2.6 |
| `alerts` | `alerts` of widgets and sources, with `source` and `detail` | 0.2.7 |
| `background` | sources that run with no widget, for their alerts | 0.2.7 |
| `interlude-input` | interludes played from the Play page (`input`) | 0.2.7 |
| `key-choices` | `t.map({ keyChoices })` | 0.2.11 |
| `profiles` | source profiles (`profiles: true`, `ctx.profile`) | 0.2.12 |
| `presence` | screens paused while their panel is missing | 0.2.13 |
| `empty` | `empty` passes the tile's turn; `hideWhenEmpty` | 0.2.15 |
| `source-deps` | sources that read other sources (`sources`, `ctx.sources`) | 0.2.17 |
| `jobs` | background jobs (`jobs`) | 0.2.17 |
| `devices` | screens from plugins (`devices`, `permissions.screens`), frames adapted to them, the `ink` theme | 0.2.17 |
| `animation-sync` | `animationSync`: a widget's animations together on every screen | 0.2.22 |
| `touch` | `tap`, `viewMs`, `tapActs` and `ctx.view`: a tap on a touch screen reaches the widget under the finger | 0.2.24 |
| `trend-colors` | `theme.colors.up` and `down` for rises and falls, swapped where rises are red (`risesIn`) | 0.2.24 |
| `sound` | an alert's `sound` and a widget's `cues`: chimes and sentences on browser screens | 0.2.26 |

The audit, isolation and `permissions.env` are not capabilities: they are
what Kiosko does to a plugin, not something a plugin uses, and a plugin
written for them runs the same on a Kiosko without them (an older one
ignores `env` and gives it every variable). There is nothing to require.

**Something it can't do without**: put it in `requires`, next to the types
of other plugins (those have a slash, capabilities don't), and in
package.json so it is checked before any code runs:

```js
requires: ['source-deps', 'calendar/events'],
```
```json
"kiosko": { "sdk": "^0.2.0", "requires": ["source-deps"] }
```

A Kiosko without one of them doesn't load the plugin (never half of it)
and says why on the Plugins page, in the user's language; the store says
"Needs Kiosko 0.2.17 or later" instead of offering it, and the update check
offers the newest version that runs here. Plugins without capabilities in
`requires` load exactly as before.

**Something it uses when it is there**: ask at run time, with `import * as`
so an older Kiosko (without `hasCapability`) still loads the plugin:

```js
import * as sdk from '@kiosko/sdk';
const can = (c) => !!sdk.hasCapability?.(c);

export const deck = defineSource({ id: 'deck', name: 'News', profiles: can('profiles'), … });
export default definePlugin({ …, jobs: can('jobs') ? [nightlySync] : [] });
```

This replaces the old trick of spreading a field the SDK in your
`node_modules` doesn't know yet, `...({ profiles: true } as {})`: it still
works (Kiosko reads the field, older ones ignore it), but it hides typos
from TypeScript and says nothing about what the plugin needs. Install an
SDK that has the field, and use `requires` or `hasCapability`.

Kiosko 0.2.16 and older don't know capabilities: they list one in
`requires` as a missing plugin type and load the plugin anyway. When that
matters, raise `sdk` too (`">=0.2.17"`).

## Background jobs

A job is work a plugin does on a schedule even if no widget shows it:
keeping a copy of a calendar for offline days, pruning a cache, keeping a
week of history for a chart. That is the opposite of Kiosko's rule that
nothing runs while nobody looks, so jobs follow three rules:

- **Opt-in**: every job is off until the user switches it on from the
  plugin's card on the **Plugins** page. A plugin can't turn its own on.
- **Visible**: the card shows each job's schedule, its last run (when, and
  how it went: its result line or its error) and its next run.
- **Cheap**: at most once a minute, one run at a time, a timeout, and
  failures retried later and later (1 min, 2, 4… up to 6 h; never sooner
  than its period). A job should take seconds, not minutes.

```js
import { defineJob } from '@kiosko/sdk';

export const prune = defineJob({
  id: 'prune',
  name: { en: 'Prune old photos', es: 'Borrar fotos viejas' },
  description: { en: 'Every night, deletes cached photos older than a week.', es: 'Cada noche, borra las fotos de la caché de más de una semana.' },
  at: ['03:30'],             // local times of every day; or everyMs: 3_600_000 (or both)
  timeoutMs: 30_000,         // default 2 min
  async run({ cacheDir, signal, now, lastSuccessAt }) {
    const n = await pruneOlderThan(cacheDir, now - 7 * 86_400_000, { signal });
    return { en: `${n} photos deleted`, es: `${n} fotos borradas` };   // optional: shown as its result
  },
});

export default definePlugin({ …, requires: ['jobs'], jobs: [prune] });
```

`run` gets the plugin's `dataDir` and `cacheDir`, `signal` (aborted at the
timeout, when the user turns it off or Kiosko stops: pass it on), and
`lastSuccessAt`. It runs on the main thread's event loop, between frames:
await what is slow (files, network) and never compute for long. If it
ignores its signal past the timeout, the run counts as failed and the next
one waits until it really ends: they never overlap. The first run comes
30 s after the user turns it on (or after Kiosko starts), or when it is due
by its last run, which Kiosko remembers across restarts. A disabled
plugin's jobs don't run; in demo mode none do. In a sandbox they run as
anywhere else, with the sandbox's `dataDir`, `cacheDir`, home and temp
folder; an isolated plugin's run in its own process. Jobs get no `ctx.sources`:
when a job needs data a source reads, read it in the job.

Before writing a job, check that a source isn't enough: a source runs only
while something shows it, which is what the user wants almost always.
## Screens from plugins

A plugin can bring the support for a kind of screen: an e-ink board, a USB
panel Kiosko doesn't know, a picture frame on the network. It declares a
device, and a screen whose config names it sends its frames there:

```js
import { defineDevice, definePlugin, t } from '@kiosko/sdk';

const board = defineDevice({
  id: 'board',
  name: { en: 'My e-ink board', es: 'Mi placa de tinta' },
  options: t.object({ host: t.string({ default: '192.168.1.50', risk: 'network' }) }),
  // What it can show; a function of the options when it depends on them.
  capabilities: (o) => ({ formats: ['mono1'], color: { kind: 'mono' }, maxFps: 0.2, partial: true }),
  open(ctx) {
    const conn = connect(ctx.options.host);
    return {
      send: (frame) => conn.write(frame.changed ?? { x: 0, y: 0, w: frame.width, h: frame.height }, frame.data),
      close: () => conn.end(),
    };
  },
});

export default definePlugin({
  id: 'myboard',
  // …
  permissions: { screens: ['board'], network: ['lan'] },
  devices: [board],
});
```

and in config.json:

```json
"device": { "driver": "myboard/board", "host": "192.168.1.60" }
```

The options sit next to `driver`, as the device's `options` schema says;
`kiosko config check` validates them like any other, and the editor shows
them under Screens → Connection → *From a plugin*.

**Declare it.** Every device must be listed in `permissions.screens`, or
Kiosko leaves it out (and `kiosko plugins check` says so): whoever installs
the plugin sees in the store and on the Plugins page that it will drive
their screens. Declare what it touches too, as for the rest of the plugin:
`devices: ['usb']` for hardware, `network: ['lan']` for screens on the local
network, `files` for folders. In a sandbox (`kiosko start --sandbox`) a
screen whose plugin declares hardware stays off unless `--sandbox-allow-usb`,
and one that declares `lan` unless `--sandbox-allow-lan`: the editor still
shows its frames.

### Capabilities: what the screen can show

Kiosko adapts every frame before the plugin sees it, so `send` gets
something the screen can show as it is:

| Capability | |
|---|---|
| `formats` | What it takes, in order of preference: `jpeg`, `png` (encoded pictures), `rgba` (4 bytes a pixel), `gray8` (a byte a pixel, 0 black … 255 white), `mono1` (a bit a pixel, 8 a byte, leftmost in the high bit, 1 = white, rows padded to a byte), `index8` (a byte a pixel: its colour's index in the palette). Kiosko uses the first that can carry `color`. |
| `color` | `{ kind: 'rgb' }` (the default), `{ kind: 'gray', levels: 4 }`, `{ kind: 'mono' }` or `{ kind: 'palette', colors: ['#000000', '#FFFFFF', '#C8281E', …] }`. A `png` of a gray or mono screen is a grayscale PNG of 1, 2, 4 or 8 bits; of a palette, an indexed PNG: an 800×480 page in 1 bit is a few KB. |
| `dither` | `ordered` (the default), `floyd-steinberg`, `atkinson` or `none`. The screen's config may choose another (`dither`). |
| `maxBytes` | Largest frame it takes: a JPEG over it is encoded again at a lower quality. |
| `maxFps` | Most frames a second (`0.2`: one every 5 s, an e-ink refresh). Frames in between are merged, the newest wins. Under 1, the screen plays no animations or interludes and alerts hold still. |
| `rotates` | It turns the picture itself: Kiosko paints upright and calls `setRotation`. |
| `mode` | `push` (the default) or `pull` (below). |
| `presence` | It says whether its screen is there (`ctx.setPresence`): while it is `absent`, Kiosko paints nothing for it, as for an unplugged USB panel. |
| `partial` | With a raw format, each frame says what changed since the one the screen has (`frame.changed`, null for all of it), for partial refreshes. |

A frame (`DeviceFrame`) has `format`, `width` and `height` (as sent, turned
for the panel), `stride` (bytes per row of a raw format), `data`, `color`,
`seq` and `at`. A frame equal to the last one is never sent, in any format.

**Dithering.** By default Kiosko dithers with an 8×8 Bayer matrix (ordered),
not error diffusion. Pages are mostly flat colour and text, changing a little
at a time, on screens that refresh slowly and often partially: with ordered
dithering a pixel depends only on its own colour and place, so an unchanged
page gives the same bytes (not sent again), a clock that ticks changes only
the clock's corner (a small partial refresh, no ghosting elsewhere), and flat
areas get an even pattern that doesn't shimmer from frame to frame. The
pattern covers the middle of each step only, and the anti-aliased rim of a
letter takes the nearest level, so text stays crisp at 1 bit. On a palette
Kiosko mixes the colours whose average is closest (Knoll's pattern
dithering), so a gray is black and white dots, not the nearest green.
Floyd–Steinberg keeps more detail in photographs (cats, art, the APOD):
pick it for a screen that shows mostly pictures.

**The ink theme.** A screen whose device shows few colours gets, unless its
config names a `theme`, the high-contrast `ink` theme: black on white paper,
with its grays on the device's own levels (on 4 grays, the secondary text is
exactly the dark gray, never dithered) or, on a palette, the alert colours
taken from it (red for alerts on a Spectra 6). Widgets that paint with
`ctx.theme` need nothing else; a widget with colours of its own can look at
`ctx.theme.id.startsWith('ink')` and keep to black and white.

### Pull screens

A battery e-ink display wakes, asks for its picture, shows it and sleeps for
minutes: nothing can be pushed to it. A device with `mode: 'pull'` serves the
frame when asked and tells Kiosko when the next request will come:

```js
capabilities: { formats: ['png'], color: { kind: 'gray', levels: 4 }, mode: 'pull', presence: true, leadMs: 3000 },
open(ctx) {
  const server = createServer(async (req, res) => {
    ctx.setPresence('present');
    ctx.wakeAt(Date.now() + 15 * 60_000);          // it sleeps 15 min: painted 3 s before it wakes
    const frame = ctx.latest() ?? (await ctx.paintNow());
    res.end(frame?.data);
  });
  server.listen(ctx.options.port);
  return { close: () => server.close() };
},
```

Kiosko paints a pull screen once when it opens (so there is a picture to
give), then only `leadMs` before each wake it was told about: no repaint on
every change of data, no animations. `ctx.paintNow()` asks for a frame now
(the screen woke early, someone pressed its button) and resolves with it, or
with the latest after a timeout. Pull screens paint on the main thread.
A tile still waiting for its picture (an isolated plugin's widget, painted
in its own process) makes the screen paint again, within the lead, until
the picture is there.

### An example: e-ink screens

[`examples/device-plugins/kiosko-plugin-eink-sim`](../examples/device-plugins/kiosko-plugin-eink-sim/index.mjs)
brings two screens, one of each kind:

- `eink-sim/png-folder` (push) writes each frame to a folder as a PNG of 1
  bit, 4 grays or the 6 colours of a Spectra 6 panel, at most one every 5 s.
  A way to see what a page looks like on e-ink before buying one.
- `eink-sim/trmnl` (pull) serves a fake of TRMNL's "bring your own server"
  API on localhost: `GET /api/display` answers with the picture's address and
  how long to sleep, `GET /image/<n>.png` with the latest frame. Try it with
  `curl http://127.0.0.1:37480/api/display`.

Copy the folder into Kiosko's plugins folder and give a screen
`"device": { "driver": "eink-sim/png-folder", "dir": "~/eink", "colors": "gray4" }`.

### The built-in drivers

`virtual`, `usb`, `trcc`, `remote` and `browser` are Kiosko's own, as
before. `file` goes the devices' way inside Kiosko (it is a device
definition, with the config it always had): proof that the road a plugin's
screen takes is the one Kiosko trusts for its own.

## Screens in threads of their own

Kiosko may paint each screen in a thread of its own (Settings → Advanced →
*Paint each screen in its own thread*: automatic with two or more screens on and
a core to spare for each, always or never; each screen can say otherwise in
Screens), so a slow widget on one screen doesn't slow the others. What runs
where:

- **On the main thread**, as always: sources (`read`, `watch`, and those
  derived from others), `fetch`, `alerts`, `choices`, background jobs, and
  the editor's previews and thumbnails.
- **In a screen's thread**: `render`, `visible`, `urgent`, `empty`, `idle`,
  `redraw`, `animation`, `animationEnded`, and interludes (`skip`,
  `prepare`, `draw`, `input`).

What that means for a plugin:

- **Your module is loaded once per thread.** Module-level state (a cache, a
  counter, "what I saw last") is not shared between the screens' threads,
  nor with the main thread where `fetch` and the sources run. Keep what
  `render` needs in the data, and anything that must be shared in a file
  under `ctx.dataDir` or `ctx.cacheDir`. Loading also costs memory and time
  once per thread: keep heavy work out of the module's top level.
- **Data crosses between threads by copy** (structured clone). Plain
  objects, arrays, numbers, strings, `Map`, `Set`, `Date`, `Buffer` and
  typed arrays arrive as they left. Images (`loadImage`) and canvases
  painted in `fetch` arrive too: Kiosko sends their bytes and makes them
  again on the other side, once per picture. **Functions and objects of a
  class can't**: their methods would be lost. When a screen's data has one,
  Kiosko paints that screen on the main thread and says why in Activity
  and in Screens. Return plain data from `fetch` and your sources, and put
  the logic in functions that take it.
- The editor paints its previews on the main thread with the same data and
  the same code, so they match what the panel shows, as long as `render`
  depends only on its context.
- `ctx.log` and paint times come back to the main thread; logs say which
  plugin as usual.

## Isolation

A plugin that is not Kiosko's own runs, by default, in a Node process of its
own, started with Node's permission model, so what it declares in
`permissions` is all it can do there. Kiosko's own plugins (built in and
official) run in Kiosko's process, as always. The Plugins page has a switch
for each third-party plugin (`plugins.isolate` in the config, by id) and
says what it is let do; where the Node running Kiosko can't isolate (before
22.13, or on Windows, not yet), it says so and the plugin runs in Kiosko's
process.

What its process may do:

| | |
| --- | --- |
| Read | its own folder, its runtime dependencies, Kiosko's code (the SDK, the drawing kit, the canvas, the fonts), its `dataDir` and `cacheDir`, what it declares in `files`, and, for `files: ["user"]`, the paths the user typed in its options marked `risk: "path"` (it is started again when they change) |
| Write | its `dataDir` and `cacheDir` only |
| Programs | only if it declares `exec` (`--allow-child-process`). A program it starts is **not** fenced |
| Network | only if it declares `network`, on Node 25 and later (`--allow-net`, all or nothing: no list of hosts). On Node 22 and 24 the network can't be fenced, and the Plugins page says so |
| Native addons | none: the canvas is loaded first, then `process.dlopen` and `require` of `.node` files are turned off (the process needs `--allow-addons` for the canvas) unless it declares `devices: ["native"]` |
| Environment | only the system's variables (`HOME`, `PATH`, `LANG`…) and those it declares in `env`; never the user's tokens |
| Threads, WASI, the inspector | none |

How it works: Kiosko registers a stand-in of the plugin whose hooks its
process answers over IPC (data packed as for a screen's thread: pictures as
bytes). `fetch`, `read`, `watch` and an interlude's `prepare` and `draw` are
requests. The hooks Kiosko calls synchronously (`visible`, `empty`,
`urgent`, `idle`, `redraw`, `alerts`, `choices`, `skip`) are answered from
what the process said last about that data, asked again in the background
whenever the data changes or every 5 s, with the defaults until the first
answer. **`render` runs in the plugin's process**: it paints the widget at
the tile's size, on a canvas of its own, and sends the pixels back, which
Kiosko draws into the tile; until they come, the tile shows the widget's
last picture at that size and is painted again in a quarter of a second.
A screen painted in a thread of its own reaches the process through a port
the main thread relays. Not offered while isolated: widget `animation`s
(they need every frame painted before playing) and playable interludes
(`input`).

Its process is started again when it stops on its own (after 1 s, then 2, 4…
up to a minute between tries), and stopped when the plugin is removed,
reloaded or switched to Kiosko's process, or when Kiosko ends, however it
ends: it ends with its IPC channel.

**It sleeps when nothing uses it**: no request waiting for an answer, no
`watch` set up, and no request for two minutes (no widget of it on a page a
panel can show, none of its sources running, its jobs between runs). Its
process is stopped then, so it holds no memory, and the Plugins page says
*asleep*; Kiosko keeps its description. The next request starts it again
and waits for it (about 0.6 s): a `fetch`, a source's `read` or `watch`, a
job's run, a hook Kiosko asks of a widget or source in use, a screen's
thread painting one of its widgets. A widget on a panel keeps it up: its
hooks are asked every few seconds. A new language or place, or new paths
in its options, don't wake it: it starts with them. Its module-level state
goes with the process, as after a crash: keep what must last in `dataDir`
or `cacheDir`. Waking is not a crash: it starts at once, not after a
wait, and is not counted among its restarts.

Its memory is capped (V8's heap at
three quarters of the cap, the whole process checked every 2 s): at 256 MB
when it declares nothing, else at 256 MB plus twice the memory it declares
(`resources.memoryMb`, read from its kiosko-manifest.json before its code
runs, and raised if its definition declares more), never over 2 GB or a
quarter of the machine's memory. 256 MB is what the process may hold with
nothing of its own (Node, the canvas library and the fonts, with room to
spare); twice, because the declared figure is what it holds once settled,
and a photo being decoded or a page of data being parsed costs more for a
moment. The Plugins page shows the cap next to what it uses.

`canvas.loadImageScaled` works there too: Node's permission model refuses
worker threads, so the image is decoded and shrunk in the process' own
thread (its paint waits, Kiosko's doesn't), only the small one is kept, and
the full one is collected right away rather than whenever V8 gets to it (a
12-megapixel photo is about 48 MB the canvas library holds outside V8's
heap, which V8 doesn't count). With the photos plugin (it declares 60 MB,
so a 376 MB cap) and twelve 12-megapixel photos on a 1920×462 panel, its
process peaked at about 250 MB and settled at about 200 with malloc as
`kiosko start` sets it (about 340 and 300 with the system's); without that
collection it reached the cap and was stopped, and with the old fixed
256 MB cap it was stopped even with it.

What it costs, measured on Linux with the probe plugin and `clocks/nixie`
(medians of 40): a process of about 140 MB resident, of which about 38 MB
are its own (the rest is Node and the canvas library, shared with Kiosko's
process); about 0.6 s to start from sources; a `fetch` round trip of
0.4–0.5 ms (0.02 ms in Kiosko's process); a 400×240 picture painted there,
sent back and drawn of 3–4.5 ms (0.03–0.2 ms in Kiosko's process), off the
frame's path, since the tile shows the last one meanwhile.

**Sources that read other sources** (`SourceDefinition.sources`) get
`ctx.sources` in their process too: with each `read`, and in a `watch`,
where it is read live as in Kiosko's process (what the sources it reads
bring reaches the process within a second). **Background jobs** run in its
process, with their `dataDir` and `cacheDir`, the same timeout and the same
`signal` (aborted at the timeout, when the user turns the job off or Kiosko
stops); a run that ignores its signal still blocks the next one there.

**A plugin that brings screens** (`devices`, see *Screens from plugins*)
runs in Kiosko's process, and the Plugins page says so. Its screens get
every frame and call back into Kiosko's runner (`latest`, `paintNow`,
`wakeAt`); over IPC every frame would be copied once more on the hottest
path Kiosko has. And what such a plugin does is what isolation takes away:
USB or serial hardware (a native addon) or a server on the LAN for a screen
that pulls (the whole network: Node's permission model has no list of
hosts). Isolated, it would be let do almost everything. It still has to
declare its screens, the audit reads its code, and a sandbox keeps its
hardware and LAN screens off unless allowed.

**Capabilities** it requires (`kiosko.requires` in package.json, or
`capabilities` in its kiosko-manifest.json) are checked before its process
is started: a plugin this Kiosko can't run never gets a process.

**In a sandbox** (`kiosko start --sandbox`) an isolated plugin's process
inherits the sandbox's folders (its home, data, cache and temp are the
sandbox's), and what it may read besides its own is confined the way a
file screen's folder is: `~` is the sandbox's home, and a path outside the
sandbox that it declares or that its options hold (`/var/log/syslog`) is
granted as the same path under the sandbox's `outside/` folder, never the
real one.

The audit (below) says before installing what isolation would refuse.

## Testing your plugin

`@kiosko/sdk/testing` paints widgets the way Kiosko does, with the panel's
own fonts and their demo data unless you give other:

```js
import { checkPlugin, renderWidget, widgetState } from '@kiosko/sdk/testing';

const r = renderWidget(price, { size: { w: 400, h: 200 }, locale: 'es', theme: 'paper' });
assert.deepEqual(r.texts.slice(0, 2), ['64 250', '+2,4 %']);   // every text drawn, in order
assert.equal(r.outside, 0);                                    // pixels painted outside its box
assert.equal(widgetState(price, 'urgent', { data: { change: 12 } }), true);
assert.deepEqual(checkPlugin(plugin), []);                     // every widget, several sizes, themes, languages
```

`checkPlugin` paints hundreds of times in a row; `await checkPluginAsync(plugin)`
finds the same but lets the event loop run between paints, so the memory of
the canvases a widget makes for itself is given back as it goes (their
finalizers wait for the loop). Use it for a plugin with heavy widgets (a 3D
scene, big offscreen canvases): `kiosko plugins check` does.

**The panel's fonts.** Kiosko paints `theme.fonts` with DejaVu Sans
Condensed and DejaVu Sans Mono, which come with it (`dejavu-fonts-ttf`) so
a frame is the same on Linux, macOS and Windows. The tests use them too
(SDK 0.2.30): what fits, what is cut and `outside` come out as on the panel,
and the same on every system. Add the fonts to the plugin's dev
dependencies (`npm install -D dejavu-fonts-ttf`); a plugin tested against a
Kiosko checkout (its CI) already has them. Without them the tests paint
with the system's DejaVu, if any, or with its default font (Arial on macOS
and Windows), and say so once. `registerPanelFonts()` from the same module
registers them for a test that paints on a canvas of its own. Chinese,
Japanese and Korean are not in DejaVu: the tests draw them as empty boxes,
so look at those languages in the gallery too.

`kiosko plugins check [folder]` runs the same painting check plus the
conventions of this guide (option names and units, threshold pairs, risks,
languages missing from texts, demos, sizes, what it uses from other plugins)
and exits with an error when something throws. It also runs the audit.
`kiosko plugins check --resources [folder]` measures what it costs to run
instead (see *What it costs to run*).
`createBaseContext({ now, locale })` builds the host-independent part of a
context for other unit tests.

### The audit

`kiosko plugins audit <folder|package|file.tgz>` reads a plugin's published
code (its bundle and any runtime dependency installed beside it; never its
sources, docs or dev tools) without running it, and reports what it can do
against what its `permissions` declare: the network (`fetch`, `node:http`,
`net`, `tls`, `dgram`, `WebSocket`, undici, the SDK's `createHttp`), child
processes, files outside its own folders (fixed paths and the home folder),
code made from text (`eval`, `new Function`, `import()` of a computed name),
environment variables (`process.env.X`) and native addons. A bundle carries
whole libraries whose code paths are mostly never taken, so each finding says
how sure it is: `high` (the plugin's own code), `medium` (a bundled library,
marked `// node_modules/<package>/…` by esbuild, or a bundle without marks)
and `low` (only mentioned). Only `high` and `medium` findings of something
undeclared are warnings, and the command exits with 1 when there is one.
Not counted: a widget's own `fetch` hook, `demo` data, option defaults and
placeholders of options marked `risk: "path"`, texts that mention a path,
`/dev/null` and the like. A bundled library known to mention a capability it
never uses is listed, with why, in `AUDIT_ALLOWLIST` (core's
plugin-audit.ts). The store's index audits every release and flags what is
used undeclared; the Plugins page shows the result on third-party plugins.
`--all` lists every place found, `--json` the whole report.

While Kiosko runs: `kiosko plugins dev [folder]` links your checkout and
reloads it on every build, without restarting. The Plugins page lists load
problems (and plugins refused for another plugin API or system), and a widget
that throws shows its error in its tile without breaking the rest of the frame.
Activity names a widget that takes over 50 ms to paint, and the inspector shows
its paint time: keep heavy work in `fetch` or a source, `render` only paints.

To try it without touching the Kiosko you use every day, run a
[sandbox](sandbox.md): `KIOSKO_SANDBOX=/tmp/try kiosko plugins link .`, then
`KIOSKO_SANDBOX=/tmp/try kiosko start --port 37491` (and `kiosko plugins dev`
with the same variable). Its `cacheDir`, `dataDir`, `~` and temp folder are
all inside `/tmp/try`, and it ends by itself after two hours.

## Publishing

Name the package `kiosko-plugin-<name>`. Its package.json says
`"kiosko": { "plugin": "./dist/index.js", "sdk": "^0.2.0", "manifest":
"./kiosko-manifest.json" }`, lists `@kiosko/sdk` as a peer dependency, and
publishes one bundled file (what `kiosko plugins new` sets up; Kiosko provides
the SDK, the drawing kit and the canvas). Run `kiosko plugins check` and
`kiosko plugins manifest` before `npm publish`. Users install it from
the store or from **Plugins → Install from npm** (with `--ignore-scripts`): it loads at once, and
installing a newer version replaces it in place.

Once a day Kiosko asks npm for newer versions of the plugins it got from npm
(and of itself) and the Plugins page offers **Update**. It only offers a
version whose package.json says it fits this Kiosko (`kiosko.sdk`, or the
`@kiosko/sdk` peer range, and `os`); a newer one that doesn't is shown with
why. If the new version doesn't load, the previous one comes back, and if it
declares more permissions than the old one, the editor says which. Publish a
fix as a patch within the same range and every Kiosko it fits will offer it.
`KIOSKO_NO_UPDATE_CHECK=1` turns the daily check off.

### In the store

The plugin store, at https://kioskolcd.dev/store/ and in the editor's
**Plugins → Store**, lists every package on npm with the `kiosko-plugin`
keyword (`kiosko plugins new` puts it there) within a day of publishing.
It reads your `kiosko-manifest.json` out of the tarball, never running your
code, so publish the manifest (`files` in package.json, `kiosko plugins
manifest` before `npm publish`) and the `docs/` pictures it names: without
it the store only knows what package.json says. Official plugins
(kiosko-lcd) are marked so; everyone else's are listed as **Unreviewed**,
never featured, and installing one asks the person to confirm they
understand the risk. Before installing, the editor shows what the manifest
declares (`permissions`, risky options) and which of their screens each
widget fits (`size.min` and `size.preferred`). An install from the store
takes the exact version and checks npm's integrity for it against the
catalogue's.

The catalogue is data too: https://kioskolcd.dev/store/v1/index.json (its
schema at /store/v1/schema/index.json), one file per plugin at
/store/v1/plugins/<id>.json and the withdrawn versions at
/store/v1/withdrawn.json. It is built by `scripts/store/build-index.ts`; the
design and the phases ahead (listing by PR, verified publishers, signed
catalogue, ratings) are in docs/es/tienda.md.

Publish from CI with npm's *trusted publishing* (the release workflow
`kiosko plugins new` writes): your releases get provenance, which the store
will show.


## Taps

On a screen with touch (a phone or a tablet as a browser screen, a touch
monitor, an ESP32 with a touch panel) a tap first does what only Kiosko
can: it dismisses a full-screen alert, wakes a sleeping screen, cuts an
interlude short. On a page, it goes to the widget under the finger, when
the widget has `tap`; otherwise, or when the widget passes it on, it shows
the next widget of the tile's stack, or else the next page. The study
behind it is `docs/es/estudio-tactil.md`.

```js
defineWidget({
  id: 'forecast',
  // ...
  viewMs: 30_000,                                  // a view lasts this long without another tap (default 60 s, at most an hour)
  tap: ({ event, view }) => {
    const day = Math.min(2, Math.floor(event.fx * 3)); // three columns: which one was tapped
    return { view: view === day ? null : day };       // the same again: back to the summary
  },
  render(g, ctx) {
    if (typeof ctx.view === 'number') return drawDay(g, ctx, ctx.view);
    drawSummary(g, ctx);
    if (ctx.touch) drawHint(g, ctx, ctx.t({ en: 'Tap a day', es: 'Toca un día' }));
  },
});
```

- **What `tap` gets.** `ctx.event` is where: `x`, `y` in the coordinates
  `render` paints in (those of `ctx.box`, its zoom undone) and `fx`, `fy`
  as fractions of the box (0 to 1), `at`, and `changedMs`, how long what
  the widget showed had been on the glass when the finger went down.
  `data`, `sources` and `view` are those of the frame that was touched,
  not the latest: the row the person saw is the row they tapped. Lay out
  with one function for `render` and `tap`, so what is drawn is what is
  tapped. A tap on the card's title or padding is the tile's, never the
  widget's.
- **What it answers.** `{ view }` (small plain JSON, at most 4 KB; `null`
  goes back to the normal view): the tile is painted again at once with
  it in `ctx.view`, for `viewMs` without another tap on the widget.
  `{ refresh: true }`: its `fetch` runs again now (the next picture of a
  folder, a webcam's latest). `{ pass: true }`: not for it, the tile does
  what it does without `tap`. Nothing: taken, nothing changes. A view is
  kept per screen: the tablet in the hall doesn't change the panel in the
  office.
- **`render` stays pure.** It paints from `ctx.view` as it does from
  `ctx.data`; there are no buttons or callbacks. Several "buttons" are a
  `render` that draws them and a `tap` that looks at where the point fell.
- **It may take its time** (`async`), up to 5 s: then `ctx.signal` aborts
  and the tap counts as failed. Taps on the same tile meanwhile are
  dropped.
- **A tap that acts outside the panel** (turns a light on, retries a
  pipeline) or on what every screen shares (starts a timer kept in
  `ctx.dataDir`) declares `tapActs: true`. A screen asks it only when its
  owner allows it (`touch.mode: "all"`, in Screens → Touch; the default
  `navigate` only changes what is seen), and never when what it shows
  changed by itself less than `touch.settleMs` (0.7 s) before the finger
  went down: the next tap does. What it shows is its data, sources,
  options and view, and the widget and page there; being painted again as
  time passes (a running stopwatch, a clock) is no change (Kiosko 0.2.30;
  before, each new picture counted, and most taps on a stopwatch were
  lost), and data that comes back within 2 s of a tap on the screen (the
  timer it started, the light that now says it is on) is that tap's doing.
  Send what was seen (`ctx.data` is the touched frame's: "turn off" if it
  showed on), never a toggle.
- **Hints** (`ctx.touch`) only where they mean something: it is set where
  a tap on the widget reaches it, on screens that take taps; for a widget
  with `tapActs`, only where `touch.mode` is `all` (Kiosko 0.2.30; 0.2.24
  to 0.2.29 set it on every widget of a screen that takes taps, so a "Tap
  to start" showed where a tap only turned the page).
- **Isolated plugins** get `tap` in their process too, with the box at
  0,0 as their pictures are painted.
- **Older Kiosko** ignores `tap`, `viewMs` and `tapActs`: the widget shows
  its normal view. If it only makes sense with touch, put `touch` in
  `requires` (see *Capabilities*).

In tests, `tapWidget(widget, { fx, fy } | { x, y }, { options, data, view,
size })` from `@kiosko/sdk/testing` asks `tap` the way Kiosko does and
returns its answer (give it `dataDir` for a tap that keeps something);
`renderWidget(widget, { view, touch })` paints a view; `checkTaps(plugin)`
taps each widget in the middle and the corners at its sizes, and in the
middle with no data yet, each in a data folder of its own, taps again
with the view a tap chose, and checks the views (`kiosko plugins check`
runs it). It warns about a `tapActs` that acts on nothing it can see: a
plugin that declares no network, programs, files or devices, and whose
taps wrote nothing in its data folder. Two of
Kiosko's own widgets answer taps: **List** turns its page when the items
don't fit (a view), and **Image** brings the next picture of its folder
(`refresh`).

## Animations

A widget can ask for short animations inside its own tile (a tail flick, a
cat walking to a new spot) with `animation`. The page does not move: the other
tiles come from the cache, and what is sent are full-screen frames.

```ts
defineWidget({
  id: 'cat',
  // ...
  animationGap: { minMs: 15_000, maxMs: 40_000 },
  animationCooldownMs: 10_000,
  animation: ({ trigger, data, prev, rnd }) =>
    trigger === 'idle' ? { id: 'tail', frames: 13, fps: 12, params: { who: pick(data, rnd) } }
    : moved(prev, data) ? { id: 'walk', frames: 15, fps: 12, params: { from: prev } }
    : null,
  render(g, ctx) {
    const a = ctx.anim;           // undefined: paint the widget at rest
    // a.plan.id / a.plan.params say what, a.t (0..1) says how far.
  },
});
```

- **`render` must be a pure function of its context**, and at `t = 0` and `t = 1` it must give exactly the still picture. No `Math.random` (use `ctx.rnd` in `animation` and put the result in `params`).
- **Frames are painted before the first is sent**, with the clock, data and sources the page had when it started. The editor's preview never animates.
- **`interruptible`** (default `true`): new data cancels the animation and the screen repaints with it. `false` plays it to the end (something urgent). **`hold: { at, ms }`** stays still at that point, until interrupted.
- **Budget.** Every frame is a full-screen image over USB (and a copy on disk with `trcc serve`). The screen's `maxFps` caps the rate; late frames are skipped, not queued. At most 600 frames. An invalid plan is logged and ignored.
- **Several widgets can want to animate.** You don't have to know: ask as if yours were the only one. The runtime plays them one after another today (the limit is `Runtime.maxConcurrent`; with a higher one they share one timeline at the fastest `fps`, each advancing at its own rate, and a `hold` is ignored). Don't rely on either.
- An interlude and an animation never overlap: the screen does one thing at a time.

### Together on every screen

The same room on two screens gestures at different moments: each screen
asks on its own. With **`animationSync: true`**, every screen that shows
the widget with the same options is asked at the same moments, with the
same `ctx.rnd`, and plays the answer from the same instant on Kiosko's
clock. Kiosko on other machines too, when their clocks are synced (NTP)
and they run the same versions.

- **The moments** come from the widget's type, its options and the clock,
  never from the screen or the instance. They are as uneven as
  `animationGap` makes them, and as many: two in a row are between
  `minMs` and `maxMs` apart (at least 1.5 s), the middle on average.
- **`ctx.now` is when it starts**, in `animation` and in `render` for its
  frames. Decide from `rnd`, `now`, the options and the data, with nothing
  of your own that differs between screens: then the same data in a tile
  of the same size gives the same gesture, painted the same.
- **A screen that is busy** at that moment (another animation, an
  interlude, a slow paint) skips it and joins at the next one.
- **A `data` animation** can't wait for a moment: it starts on a
  half-second grid, so screens that see the change in the same half second
  play it together.
- On a screen whose clock Kiosko knows, every frame carries its moment;
  the others are sent the first frame at that moment. A screen whose
  `maxFps` is under the plan's `fps` starts with the rest but ends later.

Kiosko 0.2.22 and later (capability `animation-sync`); older ones ignore
the field, and the widget animates on its own on each screen.
