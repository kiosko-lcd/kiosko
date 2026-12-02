/**
 * Touch (docs/es/estudio-tactil.md): what a tap on a screen does, worked out
 * from what was on its glass when the finger went down.
 *
 * The screen says where (in pixels of the frame it showed) and which frame.
 * A screen's runner keeps what each frame it handed to its device showed (a
 * page and what each tile of it showed, an alert, an interlude, black) for
 * a few seconds, with when it reached the glass (`GlassRing`). With that,
 * `decideTap` goes through the steps of §3.1 in order:
 *
 *   1. (the runtime) taps off, the screen switched off, too many taps;
 *   2. an alert: dismissed (a critical one, at the second tap within 3 s);
 *   3. asleep, or dimmed for the night: woken;
 *   4. an interlude: cut;
 *   5. the tile under the finger: the next widget of its stack;
 *   6. the next page.
 *
 * And the change window (§3.5): what changed by itself less than `settleMs`
 * before the finger went down is not acted on. A page or a widget of a stack
 * that turned comes back; an alert that just came, or what is left after one
 * went, an interlude ended or the screen woke, is left alone. A change that
 * a tap made does not count: whoever tapped saw it coming.
 *
 * Pure.
 */
import type { PxRect } from './layout/grid.ts';
import type { ScreenTouch } from './config/model.ts';

/** What a tap did. */
export type TapResult = 'ignored' | 'alert' | 'wake' | 'interlude' | 'stack' | 'page';

/** Why a tap did nothing. */
export type TapIgnored =
  /** The screen takes no taps (`touch.mode: off`, or it is disabled). */
  | 'off'
  /** Switched off on purpose (Home Assistant, the API): a finger doesn't switch it on. */
  | 'switchedOff'
  /** Its panel is missing. */
  | 'paused'
  /** Too soon after the last one, or more than `TAPS_PER_SECOND`. */
  | 'debounce'
  | 'rate'
  /** Nothing painted yet. */
  | 'noFrame'
  /** The frame touched is not kept any more: better nothing than something the person didn't see. */
  | 'late'
  /** The point is not on the frame. */
  | 'outside'
  /** What it lands on changed by itself just before the finger went down (§3.5). */
  | 'settle'
  /** `touch.alerts: none`. */
  | 'alertsOff'
  | 'notDismissible'
  /** An interlude played from the Play page. */
  | 'playing'
  /** Kiosko's boot animation or its first run's card. */
  | 'welcome'
  /** A black screen with nothing to wake. */
  | 'black'
  /** Only one page: nowhere to go. */
  | 'onePage'
  /** The screen's thread did not answer. */
  | 'busy';

/** What a tap did, for the log and the editor. */
export interface TapOutcome {
  result: TapResult;
  /** Why it did nothing (`ignored`). */
  why?: TapIgnored;
  /** When it came (ms since the epoch). */
  at: number;
  /** Where, on the page (the picture the editor shows): the turn and the anti burn-in shift undone. */
  x?: number;
  y?: number;
  /** The tile it landed on. */
  tile?: string;
  /** `stack`: the widget the tile showed and the one it shows now. `page`: the page shown and the one shown now. */
  from?: string | null;
  to?: string;
  /** It brought back what was there before a change by itself (§3.5). */
  back?: boolean;
  /** `alert`: which; `confirm`, the first tap on a critical one (one more within `CONFIRM_MS` dismisses it). */
  alert?: string;
  confirm?: boolean;
  /** Until when what it chose stays (stack, page, wake, the confirmation). */
  until?: number;
}

/** A tap as the runner gets it. */
export interface TapInput {
  x: number;
  y: number;
  /**
   * Where `x`, `y` are: `frame`, pixels of the frame as the device got it
   * (turned for the panel when Kiosko turns it); `page`, the picture the
   * editor shows (not turned).
   */
  space: 'frame' | 'page';
  /** The frame on the glass when the finger went down: the device's number for it (`Device.seq`). */
  seq?: number;
  /** Or the editor's (`FrameInfo.at`). Neither: the latest. */
  frameAt?: number;
  /** When the finger went down, on Kiosko's clock. */
  downAt: number;
  /** The screen is dimmed for the night (a remote screen's backlight): the tap wakes it. */
  dimmed?: boolean;
}

