/**
 * What every plugin context shares: language, time formatters, place,
 * working week, log, canvas factory and a per-plugin data folder.
 */
import { makeDirSync } from './pseudo-fs.ts';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { createBaseContext, risesRed, withTrend, type BaseContext, type CanvasApi, type Theme } from '@kiosko/sdk';
import type { Config } from './config/model.ts';
import { paths } from './paths.ts';
import { loadImageScaled } from './scaled-images.ts';

export const CANVAS: CanvasApi = { createCanvas, loadImage, loadImageScaled };
export { kit };

export function systemLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch {
    return 'en';
  }
}

export function resolveLocale(cfg: Pick<Config, 'locale'>): string {
  return !cfg.locale || cfg.locale === 'auto' ? systemLocale() : cfg.locale;
}

/**
 * `theme` as widgets get it under this config: `up` and `down` swapped where
 * rises are red (`risesIn`, or by the language when it's `auto`), so no widget
 * decides that for itself.
 */
export function trendTheme(theme: Theme, cfg: { locale?: string | undefined; risesIn?: string | undefined }): Theme {
  return withTrend(theme, risesRed(cfg.risesIn, resolveLocale({ locale: cfg.locale ?? 'auto' })));
}

/**
 * Where Kiosko tells what it does. `debug` lines are kept for the editor's Log
 * (in memory) but not written to the console, and so not to the system
 * journal on disk, unless `KIOSKO_DEBUG=1`: routine chatter (each animation)
 * shouldn't wear the SSD.
 */
export type LogFn = (scope: string, msg: string, level?: 'debug') => void;

/** The base context for `plugin`. `dataDir` is created the first time it's read. */
export function baseContext(cfg: Config, plugin: string, log: LogFn, now: number): BaseContext {
  let made = false;
  const dir = paths.data(plugin);
  const cache = paths.cache(plugin);
  let cacheMade = false;
  const base = createBaseContext({ now, locale: resolveLocale(cfg), timeFormat: cfg.timeFormat, workday: cfg.workday, ...(cfg.location ? { location: cfg.location } : {}), log: (msg: string) => log(plugin, msg) });
  return {
    ...base,
    get cacheDir() {
      if (!cache) return this.dataDir;
      if (!cacheMade) {
        try {
          makeDirSync(cache);
        } catch {
          return this.dataDir;
        }
        cacheMade = true;
      }
      return cache;
    },
    get dataDir() {
      if (!made) {
        try {
          makeDirSync(dir);
        } catch {
          /* read-only home: plugins get the path anyway */
        }
        made = true;
      }
      return dir;
    },
  };
}
