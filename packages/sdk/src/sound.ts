/**
 * Sound on screens that can play it (browser screens: a TV, a tablet, a
 * phone; docs/browser-screens.md, "Sound"): a short chime and, if asked, a
 * sentence read aloud by the browser's own speech, in the screen's language.
 * USB panels and Wi-Fi screens have no speaker: they ignore it.
 *
 * Two things ask for one: an alert with `sound` (plugin.ts `Alert`), when it
 * takes a screen over, and a widget's `cues` (plugin.ts `WidgetDefinition`),
 * for an event on that widget's screens: the waiting room's new call. Each
 * screen plays it only if its sound is on (`screen.sound`), at its volume,
 * and never in its quiet hours (critical alerts excepted).
 */
import type { Localized } from './i18n.ts';

/** The chimes a screen plays, made by the viewer itself (no sound files). */
export const CHIMES = ['ding', 'dingdong', 'soft'] as const;
export type Chime = (typeof CHIMES)[number];

/** A sound a widget asks for (see `WidgetDefinition.cues`). */
export interface SoundCue {
  /**
   * Stable for one event (`call-A-042-2`, the second call of A-042): each
   * screen plays an id once. A new event needs a new id.
   */
  id: string;
  /**
   * When the event happened (epoch ms). A cue more than a minute old is not
   * played: a restart, or a screen that comes back, doesn't replay what was
   * said before. Without it, Kiosko counts from when it first sees the cue,
   * and cues it finds already there when it starts are not played.
   */
  at?: number;
  /** Which chime; `null` for none (only the sentence). Default `dingdong`. */
  chime?: Chime | null;
  /**
   * A short sentence to read aloud, in the screen's language: "Ticket A
   * forty-two, room three". Never a person's name: the room hears it.
   * Without it, only the chime.
   */
  say?: Localized;
}

/** How an alert sounds when it takes a screen over: its chime, or its chime and its title read aloud. */
export type AlertSound = 'chime' | 'speak';

/** The language tag a browser's speech wants for one of Kiosko's languages (`zh-Hant` → `zh-TW`). */
export function speechLang(locale: string): string {
  if (/^zh-(Hant|TW|HK|MO)/i.test(locale)) return /HK|MO/i.test(locale) ? 'zh-HK' : 'zh-TW';
  if (/^zh/i.test(locale)) return 'zh-CN';
  return locale;
}
