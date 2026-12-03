/**
 * The colour theme by time of day (`Config.themeSchedule`, `Screen.themeSchedule`):
 * a list of switch points, each a time of the day and the theme that starts
 * then. The theme shown is the one of the latest point at or before now; before
 * the first point of a day, the last one of the day before still holds (the
 * list wraps across midnight).
 *
 * A point's `at` is a local time, `HH:MM` (24 h), or the sun's: `sunrise` or
 * `sunset`, with an optional offset in minutes (`sunset+30`, `sunrise-15`),
 * computed for the config's `location` (weather-astro's NOAA equation). With
 * no location, sunrise is taken as 07:00 and sunset as 20:00, and so on a day
 * when the sun doesn't rise or set (near the poles).
 *
 * Which theme a screen gets, first that applies:
 *   1. its own `themeSchedule` (a valid point at least);
 *   2. its own fixed `theme`;
 *   3. on a screen of few colours (e-ink), the `ink` theme (`inkTheme`);
 *   4. the config's `themeSchedule`;
 *   5. the config's `theme`.
 *
 * Pure (no Node), so the editor shows "now … next change at …" with the same
 * code. `ThemeClock` keeps what it worked out until the next switch point, so
 * painting a frame costs a map lookup, not the sun's equation.
 */
import { sunTimes } from '@loksly/weather-astro/sun';
import { THEMES } from '@kiosko/sdk/theme';

/** One switch point: from `at` on, `theme` (a theme id). */
export interface ThemePoint {
  at: string;
  theme: string;
}

/** Where the sun is worked out for (the config's `location`). */
export interface SunPlace {
  latitude: number;
  longitude: number;
}

/** Sunrise and sunset, in minutes after midnight, when there is no location (or no sunrise that day). */
export const SUN_FALLBACK = { sunrise: 7 * 60, sunset: 20 * 60 } as const;
/** The largest offset from sunrise or sunset, in minutes (12 h). */
export const MAX_SUN_OFFSET = 720;
/** What `at` accepts: `HH:MM`, or `sunrise`/`sunset` with an optional ±minutes offset up to 720. */
export const THEME_AT_PATTERN = '^(?:([01][0-9]|2[0-3]):[0-5][0-9]|(sunrise|sunset)([+-]([0-9]{1,2}|[1-6][0-9]{2}|7[01][0-9]|720))?)$';
const AT = new RegExp(THEME_AT_PATTERN);

export type ParsedAt = { kind: 'time'; minutes: number } | { kind: 'sunrise' | 'sunset'; offset: number };

/** `at` taken apart; null when it isn't one of the accepted forms. */
export function parseAt(at: unknown): ParsedAt | null {
  if (typeof at !== 'string') return null;
  const s = at.trim();
  if (!AT.test(s)) return null;
  if (s.startsWith('sun')) {
    const kind = s.startsWith('sunrise') ? 'sunrise' : 'sunset';
    const rest = s.slice(kind.length);
    return { kind, offset: rest ? Number(rest) : 0 };
  }
  return { kind: 'time', minutes: Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) };
}

/** Back to the config's form: `07:30`, `sunset`, `sunset+30`, `sunrise-15`. */
export function formatAt(p: ParsedAt): string {
  if (p.kind === 'time') return `${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}`;
  const o = Math.max(-MAX_SUN_OFFSET, Math.min(MAX_SUN_OFFSET, Math.round(p.offset)));
  return o ? `${p.kind}${o > 0 ? '+' : ''}${o}` : p.kind;
}

const KNOWN = new Set(THEMES.map((t) => t.id));
/** Whether `id` names one of Kiosko's themes. */
export const isThemeId = (id: unknown): id is string => typeof id === 'string' && KNOWN.has(id);

/** The points that count: a usable `at` and a known theme, in the list's order. */
export function validPoints(schedule: unknown): { at: ParsedAt; theme: string }[] {
  if (!Array.isArray(schedule)) return [];
  return schedule.flatMap((p) => {
    if (!p || typeof p !== 'object') return [];
    const at = parseAt((p as ThemePoint).at);
    const theme = (p as ThemePoint).theme;
    return at && isThemeId(theme) ? [{ at, theme }] : [];
  });
}

/** Whether a schedule has a point that follows the sun. */
export function usesSun(schedule: unknown): boolean {
  return validPoints(schedule).some((p) => p.at.kind !== 'time');
}

/** What a schedule says at a moment. */
export interface ScheduleState {
  /** The theme now. */
  theme: string;
  /** When it started (the switch point that holds now). */
  since: number;
  /** The next switch to another theme, if the schedule has more than one theme. */
  next: { at: number; theme: string } | null;
  /** The next switch point of any kind: until then this answer holds. */
  until: number;
  /** A point follows the sun with no location to work it out (07:00 and 20:00 were used). */
  sunGuessed: boolean;
}

const plain = (p: SunPlace | null | undefined): SunPlace | null =>
  p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) ? { latitude: p.latitude, longitude: p.longitude } : null;

