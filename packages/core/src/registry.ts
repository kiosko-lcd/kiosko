/**
 * The catalogue of plugins: the built-in ones plus whatever the user drops in
 * the plugins folder (`<home>/plugins`), either as a folder or installed from
 * npm (`kiosko-plugin-*`). Types are addressed as `plugin/thing`.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acceptsProfiles } from './config/profiles.ts';
import { canRunInBackground, sourceOptionsField, sourceTiming } from './config/sources.ts';
import { declaredLanguages, fullType, packageMeta, pluginOf, refusalOf } from './plugin-meta.ts';
import { installSdkResolver } from './sdk-resolver.ts';
import type { MessagePort } from 'node:worker_threads';
import type { Config } from './config/model.ts';
import type { IsolationStatus } from './isolation/host.ts';
import type { IsolationSupport } from './isolation/support.ts';
import type { PluginDescriptor } from './isolation/protocol.ts';
import { capabilitiesIn, capabilitiesOf, defaultsOf, localize, toJsonSchema, typesIn, type Choice, type DeviceDefinition, type InterludeDefinition, type PluginDefinition, type PluginResources, type SourceDefinition, type TemplateTile, type WidgetDefinition } from '@kiosko/sdk';

export interface LoadedPlugin {
  def: PluginDefinition;
  /** `builtin`, or the folder it came from. */
  origin: string;
  enabled: boolean;
  error?: string;
}

/**
 * Runs some plugins in a process of their own (isolation/): asked for each
 * plugin found in a folder, before its code is imported. Returns the
 * stand-in to register (its hooks answered by that process), or null to
 * import the plugin here, as usual.
 */
export interface Isolator {
  /**
   * `{ inProcess }`: it would be isolated, but runs here, and why (`devices`:
   * it brings screens, see isolation/index.ts); the Plugins page says so.
   */
  load(o: { id: string; folder: string; entry: string; pkg: Record<string, any> }): Promise<{ def: PluginDefinition; host: IsolatedHost } | { inProcess: IsolationNote } | null>;
  /** The config changed (language, place, the paths its options hold). */
  configure?(cfg: Config, registry: Registry): void;
  /** What this Node can fence (for the Plugins page). */
  readonly support?: IsolationSupport;
}

/** What the registry keeps of an isolated plugin (see isolation/host.ts). */
export interface IsolatedHost {
  readonly descriptor: PluginDescriptor | null;
  status(): IsolationStatus;
  connect(port: MessagePort): void;
  close(): void;
}

/** Why a plugin that would run isolated runs in Kiosko's process: `devices`, it brings screens. */
export type IsolationNote = 'devices';

const ID = /^[a-z0-9][a-z0-9-]*$/;