/** A tile of a frame: where it was and what it showed. */
export type TileHit = { id: string; rect: PxRect; shown: string | null; pool?: string[] };

/** What a frame showed, as far as a tap is concerned. */
export interface FrameLook {
  kind: 'page' | 'alert' | 'interlude' | 'sleep' | 'black';
  page: string | null;
  alert?: { id: string; critical: boolean; dismissible: boolean };
  interlude?: { type: string; play: boolean };
  tiles: readonly TileHit[];
  /** The anti burn-in shift its tiles were painted with. */
  shift: { x: number; y: number };
  /** The page's size, and the turn Kiosko painted it at for the panel. */
  width: number;
  height: number;
  turn: number;
  /** Taps attended on the screen so far: a change between two frames with the same count came by itself. */
  taps: number;
}

/** A frame handed to the device. */
export interface GlassRecord {
  /** The device's number for it (`Device.seq`), or the runner's own when the device has none. */
  seq: number;
  look: FrameLook;
  handedAt: number;
  /** When the device's `send` ended; null: not yet. */
  sentAt: number | null;
  /** The editor's frame (`FrameInfo.at`) it goes with. */
  infoAt: number;
}

/** How long the frames handed to a screen are kept (beyond its `settleMs`). */
export const RING_MS = 2_000;
/** A critical alert's second tap must come this soon. */
export const CONFIRM_MS = 3_000;
/** Taps closer than this on a screen are one; and no more than this many a second. */
export const TAP_GAP_MS = 150;
export const TAPS_PER_SECOND = 4;

/** What a critical alert says after its first tap, in the screen's language. */
export const TAP_AGAIN = { en: 'Tap again to dismiss', es: 'Toca otra vez para descartar', de: 'Zum Schließen erneut tippen', 'zh-Hant': '再輕觸一次即可關閉', 'zh-Hans': '再轻触一次即可关闭' };

/**
 * The frames handed to a screen's device lately, oldest first: those handed
 * in the last `keepMs`, and the one before them (it was on the glass then;
 * on a page that doesn't change it is the only one, kept however old).
 */
export class GlassRing {
  private list: GlassRecord[] = [];
  keepMs: number;
  private readonly max: number;
  constructor(keepMs = RING_MS, max = 600) {
    this.keepMs = keepMs;
    this.max = max;
  }
  get records(): readonly GlassRecord[] {
    return this.list;
  }
  push(r: GlassRecord): GlassRecord {
    this.list.push(r);
    this.prune(r.handedAt);
    return r;
  }
  prune(now: number): void {
    const cut = now - this.keepMs;
    let i = 0;
    while (i + 1 < this.list.length && this.list[i + 1]!.handedAt <= cut) i++;
    if (i) this.list.splice(0, i);
    if (this.list.length > this.max) this.list.splice(0, this.list.length - this.max);
  }
  /** The frame the device numbered `seq` (the newest, if two have it: a device that skipped an equal frame); -1: gone. */
  indexOf(seq: number): number {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i]!.seq === seq) return i;
    return -1;
  }
  /** The newest frame that goes with the editor's frame `at`; -1: none. */
  indexAt(at: number): number {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i]!.infoAt === at) return i;
    return -1;
  }
  clear(): void {
    this.list = [];
  }
}

/** Taps too close together on one screen (a bouncing finger, a sticky screen) count once, and no more than `TAPS_PER_SECOND`. */
export class TapGate {
  private times: number[] = [];
  admit(now: number): 'ok' | 'debounce' | 'rate' {
    const last = this.times[this.times.length - 1];
    if (last !== undefined && now - last < TAP_GAP_MS && now >= last) return 'debounce';
    this.times = this.times.filter((t) => now - t < 1000 && t <= now);
    if (this.times.length >= TAPS_PER_SECOND) return 'rate';
    this.times.push(now);
    return 'ok';
  }
}

/**
 * A point of a frame on the page it shows: the turn Kiosko painted it at
 * undone (in `frame` space), then the anti burn-in shift. Null when it is
 * not on the frame.
 */
