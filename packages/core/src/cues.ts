/**
 * Sounds on screens (sdk sound.ts): which of the cues the widgets return and
 * which alerts each screen plays, and when.
 *
 * - A widget's cue plays once per screen, by its id; one more than a minute
 *   old (`at`) doesn't play, and those without `at` that are already there at
 *   a screen's first ask don't either: a restart, or a screen that comes back,
 *   doesn't replay what was said before.
 * - An alert with `sound` plays when it takes a screen over (a new id on top),
 *   if Kiosko first saw it less than a minute ago.
 * - Only on screens whose sound is on (`screen.sound`), never in their quiet
 *   hours (`screen.alerts.quiet`) nor while they are switched off, except a
 *   critical alert. A screen whose device can't play it (a USB panel, a Wi-Fi
 *   screen, an old viewer) is simply not told.
 *
 * What is remembered is per screen, for a day after a cue last came.
 */
import { CHIMES, localize, speechLang, type AlertLevel, type AlertSound, type Chime, type Localized, type SoundCue } from '@kiosko/sdk';
import { inQuietHours, type Screen } from './config/model.ts';
import type { DeviceCue } from './devices.ts';

/** A cue, or an alert, older than this when first seen doesn't play. */
export const CUE_MAX_AGE_MS = 60_000;
/** A cue id is remembered this long after it last came. */
export const CUE_FORGET_MS = 24 * 3600_000;
/** At most this many remembered per screen: the most recent are kept. */
export const MAX_CUES_REMEMBERED = 500;
/** At most this many played on a screen at once; the rest are dropped (seen, not played). */
export const MAX_CUES_AT_ONCE = 3;
const MAX_SAY = 200;
const MAX_ID = 120;

/** A screen's sound, with its defaults: off, at 70 %. */
export function screenSound(s: Pick<Screen, 'sound'>): { on: boolean; volume: number } {
  return { on: s.sound?.on === true, volume: s.sound?.volume ?? 70 };
}

/** Whether `screen` plays a sound now: its sound on, and neither its quiet hours nor switched off (unless `critical`). */
export function mayPlay(screen: Pick<Screen, 'sound' | 'alerts'>, now: number, opts: { off?: boolean; critical?: boolean } = {}): boolean {
  if (!screenSound(screen).on) return false;
  if (opts.critical) return true;
  return !opts.off && !inQuietHours(screen.alerts?.quiet, now);
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n).trimEnd() : s);
const isLocalized = (x: unknown): x is Localized => typeof x === 'string' || (!!x && typeof x === 'object' && !Array.isArray(x) && typeof (x as { en?: unknown }).en === 'string');

/** A widget's cue as Kiosko takes it, or null for one that isn't (no id, a chime it doesn't know). */
export function parseCue(raw: unknown): SoundCue | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const id = typeof c.id === 'string' ? c.id.trim() : '';
  if (!id || id.length > MAX_ID) return null;
  if (c.chime !== undefined && c.chime !== null && !CHIMES.includes(c.chime as Chime)) return null;
  if (c.say !== undefined && !isLocalized(c.say)) return null;
  return {
    id,
    ...(typeof c.at === 'number' && Number.isFinite(c.at) ? { at: c.at } : {}),
    ...(c.chime !== undefined ? { chime: c.chime as Chime | null } : {}),
    ...(c.say !== undefined ? { say: c.say as Localized } : {}),
  };
}

/** What a screen is told for a widget's cue: in Kiosko's language, at the screen's volume. Null when it would say nothing. */
export function cueFor(cue: SoundCue, locale: string, volume: number): DeviceCue | null {
  const chime = cue.chime === undefined ? 'dingdong' : cue.chime;
  const say = cue.say === undefined ? '' : clip(oneLine(localize(cue.say, locale)), MAX_SAY);
  if (!chime && !say) return null;
  return { chime, say: say || null, lang: speechLang(locale), volume };
}

/** The chime of an alert of each level. */
const ALERT_CHIMES: Record<AlertLevel, Chime> = { info: 'soft', warn: 'dingdong', critical: 'ding' };

/** What a screen is told for an alert that takes it over: its level's chime, and its title if it speaks. */
export function alertCueFor(a: { level: AlertLevel; title: string; sound?: AlertSound }, locale: string, volume: number): DeviceCue {
  return { chime: ALERT_CHIMES[a.level], say: a.sound === 'speak' ? clip(a.title, MAX_SAY) : null, lang: speechLang(locale), volume };
}

/** The sentence of a screen's sound test. */
export const TEST_SAY: Localized = { en: 'Sound test', es: 'Prueba de sonido', de: 'Tontest', 'zh-Hant': '聲音測試', 'zh-Hans': '声音测试' };

/** What has been played, or found already there, on each screen. */
export class CueBoard {
  /** Per screen: each cue id and when it last came. */
  private readonly seen = new Map<string, Map<string, number>>();
  /** Per screen: the alert last on top (its id), to sound only a new one. */
  private readonly tops = new Map<string, string | null>();

  /**
   * One ask's cues for a screen: those it plays now, in order (at most
   * `MAX_CUES_AT_ONCE`). All are remembered, played or not; `play` false
   * (the screen paused, its sound off) only remembers them.
   */
  take(screenId: string, cues: readonly SoundCue[], now: number, play = true): SoundCue[] {
    let ids = this.seen.get(screenId);
    const first = !ids;
    if (!ids) this.seen.set(screenId, (ids = new Map()));
    const out: SoundCue[] = [];
    for (const c of cues) {
      const was = ids.has(c.id);
      ids.delete(c.id);
      ids.set(c.id, now);
      if (was || !play) continue;
      if (c.at !== undefined ? now - c.at > CUE_MAX_AGE_MS : first) continue;
      out.push(c);
    }
    while (ids.size > MAX_CUES_REMEMBERED) ids.delete(ids.keys().next().value!);
    return out.slice(-MAX_CUES_AT_ONCE);
  }

  /**
   * The alert on top of a screen now (or none): the one to sound, if it has
   * just taken it over and is new (first seen less than a minute ago).
   */
  top<A extends { id: string; since: number; sound?: AlertSound }>(screenId: string, top: A | null, now: number): A | null {
    const was = this.tops.get(screenId);
    this.tops.set(screenId, top?.id ?? null);
    if (!top?.sound || top.id === was) return null;
    return now - top.since <= CUE_MAX_AGE_MS ? top : null;
  }

  /** Forgets cues that stopped coming a day ago, and screens that are gone. */
  prune(now: number, screens: ReadonlySet<string>): void {
    for (const id of this.seen.keys()) if (!screens.has(id)) this.seen.delete(id);
    for (const id of this.tops.keys()) if (!screens.has(id)) this.tops.delete(id);
    for (const ids of this.seen.values()) for (const [id, at] of ids) if (now - at > CUE_FORGET_MS) ids.delete(id);
  }
}
