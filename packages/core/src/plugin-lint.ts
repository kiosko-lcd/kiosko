/**
 * The conventions of docs/plugins.md ("Option conventions" and the
 * contract), checked on a plugin's definition, so every plugin names the
 * same idea the same way and a store can trust what it lists:
 *
 *   kiosko plugins check ./my-plugin
 *
 * `error`: breaks something Kiosko or the editor relies on. `warn`: against
 * a convention, or something a person installing it would want to know.
 */
import { DEVICES_CAPABILITY, DEVICE_FORMATS, capabilitiesIn, capabilitiesOf, defaultsOf, hasCapability, isCapabilityName, risksOf, type Field, type InterludeDefinition, type JobDefinition, type Localized, type ObjectField, type PluginDefinition, type SourceDefinition, type WidgetDefinition } from '@kiosko/sdk';
import { mayReadSource } from './data.ts';
import { MIN_JOB_EVERY_MS, jobProblem } from './jobs.ts';
import { isRegion, parseLicense } from './licenses.ts';
import { languagesOf } from './plugin-meta.ts';

export interface LintIssue {
  level: 'error' | 'warn';
  /** `weather/forecast options.tempCrit`, `plugin`. */
  where: string;
  message: string;
}

const ID = /^[a-z0-9][a-z0-9-]*$/;
const PART_ID = /^[a-z0-9][a-zA-Z0-9-]*$/;