export function toPage(x: number, y: number, look: Pick<FrameLook, 'width' | 'height' | 'turn' | 'shift'>, space: 'frame' | 'page'): { x: number; y: number } | null {
  const W = look.width, H = look.height;
  const turn = space === 'frame' ? (((look.turn % 360) + 360) % 360) : 0;
  const swap = turn === 90 || turn === 270;
  const fw = swap ? H : W, fh = swap ? W : H;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= fw || y >= fh) return null;
  // The compositor turns the page about its centre (`composePage`'s `rotate`): back the other way.
  const p = turn === 90 ? { x: y, y: H - x } : turn === 180 ? { x: W - x, y: H - y } : turn === 270 ? { x: W - y, y: x } : { x, y };
  return { x: p.x - look.shift.x, y: p.y - look.shift.y };
}

/** The tile of `look` under a page point, if any. */
export function tileAt(look: Pick<FrameLook, 'tiles'>, p: { x: number; y: number }): TileHit | null {
  return look.tiles.find((t) => p.x >= t.rect.x && p.x < t.rect.x + t.rect.w && p.y >= t.rect.y && p.y < t.rect.y + t.rect.h) ?? null;
}

/** What the runner has when a tap comes. */
export interface TapScene {
  /** The frames kept, oldest first, and which one was touched (-1: gone). */
  records: readonly GlassRecord[];
  index: number;
  /** When a frame reached the glass. */
  glassAt: (r: GlassRecord) => number;
  touch: Required<ScreenTouch>;
  now: number;
  /** The alert on the screen now, the interlude playing now. */
  alert: { id: string; critical: boolean; dismissible: boolean } | null;
  interlude: { type: string; play: boolean } | null;
  /** A critical alert's first tap, waiting for the second. */
  confirm: { alert: string; until: number } | null;
  /** The pages a tap goes through, in order (see `tapPages`). */
  pages: readonly string[];
}

export type TapDecision = (
  | { do: 'ignore'; why: TapIgnored }
  /** `dismiss` false: the first tap on a critical alert. */
  | { do: 'alert'; alert: string; dismiss: boolean }
  | { do: 'wake' }
  | { do: 'interlude' }
  | { do: 'stack'; tile: string; from: string; to: string; back: boolean }
  | { do: 'page'; from: string | null; to: string; back: boolean; tile?: string }
) & { x?: number; y?: number };

/**
 * What a tap does (§3.1), by what was on the glass when the finger went down
 * (`scene.records[scene.index]`) and what the screen has now.
 */