/**
 * The schedule at `now` (local time of this machine): the theme of the latest
 * point at or before it, the next change and until when this holds. Null with
 * no valid point (the caller falls back to the fixed theme).
 */
export function scheduleAt(schedule: unknown, now: number, place?: SunPlace | null): ScheduleState | null {
  const points = validPoints(schedule);
  if (!points.length) return null;
  const where = plain(place);
  const today = new Date(now);
  const sunGuessed = !where && points.some((p) => p.at.kind !== 'time');
  // Two days either side: an offset of up to 12 h moves a point into the next or the previous day.
  const all: { at: number; theme: string; i: number }[] = [];
  for (let d = -2; d <= 2; d++) {
    const y = today.getFullYear(), m = today.getMonth(), day = today.getDate() + d;
    // Noon of that local day: its UTC day is the same one in every time zone from -12 to +12.
    const sun = where && points.some((p) => p.at.kind !== 'time') ? sunTimes(new Date(y, m, day, 12), where.latitude, where.longitude) : null;
    points.forEach((p, i) => {
      let minutes: number;
      if (p.at.kind === 'time') minutes = p.at.minutes;
      else {
        const base = sun ? Math.round((p.at.kind === 'sunrise' ? sun.rise : sun.set) * 60) : SUN_FALLBACK[p.at.kind];
        minutes = base + p.at.offset;
      }
      // Wall-clock time of that day (DST included); minutes past 24 h roll into the next day.
      all.push({ at: new Date(y, m, day, 0, minutes).getTime(), theme: p.theme, i });
    });
  }
  all.sort((a, b) => a.at - b.at || a.i - b.i);
  let k = -1;
  for (let j = 0; j < all.length && all[j]!.at <= now; j++) k = j;
  const cur = all[Math.max(0, k)]!;
  const after = all.slice(k + 1);
  const change = after.find((p) => p.theme !== cur.theme);
  return {
    theme: cur.theme,
    since: k >= 0 ? cur.at : -Infinity,
    next: change ? { at: change.at, theme: change.theme } : null,
    until: after[0]?.at ?? now + 86_400_000,
    sunGuessed,
  };
}

/**
 * `scheduleAt`, remembered until its next switch point: what a runner asks on
 * every frame. Keyed by the schedule and the place, so an edit or a new
 * location is worked out again; a few entries at most.
 */
export class ThemeClock {
  private memo = new Map<string, ScheduleState | null>();

  at(schedule: readonly ThemePoint[] | undefined, now: number, place?: SunPlace | null): ScheduleState | null {
    if (!schedule?.length) return null;
    const key = JSON.stringify([schedule, usesSunCached(schedule) ? plain(place) : null]);
    const hit = this.memo.get(key);
    if (hit === null) return null;
    if (hit && now >= hit.since && now < hit.until) return hit;
    const s = scheduleAt(schedule, now, place);
    this.memo.delete(key);
    this.memo.set(key, s);
    while (this.memo.size > 8) this.memo.delete(this.memo.keys().next().value!);
    return s;
  }
}

const sunny = new WeakMap<readonly ThemePoint[], boolean>();
function usesSunCached(s: readonly ThemePoint[]): boolean {
  let v = sunny.get(s);
  if (v === undefined) sunny.set(s, (v = usesSun(s)));
  return v;
}

/** The config's side of it. */
export interface ThemeSettings {
  theme: string;
  themeSchedule?: ThemePoint[] | undefined;
  location?: SunPlace | undefined;
  /** For the colours of rises and falls (`trendTheme`): the language, and `risesIn`. */
  locale?: string | undefined;
  risesIn?: string | undefined;
}

/** A screen's side of it. */
export interface ScreenThemeSettings {
  theme?: string | undefined;
  themeSchedule?: ThemePoint[] | undefined;
}

/**
 * The theme a screen shows at `now`, by id (`ink`: the ink theme, made for the
 * screen's colours), with where it comes from and until when it holds (the
 * next switch point; null: until the config changes). `limited`: a screen of
 * few colours. Without a screen: the config's.
 */
export function themeChoice(cfg: ThemeSettings, screen: ScreenThemeSettings | null, limited: boolean, now: number, clock: ThemeClock = SHARED): { id: string; from: 'screenSchedule' | 'screen' | 'ink' | 'schedule' | 'config'; state: ScheduleState | null; until: number | null } {
  const own = screen ? clock.at(screen.themeSchedule, now, cfg.location) : null;
  if (own) return { id: own.theme, from: 'screenSchedule', state: own, until: own.until };
  if (screen?.theme) return { id: screen.theme, from: 'screen', state: null, until: null };
  if (screen && limited) return { id: 'ink', from: 'ink', state: null, until: null };
  const all = clock.at(cfg.themeSchedule, now, cfg.location);
  if (all) return { id: all.theme, from: 'schedule', state: all, until: all.until };
  return { id: cfg.theme, from: 'config', state: null, until: null };
}

const SHARED = new ThemeClock();
