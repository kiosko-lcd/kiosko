/**
 * Plugin isolation: a third-party plugin run in a Node process of its own,
 * fenced by Node's permission model, so what it declares is all it can do
 * (docs/plugins.md, "Isolation"). Kiosko's own plugins run in Kiosko's
 * process, as always; for the others it is the user's choice, on by
 * default where this Node can do it (support.ts).
 *
 *   support.ts  what this Node can fence, and the flags
 *   host.ts     the process, seen from Kiosko: start, requests, restarts, memory cap
 *   child.ts    the process itself: the plugin, its data, its painting
 *   stub.ts     the plugin's stand-in, registered and driven like any plugin
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Field, Permissions, PluginDefinition } from '@kiosko/sdk';
import { widgetsOf, type Config } from '../config/model.ts';
import { resolveLocale } from '../env.ts';
import { paths } from '../paths.ts';
import { riskyOptions } from '../plugin-meta.ts';
import type { Isolator, Registry } from '../registry.ts';
import { IsolatedPlugin, defaultProcessEntry } from './host.ts';
import type { ContextConfig, PluginDescriptor } from './protocol.ts';
import { stubPlugin } from './stub.ts';
import { dependencyDirs, isolationSupport, kioskoCodeDirs, type IsolationSupport } from './support.ts';

export * from './support.ts';
export { IsolatedPlugin, defaultProcessEntry, environmentFor, type HostOptions, type IsolationState, type IsolationStatus } from './host.ts';
export { stubPlugin, portCaller, tagIsolated, isolatedRef } from './stub.ts';
export { runPluginProcess } from './child.ts';
export type { PluginDescriptor, Caller } from './protocol.ts';

/** The context config its process paints and reads with. */
export function contextConfig(cfg: Config): ContextConfig {
  return { locale: resolveLocale(cfg), ...(cfg.timeFormat ? { timeFormat: cfg.timeFormat } : {}), workday: cfg.workday, ...(cfg.location ? { location: cfg.location } : {}) };
}

/** The values at `path` (`file`, `endpoints[].url`, `paths`) of an options object. */
function valuesAt(obj: unknown, path: string): string[] {
  const parts = path.split('.');
  let here: unknown[] = [obj];
  for (const part of parts) {
    const list = part.endsWith('[]');
    const key = list ? part.slice(0, -2) : part;
    here = here.flatMap((x) => {
      const v = x && typeof x === 'object' ? (x as Record<string, unknown>)[key] : undefined;
      return list && Array.isArray(v) ? v : [v];
    });
  }
  return here.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

/**
 * The paths the user typed in its options marked `risk: "path"` (a log
 * file, a folder of videos): what `files: ["user"]` means. Its process may
 * read those, and nothing else of the user's.
 */
export function userPathsOf(cfg: Config, id: string, d: Pick<PluginDescriptor, 'widgets' | 'sources'>): string[] {
  const out = new Set<string>();
  const pathOptions = (f: unknown) => riskyOptions(f as Field | undefined).filter((o) => o.risk.includes('path')).map((o) => o.path);
  const widgetPaths = new Map(d.widgets.map((w) => [`${id}/${String(w.plain.id)}`, pathOptions(w.plain.options)]));
  for (const { widget } of cfg.screens.flatMap((s) => [...widgetsOf(s)])) {
    for (const p of widgetPaths.get(widget.type) ?? []) for (const v of valuesAt(widget.options, p)) out.add(v);
  }
  for (const s of d.sources) {
    const type = `${id}/${String(s.plain.id)}`;
    const ps = pathOptions(s.plain.options);
    if (!ps.length) continue;
    const sets = [cfg.sources?.[type], ...Object.values(cfg.sourceProfiles?.[type] ?? {}).map((x) => x.options)];
    for (const o of sets) for (const p of ps) for (const v of valuesAt(o, p)) out.add(v);
  }
  return [...out].sort();
}

/** What a package says it does before its code runs: its kiosko-manifest.json's permissions. */
function manifestPermissions(folder: string, pkg: Record<string, any>): Permissions | undefined {
  const rel = typeof pkg.kiosko?.manifest === 'string' ? pkg.kiosko.manifest : './kiosko-manifest.json';
  const file = join(folder, rel);
  if (!existsSync(file)) return undefined;
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { permissions?: Permissions }).permissions;
  } catch {
    return undefined;
  }
}

export interface IsolatorOptions {
  /** Whether the plugin `id` (from `folder`) runs isolated. Not asked when this Node can't isolate. */
  wants: (id: string, folder: string) => boolean;
  /** The config now (language, place, the paths in its options). */
  config: () => Config;
  support?: IsolationSupport;
  log?: (scope: string, message: string) => void;
  processEntry?: URL;
  memoryMb?: number;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Where its data and cache go (default: Kiosko's folders for it). */
  dirsOf?: (id: string) => { data: string; cache: string | null };
  backoffMs?: number;
}

/** The isolator a registry asks before loading each plugin (see `Registry.isolator`). */
export function createIsolator(o: IsolatorOptions): Isolator & { readonly support: IsolationSupport } {
  const support = o.support ?? isolationSupport();
  const entry = o.processEntry ?? defaultProcessEntry();
  const kiosko = kioskoCodeDirs(entry);
  const hosts = new Map<string, { host: IsolatedPlugin; def: PluginDefinition & { clearAnswers(): void } }>();
  const refreshUserPaths = (id: string) => {
    const h = hosts.get(id);
    if (!h?.host.descriptor) return;
    h.host.setUserPaths(userPathsOf(o.config(), id, h.host.descriptor));
  };
  return {
    support,
    async load({ id, folder, entry: file, pkg }) {
      if (!support.available || !o.wants(id, folder)) return null;
      const log = (m: string) => o.log?.(id, m);
      // The user's own fonts, for painting: read only.
      const fonts = join(paths.home, 'fonts');
      const dirs = o.dirsOf?.(id) ?? { data: paths.data(id), cache: paths.cache(id) };
      const host = new IsolatedPlugin({
        id,
        folder,
        entry: file,
        ...(manifestPermissions(folder, pkg) ? { permissions: manifestPermissions(folder, pkg)! } : {}),
        dirs: { kiosko: [...kiosko, ...(existsSync(fonts) ? [fonts] : []), ...dependencyDirs(folder, pkg)], data: dirs.data, cache: dirs.cache },
        support,
        cfg: contextConfig(o.config()),
        processEntry: entry,
        ...(o.memoryMb ? { memoryMb: o.memoryMb } : {}),
        ...(o.env ? { env: o.env } : {}),
        ...(o.home ? { home: o.home } : {}),
        ...(o.backoffMs ? { backoffMs: o.backoffMs } : {}),
        log,
        onRestart: () => hosts.get(id)?.def.clearAnswers(),
      });
      try {
        const d = await host.start();
        const def = stubPlugin(d, host, { log, cfg: () => contextConfig(o.config()) });
        hosts.set(id, { host, def });
        host.onClose(() => hosts.get(id)?.host === host && hosts.delete(id));
        refreshUserPaths(id);
        log(`isolated: process ${host.status().pid}, network ${host.status().grant?.network}`);
        return { def, host };
      } catch (err) {
        host.close();
        throw new Error(`${id} did not start in its own process: ${(err as Error).message}`);
      }
    },
    configure(cfg: Config, _registry: Registry) {
      for (const [id, h] of hosts) {
        h.host.setConfig(contextConfig(cfg));
        refreshUserPaths(id);
      }
    },
  };
}