export function decideTap(input: Pick<TapInput, 'x' | 'y' | 'space' | 'downAt' | 'dimmed'>, s: TapScene): TapDecision {
  const ignore = (why: TapIgnored, p?: { x: number; y: number }): TapDecision => ({ do: 'ignore', why, ...(p ? { x: p.x, y: p.y } : {}) });
  const rec = s.records[s.index];
  if (!rec) return ignore(s.records.length ? 'late' : 'noFrame');
  const look = rec.look;
  const p = toPage(input.x, input.y, look, input.space);
  if (!p) return ignore('outside');
  const at = { x: Math.round(p.x), y: Math.round(p.y) };
  /**
   * The frames before the touched one that looked the same (`same`): if
   * they came by themselves less than `settleMs` before the finger went
   * down, the frame before them (what was there); else null.
   */
  const changed = (same: (r: GlassRecord) => boolean): GlassRecord | null => {
    let j = s.index;
    while (j > 0 && same(s.records[j - 1]!)) j--;
    const first = s.records[j]!;
    const before = j > 0 ? s.records[j - 1]! : null;
    if (!before || before.look.taps !== first.look.taps) return null;
    return input.downAt - s.glassAt(first) < s.touch.settleMs ? before : null;
  };

  // 2. An alert: dismissed, unless it just came (not read yet).
  if (look.kind === 'alert' && look.alert) {
    const a = look.alert;
    if (s.touch.alerts === 'none') return ignore('alertsOff', at);
    // Gone, or another one over it, since: what is there now was not seen.
    if (s.alert?.id !== a.id) return ignore('settle', at);
    if (changed((r) => r.look.kind === 'alert' && r.look.alert?.id === a.id)) return ignore('settle', at);
    if (!a.dismissible) return ignore('notDismissible', at);
    const second = s.confirm?.alert === a.id && s.now < s.confirm.until;
    return { do: 'alert', alert: a.id, dismiss: !a.critical || second, ...at };
  }
  // One came after the finger went down: not read yet.
  if (s.alert) return ignore(s.touch.alerts === 'none' ? 'alertsOff' : 'settle', at);

  // 3. Asleep (black, every widget idle) or dimmed for the night: awake, and nothing else (nobody knows what they tap on a black screen).
  if (look.kind === 'sleep' || input.dimmed) return { do: 'wake', ...at };

  // 4. An interlude: cut short, unless someone plays it (the Play page).
  if (look.kind === 'interlude' && look.interlude) {
    const i = look.interlude;
    if (i.play || s.interlude?.play) return ignore('playing', at);
    if (i.type.startsWith('kiosko/')) return ignore('welcome', at);
    // Over already, or another one: what is left was not seen.
    if (s.interlude?.type !== i.type) return ignore('settle', at);
    return { do: 'interlude', ...at };
  }
  if (s.interlude) return ignore(s.interlude.play ? 'playing' : 'settle', at);
  if (look.kind !== 'page' || !look.page) return ignore('black', at);
  const page = look.page;

  // The page itself came by itself just now: the one before comes back (an alert gone, an interlude over, a screen awake: nothing).
  const pageBefore = changed((r) => r.look.kind === 'page' && r.look.page === page);
  if (pageBefore) {
    if (pageBefore.look.kind === 'page' && pageBefore.look.page) return { do: 'page', from: page, to: pageBefore.look.page, back: true, ...at };
    return ignore('settle', at);
  }

  // 5. The tile: the widget before a turn by itself comes back; else the next of its stack.
  const tile = tileAt(look, p);
  if (tile?.shown) {
    const shown = tile.shown;
    const showing = (r: GlassRecord) => r.look.tiles.find((x) => x.id === tile.id)?.shown ?? null;
    const tileBefore = changed((r) => r.look.kind === 'page' && r.look.page === page && showing(r) === shown);
    const was = tileBefore?.look.kind === 'page' && tileBefore.look.page === page ? showing(tileBefore) : null;
    if (was) return { do: 'stack', tile: tile.id, from: shown, to: was, back: true, ...at };
    const pool = tile.pool ?? [];
    if (pool.length > 1) {
      const i = pool.indexOf(shown);
      return { do: 'stack', tile: tile.id, from: shown, to: pool[(i + 1) % pool.length]!, back: false, ...at };
    }
  }

  // 6. The next page.
  const i = s.pages.indexOf(page);
  const to = s.pages.length > 1 ? s.pages[(i + 1) % s.pages.length]! : undefined;
  if (!to || to === page) return ignore('onePage', at);
  return { do: 'page', from: page, to, back: false, ...(tile ? { tile: tile.id } : {}), ...at };
}

/** A tap's outcome in a line, for the log. */
export function describeTap(o: TapOutcome): string {
  const where = o.x !== undefined ? ` at ${o.x},${o.y}${o.tile ? ` (${o.tile})` : ''}` : '';
  const until = o.until ? ` for ${Math.round((o.until - o.at) / 1000)} s` : '';
  switch (o.result) {
    case 'ignored':
      return `tap${where} ignored: ${o.why ?? '?'}`;
    case 'alert':
      return o.confirm ? `tap${where}: alert ${o.alert} asks for a second tap` : `tap${where}: alert ${o.alert} dismissed`;
    case 'wake':
      return `tap${where}: awake${until}`;
    case 'interlude':
      return `tap${where}: interlude cut short`;
    case 'stack':
      return `tap${where}: ${o.back ? 'back to' : 'next widget,'} ${o.to}${until}`;
    case 'page':
      return `tap${where}: ${o.back ? 'back to page' : 'page'} ${o.to}${until}`;
  }
}