/** Keys of the options of an object field, recursively, with their fields. */
function* fieldsOf(f: Field | undefined, prefix = ''): Generator<[string, Field]> {
  if (!f || f.kind !== 'object') return;
  for (const [k, sub] of Object.entries((f as ObjectField).props as Record<string, Field>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    yield [path, sub];
    if (sub.kind === 'object') yield* fieldsOf(sub, path);
    if (sub.kind === 'list' && sub.item.kind === 'object') yield* fieldsOf(sub.item, `${path}[]`);
  }
}

const last = (path: string) => path.split(/[.[\]]+/).filter(Boolean).pop() ?? path;

/** The objects among the options (the options themselves, nested objects, list items), with their paths. */
function* objectsOf(f: Field | undefined, prefix = ''): Generator<[string, ObjectField]> {
  if (!f || f.kind !== 'object') return;
  yield [prefix, f as ObjectField];
  for (const [k, sub] of Object.entries((f as ObjectField).props as Record<string, Field>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (sub.kind === 'object') yield* objectsOf(sub, path);
    if (sub.kind === 'list' && sub.item.kind === 'object') yield* objectsOf(sub.item, `${path}[]`);
  }
}

const marksNetwork = (f: Field) => risksOf(f).includes('network');
const isSecret = (f: Field) => {
  const s = f.kind === 'list' ? f.item : f;
  return s.kind === 'string' && !!s.secret;
};

/**
 * Names of a server: whole, or as the last word of a longer name (`apiUrl`,
 * `mqtt_broker`, `API_HOST`). `address` only whole: as a last word it is as
 * often an e-mail's or a MAC's (`emailAddress`, `macAddress`) as a server's.
 */
const SERVER_NAME = /^(host(name)?|ur[il]|server|endpoint|broker|base_?url)$/i;
function serverName(name: string): boolean {
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1_$2').split(/[_-]+/);
  return /^address$/i.test(name) || SERVER_NAME.test(name) || SERVER_NAME.test(words.at(-1) ?? '') || SERVER_NAME.test(words.slice(-2).join(''));
}

/**
 * Text options that say where the secrets next to them go (named like a
 * server, or a URL) but aren't marked `risk: 'network'`, with those secrets.
 * `kiosko config import` keeps a secret a file leaves empty only while the
 * fields next to it that say where it goes stay the same, and lists the
 * values marked network before applying (config/review.ts): an unmarked
 * server isn't on that list, and one it doesn't know by its name (`broker`)
 * would take the secret along. A secret with no server next to it (a key for
 * one fixed service) has nothing to follow.
 */
function unmarkedServers(f: Field | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [prefix, o] of objectsOf(f)) {
    const props = Object.entries(o.props as Record<string, Field>);
    for (const [k, x] of props) {
      if (x.kind !== 'string' || marksNetwork(x) || !(x.format === 'url' || serverName(k))) continue;
      const secrets = props.filter(([j, y]) => j !== k && isSecret(y)).map(([j]) => j);
      if (secrets.length) out.set(prefix ? `${prefix}.${k}` : k, secrets);
    }
  }
  return out;
}

/** Options against the naming and unit conventions. */
export function lintOptions(where: string, f: Field | undefined, kind: 'widget' | 'source' | 'interlude'): LintIssue[] {
  const out: LintIssue[] = [];
  const warn = (path: string, message: string) => out.push({ level: 'warn', where: `${where} options.${path}`, message });
  const err = (path: string, message: string) => out.push({ level: 'error', where: `${where} options.${path}`, message });
  const names = new Set([...fieldsOf(f)].map(([p]) => p));
  const servers = unmarkedServers(f);
  for (const [path, x] of fieldsOf(f)) {
    const name = last(path);
    if (x.kind === 'number' && x.unit === 'ms' && !/Ms$/.test(name)) warn(path, 'a duration: name it …Ms (rotateMs, maxAgeMs)');
    if (x.kind === 'number' && /Ms$/.test(name) && x.unit !== 'ms') warn(path, 'named …Ms but not a duration: use t.duration()');
    // …Minutes is a duration; …Min only when nothing else says what it is (tileMin in px is a minimum).
    if (x.kind === 'number' && (/(Minutes|Hours|Secs|Seconds)$/.test(name) || (/Mins?$/.test(name) && (!x.unit || x.unit === 'min')))) warn(path, 'durations are milliseconds with t.duration() and a name ending in Ms');
    if (/(Crit|Critical)$/.test(name)) warn(path, 'thresholds are …Warn (amber) and …Alert (red), never …Crit');
    if (/Warn$/.test(name) && !names.has(path.replace(/Warn$/, 'Alert'))) warn(path, `thresholds come in pairs: add ${name.replace(/Warn$/, 'Alert')}`);
    if (/Alert$/.test(name) && !names.has(path.replace(/Alert$/, 'Warn'))) warn(path, `thresholds come in pairs: add ${name.replace(/Alert$/, 'Warn')}`);
    if (x.kind === 'number' && x.unit === '%' && (!x.integer || (x.max !== undefined && x.max > 100) || (x.max !== undefined && x.max <= 1))) warn(path, 'percentages are integers 0–100: t.integer({ min: 0, max: 100, unit: "%" })');
    if (x.kind === 'number' && x.unit === '°C' && !x.integer) warn(path, 'temperatures are integer °C');
    if (x.kind === 'boolean' && /Only$/.test(name)) warn(path, 'no …Only suffix: only<Condition> (onlyLatest)');
    if (x.kind === 'boolean' && ['seconds', 'moon', 'cores', 'date', 'title'].includes(name)) warn(path, `a part shown or hidden is show<Part>: show${name[0]!.toUpperCase()}${name.slice(1)}`);
    if (name === 'takeOver') err(path, 'takeOver is the instance\'s switch, not an option: declare `takeOver` on the definition');
    if (name === 'hideWhenEmpty') err(path, 'hideWhenEmpty is the instance\'s switch: declare `empty(ctx)` (and `hideWhenEmpty` on the definition)');
    if (kind === 'source' && (name === 'intervalMs' || name === 'timeoutMs') && !path.includes('.')) err(path, 'refresh and timeout are not options: declare intervalMs / timeoutMs on the source');
    if (kind === 'source' && name === 'background' && !path.includes('.')) err(path, 'running with no widget is not an option: declare `background: true` on the source, and Kiosko gives the user the switch');
    if (name === 'max' || name === 'count') warn(path, 'a cap is max<Things> (maxProcesses); a list length is `rows` through listOptions()');
    if ((name === 'latitude' || name === 'longitude') && !(x.kind === 'number' && x.advanced)) warn(path, 'use ctx.location, with locationOptions() as an advanced override');
    if (x.kind === 'string') {
      const looks = x.format === 'url' || x.format === 'path' || /^(url|host|endpoint|command|cmd|bin|path|dir|file|ssh)$/i.test(name) || /(Url|Host|Path|Dir|Command)$/.test(name);
      if (looks && !x.risk && !x.secret && !servers.has(path)) warn(path, 'its value contacts a host, runs a program or reads a path: mark it with `risk`');
    }
    if (kind === 'widget' && x.kind === 'list' && x.item.kind === 'string' && !x.filter && /^(repos|projects|calendars|servers|people|outlets|entities|gpus|branches|users)$/.test(name)) warn(path, 'a list of names to show is a filter: t.filter() with matchFilter');
  }
  for (const [path, secrets] of servers) warn(path, `says where the secret ${secrets.join(', ')} next to it goes: mark it with \`risk: 'network'\`, so a config import lists it and doesn't send the secret to a changed server`);
  return out;
}

/** A text without every language the rest of the plugin speaks. */
function missingLanguages(text: Localized | undefined, langs: string[]): string[] {
  if (text === undefined) return [];
  if (typeof text === 'string') return langs.filter((l) => l !== 'en');
  return langs.filter((l) => !(l in text));
}

/** Whether Intl has a name for the tag's language (`xx` has none). */
function knownLanguage(tag: string): boolean {
  try {
    const lang = new Intl.Locale(tag).language;
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(lang) !== undefined;
  } catch {
    return false;
  }
}

/**
 * What an inline SVG icon has that acts when SVG is a page's markup: scripts,
 * event handlers, embedded HTML, links out of it (`href` to anything but `#…`
 * or `data:`). The editor draws such an icon as a picture, where none of them
 * runs or loads: they only make the plugin look like it tries.
 */
export function svgIconProblems(icon: string | undefined): string[] {
  if (!icon?.trim().startsWith('<')) return [];
  const out: string[] = [];
  if (/<script\b/i.test(icon)) out.push('<script>');
  if (/\son[a-z]+\s*=/i.test(icon)) out.push('event handlers (on…=)');
  if (/<foreignObject\b/i.test(icon)) out.push('<foreignObject>');
  const links = [...icon.matchAll(/\s(?:xlink:)?href\s*=\s*["']?\s*([^"'\s>]*)/gi)].map((m) => m[1]!);
  if (links.some((h) => !h.startsWith('#') && !/^data:/i.test(h))) out.push('links out of it (href)');
  return out;
}

/** A widget, source or interlude without its options, for the languages of its own texts. */
const bare = <T extends { options?: unknown }>(x: T): T => ({ ...x, options: undefined });

export function lintPlugin(def: PluginDefinition): LintIssue[] {
  const out: LintIssue[] = [];
  const add = (level: LintIssue['level'], where: string, message: string) => out.push({ level, where, message });
  // An inline SVG icon is drawn as a picture: what would act in a page does nothing there.
  const checkIcon = (where: string, icon: string | undefined) => {
    const found = svgIconProblems(icon);
    if (found.length) add('warn', where, `its icon is an inline SVG with ${found.join(', ')}: the editor draws it as a picture, where none of that runs or loads; take it out (or use a Lucide name)`);
  };
  if (!ID.test(def.id ?? '')) add('error', 'plugin', `id ${JSON.stringify(def.id)}: lowercase letters, digits and dashes`);
  if (!/^\d+\.\d+\.\d+/.test(def.version ?? '')) add('error', 'plugin', `version ${JSON.stringify(def.version)} is not semver`);
  if (!def.sdk) add('warn', 'plugin', 'say which plugin API it is written for: `sdk: "^0.2.0"` (and `kiosko.sdk` in package.json, so an incompatible Kiosko never runs it)');
  const reaches = (def.sources ?? []).length > 0 || (def.widgets ?? []).some((w) => w.fetch);
  if (reaches && !def.permissions) add('warn', 'plugin', 'it reads data: declare `permissions` (hosts, programs, files, devices) so people know before installing');
  if (!def.description) add('warn', 'plugin', 'a description, for the Plugins page and the store');
  checkIcon('plugin', def.icon);
  // What the store reads: the licence, where it is useful, how it is sold.
  if (def.license) {
    try {
      const lic = parseLicense(def.license);
      for (const f of lic.fix) add('warn', 'plugin', `license: write "${f.from}" as "${f.to}" (SPDX identifiers are case-sensitive)`);
      for (const u of lic.unknown) add('warn', 'plugin', `license: "${u}" is not an SPDX identifier Kiosko knows (https://spdx.org/licenses/); the store lists it as "other"`);
    } catch (err) {
      add('error', 'plugin', `license ${JSON.stringify(def.license)}: ${(err as Error).message}`);
    }
  }
  for (const k of ['only', 'without'] as const) {
    for (const code of def.markets?.[k] ?? []) if (!isRegion(code)) add('error', 'plugin', `markets.${k}: "${code}" is not an ISO 3166-1 alpha-2 country code (ES, TW…) nor EU`);
  }
  if (def.markets?.only?.length && def.markets.without?.length) add('warn', 'plugin', 'markets: `only` and `without` together; `only` alone says it');
  if (def.pricing && def.pricing.model !== 'free') add('error', 'plugin', `pricing.model ${JSON.stringify((def.pricing as { model: unknown }).model)}: only "free" for now (paid plugins are not supported yet)`);
  if (def.category && (def.widgets ?? []).length) add('warn', 'plugin', '`category` is for plugins without widgets: the store takes the widgets\' own');
  for (const [k, url] of [...Object.entries(def.support ?? {}), ['funding', def.funding] as const]) if (url && !/^https:\/\//.test(url)) add('warn', 'plugin', `${k === 'funding' ? 'funding' : `support.${k}`}: an https:// address`);
  // `requires` also names capabilities of Kiosko (no slash: `jobs`); `optional` only types.
  for (const r of def.requires ?? []) {
    if (isCapabilityName(r)) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(r)) add('error', 'plugin', `requires ${JSON.stringify(r)}: a type (plugin/thing) or a capability of Kiosko (jobs, source-deps…)`);
      else if (!hasCapability(r)) add('warn', 'plugin', `requires "${r}": not a capability this Kiosko knows (a newer one?), so this Kiosko refuses the plugin`);
    } else if (!/^[a-z0-9][a-z0-9-]*\/[a-zA-Z0-9-]+$/.test(r)) add('error', 'plugin', `requires ${JSON.stringify(r)}: a type, plugin/thing`);
  }
  for (const r of def.optional ?? []) if (!/^[a-z0-9][a-z0-9-]*\/[a-zA-Z0-9-]+$/.test(r)) add('error', 'plugin', `optional ${JSON.stringify(r)}: a type, plugin/thing`);
  for (const s of def.permissions?.sources ?? []) if (!/^[a-z0-9][a-z0-9-]*\/([a-zA-Z0-9-]+|\*)$/.test(s)) add('error', 'plugin', `permissions.sources ${JSON.stringify(s)}: a source type (plugin/source) or plugin/*`);
  // Screens it brings: declared, with what they can show (the SDK's device.ts).
  const screens = new Set(def.permissions?.screens ?? []);
  for (const d of def.devices ?? []) {
    const where = `${def.id}/${d?.id}`;
    if (!d || !ID.test(d.id ?? '')) {
      add('error', where, 'a device id: lowercase letters, digits and dashes');
      continue;
    }
    checkIcon(where, d.icon);
    if (!screens.has(d.id)) add('error', where, `declare it in \`permissions.screens: ['${d.id}']\`: Kiosko leaves out a screen a plugin doesn't declare`);
    if (typeof d.open !== 'function') add('error', where, 'it needs `open(ctx)`');
    try {
      const c = capabilitiesOf(d, (d.options ? defaultsOf(d.options) : {}) as never);
      if (!c.formats?.length) add('error', where, 'capabilities.formats: the formats it takes (jpeg, png, rgba, gray8, mono1, index8)');
      for (const f of c.formats ?? []) if (!DEVICE_FORMATS.includes(f)) add('error', where, `capabilities.formats: "${f}" is not one of ${DEVICE_FORMATS.join(', ')}`);
      if (c.mode === 'pull' && (c.formats ?? []).some((f) => f !== 'png' && f !== 'jpeg')) add('warn', where, 'a pull screen usually fetches a picture: offer png (or jpeg) first');
      if (c.color?.kind === 'palette' && !(c.color.colors.length >= 2)) add('error', where, 'capabilities.color: a palette of at least 2 colours, #rrggbb');
    } catch (err) {
      add('error', where, `capabilities: ${(err as Error).message}`);
    }
  }
  for (const id of screens) if (!(def.devices ?? []).some((d) => d?.id === id)) add('warn', 'plugin', `permissions.screens names "${id}", which is not one of its devices`);
  if ((def.devices ?? []).length && !capabilitiesIn(def.requires).includes(DEVICES_CAPABILITY)) add('warn', 'plugin', `it brings screens: add "${DEVICES_CAPABILITY}" to \`requires\` (and to "kiosko.requires" in package.json), or an older Kiosko loads it and offers none of them`);
  if ((def.devices ?? []).length && !def.permissions?.devices?.length && !def.permissions?.network?.length && !def.permissions?.files?.length) add('warn', 'plugin', 'a screen reaches hardware, the network or files: say which in `permissions` (devices, network, files)');
  // The languages it says it speaks, checked against the ones its texts use.
  const used = languagesOf(def);
  const declared = def.languages;
  if (!declared?.length) add('warn', 'plugin', `declare the languages its texts come in: \`languages: [${used.map((l) => `'${l}'`).join(', ')}]\` (and "kiosko": { "languages": [...] } in package.json)`);
  else {
    for (const tag of declared) {
      let canon: string | undefined;
      try {
        canon = Intl.getCanonicalLocales(tag)[0];
      } catch {
        add('error', 'plugin', `languages: "${tag}" is not a language tag (en, es, zh-Hant…)`);
        continue;
      }
      if (canon !== tag) add('warn', 'plugin', `languages: write "${tag}" as "${canon}"`);
      else if (!knownLanguage(tag)) add('warn', 'plugin', `languages: "${tag}" is not a language Intl knows`);
    }
    if (!declared.includes('en')) add('error', 'plugin', 'languages: English (`en`) is the one every text falls back to: list it, and write every text in it');
    if (new Set(declared).size !== declared.length) add('warn', 'plugin', 'languages: a language is listed twice');
    // Only the plugin's own texts: options built with the SDK's helpers (place, lists) bring
    // every language Kiosko speaks, which says nothing about the plugin.
    const own = languagesOf({ ...def, widgets: def.widgets?.map(bare), sources: def.sources?.map(bare), interludes: def.interludes?.map(bare) } as PluginDefinition);
    const unlisted = own.filter((l) => !declared.includes(l));
    if (unlisted.length) add('warn', 'plugin', `its texts come in ${unlisted.join(', ')} too, which \`languages\` doesn't list`);
  }
  const langs = declared?.length ? declared : used;
  if (langs.includes('zh') || used.includes('zh')) add('warn', 'plugin', 'a bare `zh` is read as Simplified and never shown in Taiwan or Hong Kong: write `zh-Hans` (mainland China) and `zh-Hant` (Taiwan, Hong Kong)');
  // A tag that is not one (or misspelt) is reported once above, not again on every text.
  const valid = langs.filter((l) => {
    try {
      return Intl.getCanonicalLocales(l)[0] === l && knownLanguage(l);
    } catch {
      return false;
    }
  });
  const texts = (where: string, ...ts: (Localized | undefined)[]) => {
    for (const tx of ts) {
      const miss = missingLanguages(tx, valid);
      if (miss.length) add('warn', where, `"${typeof tx === 'string' ? tx : tx?.en}" has no ${miss.join(', ')} (the plugin speaks ${langs.join(', ')})`);
    }
  };
  texts('plugin', def.name, def.description);
  // What it costs to run (point 26): well-formed, and a widget's own figure within its plugin's, which is for all of it.
  const resources = (where: string, r: PluginDefinition['resources'] | undefined) => {
    if (r === undefined) return;
    if (!r || typeof r !== 'object') return add('error', where, '`resources`: an object, { memoryMb, cpu, note }');
    if (r.memoryMb !== undefined) {
      if (typeof r.memoryMb !== 'number' || !Number.isFinite(r.memoryMb) || r.memoryMb < 0) add('error', where, `resources.memoryMb ${JSON.stringify(r.memoryMb)}: the megabytes it adds to Kiosko while painting, a number`);
      else if (r.memoryMb > 2048) add('warn', where, `resources.memoryMb ${r.memoryMb}: over 2 GB, measured? (kiosko plugins check --resources)`);
    }
    if (r.cpu !== undefined && !['low', 'medium', 'high'].includes(r.cpu as string)) add('error', where, `resources.cpu ${JSON.stringify(r.cpu)}: "low", "medium" or "high"`);
    if (r.note !== undefined) texts(where, r.note);
    for (const k of Object.keys(r)) if (!['memoryMb', 'cpu', 'note'].includes(k)) add('warn', where, `resources.${k}: Kiosko knows memoryMb, cpu and note`);
  };
  resources('plugin', def.resources);
  for (const w of def.widgets ?? []) {
    resources(`${def.id}/${w.id}`, w.resources);
    const own = w.resources?.memoryMb, all = def.resources?.memoryMb;
    if (typeof own === 'number' && typeof all === 'number' && own > all) add('warn', `${def.id}/${w.id}`, `resources.memoryMb ${own} is more than its plugin's ${all}: the plugin's figure is for all of it, so raise that one too`);
  }
  if (!def.resources && (def.widgets ?? []).some((w) => w.resources)) add('warn', 'plugin', 'widgets say what they cost (`resources`) but the plugin doesn\'t: declare its own, for its card and the store');
  const ids = new Set<string>();
  const part = (kind: string, x: { id: string; name: Localized; description?: Localized | undefined }) => {
    const where = `${def.id}/${x.id}`;
    if (!PART_ID.test(x.id ?? '')) add('error', where, `${kind} id ${JSON.stringify(x.id)}`);
    if (ids.has(`${kind}:${x.id}`)) add('error', where, `two ${kind}s with the id "${x.id}"`);
    ids.add(`${kind}:${x.id}`);
    texts(where, x.name, x.description);
    if (!x.description) add('warn', where, 'a description, for the library and the store');
    return where;
  };
  // Option labels, help and choice labels: what the editor shows next to every option.
  const optionTexts = (where: string, f: Field | undefined) => {
    for (const [path, x] of fieldsOf(f)) {
      const o = x as { label?: Localized; help?: Localized; labels?: Record<string, Localized | undefined> };
      // A plain string is a name that is the same in every language (Ollama, NVIDIA): fine here.
      texts(`${where} options.${path}`, ...[o.label, o.help, ...Object.values(o.labels ?? {})].filter((x) => typeof x !== 'string'));
    }
  };
  for (const w of def.widgets ?? []) optionTexts(`${def.id}/${w.id}`, w.options);
  for (const s of def.sources ?? []) optionTexts(`${def.id}/${s.id}`, s.options);
  for (const i of def.interludes ?? []) optionTexts(`${def.id}/${i.id}`, i.options);
  for (const d of def.devices ?? []) if (d?.options) optionTexts(`${def.id}/${d.id}`, d.options);
  for (const w of def.widgets ?? []) {
    const where = part('widget', w as WidgetDefinition<any, any>);
    out.push(...lintOptions(where, w.options, 'widget'));
    if (!w.demo) add('warn', where, 'no `demo`: the gallery, the editor and the store show it empty');
    if (!w.icon) add('warn', where, 'an icon (a Lucide name)');
    checkIcon(where, w.icon);
    const min = w.size?.min, pref = w.size?.preferred;
    if (min && pref && (min.w > pref.w || min.h > pref.h)) add('error', where, `size.min ${min.w}×${min.h} is bigger than size.preferred ${pref.w}×${pref.h}`);
    if (!pref) add('warn', where, 'a size.preferred, what it is dropped at');
    for (const s of w.sources ?? []) {
      const [pid] = s.split('/');
      if (pid !== def.id && !(def.requires ?? []).includes(s) && !(def.optional ?? []).includes(s)) add('warn', where, `uses ${s} from another plugin: list it in \`requires\` (or \`optional\`, if it does without)`);
    }
  }
  for (const s of def.sources ?? []) {
    const where = part('source', s as SourceDefinition<any, any>);
    out.push(...lintOptions(where, s.options, 'source'));
    if (!s.read && !s.watch) add('error', where, 'a source needs `read` or `watch`');
    if (!s.demo) add('warn', where, 'no `demo`: widgets using it show nothing in the gallery');
    if (s.background && !s.alerts) add('warn', where, '`background` without `alerts`: it would run for nothing, so Kiosko offers no switch');
    for (const dep of s.sources ?? []) {
      const [pid] = dep.split('/');
      if (!/^[a-z0-9][a-z0-9-]*\/[a-zA-Z0-9-]+$/.test(dep)) add('error', where, `sources ${JSON.stringify(dep)}: a source type, plugin/source`);
      else if (dep === `${def.id}/${s.id}`) add('error', where, 'it reads itself in `sources`');
      else if (pid !== def.id) {
        if (!mayReadSource(def, dep)) add('error', where, `reads ${dep} of another plugin: declare it in \`permissions.sources\` (or "${pid}/*"), or Kiosko won't give it the data`);
        if (!(def.requires ?? []).includes(dep) && !(def.optional ?? []).includes(dep)) add('warn', where, `reads ${dep} from another plugin: list it in \`requires\` (or \`optional\`, if it does without)`);
      } else if (!(def.sources ?? []).some((x) => `${def.id}/${x.id}` === dep)) add('error', where, `reads ${dep}, which this plugin doesn't have`);
    }
    if (s.sources?.length && !s.read) add('warn', where, 'it reads other sources but has no `read`: only `read` is run again when they change (a `watch` reads `ctx.sources` live, but is not woken)');
    if (s.sources?.length && !capabilitiesIn(def.requires).includes('source-deps')) add('warn', where, 'it reads other sources: add "source-deps" to `requires` (and to "kiosko.requires" in package.json), or an older Kiosko loads it and never gives it their data');
  }
  for (const j of def.jobs ?? []) {
    const where = part('job', j as JobDefinition & { id: string });
    const problem = jobProblem(j);
    if (problem) add('error', where, problem);
    if (typeof j.everyMs === 'number' && j.everyMs > 0 && j.everyMs < MIN_JOB_EVERY_MS) add('warn', where, `everyMs ${j.everyMs}: jobs run at most once a minute; Kiosko runs it every ${MIN_JOB_EVERY_MS / 1000} s`);
    if (j.timeoutMs !== undefined && j.everyMs && j.timeoutMs > j.everyMs) add('warn', where, 'timeoutMs is longer than everyMs: a run may last longer than the time between runs (they never overlap: the next waits)');
  }
  for (const i of def.interludes ?? []) {
    const where = part('interlude', i as InterludeDefinition<any>);
    out.push(...lintOptions(where, i.options, 'interlude'));
    checkIcon(where, i.icon);
  }
  for (const tp of def.templates ?? []) {
    const where = `${def.id}/${tp.id} template`;
    for (const tile of [...tp.wide, ...(tp.square ?? []), ...(tp.tall ?? [])]) {
      if ([tile.x, tile.y, tile.w, tile.h].some((v) => v < 0 || v > 1) || tile.x + tile.w > 1.0001 || tile.y + tile.h > 1.0001) add('error', where, 'tiles are fractions of the page (0..1) and stay inside it');
    }
  }
  return out;
}