/** What a plugin or widget declares it costs, for the editor: the figures that make sense, its note in one language. */
export function resourcesOf(r: PluginResources | undefined, L: (x: Parameters<typeof localize>[0]) => string): { memoryMb?: number; cpu?: 'low' | 'medium' | 'high'; note?: string } | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const note = r.note === undefined ? '' : L(r.note);
  const out = {
    ...(typeof r.memoryMb === 'number' && Number.isFinite(r.memoryMb) && r.memoryMb >= 0 ? { memoryMb: Math.round(r.memoryMb) } : {}),
    ...(r.cpu === 'low' || r.cpu === 'medium' || r.cpu === 'high' ? { cpu: r.cpu } : {}),
    ...(note ? { note } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** A circle among a plugin's own sources (`SourceDefinition.sources`), as the types along it, or null. */
function ownSourceCycle(def: PluginDefinition): string[] | null {
  const mine = new Map((def.sources ?? []).map((s) => [`${def.id}/${s.id}`, s.sources ?? []]));
  return findCycle([...mine.keys()], (t) => (mine.get(t) ?? []).filter((d) => mine.has(d)));
}

/** A circle in a graph from `starts`, as the nodes along it with the first again at the end, or null. */
export function findCycle(starts: readonly string[], next: (node: string) => readonly string[]): string[] | null {
  const done = new Set<string>();
  const path: string[] = [];
  const on = new Set<string>();
  const visit = (n: string): string[] | null => {
    if (on.has(n)) return [...path.slice(path.indexOf(n)), n];
    if (done.has(n)) return null;
    on.add(n);
    path.push(n);
    for (const m of next(n)) {
      const c = visit(m);
      if (c) return c;
    }
    path.pop();
    on.delete(n);
    done.add(n);
    return null;
  };
  for (const s of starts) {
    const c = visit(s);
    if (c) return c;
  }
  return null;
}

/** The version in a plugin folder's package.json, or null (a single-file plugin, no package.json, no version). */
function packageVersion(folder: string): string | null {
  try {
    const v = (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version?: unknown }).version;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/** The capabilities a plugin's kiosko-manifest.json says it requires (read before any of its code runs). */
function manifestCapabilities(folder: string, pkg: Record<string, any>): string[] {
  const file = join(folder, typeof pkg.kiosko?.manifest === 'string' ? pkg.kiosko.manifest : 'kiosko-manifest.json');
  if (!existsSync(file)) return [];
  try {
    const m = JSON.parse(readFileSync(file, 'utf8')) as { capabilities?: unknown };
    return Array.isArray(m.capabilities) ? m.capabilities.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    return [];
  }
}

export class Registry {
  private plugins = new Map<string, LoadedPlugin>();
  /** Problems found while loading, for the editor's Plugins page. */
  readonly problems: { origin: string; message: string }[] = [];
  /**
   * Plugins found but not loaded because they don't fit this Kiosko (plugin
   * API version, operating system). Those found through their package.json
   * were refused before their code ran.
   */
  readonly refused: { id?: string; version?: string; origin: string; reason: string; code?: string; params?: Record<string, string> }[] = [];
  /** Where a plugin's code came from, to load it again (`reload`). */
  private entries = new Map<string, { entry: string; origin: string }>();
  /** The module each plugin's code came from (its URL), for a screen's thread to load it too. */
  private modules = new Map<string, string>();
  private reloads = 0;
  /** Set before loading: which plugins run in a process of their own (see `Isolator`). */
  isolator: Isolator | null = null;
  /** The isolated ones, by id. */
  private isolated = new Map<string, IsolatedHost>();
  /** Those the isolator would have isolated but left here, and why (see `Isolator.load`). */
  private inProcess = new Map<string, IsolationNote>();
  /** The version in each plugin folder's package.json, when it has one (see `versionOf`). */
  private packageVersions = new Map<string, string>();

  /** `code` and `params`: for the editor to say why in the user's language (see `refusalOf`). */
  private refuse(r: { id?: string | undefined; version?: string | undefined; origin: string; reason: string; code?: string; params?: Record<string, string> }): void {
    this.refused.push({ origin: r.origin, reason: r.reason, ...(r.id ? { id: r.id } : {}), ...(r.version ? { version: r.version } : {}), ...(r.code ? { code: r.code, params: r.params ?? {} } : {}) });
    this.problems.push({ origin: r.origin, message: `${r.id ? `"${r.id}" ` : ''}not loaded: ${r.reason}` });
  }

  /** `module`: the URL its code can be imported from again (see `threadPlugins`). */
  add(def: PluginDefinition, origin = 'builtin', module?: string): void {
    if (!def || typeof def !== 'object' || !ID.test(def.id ?? '')) {
      this.problems.push({ origin, message: `invalid plugin id ${JSON.stringify(def?.id)}` });
      return;
    }
    const why = refusalOf(def);
    if (why) return this.refuse({ id: def.id, version: def.version, origin, ...why });
    const cycle = ownSourceCycle(def);
    if (cycle) return this.refuse({ id: def.id, version: def.version, origin, reason: `its sources read each other in a circle (${cycle.join(' → ')})`, code: 'cycle', params: { cycle: cycle.join(' → ') } });
    if (this.plugins.has(def.id)) {
      this.problems.push({ origin, message: `plugin "${def.id}" already loaded from ${this.plugins.get(def.id)!.origin}` });
      return;
    }
    // A screen it brings must be declared: whoever installs it sees that it drives their screens.
    const declared = new Set(def.permissions?.screens ?? []);
    for (const d of def.devices ?? []) {
      if (!d || typeof d.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(d.id)) this.problems.push({ origin, message: `"${def.id}" has a device with an invalid id ${JSON.stringify(d?.id)}: left out` });
      else if (!declared.has(d.id)) this.problems.push({ origin, message: `"${def.id}" brings the screen "${d.id}" without declaring it in permissions.screens: left out` });
    }
    this.plugins.set(def.id, { def, origin, enabled: true });
    if (module) this.modules.set(def.id, module);
    else this.modules.delete(def.id);
    const pv = origin === 'builtin' || origin.startsWith('npm:') ? null : packageVersion(origin);
    if (pv) this.packageVersions.set(def.id, pv);
    else this.packageVersions.delete(def.id);
  }

  /**
   * The version a plugin is installed at, the one the editor shows and the
   * store and the update check compare: its package.json's when its folder
   * has one (what npm installed), else what its code says. A plugin
   * published with the two apart would otherwise show an update already
   * installed as still pending in the store.
   */
  versionOf(id: string): string | undefined {
    const p = this.plugins.get(id);
    return p && (this.packageVersions.get(id) ?? p.def.version);
  }

  /** Forgets a plugin (removed, or about to be loaded again). Its module stays in memory: ES modules can't be unloaded. */
  remove(id: string): boolean {
    this.entries.delete(id);
    this.modules.delete(id);
    this.isolated.get(id)?.close();
    this.isolated.delete(id);
    this.inProcess.delete(id);
    this.packageVersions.delete(id);
    return this.plugins.delete(id);
  }

  /** The process an isolated plugin runs in, or undefined when it runs here. */
  isolatedHost(id: string): IsolatedHost | undefined {
    return this.isolated.get(id);
  }

  /** Stops every isolated plugin's process (Kiosko stopping). */
  close(): void {
    for (const h of this.isolated.values()) h.close();
    this.isolated.clear();
  }

  /**
   * Imports a plugin's code again from where it came, so a rebuilt or
   * updated plugin runs without restarting Kiosko. Only its entry file is
   * read again: a plugin should be one bundled file (what `npm run build`
   * makes). Returns the problem, or null.
   */
  async reload(id: string): Promise<string | null> {
    const e = this.entries.get(id);
    if (!e) return this.plugins.has(id) ? `"${id}" is built in and can't be reloaded` : `"${id}" is not loaded`;
    const old = this.plugins.get(id)!;
    const oldHost = this.isolated.get(id);
    const oldModule = this.modules.get(id);
    this.plugins.delete(id);
    this.isolated.delete(id);
    const problems = this.problems.length;
    try {
      // Unique per reload: two within the same millisecond would get the first one's cached module.
      const def = await this.loadEntry(e.entry, e.origin, `${Date.now()}-${++this.reloads}`);
      if (def && this.plugins.has(id)) {
        this.plugins.get(id)!.enabled = old.enabled;
        if (oldHost && oldHost !== this.isolated.get(id)) oldHost.close();
        return null;
      }
    } catch (err) {
      this.problems.push({ origin: e.origin, message: err instanceof Error ? err.message : String(err) });
    }
    // The new code didn't load: keep the old one running.
    this.plugins.set(id, old);
    this.entries.set(id, e);
    if (oldHost) this.isolated.set(id, oldHost);
    if (oldModule) this.modules.set(id, oldModule);
    return this.problems.slice(problems).map((p) => p.message).join('; ') || `"${id}" did not load again`;
  }

  /** Loads one plugin folder (just installed or linked), as `loadDir` does for each. Returns the ids it added. */
  async loadOne(folder: string): Promise<string[]> {
    installSdkResolver();
    const before = new Set(this.plugins.keys());
    await this.loadFolder(folder);
    return [...this.plugins.keys()].filter((id) => !before.has(id));
  }

  /**
   * The plugins that came from npm, with their package and the version
   * installed: the ones that can be updated. Installed in the plugins folder
   * (read from their package.json) or brought along with Kiosko (`npm:`
   * origin). Built-in, linked and hand-copied plugins are left out.
   */
  packages(): { id: string; package: string; version: string }[] {
    const out: { id: string; package: string; version: string }[] = [];
    for (const { def, origin } of this.plugins.values()) {
      if (origin.startsWith('npm:')) {
        out.push({ id: def.id, package: origin.slice(4), version: def.version });
        continue;
      }
      if (!/[\\/]node_modules[\\/]/.test(origin)) continue;
      try {
        const pkg = JSON.parse(readFileSync(join(origin, 'package.json'), 'utf8')) as { name?: string; version?: string };
        if (pkg.name) out.push({ id: def.id, package: pkg.name, version: pkg.version ?? def.version });
      } catch {
        /* no package.json: not something npm can update */
      }
    }
    return out;
  }

  /**
   * What a screen's thread loads to have the same plugins, in the same
   * order: the built-in ones by id (the thread brings its own copies) and the
   * rest by the URL of their module (the version reloaded last, if it was).
   * Plugins added with no module (a test's) can't be loaded there.
   */
  threadPlugins(): { id: string; origin: string; module: string | null; isolated?: PluginDescriptor }[] {
    return this.list().map(({ def, origin }) => {
      // An isolated one: its stand-in is made there from its description, and talks to its process through the main thread.
      const iso = this.isolated.get(def.id)?.descriptor;
      return { id: def.id, origin, module: iso ? null : (this.modules.get(def.id) ?? null), ...(iso ? { isolated: iso } : {}) };
    });
  }

  /** Where a loaded plugin came from (its folder), or undefined for a built-in one. */
  originOf(id: string): string | undefined {
    return this.entries.get(id)?.origin;
  }

  setDisabled(ids: string[]): void {
    for (const p of this.plugins.values()) p.enabled = !ids.includes(p.def.id);
  }

  list(): LoadedPlugin[] {
    return [...this.plugins.values()];
  }

  plugin(id: string): LoadedPlugin | undefined {
    return this.plugins.get(id);
  }

  private find<K extends 'widgets' | 'sources' | 'interludes' | 'devices'>(kind: K, type: string): NonNullable<PluginDefinition[K]>[number] | undefined {
    const [pid, id] = type.split('/');
    const p = pid ? this.plugins.get(pid) : undefined;
    if (!p || !p.enabled) return undefined;
    return (p.def[kind] as { id: string }[] | undefined)?.find((x) => x.id === id) as NonNullable<PluginDefinition[K]>[number] | undefined;
  }

  widget(type: string): WidgetDefinition<any, any> | undefined {
    return this.find('widgets', type);
  }
  source(type: string): SourceDefinition<any, any> | undefined {
    return this.find('sources', type);
  }
  interlude(type: string): InterludeDefinition<any> | undefined {
    return this.find('interludes', type);
  }
  /** A screen a plugin brings (`plugin/device`), if it declares it in `permissions.screens`. */
  device(type: string): DeviceDefinition<any> | undefined {
    const d = this.find('devices', type);
    const p = this.plugins.get(type.split('/')[0] ?? '');
    return d && p?.def.permissions?.screens?.includes(d.id) ? d : undefined;
  }

  /**
   * Loads external plugins from `dir`: each subfolder whose package.json has
   * `"kiosko": { "plugin": "./entry.js" }` (or a `main`), plus packages
   * installed there with npm (`node_modules/kiosko-plugin-*`).
   */
  async loadDir(dir: string): Promise<void> {
    if (!existsSync(dir)) return;
    installSdkResolver();
    // A plain `index.js` with `import` statements must load as ESM even if
    // some package.json further up says otherwise.
    const marker = join(dir, 'package.json');
    if (!existsSync(marker)) {
      try {
        writeFileSync(marker, `${JSON.stringify({ name: 'kiosko-user-plugins', private: true, type: 'module' }, null, 2)}\n`);
      } catch {
        /* read-only: .mjs plugins still work */
      }
    }
    const candidates: string[] = [];
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      candidates.push(join(dir, name));
    }
    const nm = join(dir, 'node_modules');
    if (existsSync(nm)) {
      for (const name of readdirSync(nm)) {
        if (name.startsWith('@')) {
          for (const sub of readdirSync(join(nm, name))) if (sub.startsWith('kiosko-plugin-')) candidates.push(join(nm, name, sub));
        } else if (name.startsWith('kiosko-plugin-')) candidates.push(join(nm, name));
      }
    }
    for (const folder of candidates) await this.loadFolder(folder);
  }

  private async loadFolder(folder: string): Promise<void> {
    try {
      if (!statSync(folder).isDirectory()) {
        if (/\.m?js$/.test(folder)) await this.loadEntry(folder, folder);
        return;
      }
      const pkgPath = join(folder, 'package.json');
      let entry = ['index.mjs', 'index.js'].map((f) => join(folder, f)).find(existsSync);
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { main?: string; kiosko?: { plugin?: string } };
        // Checked before importing: an incompatible plugin's code never runs.
        const meta = packageMeta(pkg);
        const why = refusalOf(meta);
        if (why) return this.refuse({ id: meta.id, version: meta.version, origin: folder, ...why });
        const rel = pkg.kiosko?.plugin ?? pkg.main;
        if (rel) entry = join(folder, rel);
      }
      if (!entry || !existsSync(entry)) {
        this.problems.push({ origin: folder, message: 'no entry point (package.json "kiosko.plugin", "main" or index.js)' });
        return;
      }
      await this.loadEntry(entry, folder);
    } catch (err) {
      this.problems.push({ origin: folder, message: err instanceof Error ? err.message : String(err) });
    }
  }

  private async loadEntry(entry: string, origin: string, version?: string): Promise<PluginDefinition | undefined> {
    if (this.isolator) {
      const pkg = (() => {
        try {
          return JSON.parse(readFileSync(join(origin, 'package.json'), 'utf8')) as Record<string, any>;
        } catch {
          return {};
        }
      })();
      const meta = packageMeta(pkg);
      const id = meta.id ?? origin.split(/[\\/]/).pop()!.replace(/\.m?js$/, '').replace(/^kiosko-plugin-/, '');
      // What it needs (plugin API, system, capabilities: package.json and its manifest) is checked before a process is started for it.
      const why = refusalOf({ ...meta, capabilities: [...(meta.capabilities ?? []), ...manifestCapabilities(origin, pkg)] });
      if (why) {
        this.refuse({ id, version: meta.version, origin, ...why });
        return undefined;
      }
      // A plugin that fails in its process is not then run here, unfenced: it isn't loaded.
      const iso = await this.isolator.load({ id, folder: origin, entry, pkg });
      this.inProcess.delete(id);
      if (iso && 'inProcess' in iso) this.inProcess.set(id, iso.inProcess);
      else if (iso) {
        const before = this.plugins.size;
        this.add(iso.def, origin);
        if (this.plugins.size > before) {
          this.entries.set(iso.def.id, { entry, origin });
          this.isolated.set(iso.def.id, iso.host);
        } else iso.host.close();
        return iso.def;
      }
    }
    // A query makes Node import the file again (ES modules are cached by URL): how `reload` gets new code.
    const url = pathToFileURL(entry).href + (version ? `?v=${version}` : '');
    const mod = (await import(url)) as { default?: PluginDefinition };
    if (!mod.default) {
      this.problems.push({ origin, message: 'the module has no default export (use `export default definePlugin({...})`)' });
      return undefined;
    }
    const before = this.plugins.size;
    this.add(mod.default, origin, url);
    if (this.plugins.size > before) this.entries.set(mod.default.id, { entry, origin });
    return mod.default;
  }

  /**
   * The values a source offers for an option (see `SourceDefinition.choices`),
   * from `data` (its latest), or from its demo data when it has none yet.
   * At most 1000, never throwing: a list that fails is empty, with why.
   */
  choices(source: string, list: string, data: unknown, locale: string): { choices: Choice[]; from: 'live' | 'demo' | 'none'; error?: string } {
    const def = this.source(source);
    const fn = def?.choices?.[list];
    if (!def || !fn) return { choices: [], from: 'none', error: def ? `${source} has no list "${list}"` : `no source ${source}` };
    const from = data !== undefined ? 'live' : def.demo ? 'demo' : 'none';
    if (from === 'none') return { choices: [], from };
    try {
      const value = from === 'live' ? data : def.demo!({ now: Date.now(), locale });
      const out = fn(value, { locale, t: (x) => localize(x, locale) });
      const clean = (Array.isArray(out) ? out : [])
        .filter((c): c is Choice => !!c && typeof c.value === 'string' && c.value !== '')
        .slice(0, 1000)
        .map((c) => ({ value: c.value, ...(typeof c.label === 'string' && c.label !== c.value ? { label: c.label } : {}), ...(typeof c.group === 'string' ? { group: c.group } : {}) }));
      return { choices: clean, from };
    } catch (err) {
      return { choices: [], from, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** What the editor needs to know about every widget, source and interlude (JSON-safe). */
  catalog(locale: string) {
    const L = (x: Parameters<typeof localize>[0]) => localize(x, locale);
    const has = (type: string) => !!(this.widget(type) ?? this.source(type) ?? this.interlude(type));
    return this.list().map(({ def, origin, enabled }) => ({
      id: def.id,
      name: L(def.name),
      version: this.versionOf(def.id) ?? def.version,
      description: L(def.description),
      author: def.author,
      homepage: def.homepage,
      repository: def.repository,
      license: def.license,
      icon: def.icon,
      sdk: def.sdk ?? null,
      platforms: def.platforms ?? null,
      /** The languages its texts come in (declared, or read from its texts). */
      languages: declaredLanguages(def),
      permissions: def.permissions ?? {},
      /** What it costs to run, as it declares (`kiosko plugins check --resources` measures it), its note in this language. */
      ...(resourcesOf(def.resources, L) ? { resources: resourcesOf(def.resources, L)! } : {}),
      /** What it needs from other plugins, and whether that is here (installed and on). */
      requires: typesIn(def.requires).map((type) => ({ type, plugin: pluginOf(type), ok: has(type) })),
      /** The capabilities of Kiosko it requires (all here: it would not have loaded otherwise). */
      capabilities: capabilitiesIn(def.requires),
      /** Its background jobs (see `JobDefinition`); whether each is on is in the config, how it went in the status. */
      jobs: (def.jobs ?? []).map((j) => ({ type: `${def.id}/${j.id}`, name: L(j.name), description: L(j.description), everyMs: j.everyMs ?? null, at: j.at ?? [], timeoutMs: j.timeoutMs ?? null })),
      /** What it uses from other plugins when they are there. */
      optional: (def.optional ?? []).map((type) => ({ type, plugin: pluginOf(type), ok: has(type) })),
      templates: (def.templates ?? []).map((tp) => {
        // Bare widget ids are the plugin's own: written out in full for the editor.
        const tiles = (list: TemplateTile[] | undefined): TemplateTile[] | undefined =>
          list?.map((tile) => ({ ...tile, widgets: tile.widgets.map((w): TemplateTile['widgets'][number] => (typeof w === 'string' ? fullType(def.id, w) : [fullType(def.id, w[0]), w[1]])) }));
        return { id: `${def.id}/${tp.id}`, name: L(tp.name), icon: tp.icon ?? 'layout-template', wide: tiles(tp.wide)!, square: tiles(tp.square), tall: tiles(tp.tall) };
      }),
      builtin: origin === 'builtin',
      origin,
      enabled,
      /** Running in a process of its own (isolation/): how it is doing and what it is let do. */
      ...(this.isolated.has(def.id) ? { isolation: this.isolated.get(def.id)!.status() } : {}),
      /** Why it runs in Kiosko's process although it would be isolated (`devices`: it brings screens). */
      ...(this.inProcess.has(def.id) && !this.isolated.has(def.id) ? { isolationNote: this.inProcess.get(def.id)! } : {}),
      widgets: (def.widgets ?? []).map((w) => ({
        type: `${def.id}/${w.id}`,
        name: L(w.name),
        description: L(w.description),
        icon: w.icon,
        category: w.category ?? 'info',
        tags: w.tags ?? [],
        /** Its name and description in every language it has, so a search in any of them finds it. */
        searchText: [w.name, w.description].flatMap((x) => (x === undefined ? [] : typeof x === 'string' ? [x] : Object.values(x))).join(' '),
        size: w.size ?? {},
        chrome: w.chrome ?? 'card',
        /** What it costs, when it differs from the rest of its plugin. */
        ...(resourcesOf(w.resources, L) ? { resources: resourcesOf(w.resources, L)! } : {}),
        options: w.options ? toJsonSchema(w.options) : null,
        sources: w.sources ?? [],
        hasFetch: !!w.fetch,
        intervalMs: w.intervalMs ?? null,
        // Defaults of the instance switches, or null when the widget lacks the hook behind them.
        takeOver: w.urgent ? (w.takeOver ?? true) : null,
        // The widget's own default of the "pass its turn" switch (null: Kiosko's, see compositor's `tileState`), and whether it can tell it's empty.
        hideWhenEmpty: w.hideWhenEmpty ?? null,
        empty: !!w.empty,
        // Its tap acts (`tapActs`): only on screens whose touch.mode is "all" (Screens → Touch says which).
        tapActs: !!w.tapActs && typeof w.tap === 'function',
      })),
      sources: (def.sources ?? []).map((s) => {
        // Its own options plus Kiosko's intervalMs and timeoutMs (polled sources) and the background switch (if it may).
        const field = sourceOptionsField(s);
        return { type: `${def.id}/${s.id}`, name: L(s.name), description: L(s.description), options: field ? toJsonSchema(field) : null, intervalMs: s.read ? sourceTiming(s).intervalMs : null, polled: !!s.read, background: canRunInBackground(s), profiles: acceptsProfiles(s), reads: s.sources ?? [] };
      }),
      interludes: (def.interludes ?? []).map((i) => ({ type: `${def.id}/${i.id}`, name: L(i.name), description: L(i.description), icon: i.icon, fps: i.fps, input: !!i.input, options: i.options ? toJsonSchema(i.options) : null })),
      /** The screens it brings (declared ones only), with what they show by default. */
      devices: (def.devices ?? [])
        .filter((d) => def.permissions?.screens?.includes(d?.id))
        .map((d) => {
          let capabilities = null;
          try {
            capabilities = capabilitiesOf(d, (d.options ? defaultsOf(d.options) : {}) as never);
          } catch {
            /* shown without them */
          }
          return { type: `${def.id}/${d.id}`, name: L(d.name), description: L(d.description), icon: d.icon ?? 'monitor', options: d.options ? toJsonSchema(d.options) : null, capabilities };
        }),
    }));
  }
}
