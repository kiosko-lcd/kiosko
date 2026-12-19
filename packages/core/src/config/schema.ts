/**
 * The JSON Schema of config.json (draft 2020-12), published at
 * `CONFIG_SCHEMA_ID` and printed by `kiosko config schema` with the plugins
 * installed on the machine.
 *
 * The top-level shape (screens → pages → tiles → widgets, devices, grid…) is
 * written here once, next to the types in model.ts, and must describe what
 * `normalize` (store.ts) accepts and keeps: the tests feed the starter config,
 * the examples and normalize's own output through it, and check that every
 * key normalize writes is described here and every key described here
 * survives normalize. Widgets and interludes are tagged unions on `type`,
 * one branch per installed widget, with the options taken from the plugin's
 * own schema (`toJsonSchema`); `sources` has one property per source type.
 *
 * Written for two readers: editors that validate and complete the file, and
 * an AI asked to write a config. Hence the descriptions, the defaults, and
 * `x-` hints: `x-size` (panel pixels a widget needs), `x-sources`,
 * `x-secret` and `x-risk` (values that run programs, contact hosts or read
 * paths, which `kiosko config import` lists before applying a config),
 * `x-filter` (lists of `matchFilter` patterns) and `x-ui` (labels in every
 * language, units, steps, sliders: what the editor builds its forms from).
 *
 * Pure (no Node).
 */
import { localize, RISES_IN, THEMES, TIME_FORMATS, toJsonSchema, type Field, type Localized, type PluginDefinition } from '@kiosko/sdk';
import { CONFIG_SCHEMA_ID, CONFIG_VERSION, DEFAULT_CONFIG, PUSH_NAME_PATTERN, ZOOM } from './model.ts';
import { PROFILE_ID_PATTERN, acceptsProfiles } from './profiles.ts';
import { sourceOptionsField } from './sources.ts';
import { SUN_FALLBACK, THEME_AT_PATTERN } from './theme-schedule.ts';

type S = Record<string, unknown>;

const en = (x: Localized | undefined) => (x === undefined ? '' : localize(x, 'en'));
/** Joins sentences, each with its final stop. */
const sentences = (...parts: (string | number | false | undefined)[]) =>
  parts
    .filter((p): p is string => typeof p === 'string' && !!p.trim())
    .map((p) => p.trim())
    .map((p) => (/[.!?:)]$/.test(p) ? p : `${p}.`))
    .join(' ');

/** `plugin/thing`, as widgets, sources and interludes are addressed. */
export const TYPE_PATTERN = '^[a-z0-9][a-z0-9-]*/[A-Za-z0-9_.-]+$';
const ID_PATTERN = '^[A-Za-z0-9_.-]{1,80}$';

/** Instance switches over the widget's hooks: `takeOver` only where the widget can be urgent; `hideWhenEmpty` on every widget. */
const TAKE_OVER = {
  type: 'boolean',
  description: 'Keep the tile while the widget is urgent (a meeting about to start, a permission waiting), even if others share it. Off: it takes its turn like the rest.',
  'x-ui': { label: { en: 'Keep the tile while urgent', es: 'Quedarse la tesela mientras sea urgente', de: 'Kachel behalten, wenn dringend', 'zh-Hant': '緊急時保留方格', 'zh-Hans': '紧急时独占格子' } },
};
const HIDE_WHEN_EMPTY = {
  type: 'boolean',
  description: 'Whether the widget passes its turn when it has nothing to show. Missing (the default): in a tile with other widgets it is skipped while it is empty, has no data yet or its source is failing; alone, or when none of its tile has anything, it is shown. false: never skipped. true: also hidden while empty when it is alone in its tile (the tile then shows nothing).',
  'x-ui': { label: { en: 'Pass its turn when empty', es: 'Ceder el turno si está vacío', de: 'Runde abgeben, wenn leer', 'zh-Hant': '沒有內容時讓出輪播', 'zh-Hans': '没有内容时让出轮播' } },
};
const TIME_PATTERN = '^([01][0-9]|2[0-3]):[0-5][0-9]$';
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const SUN_FALLBACK_TEXT = { sunrise: hhmm(SUN_FALLBACK.sunrise), sunset: hhmm(SUN_FALLBACK.sunset) };

function options(f: Field | undefined, what: string): S {
  if (!f) return { type: 'object', description: `This ${what} has no options.`, default: {} };
  return { ...toJsonSchema(f), description: `Options of this ${what}. Leave out any option to use its default.` };
}

/** `x-size` and a sentence about it, from the widget's sizes in panel pixels. */
function sizeHint(size: { min?: { w: number; h: number }; preferred?: { w: number; h: number }; max?: { w: number; h: number } } | undefined): string {
  if (!size) return '';
  const px = (s: { w: number; h: number }) => `${s.w}×${s.h} px`;
  return [size.min && `Needs a tile of at least ${px(size.min)}`, size.preferred && `looks best around ${px(size.preferred)}`, size.max && `at most ${px(size.max)}`].filter(Boolean).join(', ');
}

/** The devices of a plugin it declares in `permissions.screens` (the others are left out). */
export function declaredDevices(p: PluginDefinition): NonNullable<PluginDefinition['devices']> {
  const declared = new Set(p.permissions?.screens ?? []);
  return (p.devices ?? []).filter((d) => d && typeof d.id === 'string' && declared.has(d.id));
}

/** One sentence about what a device shows, from its default capabilities. */
function deviceCapsHint(d: NonNullable<PluginDefinition['devices']>[number]): string {
  try {
    const c = typeof d.capabilities === 'function' ? d.capabilities((d.options?.default ?? {}) as never) : d.capabilities;
    const color = !c.color || c.color.kind === 'rgb' ? 'full colour' : c.color.kind === 'mono' ? 'black and white' : c.color.kind === 'gray' ? `${c.color.levels} grays` : `${c.color.colors.length} colours`;
    return `${color}, ${c.mode === 'pull' ? 'asks for its picture when it wakes' : 'frames pushed to it'}`;
  } catch {
    return '';
  }
}

/** Builds the schema of the whole config from the plugins' definitions (`registry.list().map(p => p.def)`). */
export function configSchema(plugins: readonly PluginDefinition[]): S {
  // The sources that accept profiles (see config/profiles.ts): their widgets get a `profile`.
  const withProfiles = new Set(plugins.flatMap((p) => (p.sources ?? []).filter((s) => acceptsProfiles(s)).map((s) => `${p.id}/${s.id}`)));
  const sourceUsers = new Map<string, string[]>();
  for (const p of plugins) for (const w of p.widgets ?? []) for (const s of w.sources ?? []) sourceUsers.set(s, [...(sourceUsers.get(s) ?? []), `${p.id}/${w.id}`]);
  for (const p of plugins) for (const i of p.interludes ?? []) for (const s of i.sources ?? []) sourceUsers.set(s, [...(sourceUsers.get(s) ?? []), `${p.id}/${i.id}`]);

  const jobTypes = plugins.flatMap((p) => (p.jobs ?? []).map((j) => `${p.id}/${j.id}`));
  const widgets: S[] = plugins.flatMap((p) =>
    (p.widgets ?? []).map((w) => {
      const type = `${p.id}/${w.id}`;
      return {
        title: `${en(w.name)} (${type})`,
        description: sentences(en(w.description), sizeHint(w.size), w.sources?.length && `Reads the shared source${w.sources.length > 1 ? 's' : ''} ${w.sources.join(', ')} (options under "sources")`),
        type: 'object',
        required: ['type'],
        additionalProperties: false,
        properties: {
          type: { const: type, description: `Widget "${en(w.name)}" of the plugin "${en(p.name)}".` },
          id: { $ref: '#/$defs/id' },
          title: { type: 'string', description: 'Card title. Missing or empty: no title bar.' },
          options: options(w.options, 'widget'),
          intervalMs: { type: 'integer', minimum: 5000, description: `How often this widget fetches its own data, in ms${w.fetch ? ` (default ${w.intervalMs ?? 600_000})` : '. This widget fetches nothing: leave it out'}.` },
          when: { $ref: '#/$defs/when' },
          disabled: { type: 'boolean', default: false, description: 'Kept in the tile but never shown.' },
          zoom: { $ref: '#/$defs/zoom' },
          ...(w.urgent ? { takeOver: { ...TAKE_OVER, default: w.takeOver ?? true } } : {}),
          hideWhenEmpty: { ...HIDE_WHEN_EMPTY, ...(w.hideWhenEmpty !== undefined ? { default: w.hideWhenEmpty } : {}) },
          ...(w.sources?.some((x) => withProfiles.has(x)) ? { profile: { $ref: '#/$defs/profile', description: `The profile of ${w.sources.filter((x) => withProfiles.has(x)).join(', ')} it reads, by id (see "sourceProfiles"). Missing, or one that isn't there: the default one, "sources".` } } : {}),
        },
        'x-plugin': p.id,
        'x-category': w.category ?? 'info',
        'x-chrome': w.chrome ?? 'card',
        ...(w.size ? { 'x-size': w.size } : {}),
        ...(w.sources?.length ? { 'x-sources': w.sources } : {}),
      };
    }),
  );

  // Screens plugins bring (the SDK's device.ts), only those they declare in permissions.screens.
  const devices: S[] = plugins.flatMap((p) =>
    declaredDevices(p).map((d) => {
      const driver = `${p.id}/${d.id}`;
      const opts = d.options ? (toJsonSchema(d.options) as { properties?: Record<string, unknown> }) : null;
      const caps = deviceCapsHint(d);
      return {
        title: `${en(d.name)} (${driver})`,
        description: sentences(en(d.description), `A screen the plugin "${en(p.name)}" brings`, caps),
        type: 'object',
        additionalProperties: false,
        required: ['driver'],
        properties: { driver: { const: driver }, ...(opts?.properties ?? {}) },
        'x-plugin': p.id,
      };
    }),
  );

  const interludes: S[] = plugins.flatMap((p) =>
    (p.interludes ?? []).map((i) => {
      const type = `${p.id}/${i.id}`;
      return {
        title: `${en(i.name)} (${type})`,
        description: sentences(en(i.description), `Full-screen animation at ${i.fps} fps`),
        type: 'object',
        required: ['type'],
        additionalProperties: false,
        properties: {
          type: { const: type, description: `Interlude "${en(i.name)}" of the plugin "${en(p.name)}".` },
          id: { $ref: '#/$defs/id' },
          enabled: { type: 'boolean', default: true },
          everyMs: { type: 'integer', minimum: 60_000, default: 15 * 60_000, description: 'Plays every this many ms, against the wall clock: 900000 plays at :00, :15, :30 and :45.' },
          maxSeconds: { type: 'integer', minimum: 1, maximum: 600, default: 30, description: 'Longest it may play, in seconds.' },
          options: options(i.options, 'interlude'),
        },
        'x-plugin': p.id,
        ...(i.sources?.length ? { 'x-sources': i.sources } : {}),
      };
    }),
  );

  const sources: S = Object.fromEntries(
    plugins.flatMap((p) =>
      (p.sources ?? []).map((s) => {
        const type = `${p.id}/${s.id}`;
        const users = sourceUsers.get(type) ?? [];
        return [
          type,
          {
            ...options(sourceOptionsField(s), 'source'),
            title: `${en(s.name)} (${type})`,
            description: sentences(en(s.description), users.length && `Used by ${users.join(', ')}`, 'Runs only while some enabled widget uses it; set only the options that differ from the defaults'),
            'x-plugin': p.id,
            ...(users.length ? { 'x-used-by': users } : {}),
          },
        ];
      }),
    ),
  );

  const profiles: S = Object.fromEntries(
    plugins.flatMap((p) =>
      (p.sources ?? [])
        .filter((s) => acceptsProfiles(s))
        .map((s) => {
          const type = `${p.id}/${s.id}`;
          return [
            type,
            {
              type: 'object',
              description: `Profiles of ${en(s.name)} (${type}) besides the default one, by id.`,
              propertyNames: { $ref: '#/$defs/profile' },
              additionalProperties: {
                type: 'object',
                additionalProperties: false,
                required: ['name'],
                properties: {
                  name: { type: 'string', description: 'What it is called in the editor: "Technology", "Work account".' },
                  options: { ...options(sourceOptionsField(s), 'source'), description: `Its options, as "sources" has them for the default one.` },
                },
              },
            },
          ];
        }),
    ),
  );

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: CONFIG_SCHEMA_ID,
    title: 'Kiosko configuration (config.json)',
    description: sentences(
      'Configuration of Kiosko, a widget mosaic for small always-on USB LCD panels',
      'A screen is one panel; it shows pages in turn; a page is a fixed grid of cells covered by tiles; a tile shows a stack of widgets that take turns',
      'Every field is optional unless marked required: Kiosko fills in the defaults',
      'Secrets (x-secret) can be left empty: Kiosko keeps the value it already has or asks for it in the editor',
      'Values marked x-risk run programs (exec), contact hosts (network) or read local paths (path), and are listed for review when the file is imported',
    ),
    type: 'object',
    additionalProperties: false,
    properties: {
      $schema: { type: 'string', default: CONFIG_SCHEMA_ID, description: `The address of this schema, ${CONFIG_SCHEMA_ID}, so editors validate the file.` },
      version: { const: CONFIG_VERSION, default: CONFIG_VERSION, description: 'Version of the config format.' },
      locale: { type: 'string', default: DEFAULT_CONFIG.locale, examples: ['auto', 'en', 'en-GB', 'es'], description: 'Language of the panels and the editor, as a BCP-47 tag; "auto" follows the operating system.' },
      timeFormat: {
        enum: [...TIME_FORMATS],
        default: DEFAULT_CONFIG.timeFormat,
        description: 'How widgets write clock times: "24h" (14:05), "12h" (2:05 PM), or "auto", the habit of the language (24 h in Spanish and British English, 12 h in US English).',
        'x-ui': { label: { en: 'Time format', es: 'Formato de hora', de: 'Zeitformat', 'zh-Hant': '時間格式', 'zh-Hans': '时间格式' }, labels: { auto: { en: 'As the language', es: 'Según el idioma', de: 'Wie die Sprache', 'zh-Hant': '依照語言', 'zh-Hans': '跟随语言' }, '24h': { en: '24 hours', es: '24 horas', de: '24 Stunden', 'zh-Hant': '24 小時制', 'zh-Hans': '24 小时制' }, '12h': { en: '12 hours', es: '12 horas', de: '12 Stunden', 'zh-Hant': '12 小時制', 'zh-Hans': '12 小时制' } } },
      },
      risesIn: {
        enum: [...RISES_IN],
        default: DEFAULT_CONFIG.risesIn,
        description: 'The colour of a rise in widgets that show variations (a price, a score against yesterday); a fall gets the other. "auto" follows the language: red in Chinese, Japanese and Korean, green elsewhere. Errors and warnings keep their colours whatever it says.',
        'x-ui': { label: { en: 'Rises in', es: 'Las subidas, en', de: 'Anstiege in', 'zh-Hant': '上漲顯示為', 'zh-Hans': '上涨显示为' }, labels: { auto: { en: 'As the language', es: 'Según el idioma', de: 'Wie die Sprache', 'zh-Hant': '依照語言', 'zh-Hans': '跟随语言' }, green: { en: 'Green', es: 'Verde', de: 'Grün', 'zh-Hant': '綠色', 'zh-Hans': '绿色' }, red: { en: 'Red', es: 'Rojo', de: 'Rot', 'zh-Hant': '紅色', 'zh-Hans': '红色' } } },
      },
      theme: { enum: THEMES.map((t) => t.id), default: DEFAULT_CONFIG.theme, description: `Colour theme: ${THEMES.map((t) => `${t.id} (${t.name})`).join(', ')}. With "themeSchedule", the one used when no point of it is valid.` },
      themeSchedule: { $ref: '#/$defs/themeSchedule', description: 'The colour theme by time of day: each point switches to its theme at its time, and the latest point at or before now holds (across midnight: before the first point of the day, the last one of the day before). A screen\'s own "theme" or "themeSchedule" goes before it. Missing or empty: "theme" all day.' },
      location: { $ref: '#/$defs/location' },
      workday: {
        type: 'object',
        additionalProperties: false,
        description: 'Work schedule, for widgets and pages with "when": "work" or "off".',
        default: DEFAULT_CONFIG.workday,
        properties: {
          days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, uniqueItems: true, default: DEFAULT_CONFIG.workday.days, description: 'Working days, 0 = Sunday … 6 = Saturday.' },
          start: { $ref: '#/$defs/time', default: DEFAULT_CONFIG.workday.start },
          end: { $ref: '#/$defs/time', default: DEFAULT_CONFIG.workday.end },
          hours: { type: 'number', minimum: 0, maximum: 24, default: DEFAULT_CONFIG.workday.hours, description: 'Hours due on a working day (what a timesheet expects), not the span from start to end.', 'x-ui': { unit: 'h', step: 0.25 } },
          holidays: { type: 'array', items: { type: 'string', format: 'date', 'x-pattern-hint': 'a day as YYYY-MM-DD' }, uniqueItems: true, default: [], description: 'Days off, as YYYY-MM-DD: no work hours and nothing due.' },
          byDay: {
            type: 'object',
            default: {},
            description: 'Days with other hours, by weekday ("5" = Friday): { "5": { "end": "15:00", "hours": 6 } }. Fields left out are those of the week.',
            propertyNames: { pattern: '^[0-6]$', 'x-pattern-hint': 'a weekday, "0" (Sunday) to "6" (Saturday)' },
            additionalProperties: {
              type: 'object',
              additionalProperties: false,
              properties: { start: { $ref: '#/$defs/time' }, end: { $ref: '#/$defs/time' }, hours: { type: 'number', minimum: 0, maximum: 24 } },
            },
          },
        },
      },
      sources: {
        type: 'object',
        description: 'Options of the shared data sources, by "plugin/source". A source is read once for every widget that uses it. Only needed to change a default (a folder, a host, a list of feeds…).',
        default: {},
        properties: sources,
        propertyNames: { pattern: TYPE_PATTERN, 'x-pattern-hint': 'a source type such as "weather/current"' },
        additionalProperties: { type: 'object' },
      },
      sourceProfiles: {
        type: 'object',
        description: 'More named configurations ("profiles") of the sources that accept them, by "plugin/source" and then by profile id: { "news/deck": { "tech": { "name": "Technology", "options": { "feeds": [ … ] } } } }. Each is read on its own; a widget picks one with its "profile". The default profile is still "sources".',
        properties: profiles,
        propertyNames: { pattern: TYPE_PATTERN, 'x-pattern-hint': 'a source type such as "news/deck"' },
        additionalProperties: { type: 'object' },
      },
      plugins: {
        type: 'object',
        additionalProperties: false,
        default: DEFAULT_CONFIG.plugins,
        properties: {
          disabled: { type: 'array', items: { type: 'string' }, uniqueItems: true, default: [], description: `Ids of installed plugins that are switched off: ${plugins.map((p) => p.id).join(', ')}.` },
          jobs: {
            type: 'object',
            description: `Background jobs of the plugins (plugin/job) turned on; every other one is off. They run even when no widget shows them.${jobTypes.length ? ` Here: ${jobTypes.join(', ')}.` : ''}`,
            propertyNames: { pattern: TYPE_PATTERN },
            additionalProperties: { type: 'boolean' },
          },
          isolate: { type: 'object', additionalProperties: { type: 'boolean' }, description: 'Whether each third-party plugin runs in a process of its own, fenced by what it declares, by id. Missing: on where Node can do it; Kiosko\'s own plugins always run in its process.' },
        },
      },
      screens: { type: 'array', items: { $ref: '#/$defs/screen' }, default: [], description: 'One per physical panel (or a virtual one, shown only in the editor).' },
      server: {
        type: 'object',
        additionalProperties: false,
        description: 'Where the editor listens. Takes effect after a restart.',
        default: DEFAULT_CONFIG.server,
        properties: {
          host: { type: 'string', default: DEFAULT_CONFIG.server.host, description: 'Keep 127.0.0.1 unless you know why: the editor can install plugins.' },
          port: { type: 'integer', minimum: 1, maximum: 65535, default: DEFAULT_CONFIG.server.port },
        },
      },
      networkScreens: {
        type: 'object',
        additionalProperties: false,
        description: 'A second, separate server for browsers showing a Kiosko screen (docs/browser-screens.md). It serves only the viewer page, its pairing and the frames of paired browsers: never the editor, its API, the config or the plugins. Off unless enabled.',
        properties: {
          enabled: { type: 'boolean', default: false, description: 'Listen for browsers on the network.', 'x-risk': 'network' },
          host: { type: 'string', default: '0.0.0.0', description: '0.0.0.0: every network interface (the LAN). 127.0.0.1: only this computer (a tablet on a USB cable with adb reverse). Or one address of this computer.', 'x-risk': 'network' },
          port: { type: 'integer', minimum: 1, maximum: 65535, default: 7429 },
          tls: {
            type: 'object',
            additionalProperties: false,
            description: 'HTTPS: the page and its WebSocket over TLS, for networks where nothing may travel unencrypted (docs/browser-screens.md, "HTTPS"). The frames are sealed end to end either way. Absent: plain http.',
            properties: {
              mode: { enum: ['off', 'self-signed', 'files'], default: 'off', description: '"off": plain http. "self-signed": Kiosko\'s own certificate, signed by a small certificate authority of its own (kept in Kiosko\'s folder, tls/), which devices can install to trust it. "files": a certificate and key you give (cert, key). If the certificate can\'t be loaded the server doesn\'t listen: never plain http instead.' },
              cert: { type: 'string', description: 'files: the certificate, PEM with its chain after it, or a PKCS#12 bundle (.pfx, .p12) with its key. Read again within a minute when the file changes.', 'x-risk': 'path' },
              key: { type: 'string', description: 'files: its private key, PEM. Not needed with a PKCS#12 bundle or a PEM that has both.', 'x-risk': 'path' },
              passphrase: { type: 'string', description: 'files: the passphrase of the key or of the bundle, if it has one.', 'x-secret': true },
              names: { type: 'array', items: { type: 'string' }, maxItems: 32, description: 'self-signed: other names (or addresses) browsers reach this computer by (its name in your DNS), besides its host name and its addresses.' },
              redirect: { type: 'boolean', default: false, description: 'Plain http:// on the same port answers with a redirect to https:// and nothing else. Off: plain http gets nothing at all.' },
            },
          },
          pushes: { type: 'boolean', default: false, description: 'Also take pushes (POST /api/push/<name>, with each name\'s token) and serve the calling page (/call/) from other computers on the network: a reception desk, a queue system. Nothing else of the editor\'s API. Prefer it with HTTPS (tls): a token sent over plain http can be read on the network.', 'x-risk': 'network' },
        },
      },
      threads: {
        enum: ['auto', 'always', 'never'],
        default: 'auto',
        description: 'Paint each screen in a thread of its own, so a slow widget on one does not slow the others: "auto" (with two or more screens on and a core to spare for each), "always", or "never" (every screen on the main thread: less memory, for a small machine). A screen\'s "thread" overrides it.',
      },
      setup: {
        enum: ['pending', 'done', 'skipped'],
        description: 'The editor\'s first-run setup: "pending" as the first run writes it (the panels say how to open the editor), then "done" or "skipped", so it is not offered on its own again (Settings can always run it). Missing: offered while the config is still the first run\'s.',
      },
      bootAnimation: { type: 'boolean', default: true, description: 'A short animation of the Kiosko mark on every panel when Kiosko starts, before the pages.' },
      homeassistant: {
        type: 'object',
        additionalProperties: false,
        description: 'Kiosko as a device in Home Assistant, over MQTT discovery: each screen with its page to choose, a switch to turn it off and a button per interlude.',
        required: ['broker'],
        properties: {
          enabled: { type: 'boolean', default: false },
          broker: { type: 'string', description: 'The MQTT broker Home Assistant uses: mqtt://host:1883, or mqtts:// for TLS.', 'x-risk': 'network' },
          username: { type: 'string' },
          password: { type: 'string', 'x-secret': true },
          discoveryPrefix: { type: 'string', default: 'homeassistant', description: "Home Assistant's MQTT discovery prefix." },
          nodeId: { type: 'string', pattern: '^[a-z0-9_-]+$', description: "This Kiosko's id in the topics, so several machines don't collide. Default: kiosko." },
        },
      },
      push: {
        type: 'object',
        additionalProperties: false,
        description: 'Names scripts may push to with POST /api/push/<name> (a value, a text, a level), for the Push and JSON widgets. Each has its own token. See docs/rest-webhook.md.',
        properties: {
          hooks: {
            type: 'array',
            default: [],
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'token'],
              properties: {
                name: { type: 'string', pattern: PUSH_NAME_PATTERN, 'x-pattern-hint': 'lowercase letters, digits, "-" and "_", up to 40', description: 'Goes in the URL: /api/push/<name>.' },
                token: { type: 'string', 'x-secret': true, description: 'Sent as "Authorization: Bearer <token>" (or ?token=). At least 16 characters; the editor makes a random one.' },
                alerts: { type: 'boolean', default: false, description: 'This token may also post, take away, acknowledge and snooze alerts (/api/alerts, as "Authorization: Bearer <token>"): for Home Assistant or a script. Nothing else of the API.' },
              },
            },
          },
        },
      },
    },
    $defs: {
      id: { type: 'string', pattern: ID_PATTERN, 'x-pattern-hint': 'an id of letters, digits, ".", "_" or "-" (no spaces, at most 80)', description: 'Stable id, unique among its siblings (widget ids: unique in the whole config). Generated when missing.' },
      profile: { type: 'string', pattern: PROFILE_ID_PATTERN, 'x-pattern-hint': 'a profile id: lowercase letters, digits, "-" or "_" (at most 40)' },
      time: { type: 'string', pattern: TIME_PATTERN, 'x-pattern-hint': 'a time as HH:MM (24 h)' },
      themeSchedule: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['at', 'theme'],
          properties: {
            at: {
              type: 'string',
              pattern: THEME_AT_PATTERN,
              'x-pattern-hint': 'a time as HH:MM (24 h), or "sunrise" or "sunset" with an optional offset in minutes up to 720, e.g. "sunset+30", "sunrise-15"',
              examples: ['07:30', 'sunrise', 'sunset+30', 'sunrise-15'],
              description: `When the theme switches: local time HH:MM, or "sunrise"/"sunset" with an optional offset in minutes, for the config's "location" (none: sunrise ${SUN_FALLBACK_TEXT.sunrise}, sunset ${SUN_FALLBACK_TEXT.sunset}).`,
            },
            theme: { enum: THEMES.map((t) => t.id), description: 'The theme from then on.' },
          },
        },
        examples: [[{ at: 'sunrise', theme: 'paper' }, { at: 'sunset+30', theme: 'midnight' }]],
      },
      when: { enum: ['always', 'work', 'off'], default: 'always', description: 'When it shows: always, only in work hours, or only outside them (see "workday").' },
      zoom: {
        type: 'number',
        minimum: ZOOM.min,
        maximum: ZOOM.max,
        default: 1,
        description: `Text density: the widget is painted this many times bigger, in the same tile: 1.25 gives bigger letters and fewer rows, 0.8 a denser widget. From ${ZOOM.min} to ${ZOOM.max} (the editor moves in steps of ${ZOOM.step}). The tile must be at least the widget's minimum size times the zoom.`,
        'x-ui': { label: { en: 'Zoom', es: 'Zoom', de: 'Zoom', 'zh-Hant': '縮放', 'zh-Hans': '缩放' }, unit: '×', step: ZOOM.step, slider: true },
      },
      location: {
        type: 'object',
        additionalProperties: false,
        required: ['latitude', 'longitude'],
        description: 'Your place, for weather, sunrise and sunset, air quality, earthquakes… Widgets that need it show a hint until it is set.',
        properties: {
          latitude: { type: 'number', minimum: -90, maximum: 90 },
          longitude: { type: 'number', minimum: -180, maximum: 180 },
          name: { type: 'string', description: 'Shown by some widgets, e.g. "Madrid".' },
        },
      },
      device: {
        description: 'How frames get to the glass. Start with "virtual"; the editor finds the panel for the others.',
        default: { driver: 'virtual' },
        oneOf: [
          { title: 'Virtual', description: 'No hardware: shown only in the editor.', type: 'object', additionalProperties: false, required: ['driver'], properties: { driver: { const: 'virtual' } } },
          {
            title: 'trcc serve',
            description: 'The REST API of `trcc serve` (thermalright-trcc-linux), for Thermalright panels on Linux.',
            type: 'object',
            additionalProperties: false,
            required: ['driver', 'url'],
            properties: {
              driver: { const: 'trcc' },
              url: { type: 'string', default: 'http://127.0.0.1:8099', description: 'Address of trcc serve.', 'x-risk': 'network' },
              tokenFile: { type: 'string', description: 'File with the API token of trcc serve, if it uses one.', 'x-risk': 'path' },
              deviceKey: { type: 'string', description: 'Which panel, when trcc sees several. Empty: the first one.' },
              serial: { type: 'string', description: 'USB serial number of the panel, to tell identical panels apart.' },
              keepalive: { type: 'boolean', default: true, description: 'Re-send the last frame now and then so the panel keeps it.' },
            },
          },
          {
            title: 'USB (LY panels)',
            description: 'Talks to the panel over USB from Kiosko itself (Thermalright Trofeo Vision and other LY panels): no trcc, no Python. On Windows the device needs the WinUSB driver; on Linux a udev rule.',
            type: 'object',
            additionalProperties: false,
            required: ['driver'],
            properties: {
              driver: { const: 'usb' },
              serial: { type: 'string', description: 'USB serial number of the panel. With several identical panels it is the only way to tell them apart, and a serial that is not found is an error, never "another panel". Empty: the first one found.' },
              keepalive: { type: 'number', minimum: 0.1, maximum: 2, default: 1, description: 'Seconds between re-sends of an unchanged frame; the firmware drops the picture after 2-3 s without one.' },
            },
          },
          {
            title: 'Kiosko remote screen',
            description: 'A screen on the network running Kiosko\'s screen firmware (firmware/esp32-screen: the Waveshare ESP32-C6-LCD-1.47 and others). Kiosko finds it by mDNS, pairs with it once with the code it shows, and sends it frames over an authenticated, encrypted session; the screen turns the picture to the screen\'s rotation itself. See docs/remote-screen.md.',
            type: 'object',
            additionalProperties: false,
            required: ['driver', 'uid'],
            properties: {
              driver: { const: 'remote' },
              uid: { type: 'string', pattern: '^[0-9a-f]{12}$', description: 'The screen\'s unique id (12 hex digits, from its MAC), as it announces itself. It never changes, even when the screen is renamed.' },
              id: { type: 'string', description: 'The name the screen had when it was added (it may be renamed on the screen\'s setup page); shown until the screen says its own.' },
              key: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'The pairing key (64 hex digits), set by pairing in the editor. Empty: not paired yet.', 'x-secret': true },
              pq: { type: 'boolean', description: 'Set by pairing: the key came from a protocol 2 (post-quantum, ML-KEM) pairing. From then on Kiosko refuses to talk protocol 1 to this screen. Missing: a key from an older pairing (pair again to make it quantum-safe).' },
              host: { type: 'string', description: 'Address to use instead of finding it by mDNS (another subnet, a network without multicast).', 'x-risk': 'network' },
              port: { type: 'integer', minimum: 1, maximum: 65535, default: 7428 },
              brightness: { type: 'integer', minimum: 0, maximum: 100, description: 'Backlight brightness, 0-100 (perceived; 0 = off), pushed to the screen on every connection. Screen firmware 0.1.2 or later; older ones ignore it. Empty: the screen keeps its own (70 % unless set on its setup page).' },
              night: {
                type: 'object',
                additionalProperties: false,
                required: ['start', 'end', 'brightness'],
                description: 'Night mode: from start to end (local time; start after end goes across midnight) the backlight goes to this brightness (0 = off), and back at the end. Alerts that take the panel over still show at full brightness. Screen firmware 0.1.4 or later; older ones ignore it. Whatever this says, the backlight goes off while Kiosko shows the screen black (switched off, asleep).',
                properties: { start: { $ref: '#/$defs/time' }, end: { $ref: '#/$defs/time' }, brightness: { type: 'integer', minimum: 0, maximum: 100 } },
              },
            },
          },
          {
            title: 'Browser screen',
            description: 'A browser (an old tablet, a phone) showing the screen full-screen over the local network. It opens the page of the network-screens server (networkScreens), is paired once with the code it shows, and gets the frames over an authenticated, encrypted WebSocket. See docs/browser-screens.md.',
            type: 'object',
            additionalProperties: false,
            required: ['driver', 'uid'],
            properties: {
              driver: { const: 'browser' },
              uid: { type: 'string', pattern: '^[0-9a-f]{12}$', description: 'The browser\'s id (12 hex digits), which it made and keeps; it shows the last four under its code.' },
              id: { type: 'string', description: 'What the browser said it was when it was paired (Android, iPad…).' },
              key: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'The pairing key (64 hex digits), set by pairing in the editor. Empty: not paired (revoked).', 'x-secret': true },
              follow: { type: 'boolean', default: true, description: 'Give the screen the browser\'s size and orientation, and follow it when it turns.' },
            },
          },
          {
            title: 'Frame file',
            description: 'Writes frame.jpg atomically into a folder; an external sender takes it to the panel.',
            type: 'object',
            additionalProperties: false,
            required: ['driver', 'dir'],
            properties: {
              driver: { const: 'file' },
              dir: { type: 'string', description: 'Folder where frame.jpg is written (created if missing).', 'x-risk': 'path' },
              format: { enum: ['jpeg', 'png'], default: 'jpeg' },
              quality: { type: 'integer', minimum: 1, maximum: 100, default: 90 },
              presence: {
                type: 'object',
                additionalProperties: false,
                description: 'How to tell that the sender\'s panel is plugged in. While it is not, the screen is paused: nothing is composed, painted nor encoded for it (no CPU), and it resumes with a fresh frame as soon as the panel is back. Several: paused if any says the panel is missing. Without this, the screen is always painted.',
                properties: {
                  usb: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['vendorId', 'productId'],
                    description: 'A USB device with these ids (and serial) is plugged in. Looked up read only (sysfs on Linux): never opened nor claimed, so the sender keeps it. Without a serial, with several identical panels, the screen is paused only when none is plugged in.',
                    properties: {
                      vendorId: { type: 'string', pattern: '^(0x)?[0-9a-fA-F]{4}$', description: 'USB vendor id, 4 hex digits ("0416" for Thermalright LY panels).' },
                      productId: { type: 'string', pattern: '^(0x)?[0-9a-fA-F]{4}$', description: 'USB product id, 4 hex digits ("5408").' },
                      serial: { type: 'string', description: 'USB serial number of this screen\'s panel: with several identical panels it is the only way to know which one is missing. `kiosko doctor` lists them.' },
                    },
                  },
                  heartbeat: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['path'],
                    description: 'A file the sender touches while it drives the panel (contrib/usb-sender writes `.heartbeat` in the folder it shows). Missing or older than maxAgeMs: the panel is missing.',
                    properties: {
                      path: { type: 'string', description: 'The file; a relative path is inside `dir`.', 'x-risk': 'path' },
                      maxAgeMs: { type: 'integer', minimum: 500, default: 5000 },
                    },
                  },
                  command: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['argv'],
                    description: 'A program that exits 0 while the panel is there. Run now and then (everyMs), killed after 10 s.',
                    properties: {
                      argv: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'The program and its arguments (no shell).', 'x-risk': 'exec' },
                      everyMs: { type: 'integer', minimum: 5000, default: 30000 },
                    },
                  },
                },
              },
            },
          },
          ...devices,
        ],
      },
      grid: {
        type: 'object',
        additionalProperties: false,
        required: ['cols', 'rows', 'gap', 'padding'],
        description: 'The fixed grid of a page: cols × rows cells over the whole panel, which never scrolls. A cell is (width − 2·padding + gap) / cols px wide and (height − 2·padding + gap) / rows px high. Usual grids: 24×6 on 1920×462, 16×6 on 1280×480, 6×6 on 480×480, 4×3 on 320×240.',
        properties: {
          cols: { type: 'integer', minimum: 1, maximum: 96 },
          rows: { type: 'integer', minimum: 1, maximum: 96 },
          gap: { type: 'integer', minimum: 0, description: 'Space between tiles, in panel px.' },
          padding: { type: 'integer', minimum: 0, description: 'Space around the grid, in panel px.' },
        },
      },
      widget: {
        description: 'A widget placed in a tile, chosen by "type"; "options" depend on the type.',
        oneOf: widgets,
      },
      interlude: interludes.length
        ? { description: 'A full-screen animation that plays every so often, chosen by "type".', oneOf: interludes }
        : { description: 'No installed plugin provides interludes.', not: {} },
      tile: {
        type: 'object',
        additionalProperties: false,
        description: 'A rectangle of grid cells: x, y are its top-left cell (0-based), w, h its size in cells. It must fit the grid (x + w ≤ cols, y + h ≤ rows) and not overlap other tiles. Its widgets take turns; one that has nothing to show is skipped, an urgent one keeps the tile.',
        properties: {
          id: { $ref: '#/$defs/id' },
          x: { type: 'integer', minimum: 0, default: 0 },
          y: { type: 'integer', minimum: 0, default: 0 },
          w: { type: 'integer', minimum: 1, default: 1 },
          h: { type: 'integer', minimum: 1, default: 1 },
          locked: { type: 'boolean', default: false, description: 'Never pushed by other tiles nor by auto-arrange.' },
          widgets: { type: 'array', items: { $ref: '#/$defs/widget' }, default: [] },
          rotateMs: { type: 'integer', minimum: 2000, default: 30_000, description: 'Turn of each widget when several have something to show, in ms.' },
          chrome: { enum: ['auto', 'card', 'bare'], default: 'auto', description: 'card: framed with an optional title; bare: edge to edge; auto: what the shown widget prefers.' },
        },
      },
      showWhenRule: {
        type: 'object',
        additionalProperties: false,
        description: 'A context rule: every condition it has must hold (app, source, time, urgent); a page comes up when any of its rules holds.',
        properties: {
          label: { type: 'string', description: 'What it means ("game open"), shown in the editor as the reason the page is on screen.' },
          priority: { type: 'integer', default: 0, description: 'Higher wins when several pages want the screen.' },
          app: { type: 'string', description: 'A program running: its process name as a glob, case-insensitive ("steam*", "obs*", "zoom*"); several separated by commas. Linux: the kernel name or argv[0]; macOS: the executable or its .app; Windows: the image name, with or without .exe.' },
          source: { type: 'string', description: 'A source, "plugin/source" (e.g. "calls/active"): it runs even with no widget showing it.' },
          profile: { $ref: '#/$defs/profile', description: 'Which profile of the source to read (an id of "sourceProfiles" for it). Missing, or a profile that no longer exists: its default one.' },
          path: { type: 'string', description: 'Where in the source\'s data: dots and brackets ("active", "items[0].price"). Empty: the data itself.' },
          op: { enum: ['truthy', 'falsy', 'eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains'], description: 'How the value compares: default eq with a "value", truthy without. No data yet (or no such path) never matches.' },
          value: { type: ['string', 'number', 'boolean'], description: 'What the value is compared with.' },
          time: {
            type: 'object',
            additionalProperties: false,
            required: ['start', 'end'],
            description: 'A local time window; start after end goes across midnight.',
            properties: {
              start: { $ref: '#/$defs/time' },
              end: { $ref: '#/$defs/time' },
              days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'The days it starts on, 0 = Sunday … 6 = Saturday. Missing: every day.' },
            },
          },
          urgent: { type: 'boolean', description: 'A widget on this page is urgent (a meeting about to start, a permission waiting).' },
        },
      },
      page: {
        type: 'object',
        additionalProperties: false,
        description: 'A layout of tiles. The enabled pages of a screen take turns (or one is pinned).',
        properties: {
          id: { $ref: '#/$defs/id' },
          name: { type: 'string', description: 'Shown in the editor.' },
          enabled: { type: 'boolean', default: true },
          durationMs: { type: 'integer', minimum: 10_000, default: 10 * 60_000, description: 'Time on screen when pages take turns, in ms.' },
          when: { $ref: '#/$defs/when' },
          showWhen: {
            type: 'array',
            items: { $ref: '#/$defs/showWhenRule' },
            description: 'Context rules: while one holds (a program running, a source\'s value, a time window, an urgent widget on this page), this page takes the screen over from the rotation; when none holds any more, the rotation comes back. The highest priority wins; equals take turns. A pinned page and alerts still go first.',
          },
          inRotation: { type: 'boolean', default: false, description: 'With "showWhen": also take a turn in the normal rotation. Pages without rules always do.' },
          grid: { $ref: '#/$defs/grid', description: 'Missing: a grid of square-ish cells of about 80 px for the screen size.' },
          gravity: { enum: ['none', 'up', 'left'], default: 'none', description: 'How the editor closes gaps after a move: none (free placement), up (masonry), left (wide strips).' },
          background: {
            type: 'object',
            additionalProperties: false,
            default: {},
            properties: {
              color: { type: 'string', description: 'CSS colour; missing: the theme background.' },
              image: { type: 'string', description: 'Image file (or URL) under the tiles.', 'x-risk': ['network', 'path'] },
            },
          },
          tiles: { type: 'array', items: { $ref: '#/$defs/tile' }, default: [] },
        },
      },
      screen: {
        type: 'object',
        additionalProperties: false,
        description: 'One physical panel (or a virtual one). width × height are the panel pixels as the panel reports them, before rotation: 1920×462 (Thermalright Trofeo Vision 9.16″), 1920×480, 1280×480, 1600×720, 480×480, 320×320, 320×240.',
        properties: {
          id: { $ref: '#/$defs/id' },
          name: { type: 'string' },
          enabled: { type: 'boolean', default: true },
          width: { type: 'integer', minimum: 16, maximum: 8192, default: 1920 },
          height: { type: 'integer', minimum: 16, maximum: 8192, default: 462 },
          rotate: { enum: [0, 90, 180, 270], default: 0, description: 'Panels are often mounted upside down: 180.' },
          device: { $ref: '#/$defs/device' },
          pages: { type: 'array', items: { $ref: '#/$defs/page' }, default: [] },
          pinnedPage: { type: 'string', description: 'Id of a page to show all the time (no turns).' },
          context: {
            type: 'object',
            additionalProperties: false,
            description: 'Anti-flicker for context pages ("showWhen"), in ms. Missing: 20 s and 10 s.',
            properties: {
              minMs: { type: 'integer', minimum: 0, maximum: 3_600_000, default: 20_000, description: 'Least time a context page stays once it came up (a higher priority one doesn\'t wait).' },
              holdMs: { type: 'integer', minimum: 0, maximum: 3_600_000, default: 10_000, description: 'How long it stays after its rule stopped holding, in case it holds again.' },
            },
          },
          interludes: { type: 'array', items: { $ref: '#/$defs/interlude' }, default: [] },
          pixelShift: {
            type: 'object',
            additionalProperties: false,
            description: 'Against burn-in: moves everything 1-2 px in a slow cycle.',
            default: { enabled: true, amplitude: 2, periodMs: 8 * 60_000 },
            properties: { enabled: { type: 'boolean', default: true }, amplitude: { type: 'integer', minimum: 0, maximum: 8, default: 2 }, periodMs: { type: 'integer', minimum: 10_000, default: 8 * 60_000 } },
          },
          sleepWhenIdle: { type: 'boolean', default: false, description: 'Black panel while every widget of the page has nothing worth showing.' },
          jpegQuality: { type: 'integer', minimum: 0, maximum: 100, default: 90, description: 'JPEG quality of the frames; 0 = PNG.' },
          maxBytes: { type: 'integer', minimum: 0, maximum: 20_000_000, default: 480_000, description: 'Largest frame to send, in bytes: a bigger one is re-encoded at a lower JPEG quality until it fits. LY panels (Trofeo Vision…) drop frames over ~500 KB. 0 = no limit.' },
          maxFps: { type: 'integer', minimum: 1, maximum: 30, default: 12, description: 'Frames per second ceiling for animations.' },
          theme: { enum: THEMES.map((t) => t.id), description: 'This screen\'s colour theme. Missing: the config\'s "theme" (or "themeSchedule"), except on a screen of few colours (e-ink, black and white), which gets the high-contrast "ink" theme with its own grays or palette. With the screen\'s "themeSchedule", the one used when no point of it is valid.' },
          themeSchedule: { $ref: '#/$defs/themeSchedule', description: 'This screen\'s colour theme by time of day, as the config\'s "themeSchedule". It goes before the screen\'s "theme", the ink theme of a screen of few colours, and the config\'s theme and schedule.' },
          dither: { enum: ['ordered', 'floyd-steinberg', 'atkinson', 'none'], description: 'How frames are brought down to a screen of few colours (e-ink): "ordered" (an even pattern that stays put from one frame to the next, best for pages), "floyd-steinberg" or "atkinson" (error diffusion, finer for photos), "none". Missing: as its device suggests, else ordered. Full-colour screens ignore it.' },
          readingDistance: { enum: ['near', 'normal', 'far'], default: 'normal', description: 'How far the readers sit (40, 60, 90 cm): with the pixel size it sets the smallest Chinese, Japanese or Korean text painted.' },
          textScale: { type: 'number', minimum: 0.75, maximum: 2, default: 1, description: "Every widget's text size times this." },
          diagonalIn: { type: 'number', minimum: 0.5, maximum: 60, description: "The panel's diagonal in inches, when it isn't a known model." },
          thread: { enum: ['always', 'never'], description: 'Paint this screen in a thread of its own (always) or on the main thread (never), whatever the config\'s "threads" says. Missing: as it says.' },
          touch: {
            type: 'object',
            additionalProperties: false,
            description: 'What a tap does on this screen, when it has touch (a browser showing it, a touch panel): dismiss an alert, wake it, the next widget of the tapped tile, the next page. Screens without touch ignore it. Missing: the defaults.',
            properties: {
              mode: { enum: ['off', 'navigate', 'all'], default: 'navigate', description: 'off: taps are ignored. navigate: a tap only changes what is seen (alerts, pages, the widgets of a stack). all: also widgets whose tap acts outside the panel.' },
              holdMs: { type: 'integer', minimum: 1_000, maximum: 3_600_000, default: 60_000, description: 'How long a page or widget chosen by a tap stays, and the pages wait after a tap, in ms; then they take turns again (a pinned page comes back).' },
              wakeMs: { type: 'integer', minimum: 1_000, maximum: 3_600_000, default: 30_000, description: 'How long a tap wakes a screen asleep ("sleepWhenIdle") or dimmed for the night, in ms.' },
              settleMs: { type: 'integer', minimum: 0, maximum: 3_000, default: 700, description: 'A tap this soon after what it lands on changed by itself (a stack turned, the page changed, an alert came) does not act on it: it brings back what was there, or does nothing. 0: off.' },
              alerts: { enum: ['dismiss', 'none'], default: 'dismiss', description: 'dismiss: a tap dismisses an alert that can be, everywhere (a critical one takes a second tap within 3 s). none: alerts ignore taps.' },
              feedback: { type: 'boolean', default: true, description: 'The screen marks where it was touched at once (a ring that fades), before the new frame comes.' },
            },
          },
          sound: {
            type: 'object',
            additionalProperties: false,
            description: 'Sound on this screen, when it can play it (a browser showing it: a TV, a tablet): the chimes and sentences read aloud that alerts with "sound" and widgets (a waiting room\'s calls) ask for. Never in its quiet hours (alerts.quiet), except a critical alert. USB panels and Wi-Fi screens have no speaker. Missing: off.',
            properties: {
              on: { type: 'boolean', default: false },
              volume: { type: 'integer', minimum: 0, maximum: 100, default: 70 },
            },
          },
          alerts: {
            type: 'object',
            additionalProperties: false,
            description: 'How alerts (smoke, a leak, the doorbell, CI broken…) take this panel over: full-screen, with a flashing frame. Missing: every level, at any hour.',
            properties: {
              minLevel: { enum: ['info', 'warn', 'critical', 'off'], default: 'info', description: 'The least level shown full-screen here; off: none (they stay in the editor\'s band).' },
              quiet: {
                type: 'object',
                additionalProperties: false,
                required: ['start', 'end'],
                description: 'Hours when only critical alerts take the panel over, local time; start after end goes across midnight.',
                properties: { start: { $ref: '#/$defs/time' }, end: { $ref: '#/$defs/time' } },
              },
              closeAfterMs: {
                type: 'integer',
                minimum: 0,
                maximum: 86_400_000,
                default: 900_000,
                description: 'An info or warn alert leaves this panel by itself once it has been there this long (ms), counted from when Kiosko first saw it; it stays in its tile and in the editor\'s band. 0: never. From 1 min to a day.',
              },
              criticalCloseAfterMs: {
                type: 'integer',
                minimum: 0,
                maximum: 86_400_000,
                default: 0,
                description: 'The same for critical alerts (ms). 0: they stay until seen.',
              },
            },
          },
        },
      },
    },
    'x-generated-from': plugins.map((p) => ({ id: p.id, version: p.version })),
  };
}
