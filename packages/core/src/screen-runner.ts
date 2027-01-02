/**
 * A screen's runner: paints its pages when something visible changes, plays
 * its interludes and its widgets' animations, shows the alert that has it,
 * and sends each frame to its panel. It runs on the main thread (inside the
 * Runtime) or in a thread of its own (see threads/); either way through a
 * `RunnerHost`, which gives it the config, the plugins and the data.
 */
import { PAD_KEYS, createFormatters, errorMessage, isLimitedColor, localize, validate, type DeviceInput, type PadEvent, type TapResult, type Theme } from '@kiosko/sdk';
import { pixelShift } from '@loksly/lcd-canvas-kit';
import type { Canvas } from '@napi-rs/canvas';
import { alertIntensity, alertStepMs, paintAlert } from './alert-paint.ts';
import type { ShownAlert } from './alerts.ts';
import { AnimationScheduler, type DueAnimation } from './animation.ts';
import { composePage, rotateCanvas, type Animatable, type ComposeResult, type TileCache, type TileSize } from './compositor.ts';
import { legibleCjkPx, paintTurn, screenTouch, whenMatches, type Config, type Page, type Screen } from './config/model.ts';
import { choosePage, inRotation, type ContextPick } from './context.ts';
import { CONFIRM_MS, GlassRing, MAX_VIEW_BYTES, MAX_VIEW_MS, RING_MS, TAP_AGAIN, TAP_TIMEOUT_MS, VIEW_MS, decideTap, type FrameLook, type GlassRecord, type TapDecision, type TapInput, type TapOutcome } from './touch.ts';
import type { TurnMemos } from './layout/stack.ts';
import { builtinDefinition, encodeFor, type Device } from './devices.ts';
import { planParts, type FramePart, type FrameUpdate, type PartsPlan, type Rect } from './frame-parts.ts';
import { BUILTIN_OUTPUT, outputFor, screenThemeAt, type OutputSpec } from './device-plugins.ts';
import { ThemeClock } from './config/theme-schedule.ts';
import { encodePng, pack, quantize, unpackToRgba, unwrapFrame, wrapFrame, type WireFrame } from './frame-adapt.ts';
import { CANVAS, baseContext, kit, resolveLocale, type LogFn } from './env.ts';
import { offersSetup } from './config/starter.ts';
import { BOOT_FPS, BOOT_MS, BOOT_STILL_MS, CARD_EVERY_MS, CARD_MS, FIRST_CARD_MS, acquireBootSprite, cardUrl, loadCardSprite, paintBoot, paintCard, welcomeDue } from './welcome.ts';
import { registerFonts, setFontLocale } from './fonts.ts';
import { FrameStats, type ScreenFrameStats } from './frame-stats.ts';
import type { Registry } from './registry.ts';

export interface FrameInfo {
  screenId: string;
  pageId: string | null;
  at: number;
  /**
   * JPEG of the logical (unrotated) frame, for the editor: encoded only if
   * someone asks for it. Encoding every frame as PNG "just in case" was ~80%
   * of the daemon's CPU.
   */
  image: () => Buffer | Promise<Buffer>;
  tiles: ComposeResult['tiles'];
  interlude: string | null;
  /** Type of the widget whose animation is playing (a frame of it), if any. */
  animation?: string;
  /** Id of the alert that has the screen (see alerts.ts), if any. */
  alert?: string;
  sleeping: boolean;
}

/** How often each screen looks whether it has something to paint. */
export const TICK_MS = 250;
/** After a theme switch, the page is painted once more this soon: the tiles of isolated plugins get their new picture from their process. */
export const THEME_SETTLE_MS = 300;
/** An interlude being played ends after this long without a button pressed. */
export const PLAY_IDLE_MS = 60_000;

/**
 * The editor's picture of a frame, encoded only if the editor asks for it.
 * `turned` frames were painted the panel's way round: the editor wants them
 * the page's way, so they are turned back then (and only then).
 */
function lazyJpeg(c: Canvas, turned = 0): () => Buffer {
  let b: Buffer | null = null;
  return () => (b ??= (turned ? rotateCanvas(c, (360 - turned) % 360) : c).toBuffer('image/jpeg', 88));
}

/**
 * The editor's picture of an animation frame, made only if it asks for it
 * from what was sent to the panel: the canvas it was painted on is painted
 * over by the next frames (see `FrameCanvases`).
 */
function lazyFromFrame(out: Buffer, kind: 'png' | 'jpeg', turned = 0, spec: OutputSpec = BUILTIN_OUTPUT): () => Promise<Buffer> {
  let b: Promise<Buffer> | null = null;
  const make = async () => {
    // A screen of few colours: what it shows, dithered, as it went (see frame-adapt.ts).
    const wire = spec.wrap ? unwrapFrame(out) : null;
    if (wire && wire.format !== 'jpeg' && wire.format !== 'png') {
      const c = CANVAS.createCanvas(wire.width, wire.height);
      const g = c.getContext('2d');
      const img = g.createImageData(wire.width, wire.height);
      img.data.set(unpackToRgba(wire.data, wire.format, wire.width, wire.height, spec.color));
      g.putImageData(img, 0, 0);
      return (turned ? rotateCanvas(c, (360 - turned) % 360) : c).toBuffer('image/jpeg', 92);
    }
    const data = wire ? wire.data : out;
    if (!turned && (wire ? wire.format : kind) === 'jpeg') return data;
    const img = await CANVAS.loadImage(data);
    const c = CANVAS.createCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    return (turned ? rotateCanvas(c, (360 - turned) % 360) : c).toBuffer('image/jpeg', 88);
  };
  return () => (b ??= make());
}

/**
 * The canvases a screen paints its frames on, reused from one frame to the
 * next: a new 1920×462 canvas (3.5 MB outside V8's heap) for every frame
 * kept V8's garbage collector busy, some 2.4 % of a core with three
 * screens. Encoding takes a snapshot of the canvas when it starts and
 * `drawImage` copies what it draws, so a canvas can be painted again as
 * soon as its frame is on its way. The only one that must not be is the
 * frame the editor may still ask for (`FrameInfo.image` paints it lazily):
 * `take` never gives that one, so there are two of each size.
 */
/** A pull screen painted again while a tile asks to be painted this soon (a picture on its way, see `update`)… */
export const PULL_SETTLE_MS = 300;
/** …at most this many times, then it is given what there is. */
export const PULL_SETTLE_TRIES = 12;

export class FrameCanvases {
  private pool: Canvas[] = [];
  /** Canvases made so far (tests). */
  made = 0;
  /** A canvas of `w`×`h`, not `keep`; as painted last time (clear it). */
  take(w: number, h: number, keep: Canvas | null = null): Canvas {
    this.pool = this.pool.filter((c) => c.width === w && c.height === h);
    const free = this.pool.find((c) => c !== keep);
    if (free) {
      // The other one goes to the back: they take turns.
      this.pool = [...this.pool.filter((c) => c !== free), free];
      return free;
    }
    const c = CANVAS.createCanvas(w, h);
    this.made++;
    this.pool.push(c);
    if (this.pool.length > 2) this.pool.shift();
    return c;
  }
  clear(): void {
    this.pool = [];
  }
}

/**
 * Encodes on libuv's thread pool, not on the JS thread: a 1920×462 JPEG takes
 * ~35 ms, so two screens playing at 12 fps took most of the only thread there
 * is, and they ended up taking turns (one froze while the other played).
 *
 * Not all of it leaves the thread, though: the canvas records what is drawn
 * on it and only rasterizes it when asked for its pixels, so the call itself
 * blocks while Skia paints (5–20 ms for a busy 1920×462 page). `raster` gets
 * that time: it is painting, not encoding.
 */
function encode(c: Canvas, kind: 'png' | 'jpeg', quality: number, raster?: { ms: number }): Promise<Buffer> {
  const t0 = performance.now();
  const p = kind === 'jpeg' ? c.encode('jpeg', Math.max(1, Math.min(100, quality || 90))) : c.encode('png');
  if (raster) raster.ms += performance.now() - t0;
  return p;
}

/**
 * Animations on a screen whose clock Kiosko knows go ahead of time, each
 * frame with the moment it is shown: this long after they are painted, so
 * the first one is there in time.
 */
export const TIMELINE_LEAD_MS = 250;

/** For the log: when a synchronized animation starts, from now. */
const inSync = (at: number | undefined) => (at === undefined ? '' : `, in sync: starts in ${at - Date.now()} ms`);

/** Waits until `at` (Kiosko's clock), looking at `abort` every 100 ms at most. False when it aborted. */
async function waitUntil(at: number, abort: () => boolean): Promise<boolean> {
  while (Date.now() < at) {
    if (abort()) return false;
    await new Promise((r) => setTimeout(r, Math.min(100, at - Date.now())));
  }
  return true;
}

/** Lowest JPEG quality `encodeFit` goes down to. */
const MIN_FIT_QUALITY = 20;

/**
 * Encodes a frame no bigger than `maxBytes`: when the JPEG at `quality` is
 * over it, tries lower qualities (10 at a time, down to 20) until one fits.
 * LY panels drop frames over ~500 KB and keep showing the previous one, so a
 * photo-heavy page at quality 100 looked frozen. `over` says nothing fitted.
 */
export async function encodeFit(c: Canvas, kind: 'png' | 'jpeg', quality: number, maxBytes: number, raster?: { ms: number }): Promise<{ out: Buffer; quality: number; over: boolean }> {
  const q0 = Math.max(1, Math.min(100, quality || 90));
  let out = await encode(c, kind, q0, raster);
  if (kind !== 'jpeg' || !(maxBytes > 0) || out.length <= maxBytes) return { out, quality: q0, over: false };
  let q = q0;
  while (q > MIN_FIT_QUALITY) {
    q = Math.max(MIN_FIT_QUALITY, q - 10);
    out = await encode(c, kind, q);
    if (out.length <= maxBytes) return { out, quality: q, over: false };
  }
  return { out, quality: q, over: true };
}

const kb = (n: number) => `${Math.round(n / 1000)} KB`;

/**
 * What a screen's runner needs from whoever runs it: the Runtime on the main
 * thread, or a screen's own thread (see threads/), which keeps a copy of the
 * data the screen shows.
 */
export interface RunnerHost {
  readonly config: Config;
  readonly registry: Registry;
  readonly demoMode: boolean;
  /** How many animations play together on a screen (see animation.ts). */
  readonly maxConcurrent: number;
  /** An interlude being played from the Play page ends after this long without a button. */
  readonly playIdleMs: number;
  /** Whether screens show the boot animation and the first run's card (welcome.ts); off in tests and the demo. */
  readonly welcome: boolean;
  /** The editor's real address, when known (see Runtime.editorUrl). */
  readonly editorUrl?: string | undefined;
  /** When Kiosko started: the boot animation only plays soon after. */
  readonly startedAt: number;
  log: LogFn;
  rnd: () => number;
  working(now: number): boolean;
  /** Data of a widget instance's own fetch. */
  dataOf(instanceId: string): unknown;
  /** Latest data of shared sources, by type: of the source profile `profile` where it has one (see config/profiles.ts). */
  sourcesOf(types: readonly string[] | undefined, profile?: string | null): Record<string, unknown>;
  /** Whether the instance's fetch, or a source it reads, is failing (it then passes its turn; see compositor's `tileState`). */
  failedOf?(instanceId: string, types: readonly string[] | undefined, profile?: string | null): boolean;
  /** How long a widget took to paint on the panel. */
  paintTime(instance: string, type: string, ms: number, now: number): void;
  /** The boxes of the widgets on the page that fetch at their tile's size (`fetchSize`), as laid out now. */
  tileSizes?(sizes: TileSize[]): void;
  /** A frame painted, for the editor. */
  frame(info: FrameInfo): void;
  /** The page shown changed: what data counts as visible changes too. */
  pageChanged(): void;
  openDevice(screen: Screen, log: (m: string) => void): Device;
  /** Its device says someone touched it (touch.ts): the runtime decides (`Runtime.tap`). */
  deviceInput?(screenId: string, e: DeviceInput): void;
  /** A widget's `tap` asked for fresh data (`refresh`): its fetch, now (the editor's "Refresh"). */
  refreshWidget?(instanceId: string): void;
}

/**
 * What the Runtime does with a screen, painted here (ScreenRunner) or in a
 * thread of its own (ThreadRunner, in threads/thread-runner.ts).
 */
export interface Runner {
  readonly screen: Screen;
  readonly page: Page | null;
  readonly pinned: string | null;
  /** The context page that has the screen now, and why (see context.ts); null: none. */
  readonly context: ContextPick | null;
  readonly off: boolean;
  /** Its panel is not there (presence.ts): nothing is painted until it is back. */
  readonly paused: boolean;
  readonly interlude: { type: string; play: boolean } | null;
  readonly animating: string | null;
  readonly alert: ShownAlert | null;
  readonly lastInfo: FrameInfo | null;
  readonly device: Device;
  readonly stats: { read(now?: number): ScreenFrameStats };
  /** Instance ids and source types on the current page (filled by `Runtime.refreshWanted`). */
  visibleIds: Set<string>;
  sourceTypes: Set<string>;
  update(now: number): Promise<void>;
  reconfigure(screen: Screen): void;
  /** Opens its device again: the plugin that brings it changed (installed, reloaded, removed). */
  reopenDevice(): void;
  /** Forgets every painted tile: a plugin's code changed. */
  invalidate(): void;
  /** Some data changed: repaint if it is on screen. */
  dataChanged(change: { source?: string; instance?: string }): void;
  setAlert(shown: ShownAlert | null, now: number): void;
  /** The panel, for whoever paints the screen next; closing this runner leaves it open. */
  takeDevice(): Device;
  setPinned(pageId: string | null): void;
  setContext(pick: ContextPick | null): void;
  setOff(off: boolean): void;
  /** Pauses the screen while its panel is missing, or resumes it with a fresh, full frame. */
  setPaused(paused: boolean): void;
  playNow(slotId: string, play?: boolean): Promise<void>;
  stopInterlude(): void;
  press(e: PadEvent): boolean;
  /**
   * A tap that went through the runtime's filter (touch.ts): what it does,
   * by what was on the glass when the finger went down. The runtime does
   * what only it can (dismissing the alert everywhere, the backlight).
   */
  tap(input: TapInput): Promise<TapOutcome>;
  /** Paints now (or right after the paint under way), not at the next tick: a tap's answer. */
  paintSoon(): void;
  close(): void;
}

export class ScreenRunner implements Runner {
  device: Device;
  private deviceKey: string;
  private last: Buffer | null = null;
  /**
   * What `last` shows, when it was a page painted all from the tile cache or
   * a black one (see `ComposeResult.sameAs`): a frame with the same look is
   * neither encoded nor sent again. Only good while `last` is that frame.
   */
  private lastLook: { look: string; frame: Buffer } | null = null;
  /**
   * Frames in parts (`Device.parts`, frame-parts.ts): the pixels of the last
   * frame given to the device, to tell what changed. Null: the next one goes
   * whole.
   */
  private partsPrev: { pixels: Uint8ClampedArray; width: number; height: number } | null = null;
  /** Whether the device took parts when last asked: a change starts again with a whole frame. */
  private partsMode = false;
  /**
   * After an animation sent in parts: the area it changed. The next frame
   * sends it again in one piece, which covers every part of the animation,
   * so the driver forgets them (frame-log.ts) instead of keeping them until
   * it asks for a whole frame.
   */
  private partsCover: Rect | null = null;
  lastInfo: FrameInfo | null = null;
  dirty = true;
  private nextAt = 0;
  private busy = false;
  /** Paints of a pull screen in a row while a tile waits for its picture (see `update`). */
  private pullSettles = 0;
  pinned: string | null = null;
  context: ContextPick | null = null;
  private playedSlot = new Map<string, number>();
  interlude: { slotId: string; type: string; stopAt: number; play: boolean } | null = null;
  /** The buttons of whoever plays the interlude now (Play page). */
  private pad: { send(e: PadEvent): void } | null = null;
  /** Switched off from outside (Home Assistant, the API): black until switched on. Not saved. */
  off = false;
  /** Its panel is missing (presence.ts): no composing, painting nor encoding until it is back. */
  paused = false;
  /** An interlude asked for now (the editor, Home Assistant): played as soon as the screen is free. */
  private wanted: string | null = null;
  private wantedPlay = false;
  /** When `fit` last told the log that frames were shrunk, to say it now and then, not every frame. */
  private fitLoggedAt = 0;
  /** Instance ids on the current page, to know if a data change concerns us. */
  visibleIds = new Set<string>();
  sourceTypes = new Set<string>();
  page: Page | null = null;
  /** Rendered tiles reused between frames (see compositor's TileCache). */
  private tiles: TileCache = new Map();
  /** The page frames' canvases, and the animations' (see `FrameCanvases`). */
  readonly canvases = new FrameCanvases();
  private readonly animCanvases = new FrameCanvases();
  /** The canvas `lastInfo` paints its picture from, if it is one of ours: never painted over. */
  private shown: Canvas | null = null;
  /** What each tile showed last, so its rotation doesn't flicker (see `pickTurn`). */
  private turns: TurnMemos = new Map();
  /** The widgets of the last painted page that can animate, and when to ask them (see animation.ts). */
  private animatable: Animatable[] = [];
  private scheduler: AnimationScheduler;
  /** Set while a widget's animation plays: its widget type. */
  animating: string | null = null;
  private closed = false;
  /** The alert that has the screen now, over everything (set by the runtime, see `setAlert`). */
  alert: ShownAlert | null = null;
  /** When the alert on top came up here: it flashes from then. */
  private alertStart = 0;
  /** What the last alert frame showed, so an equal one isn't painted again. */
  private alertKey: string | null = null;
  /** Real fps, paint and encode times (see frame-stats.ts). */
  readonly stats = new FrameStats();
  /** The start went by (the boot animation played, or wasn't due). */
  private booted = false;
  /** The first run's card: the last slot it was shown in, and until when it stays. */
  private cardSlot = -1;
  private cardUntil = 0;
  private cardKey: string | null = null;
  private readonly themeClock = new ThemeClock();
  /** The theme of the last page frame, to tell a switch (see `paint`). */
  private paintedTheme: string | null = null;
  /** What each frame handed to the device showed, for a few seconds: a tap finds there what was under the finger (touch.ts). */
  readonly glass = new GlassRing();
  /** The frames' numbers when the device has none of its own (`Device.seq`). */
  private ownSeq = 0;
  /** What the last page frame showed (an animation's frames show the same tiles). */
  private pageLook: FrameLook | null = null;
  /** Taps attended so far (`FrameLook.taps`), and when the last one was taken up (`FrameLook.tappedAt`). */
  private taps = 0;
  private tappedAt = 0;
  /** Tiles showing the widget a tap chose, until when. */
  private tapTiles = new Map<string, { id: string; until: number }>();
  /** The page a tap chose (before a pinned or a context page), and the one the rotation stays at after any tap. */
  private tapPage: { id: string; until: number } | null = null;
  /** The view each widget instance's last `tap` chose, until when (`viewMs` without another tap on it). */
  private views = new Map<string, { view: unknown; until: number }>();
  /** Tiles whose widget is still answering a tap: the taps on them meanwhile are dropped. */
  private answering = new Set<string>();
  private heldPage: { id: string; until: number } | null = null;
  /** Woken by a tap: not asleep (`sleepWhenIdle`) until then. */
  private awakeUntil = 0;
  /** A critical alert's first tap: a second one before `until` dismisses it. */
  private confirm: { alert: string; until: number } | null = null;
  /** A paint was asked for while one was under way (a tap): another one right after. */
  private again = false;
  /** Stops hearing the device's taps. */
  private unlisten: (() => void) | null = null;

  screen: Screen;
  /** What its frames must be for its device (see `outputOf`). */
  spec: OutputSpec = BUILTIN_OUTPUT;
  private readonly rt: RunnerHost;
  /** `device`: one already open for this screen (handed over by a thread that stopped). */
  constructor(screen: Screen, rt: RunnerHost, device?: Device) {
    this.screen = screen;
    this.rt = rt;
    this.deviceKey = JSON.stringify(screen.device);
    this.device = device ?? rt.openDevice(screen, (m) => rt.log(`screen:${screen.name}`, m));
    this.adopt(this.device);
    this.spec = this.outputOf(screen);
    this.pinned = screen.pinnedPage ?? null;
    this.scheduler = new AnimationScheduler(() => rt.rnd(), (type, why) => rt.log(type, `animation ignored: ${why}`));
  }

  /** Paints for `d` from now on: it asks this runner for whole frames and says when it takes parts (see `DeviceOwner`). */
  private adopt(d: Device): void {
    d.owner = { fullWanted: () => this.requestFull(), modeChanged: () => this.modeChanged() };
    // Its taps go to the runtime, which decides; frames numbered by another device mean nothing to this one.
    this.unlisten?.();
    this.unlisten = d.input?.on((e) => this.rt.deviceInput?.(this.screen.id, e)) ?? null;
    this.glass.clear();
  }

  /** The next frame goes whole, painted from the start: the screen came back, or lost what it had. */
  requestFull(): void {
    this.partsPrev = null;
    this.partsCover = null;
    this.last = null;
    this.lastLook = null;
    this.alertKey = null;
    this.cardKey = null;
    this.dirty = true;
  }

  /**
   * What the device takes may have changed (a screen that speaks PATCH came
   * or went): from parts to whole frames or back, the next frame is painted
   * whole even if the page looks the same (the new screen has nothing yet).
   */
  modeChanged(): void {
    const was = this.partsMode;
    if (this.takesParts() !== was) this.requestFull();
    else this.dirty = true;
  }

  /** Whether frames go in parts now (`Device.parts`); when that changes, the next one goes whole. */
  private takesParts(): boolean {
    const on = !this.spec.wrap && !!this.device.update && !!this.device.parts?.();
    if (on !== this.partsMode) {
      this.partsMode = on;
      this.partsPrev = null;
    }
    return on;
  }

  /**
   * What changed in `c` since the last frame given to the device, encoded:
   * the changed rectangles, or the whole frame (the first, a new size, or
   * most of it changed). Null when nothing changed. The pixels are read
   * before the first `await`, so calls made one after another compare in
   * that order even while their encoding overlaps (the frames of an
   * animation, `anim`). How much the driver keeps is the driver's to watch:
   * it knows what later parts covered, and asks for a whole frame when what
   * it keeps adds up to a few (`DeviceOwner.fullWanted`).
   */
  private async partsOf(c: Canvas, kind: 'png' | 'jpeg', quality: number, paintMs: number, o: { anim?: boolean } = {}): Promise<FrameUpdate | null> {
    const t0 = performance.now();
    const { width, height } = c;
    const pixels = c.getContext('2d').getImageData(0, 0, width, height).data;
    const readMs = performance.now() - t0;
    let plan: PartsPlan | null = planParts(this.partsPrev, pixels, width, height);
    this.partsPrev = { pixels, width, height };
    // Right after an animation: its whole area again, with whatever else changed outside it.
    const cover = o.anim ? null : this.partsCover;
    if (cover) {
      this.partsCover = null;
      const inside = (r: Rect) => r.x >= cover.x && r.y >= cover.y && r.x + r.w <= cover.x + cover.w && r.y + r.h <= cover.y + cover.h;
      if (!plan) plan = { full: false, rects: [cover] };
      else if (!plan.full) plan = { full: cover.w * cover.h > width * height * 0.5, rects: [cover, ...plan.rects.filter((r) => !inside(r))] };
    }
    if (!plan) return null;
    let parts: FramePart[];
    if (plan.full) {
      const raster = { ms: 0 };
      const r = await encodeFit(c, kind, quality, this.screen.maxBytes, raster);
      parts = [{ x: 0, y: 0, w: width, h: height, data: r.out }];
    } else {
      // Cut out now (drawn at once), encoded off the thread.
      const cuts = plan.rects.map((r) => {
        const sub = CANVAS.createCanvas(r.w, r.h);
        sub.getContext('2d').drawImage(c, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        return { r, sub };
      });
      parts = await Promise.all(cuts.map(async ({ r, sub }) => ({ ...r, data: await encode(sub, kind, quality) })));
    }
    this.stats.painted(paintMs + readMs, performance.now() - t0 - readMs);
    return { width, height, parts };
  }

  /** Hands parts (or a whole frame in parts' clothing) to the device and counts it; `look`: what it shows (touch.ts). */
  private async sendUpdate(u: FrameUpdate, look: FrameLook): Promise<void> {
    // A new marker each time: "something went" for the `lastLook` shortcut.
    this.last = Buffer.alloc(0);
    const sent = this.device.update!(u);
    const rec = this.handed(look);
    await sent;
    rec.sentAt = Date.now();
    this.stats.sentAt(rec.sentAt);
  }

  /** A frame just handed to the device: what it shows, by the device's number for it, for a tap to come (touch.ts). */
  private handed(look: FrameLook): GlassRecord {
    const now = Date.now();
    this.glass.keepMs = RING_MS + screenTouch(this.screen).settleMs;
    return this.glass.push({ seq: this.device.seq ?? ++this.ownSeq, look: { ...look, taps: this.taps, tappedAt: this.tappedAt }, handedAt: now, sentAt: null, infoAt: this.lastInfo?.at ?? now });
  }

  /** What a frame of this screen shows, for a tap (touch.ts). */
  private look(kind: FrameLook['kind'], o: Partial<FrameLook> = {}): FrameLook {
    return { kind, page: this.page?.id ?? null, tiles: [], shift: { x: 0, y: 0 }, width: this.screen.width, height: this.screen.height, turn: this.turn(), taps: this.taps, tappedAt: this.tappedAt, ...o };
  }

  /**
   * Sends what `c` shows: to a screen that takes parts, what changed since
   * the last frame; to the rest, the whole frame within `maxBytes`, unless
   * it is the one the panel has. False when nothing went.
   */
  private async emit(c: Canvas, kind: 'png' | 'jpeg', quality: number, paintMs: number, o: { look: FrameLook; at?: number; always?: boolean }): Promise<boolean> {
    if (this.takesParts()) {
      const u = await this.partsOf(c, kind, quality, paintMs);
      if (!u) return false;
      await this.sendUpdate(o.at === undefined ? u : { ...u, at: o.at }, o.look);
      return true;
    }
    const out = await this.fit(c, kind, quality, this.screen, paintMs);
    // An animation's frames go all (`always`): its pace is the panel's fps.
    if (!o.always && this.last?.equals(out)) return false;
    this.last = out;
    await this.send(out, o.look);
    return true;
  }

  /** Encodes a frame within the screen's `maxBytes`, saying so in the log (at most every 10 min) when it had to shrink it. */
  private async fit(c: Canvas, kind: 'png' | 'jpeg', quality: number, screen: Screen, paintMs = 0): Promise<Buffer> {
    if (this.spec.wrap) return this.adapt(c, quality, screen, paintMs);
    const t0 = performance.now();
    const raster = { ms: 0 };
    const r = await encodeFit(c, kind, quality, screen.maxBytes, raster);
    // Rasterizing happens in the first encode call, on this thread: it counts as painting.
    this.stats.painted(paintMs + raster.ms, performance.now() - t0 - raster.ms);
    if ((r.quality !== Math.max(1, Math.min(100, quality || 90)) || r.over) && Date.now() - this.fitLoggedAt > 10 * 60_000) {
      this.fitLoggedAt = Date.now();
      this.rt.log(
        `screen:${screen.name}`,
        r.over
          ? `frames don't fit in ${kb(screen.maxBytes)} even at JPEG quality ${r.quality} (${kb(r.out.length)}); the panel may drop them`
          : `frames over ${kb(screen.maxBytes)} at quality ${quality}: sent at quality ${r.quality} (${kb(r.out.length)})`,
      );
    }
    return r.out;
  }

  /**
   * A frame for a screen whose driver is a device definition (a plugin's,
   * or `file`): in the device's format and colours, quantized and dithered
   * when it has few (frame-adapt.ts), and wrapped with its size and format.
   * The same picture always gives the same bytes, so an unchanged frame is
   * left out like any other.
   */
  private async adapt(c: Canvas, quality: number, screen: Screen, paintMs: number): Promise<Buffer> {
    const t0 = performance.now();
    const raster = { ms: 0 };
    const spec = this.spec;
    const limits = [screen.maxBytes, spec.maxBytes ?? 0].filter((n) => n > 0);
    const maxBytes = limits.length ? Math.min(...limits) : 0;
    const { width, height } = c;
    let wire: WireFrame;
    if (spec.color.kind === 'rgb' && (spec.format === 'jpeg' || spec.format === 'png')) {
      const r = await encodeFit(c, spec.format, quality, maxBytes, raster);
      wire = { format: spec.format, width, height, stride: 0, data: r.out };
    } else {
      const r0 = performance.now();
      const px = c.getContext('2d').getImageData(0, 0, width, height).data;
      raster.ms += performance.now() - r0;
      if (spec.color.kind === 'rgb') wire = { format: 'rgba', width, height, stride: width * 4, data: Buffer.from(px.buffer, px.byteOffset, px.byteLength) };
      else {
        const idx = quantize(px, width, height, spec.color, spec.dither);
        if (spec.format === 'png') wire = { format: 'png', width, height, stride: 0, data: encodePng(idx, width, height, spec.color) };
        else if (spec.format === 'jpeg') {
          // A JPEG of few colours (a screen that only decodes JPEG): the dithered picture, encoded.
          const q = CANVAS.createCanvas(width, height);
          const g = q.getContext('2d');
          const img = g.createImageData(width, height);
          img.data.set(pack(idx, width, height, spec.color, 'rgba'));
          g.putImageData(img, 0, 0);
          wire = { format: 'jpeg', width, height, stride: 0, data: (await encodeFit(q, 'jpeg', quality, maxBytes)).out };
        } else wire = { format: spec.format, width, height, stride: width, data: pack(idx, width, height, spec.color, spec.format) };
        if (wire.format === 'mono1') wire.stride = Math.ceil(width / 8);
        if (wire.format === 'rgba') wire.stride = width * 4;
      }
    }
    this.stats.painted(paintMs + raster.ms, performance.now() - t0 - raster.ms);
    // The screen's `maxBytes` is how big a JPEG may get before it is encoded again smaller (the LY
    // panels drop bigger ones). A PNG or raw pixels can't be made smaller that way, so for them only
    // what the device itself says it takes counts: a 320×480 RGBA frame is always 614 KB.
    const limit = wire.format === 'jpeg' ? maxBytes : (spec.maxBytes ?? 0);
    if (limit > 0 && wire.data.length > limit && Date.now() - this.fitLoggedAt > 10 * 60_000) {
      this.fitLoggedAt = Date.now();
      this.rt.log(`screen:${screen.name}`, `frames of ${kb(wire.data.length)} (${wire.format}) are over the ${kb(limit)} the screen takes`);
    }
    return wrapFrame(wire);
  }

  /** What this screen's frames must be for its device (device-plugins.ts). */
  private outputOf(screen: Screen): OutputSpec {
    return outputFor(screen, (driver) => this.rt.registry.device(driver) ?? builtinDefinition(driver));
  }

  /** The angle frames are painted at: none when the device turns them itself. */
  private turn(): number {
    return this.spec.rotates ? 0 : paintTurn(this.screen);
  }

  /** Frames a second here: the screen's ceiling, or the device's when lower. */
  private fps(): number {
    return Math.min(this.screen.maxFps, this.spec.maxFps ?? Infinity);
  }

  /**
   * A screen that can't animate: one that asks for its picture now and then
   * (pull), or shows less than a frame a second (e-ink). No interludes,
   * animations nor boot animation; an alert holds still.
   */
  private get still(): boolean {
    return this.spec.pull || (this.spec.maxFps !== null && this.spec.maxFps < 1);
  }

  /**
   * This screen's theme at `now`: its own schedule or `theme`; else, on a
   * screen of few colours, the ink theme with its grays or palette; else the
   * config's schedule or theme (see config/theme-schedule.ts).
   */
  theme(now = Date.now()): Theme {
    return this.themeNow(now).theme;
  }

  /** The theme and when it may change by the clock: worked out once per switch point (`ThemeClock`), not per frame. */
  private themeNow(now: number): { theme: Theme; until: number | null } {
    return screenThemeAt(this.rt.config, this.screen, this.spec, now, this.themeClock);
  }

  /** Forgets every painted tile: the next frame is painted from scratch (a plugin's code changed). */
  invalidate(): void {
    this.tiles.clear();
    this.last = null;
    this.dirty = true;
  }

  reconfigure(screen: Screen): void {
    const key = JSON.stringify(screen.device);
    if (key !== this.deviceKey) {
      this.device.close();
      this.device = this.rt.openDevice(screen, (m) => this.rt.log(`screen:${screen.name}`, m));
      this.adopt(this.device);
      this.deviceKey = key;
      this.last = null;
      this.partsPrev = null;
    }
    if (screen.pinnedPage !== this.screen.pinnedPage) this.pinned = screen.pinnedPage ?? null;
    this.screen = screen;
    this.spec = this.outputOf(screen);
    this.tiles.clear();
    this.dirty = true;
  }

  /** Opens its device again (its plugin's code changed, or it was just installed). */
  reopenDevice(): void {
    this.device.close();
    this.device = this.rt.openDevice(this.screen, (m) => this.rt.log(`screen:${this.screen.name}`, m));
    this.adopt(this.device);
    this.spec = this.outputOf(this.screen);
    this.last = null;
    this.partsPrev = null;
    this.tiles.clear();
    this.dirty = true;
  }

  currentPage(now: number): Page | null {
    const working = this.rt.working(now);
    // A page a tap chose goes before a pinned or a context page, for a while; after any tap the rotation stays where it was.
    const on = (h: { id: string; until: number } | null) => (h && now < h.until && this.screen.pages.some((p) => p.id === h.id && p.enabled !== false && whenMatches(p.when, working)) ? h.id : null);
    return choosePage(this.screen, now, working, on(this.tapPage) ?? this.pinned, this.context?.page ?? null, on(this.heldPage));
  }

  /**
   * The alert for this screen now (or none). One coming up stops what plays
   * (an interlude, a game, an animation: they check `alert`) and the next
   * update paints it; one going away gives the pages back.
   */
  setAlert(shown: ShownAlert | null, now: number): void {
    const was = this.alert;
    this.alert = shown;
    if (shown && shown.top.id !== was?.top.id) this.alertStart = now;
    // Whole, so the screen forgets frames still queued for later (an animation sent ahead).
    if (shown && !was) this.partsPrev = null;
    if (shown && !was && this.interlude) {
      this.rt.log(`screen:${this.screen.name}`, `${this.interlude.type} stopped: an alert`);
      this.stopInterlude();
    }
    if (!shown && was) {
      this.alertKey = null;
      this.last = null;
      this.dirty = true;
    }
  }

  async update(now: number): Promise<void> {
    if (this.busy || !this.screen.enabled || this.paused) return;
    // A screen that asks for its picture is painted only when it will ask (see device-plugins.ts).
    const pull = this.device.pull;
    if (pull && !pull.due(now)) return;
    this.busy = true;
    if (pull) this.dirty = true;
    try {
      // An alert is above everything: pages, interludes, animations, sleep.
      if (this.alert) {
        this.wanted = null;
        await this.paintAlert(this.alert, now);
        return;
      }
      // One asked for goes first; otherwise the one due, if any.
      const asked = this.wanted;
      const play = this.wantedPlay;
      this.wanted = null;
      this.wantedPlay = false;
      if (!this.off && !this.still && !asked && (await this.maybeWelcome(now))) return;
      if (!this.off && !this.still && (await this.maybeInterlude(now, asked ?? undefined, play))) return;
      const page = this.currentPage(now);
      if (page?.id !== this.page?.id) {
        this.page = page;
        this.dirty = true;
        this.rt.pageChanged();
      }
      if (!this.dirty && now < this.nextAt) {
        await this.maybeAnimate(now);
        return;
      }
      this.dirty = false;
      await this.paint(page, now);
      await this.maybeAnimate(now);
    } catch (err) {
      this.rt.log(`screen:${this.screen.name}`, `paint failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.busy = false;
      if (this.again && !this.closed) {
        this.again = false;
        setImmediate(() => void this.update(Date.now()));
      }
      if (pull) {
        // A tile still waiting for its picture (an isolated plugin's, painted in its process) asks to be painted
        // again within a quarter of a second: a pull screen is painted again, within its lead, until it has it,
        // or it would show the picture before for a whole sleep.
        if (this.nextAt - now <= PULL_SETTLE_MS && this.pullSettles < PULL_SETTLE_TRIES) this.pullSettles++;
        else {
          this.pullSettles = 0;
          pull.painted(now);
        }
      }
    }
  }

  /** Sends a frame and counts it; `look`: what it shows (touch.ts). */
  private async send(out: Buffer, look: FrameLook): Promise<void> {
    const sent = this.device.send(out);
    const rec = this.handed(look);
    await sent;
    rec.sentAt = Date.now();
    this.stats.sentAt(rec.sentAt);
  }

  private async paint(page: Page | null, now: number): Promise<void> {
    const { screen } = this;
    const { theme, until } = this.themeNow(now);
    // A new theme (by the clock or an edit): every tile is painted again (the tile cache is keyed by theme, an entry
    // per tile, replaced), and once more shortly, for the tiles of isolated plugins, painted in their process.
    const switched = this.paintedTheme !== null && this.paintedTheme !== theme.id;
    this.paintedTheme = theme.id;
    const t0 = performance.now();
    let result: ComposeResult | null = null;
    let canvas: Canvas;
    const turn = this.turn();
    const swap = turn === 90 || turn === 270;
    const into = this.canvases.take(swap ? screen.height : screen.width, swap ? screen.width : screen.height, this.shown);
    if (page && !this.off) {
      const forced = this.tapForced(now);
      result = composePage({
        cfg: this.rt.config,
        screen,
        page,
        theme,
        registry: this.rt.registry,
        now,
        working: this.rt.working(now),
        dataOf: (inst) => this.rt.dataOf(inst.id),
        sourcesOf: (types, profile) => this.rt.sourcesOf(types, profile),
        failedOf: (inst, types) => this.rt.failedOf?.(inst.id, types, inst.profile) ?? false,
        log: this.rt.log,
        demo: this.rt.demoMode,
        cache: this.tiles,
        turns: this.turns,
        rotate: turn,
        into,
        ...(forced ? { forceShown: forced } : {}),
        viewOf: (inst) => this.viewNow(inst.id, now),
        ...this.touchInput(),
      });
      canvas = result.canvas;
      this.animatable = result.animatable;
      // The next theme switch too, so it shows at its minute; and when what a tap chose (or woke) is over.
      this.nextAt = Math.min(result.nextAt, now + 60_000, until ?? Infinity, switched ? now + THEME_SETTLE_MS : Infinity, this.tapEnds(now));
      // How long each widget took (the ones painted now, not those from the cache).
      for (const t of result.tiles) {
        if (t.renderMs === undefined || !t.shown) continue;
        const type = page.tiles.find((x) => x.id === t.id)?.widgets.find((w) => w.id === t.shown)?.type ?? '?';
        this.rt.paintTime(t.shown, type, t.renderMs, now);
      }
      // The tile sizes of the widgets that fetch at them: their data follows the layout.
      const sizes = result.tiles.flatMap((t) => t.sizes ?? []);
      if (sizes.length) this.rt.tileSizes?.(sizes);
      // Pages and work hours change by the clock: check at least every minute.
    } else {
      // Black: already the panel's way round (it looks the same either way).
      canvas = into;
      canvas.getContext('2d').reset();
      this.animatable = [];
      this.nextAt = Math.min(now + 60_000, until ?? Infinity);
    }
    // Woken by a tap: not asleep until `awakeUntil`.
    const sleeping = this.off || !!(screen.sleepWhenIdle && result?.idle && now >= this.awakeUntil);
    const shows = result && !sleeping ? this.look('page', { page: page!.id, tiles: result.tiles.map((t) => (result!.widgets[t.id] ? { ...t, widget: result!.widgets[t.id] } : t)), shift: result.shift }) : this.look(this.off || !result ? 'black' : 'sleep');
    if (result && !sleeping) this.pageLook = shows;
    // The same picture the panel already has (every tile from the cache, or
    // black again): no encoding, no sending, nothing new for the editor.
    // A page whose widgets didn't change used to be encoded every time some
    // data of the page changed, only to find the JPEG equal and drop it.
    const look = sleeping || !result ? JSON.stringify(['black', canvas.width, canvas.height]) : result.sameAs;
    if (look !== null && this.last && this.lastLook?.look === look && this.lastLook.frame === this.last) return;
    if (sleeping || !result) {
      const g = canvas.getContext('2d');
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#000';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.restore();
    }
    const kind = encodeFor(screen.device, screen.jpegQuality);
    if (this.takesParts()) {
      this.lastInfo = { screenId: screen.id, pageId: page?.id ?? null, at: now, image: lazyJpeg(canvas, turn), tiles: result?.tiles ?? [], interlude: null, sleeping };
      this.shown = canvas;
      this.rt.frame(this.lastInfo);
      await this.emit(canvas, kind, screen.jpegQuality, performance.now() - t0, { look: shows });
      this.lastLook = look === null || !this.last ? null : { look, frame: this.last };
      return;
    }
    // Painted the panel's way round already (composePage's `rotate`): no turning here.
    const out = await this.fit(canvas, kind, screen.jpegQuality, screen, performance.now() - t0);
    // A screen of few colours: the editor shows it as the screen does, dithered.
    const image = isLimitedColor(this.spec.color) ? lazyFromFrame(out, kind, turn, this.spec) : lazyJpeg(canvas, turn);
    this.lastInfo = { screenId: screen.id, pageId: page?.id ?? null, at: now, image, tiles: result?.tiles ?? [], interlude: null, sleeping };
    this.shown = canvas;
    this.rt.frame(this.lastInfo);
    if (!this.last?.equals(out)) {
      this.last = out;
      await this.send(out, shows);
    }
    this.lastLook = look === null ? null : { look, frame: this.last };
  }

  /**
   * A frame of the alert: only when it would differ from the last one (the
   * frame's brightness steps every half second at most, see alert-paint.ts),
   * so a flashing alert costs 2 frames a second and no more.
   */
  private async paintAlert(shown: ShownAlert, now: number): Promise<void> {
    const { screen } = this;
    const a = shown.top;
    // A still screen (e-ink) can't flash: the alert holds at full strength.
    const intensity = this.still ? 1 : alertIntensity(a.level, now - this.alertStart, alertStepMs(this.fps()));
    const shift = screen.pixelShift.enabled ? pixelShift(now, screen.pixelShift) : { x: 0, y: 0 };
    const cfg = this.rt.config;
    const sinceText = createFormatters({ locale: resolveLocale(cfg), timeFormat: cfg.timeFormat, now }).time(a.since);
    const minPx = legibleCjkPx(screen);
    const theme = this.theme(now);
    // After a first tap on a critical one: "Tap again to dismiss", for a few seconds (touch.ts).
    const hint = this.confirm?.alert === a.id && now < this.confirm.until ? localize(TAP_AGAIN, resolveLocale(cfg)) : undefined;
    const key = JSON.stringify([a.id, a.level, a.title, a.text, a.source, a.detail, a.icon, shown.more, intensity, shift, sinceText, minPx, screen.width, screen.height, screen.rotate, theme.id, hint ?? null]);
    if (key === this.alertKey) return;
    this.alertKey = key;
    const t0 = performance.now();
    registerFonts();
    setFontLocale(resolveLocale(cfg));
    kit.setMinCjkPx(minPx);
    const canvas = CANVAS.createCanvas(screen.width, screen.height);
    paintAlert(canvas.getContext('2d'), screen.width, screen.height, shown, { intensity, fonts: theme.fonts, minPx, sinceText, shift, ...(hint ? { hint } : {}) });
    const kind = encodeFor(screen.device, screen.jpegQuality || 85);
    const turned = rotateCanvas(canvas, this.turn());
    this.lastInfo = { screenId: screen.id, pageId: this.page?.id ?? null, at: now, image: lazyJpeg(canvas), tiles: [], interlude: null, alert: a.id, sleeping: false };
    this.rt.frame(this.lastInfo);
    await this.emit(turned, kind, screen.jpegQuality || 85, performance.now() - t0, { look: this.look('alert', { alert: { id: a.id, critical: a.level === 'critical', dismissible: a.dismissible } }) });
  }

  /**
   * The boot animation and the first run's card (welcome.ts), before
   * anything else but an alert. True while one has the screen.
   */
  private async maybeWelcome(now: number): Promise<boolean> {
    if (!this.rt.welcome || this.rt.demoMode) return false;
    const cfg = this.rt.config;
    if (this.cardUntil) {
      if (now < this.cardUntil && offersSetup(cfg)) {
        await this.paintWelcomeCard(now);
        return true;
      }
      // Its time is over, or the setup was done: back to the pages.
      this.cardUntil = 0;
      this.cardKey = null;
      this.last = null;
      this.dirty = true;
      return false;
    }
    const due = welcomeDue(cfg, { sinceStartMs: now - this.rt.startedAt, now, booted: this.booted, cardSlot: this.cardSlot });
    const first = !this.booted;
    this.booted = true;
    if (!due) return false;
    if (due === 'boot') {
      await this.playBoot();
      if (!offersSetup(cfg)) {
        this.last = null;
        this.dirty = true;
        return true;
      }
    }
    this.cardSlot = Math.floor(Date.now() / CARD_EVERY_MS);
    this.cardUntil = Date.now() + (first ? FIRST_CARD_MS : CARD_MS);
    await this.paintWelcomeCard(Date.now());
    return true;
  }

  private welcomeLook() {
    const cfg = this.rt.config;
    return { theme: this.theme(), locale: resolveLocale(cfg), url: cardUrl(this.rt.editorUrl, cfg) };
  }

  /** The boot animation, at the screen's fps (at most BOOT_FPS): a slower panel plays fewer frames, never longer. */
  private async playBoot(): Promise<void> {
    const { screen } = this;
    const look = this.welcomeLook();
    registerFonts();
    setFontLocale(look.locale);
    const fps = Math.max(1, Math.min(BOOT_FPS, this.fps()));
    const frames = Math.max(1, Math.round((BOOT_MS / 1000) * fps));
    const kind = encodeFor(screen.device, screen.jpegQuality || 85);
    const canvas = CANVAS.createCanvas(screen.width, screen.height);
    const g = canvas.getContext('2d');
    const { turnTo, snapshot } = this.frameCopies();
    // Kioskito's pictures, shared with the screens booting now and let go after.
    const held = acquireBootSprite();
    const kioskito = await held.ready;
    try {
      const start = Date.now();
      for (let i = 0; i < frames && !this.alert && !this.closed && !this.paused; i++) {
        // A panel too slow for the animation (e-ink) gets one frame of it: the end, the logo lit and Kioskito waving.
        const ms = frames <= 3 ? BOOT_STILL_MS : Math.min(BOOT_MS, Date.now() - start);
        if (ms >= BOOT_MS) break;
        const t0 = performance.now();
        g.save();
        paintBoot(g, screen.width, screen.height, ms, look, kioskito);
        g.restore();
        await this.emit(turnTo(canvas), kind, screen.jpegQuality || 85, performance.now() - t0, { always: true, look: this.look('interlude', { interlude: { type: 'kiosko/boot', play: false } }) });
        if (i % 4 === 0) {
          this.lastInfo = { screenId: screen.id, pageId: this.page?.id ?? null, at: Date.now(), image: lazyJpeg(snapshot(canvas)), tiles: [], interlude: 'kiosko/boot', sleeping: false };
          this.rt.frame(this.lastInfo);
        }
        const wait = start + ((i + 1) * 1000) / fps - Date.now();
        await new Promise((r) => (wait > 0 ? setTimeout(r, wait) : setImmediate(r)));
        if (frames <= 3) break;
      }
    } finally {
      held.release();
    }
  }

  /** The first run's card: a still frame, sent again only when it changes (the theme, the language, the address). */
  private async paintWelcomeCard(now: number): Promise<void> {
    const { screen } = this;
    const look = this.welcomeLook();
    const key = JSON.stringify([look.theme.id, look.locale, look.url, screen.width, screen.height, screen.rotate]);
    if (key === this.cardKey) return;
    this.cardKey = key;
    const t0 = performance.now();
    registerFonts();
    setFontLocale(look.locale);
    const canvas = CANVAS.createCanvas(screen.width, screen.height);
    paintCard(canvas.getContext('2d'), screen.width, screen.height, look, await loadCardSprite());
    const kind = encodeFor(screen.device, screen.jpegQuality || 85);
    this.lastInfo = { screenId: screen.id, pageId: this.page?.id ?? null, at: now, image: lazyJpeg(canvas), tiles: [], interlude: 'kiosko/welcome', sleeping: false };
    this.rt.frame(this.lastInfo);
    await this.emit(rotateCanvas(canvas, this.turn()), kind, screen.jpegQuality || 85, performance.now() - t0, { look: this.look('interlude', { interlude: { type: 'kiosko/welcome', play: false } }) });
  }

  /**
   * Plays an interlude if one is due. Returns true while it played (no normal paint this tick).
   * `play`: someone plays it from the Play page (an interlude with `input`): it gets their
   * buttons and lasts while they press them, not `maxSeconds`.
   */
  private async maybeInterlude(now: number, force?: string, play = false): Promise<boolean> {
    const due = this.screen.interludes.find((s) => {
      if (force) return s.id === force;
      // A context page (a game, a call) is not interrupted by a scheduled one.
      if (!s.enabled || s.everyMs < 60_000 || this.context) return false;
      const slot = Math.floor(now / s.everyMs);
      // Only during the first minute of its slot, and once per slot.
      return now - slot * s.everyMs < 60_000 && this.playedSlot.get(s.id) !== slot;
    });
    if (!due) return false;
    this.playedSlot.set(due.id, Math.floor(now / Math.max(1, due.everyMs)));
    const def = this.rt.registry.interlude(due.type);
    if (!def) return false;
    const sources = this.rt.sourcesOf(def.sources);
    const options = def.options ? validate(def.options, due.options).value : {};
    if (!force && def.skip?.({ sources, now, options })) {
      this.rt.log(`screen:${this.screen.name}`, `interlude ${due.type} skipped (busy)`);
      return false;
    }
    const [plugin] = due.type.split('/');
    const seed = Math.floor(now / Math.max(60_000, due.everyMs));
    const playing = play && !!def.input;
    const listeners = new Set<(e: PadEvent) => void>();
    let lastPress = Date.now();
    const input = playing ? { on: (l: (e: PadEvent) => void) => (listeners.add(l), () => void listeners.delete(l)) } : undefined;
    const player = await def.prepare({ ...baseContext(this.rt.config, plugin!, this.rt.log, now), options, width: this.screen.width, height: this.screen.height, seed, theme: this.theme(now), canvas: CANVAS, sources, ...(input ? { input } : {}) });
    if (!player || !(player.frames > 0)) return false;
    const fps = Math.max(1, Math.min(def.fps, this.fps()));
    const frames = playing ? player.frames : Math.min(player.frames, Math.round(due.maxSeconds * fps));
    this.interlude = { slotId: due.id, type: due.type, stopAt: playing ? Infinity : now + (frames / fps) * 1000, play: playing };
    if (playing) {
      lastPress = Date.now();
      this.pad = {
        send: (e) => {
          lastPress = Date.now();
          for (const l of listeners) {
            try {
              l(e);
            } catch (err) {
              this.rt.log(due.type, `input failed: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        },
      };
    }
    this.rt.log(`screen:${this.screen.name}`, playing ? `${due.type} being played (ends after ${this.rt.playIdleMs / 1000} s without a button)` : `playing ${due.type}: ${frames} frames at ${fps} fps`);
    const kind = encodeFor(this.screen.device, this.screen.jpegQuality || 85);
    const canvas = CANVAS.createCanvas(this.screen.width, this.screen.height);
    const g = canvas.getContext('2d');
    const { turnTo, snapshot } = this.frameCopies();
    const shows = this.look('interlude', { interlude: { type: due.type, play: playing } });
    let start = Date.now();
    // maxSeconds is a time: a screen slower than the interlude's fps plays fewer frames, not longer.
    const until = playing ? Infinity : Date.now() + due.maxSeconds * 1000;
    for (let i = 0; i < frames && this.interlude && !this.alert && !this.paused; i++) {
      if (Date.now() >= until) break;
      if (playing && Date.now() - lastPress > this.rt.playIdleMs) {
        this.rt.log(`screen:${this.screen.name}`, `${due.type}: nobody playing, back to the pages`);
        break;
      }
      const t0 = performance.now();
      g.save();
      try {
        await player.draw(g, i);
      } catch (err) {
        this.rt.log(due.type, `frame ${i} failed: ${err instanceof Error ? err.message : String(err)}`);
        break;
      } finally {
        g.restore();
      }
      // Encoded off the JS thread: meanwhile the other screens paint and play.
      await this.emit(turnTo(canvas), kind, this.screen.jpegQuality || 85, performance.now() - t0, { always: true, look: shows });
      if (i % 3 === 0) {
        // The interlude draws every frame on the same canvas: snapshot it.
        this.lastInfo = { screenId: this.screen.id, pageId: this.page?.id ?? null, at: Date.now(), image: lazyJpeg(snapshot(canvas)), tiles: [], interlude: due.type, sleeping: false };
        this.rt.frame(this.lastInfo);
      }
      const wait = start + ((i + 1) * 1000) / fps - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      else {
        // Late (the machine is busy, or another screen is playing too): slow
        // down rather than catch up in a burst, and let the rest run. A burst
        // never yields and starves every other screen until it is over.
        start -= wait;
        await new Promise((r) => setImmediate(r));
      }
    }
    this.interlude = null;
    this.pad = null;
    this.last = null;
    this.dirty = true;
    return true;
  }

  /**
   * For a loop that paints every frame on one canvas (an interlude, the boot
   * animation): `turnTo` turns a frame the panel's way round, `snapshot`
   * copies one for the editor (`FrameInfo.image` paints it lazily, after the
   * loop has painted over the canvas). Both paint over the same two canvases
   * again and again instead of making new ones: at 6–15 fps on a 1920×462
   * bar, a new canvas a frame was 3.5 MB outside V8's heap each time.
   * Sending awaits the encode, which takes what is on the canvas when it
   * starts, so the turned one can be painted again for the next frame; the
   * snapshot shown last is never painted over (`take`'s `keep`).
   */
  private frameCopies(): { turnTo: (c: Canvas) => Canvas; snapshot: (c: Canvas) => Canvas } {
    const turned = new FrameCanvases();
    const snaps = new FrameCanvases();
    let shown: Canvas | null = null;
    return {
      turnTo: (c) => {
        const r = this.turn();
        if (!r) return c;
        const swap = r === 90 || r === 270;
        return rotateCanvas(c, r, turned.take(swap ? c.height : c.width, swap ? c.width : c.height));
      },
      snapshot: (c) => {
        const snap = snaps.take(c.width, c.height, shown);
        const sg = snap.getContext('2d');
        sg.clearRect(0, 0, snap.width, snap.height);
        sg.drawImage(c, 0, 0);
        shown = snap;
        return snap;
      },
    };
  }

  /**
   * Plays the animations the shown widgets ask for, if any is due (see
   * animation.ts). Like an interlude it runs inside `update`, so nothing else
   * is painted meanwhile, but unlike it the page stays in place: only the
   * widgets' tiles change from frame to frame. How many play together is
   * `Runtime.maxConcurrent` (one by default); the rest wait their turn.
   */
  private async maybeAnimate(now: number): Promise<void> {
    if (!this.screen.enabled || this.closed || this.paused || this.still || this.lastInfo?.sleeping || !this.animatable.length) return;
    const due = this.scheduler.next(this.animatable, now, Math.max(1, this.fps()), this.rt.maxConcurrent);
    if (!due.length) return;
    this.animating = due.map((d) => d.animatable.type).join(', ');
    let completed = false;
    try {
      completed = await this.playAnimations(due, now);
    } finally {
      this.animating = null;
      // Whatever happened, the next paint is a real one with the current data.
      this.last = null;
      this.dirty = true;
      for (const d of due) {
        this.scheduler.ended(d.animatable.instanceId, Date.now(), d.animatable);
        d.animatable.ended(d.play.plan, completed);
      }
    }
  }

  /**
   * One timeline for all: the fastest plan sets the rate and each animation
   * advances at its own, so they start together and the longest decides when
   * it is over. The ones that finish earlier stay at rest. With only one it
   * is just that animation's own frames.
   *
   * A synchronized one (`at`, see animation.ts) starts at that moment, the
   * same on every screen: its frames carry it on a screen whose clock is
   * known, and the others wait for it before the first frame. With several,
   * the latest moment.
   */
  private async playAnimations(items: DueAnimation[], now: number): Promise<boolean> {
    const page = this.page;
    if (!page) return false;
    const { screen } = this;
    const ats = items.flatMap((x) => (x.at === undefined ? [] : [x.at]));
    const at = ats.length ? Math.max(...ats) : undefined;
    const fps = Math.max(...items.map((x) => x.play.fps));
    const seconds = Math.max(...items.map((x) => (x.play.frames - 1) / x.play.fps));
    const frames = Math.round(seconds * fps) + 1;
    // Cut short by new data only if every one of them can be (an urgent one is not).
    const interruptible = items.every((x) => x.play.interruptible);
    // A hold has a meaning for a single animation: with several it is ignored.
    const hold = items.length === 1 ? items[0]!.play.hold : undefined;
    // An alert stops any of them, interruptible or not.
    const abort = () => this.closed || !!this.alert || this.paused || (interruptible && this.dirty) || !this.screen.enabled;
    this.dirty = false;
    // The page as it was at the start: same clock, same data for every frame, so
    // only the animated tiles move (a changing clock would flicker) and, if it
    // can't be cut short, a data change during it doesn't leak in.
    const memoData = new Map<string, unknown>();
    const memoSources = new Map<string, Record<string, unknown>>();
    // A synchronized one as at its moment: the same frames on every screen, with the clock they are shown at.
    const when = at ?? now;
    const working = this.rt.working(when);
    const kind = encodeFor(screen.device, screen.jpegQuality || 85);
    const sent: { out: Promise<Buffer>; snap: boolean }[] = [];
    // A screen that takes parts is given what changed from frame to frame, compared in order as they are painted.
    const parts = this.takesParts();
    const updates: Promise<FrameUpdate | null>[] = [];
    const turn = this.turn();
    const swap = turn === 90 || turn === 270;
    let into: Canvas | null = null;
    const t0 = Date.now();
    // Every frame is painted before the first is sent: painting and sending
    // at once is slower than either, and the panel drops what comes late.
    for (let s = 1; s < frames - 1; s++) {
      if (abort()) return false;
      const animate = items.flatMap(({ animatable: a, play }) => {
        // Frame of this animation at this moment of the timeline; at either end it is at rest.
        const i = Math.round((s / fps) * play.fps);
        return i <= 0 || i >= play.frames - 1 ? [] : [{ tileId: a.tileId, instanceId: a.instanceId, frame: { plan: play.plan, i, t: i / (play.frames - 1) } }];
      });
      const t0 = performance.now();
      const result = composePage({
        cfg: this.rt.config,
        screen,
        page,
        theme: this.theme(),
        registry: this.rt.registry,
        now: when,
        working,
        dataOf: (inst) => {
          if (!memoData.has(inst.id)) memoData.set(inst.id, this.rt.dataOf(inst.id));
          return memoData.get(inst.id);
        },
        sourcesOf: (types, profile) => {
          const k = JSON.stringify([types ?? [], profile ?? null]);
          if (!memoSources.has(k)) memoSources.set(k, this.rt.sourcesOf(types, profile));
          return memoSources.get(k)!;
        },
        failedOf: (inst, types) => this.rt.failedOf?.(inst.id, types, inst.profile) ?? false,
        log: this.rt.log,
        demo: this.rt.demoMode,
        cache: this.tiles,
        turns: this.turns,
        animate,
        rotate: turn,
        viewOf: (inst) => this.viewNow(inst.id, when),
        ...this.touchInput(),
        // The two canvases take turns: the next frame is painted while this one is encoded.
        into: (into = this.animCanvases.take(swap ? screen.height : screen.width, swap ? screen.width : screen.height, into)),
      });
      // Encoding goes on in the thread pool while the next frame is painted.
      if (parts) updates.push(this.partsOf(result.canvas, kind, screen.jpegQuality || 85, performance.now() - t0, { anim: true }));
      else sent.push({ out: this.fit(result.canvas, kind, screen.jpegQuality || 85, screen, performance.now() - t0), snap: s % 3 === 1 });
      // Let the loop breathe: a long animation must not freeze the timers and the other screens.
      await new Promise((r) => setImmediate(r));
    }
    const what = items.map((x) => `${x.animatable.type} ${x.play.plan.id}`).join(' + ');
    // Its frames show the page's tiles as they were (touch.ts).
    const shows = this.pageLook?.page === page.id ? this.pageLook : this.look('page', { page: page.id });
    if (parts) return this.playAnimationParts(await Promise.all(updates), fps, hold, abort, what, t0, shows, at);
    const outs = await Promise.all(sent.map((x) => x.out));
    this.rt.log(`screen:${screen.name}`, `animating ${what}: ${sent.length} frames at ${fps} fps (painted in ${Date.now() - t0} ms)${inSync(at)}`, 'debug');
    const holdAt = hold ? Math.max(0, Math.min(sent.length - 1, hold.index - 1)) : -1;
    // A synchronized one waits for its moment; late, the frames gone by are skipped like any late frame.
    if (at !== undefined && !(await waitUntil(at, abort))) return false;
    let start = at ?? Date.now();
    for (let k = 0; k < sent.length; k++) {
      if (abort()) return false;
      // Late: skip the frame rather than let the delay pile up.
      const due = Math.floor(((Date.now() - start) * fps) / 1000);
      if (k < due - 1 && k !== holdAt && k < sent.length - 1) continue;
      await this.send(outs[k]!, shows);
      if (sent[k]!.snap) {
        this.lastInfo = { screenId: screen.id, pageId: page.id, at: Date.now(), image: lazyFromFrame(outs[k]!, kind, turn, this.spec), tiles: [], interlude: null, animation: items.map((x) => x.animatable.type).join(', '), sleeping: false };
        this.shown = null;
        this.rt.frame(this.lastInfo);
      }
      if (hold && k === holdAt) {
        // Still: the panel keeps the picture without being sent it again.
        const until = Date.now() + hold.ms;
        while (Date.now() < until && !abort()) await new Promise((r) => setTimeout(r, Math.min(250, until - Date.now())));
        start = Date.now() - ((k + 1) * 1000) / fps;
        continue;
      }
      const wait = start + ((k + 1) * 1000) / fps - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    return true;
  }

  /**
   * The frames of an animation, as parts (`updates[k]`: what changed since
   * frame k − 1, null when nothing did), on a screen that takes them. None
   * is skipped: each builds on the one before (a slow screen merges what it
   * couldn't take yet, frame-log.ts). On a screen whose clock Kiosko knows,
   * they all go at once, each with the moment it is shown: the screen plays
   * them on time whatever the network does, and screens that start one at
   * the same moment play it together. Cut short (an alert, new data), the
   * next frame goes whole, so the screen drops the frames it still had
   * queued.
   */
  private async playAnimationParts(updates: (FrameUpdate | null)[], fps: number, hold: { index: number; ms: number } | undefined, abort: () => boolean, what: string, paintStart: number, shows: FrameLook, at?: number): Promise<boolean> {
    const step = 1000 / fps;
    const holdAt = hold ? Math.max(0, Math.min(updates.length - 1, hold.index - 1)) : -1;
    const ahead = !!this.device.timeline?.();
    this.rt.log(`screen:${this.screen.name}`, `animating ${what}: ${updates.length} frames at ${fps} fps in parts${ahead ? ', on the screen\'s clock' : ''} (painted in ${Date.now() - paintStart} ms)${inSync(at)}`, 'debug');
    // What the animation changed, all of it: sent again in one piece with the next frame (see `partsCover`).
    let cover: Rect | null = null;
    for (const u of updates)
      for (const p of u?.parts ?? []) {
        if (!cover) cover = { x: p.x, y: p.y, w: p.w, h: p.h };
        else {
          const x = Math.min(cover.x, p.x);
          const y = Math.min(cover.y, p.y);
          cover = { x, y, w: Math.max(cover.x + cover.w, p.x + p.w) - x, h: Math.max(cover.y + cover.h, p.y + p.h) - y };
        }
      }
    this.partsCover = cover;
    const cut = () => {
      this.requestFull();
      return false;
    };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    if (ahead) {
      const start = at ?? Date.now() + TIMELINE_LEAD_MS;
      let shift = 0;
      for (let k = 0; k < updates.length; k++) {
        if (abort()) return cut();
        const u = updates[k];
        if (u) await this.sendUpdate({ ...u, at: start + shift + k * step }, shows);
        if (k === holdAt && hold) shift += hold.ms;
      }
      const end = start + shift + updates.length * step;
      while (Date.now() < end) {
        if (abort()) return cut();
        await sleep(Math.min(100, end - Date.now()));
      }
      return true;
    }
    if (at !== undefined && !(await waitUntil(at, abort))) return cut();
    let start = at ?? Date.now();
    for (let k = 0; k < updates.length; k++) {
      if (abort()) return cut();
      const u = updates[k];
      if (u) await this.sendUpdate(u, shows);
      if (hold && k === holdAt) {
        const until = Date.now() + hold.ms;
        while (Date.now() < until && !abort()) await sleep(Math.min(250, until - Date.now()));
        start = Date.now() - ((k + 1) * 1000) / fps;
        continue;
      }
      const wait = start + (k + 1) * step - Date.now();
      if (wait > 0) await sleep(wait);
    }
    return true;
  }

  /**
   * Plays an interlude as soon as the screen is free: now if it is, or right
   * after the paint or animation under way (asked in the middle of one, it
   * used to be dropped without a word).
   */
  async playNow(slotId: string, play = false): Promise<void> {
    if (this.off || this.alert || this.paused) return;
    this.wanted = slotId;
    this.wantedPlay = play;
    if (this.busy) return;
    this.busy = true;
    try {
      this.wanted = null;
      this.wantedPlay = false;
      await this.maybeInterlude(Date.now(), slotId, play);
    } finally {
      this.busy = false;
    }
  }

  stopInterlude(): void {
    this.interlude = null;
    this.pad = null;
  }

  dataChanged(change: { source?: string; instance?: string }): void {
    if ((change.instance && this.visibleIds.has(change.instance)) || (change.source && this.sourceTypes.has(change.source))) this.dirty = true;
  }

  setPinned(pageId: string | null): void {
    this.pinned = pageId;
    // Pinned from outside (the editor, Home Assistant) after a tap: the pin wins.
    this.tapPage = this.heldPage = null;
    this.dirty = true;
  }

  setContext(pick: ContextPick | null): void {
    if (pick?.page !== this.context?.page) this.dirty = true;
    this.context = pick;
  }

  setOff(off: boolean): void {
    this.off = off;
    if (off) this.stopInterlude();
    this.dirty = true;
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      // What plays stops at its next frame; nothing is asked for meanwhile.
      this.stopInterlude();
      this.wanted = null;
      this.animatable = [];
      return;
    }
    // Back: whatever the panel shows (its logo, an old picture) is replaced by a full frame painted from scratch.
    this.tiles.clear();
    this.last = null;
    this.partsPrev = null;
    this.alertKey = null;
    this.cardKey = null;
    this.dirty = true;
  }

  /**
   * See `Runner.tap`. `shown`: when the frame numbered `seq` reached the
   * glass (a thread is told by the main thread, which has the device);
   * missing: the device's ACKs, else when its `send` ended. A widget's
   * `tap` (step 5.1) may take its time: the answer comes when it has
   * answered, or after `TAP_TIMEOUT_MS`.
   */
  async tap(input: TapInput, shown?: (seq: number) => number | null): Promise<TapOutcome> {
    const now = Date.now();
    const touch = screenTouch(this.screen);
    this.glass.prune(now);
    // A copy: frames come and go while a widget answers, and a pass goes on with what was on the glass.
    const records = this.glass.records.slice();
    let index = records.length - 1;
    if (input.frameAt !== undefined) {
      // The editor's picture: the frame it shows, or the latest when it is not kept any more.
      const i = this.glass.indexAt(input.frameAt);
      if (i >= 0) index = i;
    } else if (input.seq !== undefined) index = this.glass.indexOf(input.seq);
    const glassAt = (r: GlassRecord) => (shown ? shown(r.seq) : (this.device.shownAt?.(r.seq) ?? null)) ?? r.sentAt ?? r.handedAt;
    const a = this.alert?.top;
    const scene = {
      records,
      index,
      glassAt,
      touch,
      now,
      alert: a ? { id: a.id, critical: a.level === 'critical', dismissible: a.dismissible } : null,
      interlude: this.interlude ? { type: this.interlude.type, play: this.interlude.play } : null,
      confirm: this.confirm,
      pages: this.tapPages(now),
    };
    const d = decideTap(input, scene);
    if (d.do !== 'widget') return this.applyTap(d, now);
    // 5.1 Its widget answers; passed on, the tile (5.2) and the page (6) as if it had no `tap`.
    if (this.answering.has(d.tile)) return { result: 'ignored', why: 'tapping', at: now, ...(d.x !== undefined ? { x: d.x, y: d.y } : {}), tile: d.tile };
    this.answering.add(d.tile);
    // What its data does from now on is likely its answer (a file written, a light switched): see `TAP_ECHO_MS`.
    this.tappedAt = now;
    let answer: TapResult | 'failed';
    try {
      answer = await this.askWidget(d);
    } finally {
      this.answering.delete(d.tile);
    }
    const after = Date.now();
    const at = { at: after, ...(d.x !== undefined ? { x: d.x, y: d.y } : {}), tile: d.tile };
    if (answer === 'failed') return { result: 'ignored', why: 'failed', ...at };
    if (answer.pass) return this.applyTap(decideTap(input, { ...scene, now: after, pages: this.tapPages(after) }, { passed: true }), after);
    const w = d.widget;
    const out: TapOutcome = { result: 'widget', ...at, to: w.instance };
    if ('view' in answer && answer.view !== undefined) {
      const def = this.rt.registry.widget(w.type);
      if (answer.view === null) {
        this.views.delete(w.instance);
        out.view = 'cleared';
      } else {
        let json: string | undefined;
        try {
          json = JSON.stringify(answer.view);
        } catch {
          json = undefined;
        }
        if (json === undefined || json.length > MAX_VIEW_BYTES) this.rt.log(w.type, `tap: a view must be plain data under ${MAX_VIEW_BYTES} bytes as JSON; ignored`);
        else {
          const viewMs = Math.max(1000, Math.min(MAX_VIEW_MS, def?.viewMs ?? VIEW_MS));
          // A copy: whatever the widget keeps of what it returned, the view stays as it was.
          this.views.set(w.instance, { view: JSON.parse(json) as unknown, until: after + viewMs });
          out.view = 'set';
          out.until = after + viewMs;
        }
      }
    }
    if (answer.refresh) {
      this.rt.refreshWidget?.(w.instance);
      out.refresh = true;
    }
    // The tile stays on the widget the person is using, a while (a stack would turn away from it).
    const until = after + touch.holdMs;
    this.tapTiles.set(d.tile, { id: w.instance, until });
    this.attended(after, touch.holdMs);
    return out;
  }

  /** A widget's `tap`, as it was painted in the frame touched: its answer, or `failed` (it threw, timed out, or is gone). */
  private async askWidget(d: Extract<TapDecision, { do: 'widget' }>): Promise<TapResult | 'failed'> {
    const w = d.widget;
    const def = this.rt.registry.widget(w.type);
    if (!def?.tap) return 'failed';
    const [plugin] = w.type.split('/');
    const now = Date.now();
    const cfg = this.rt.config;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error(`no answer in ${TAP_TIMEOUT_MS / 1000} s`)), TAP_TIMEOUT_MS);
    timer.unref?.();
    try {
      const ctx = {
        ...baseContext(cfg, plugin!, this.rt.log, now),
        options: w.options,
        data: w.data,
        sources: w.sources,
        now,
        working: this.rt.working(now),
        workday: cfg.workday,
        ...(cfg.location ? { location: cfg.location } : {}),
        ...(w.view !== undefined ? { view: w.view } : {}),
        event: d.event,
        box: d.box,
        signal: abort.signal,
        canvas: CANVAS,
      };
      const answer = await Promise.race([
        Promise.resolve(def.tap(ctx as Parameters<NonNullable<typeof def.tap>>[0])),
        new Promise<never>((_, reject) => abort.signal.addEventListener('abort', () => reject(abort.signal.reason as Error), { once: true })),
      ]);
      return answer && typeof answer === 'object' ? answer : {};
    } catch (err) {
      this.rt.log(w.type, `tap failed: ${errorMessage(err, resolveLocale(cfg))}`);
      return 'failed';
    } finally {
      clearTimeout(timer);
      if (!abort.signal.aborted) abort.abort();
    }
  }

  /** What a decision (other than asking a widget) does to the screen. */
  private applyTap(d: TapDecision, now: number): TapOutcome {
    const touch = screenTouch(this.screen);
    const out: TapOutcome = { result: 'ignored', at: now, ...(d.x !== undefined ? { x: d.x, y: d.y } : {}) };
    const until = now + touch.holdMs;
    switch (d.do) {
      case 'ignore':
        return { ...out, why: d.why };
      case 'widget':
        // Asked by `tap`, never here.
        return { ...out, why: 'failed' };
      case 'alert':
        // Dismissed by the runtime (everywhere, as from the editor); a critical one waits for a second tap.
        this.confirm = d.dismiss ? null : { alert: d.alert, until: now + CONFIRM_MS };
        if (!d.dismiss) this.alertKey = null;
        this.attended(now, touch.holdMs);
        return { ...out, result: 'alert', alert: d.alert, ...(d.dismiss ? {} : { confirm: true, until: now + CONFIRM_MS }) };
      case 'wake':
        this.awakeUntil = now + touch.wakeMs;
        this.attended(now, touch.holdMs);
        return { ...out, result: 'wake', until: this.awakeUntil };
      case 'interlude':
        this.stopInterlude();
        this.attended(now, touch.holdMs);
        return { ...out, result: 'interlude' };
      case 'stack':
        this.tapTiles.set(d.tile, { id: d.to, until });
        this.attended(now, touch.holdMs);
        return { ...out, result: 'stack', tile: d.tile, from: d.from, to: d.to, until, ...(d.back ? { back: true } : {}) };
      case 'page':
        this.tapPage = { id: d.to, until };
        this.tapTiles.clear();
        this.attended(now, touch.holdMs, d.to);
        return { ...out, result: 'page', from: d.from, to: d.to, until, ...(d.tile ? { tile: d.tile } : {}), ...(d.back ? { back: true } : {}) };
    }
  }

  /** The view a tap chose for an instance, while it lasts. */
  private viewNow(instanceId: string, now: number): unknown {
    const v = this.views.get(instanceId);
    if (!v) return undefined;
    if (now >= v.until) {
      this.views.delete(instanceId);
      return undefined;
    }
    return v.view;
  }

  /** The screen takes taps: its device sends them and its owner wants them (`ctx.touch`, for hints). */
  private touchable(): boolean {
    return screenTouch(this.screen).mode !== 'off' && !!this.device.input?.kinds.includes('tap');
  }

  /** What the compositor needs for each widget's `ctx.touch` (see `widgetTouch`). */
  private touchInput(): { touch?: true; touchAll?: true } {
    if (!this.touchable()) return {};
    return screenTouch(this.screen).mode === 'all' ? { touch: true, touchAll: true } : { touch: true };
  }

  /** A tap did something: the pages stay where they are a while (someone is looking), and it shows at once. */
  private attended(now: number, holdMs: number, page = this.page?.id): void {
    this.taps++;
    this.tappedAt = now;
    if (page) this.heldPage = { id: page, until: now + holdMs };
    this.dirty = true;
    this.paintSoon();
  }

  /** Paints now, or right after the paint under way: a tap's answer doesn't wait for the next tick. */
  paintSoon(): void {
    if (this.closed) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    void this.update(Date.now());
  }

  /** The pages a tap goes through, in the config's order: those in the rotation (all, when none is), and the pinned and the context page. */
  private tapPages(now: number): string[] {
    const working = this.rt.working(now);
    const eligible = this.screen.pages.filter((p) => p.enabled !== false && whenMatches(p.when, working));
    const rotation = eligible.filter(inRotation);
    const base = rotation.length ? rotation : eligible;
    const ctx = this.context?.page ?? null;
    return eligible.filter((p) => base.includes(p) || p.id === ctx || p.id === this.pinned).map((p) => p.id);
  }

  /** The widgets taps chose for tiles, while they last. */
  private tapForced(now: number): Record<string, string> | null {
    for (const [tile, h] of this.tapTiles) if (now >= h.until) this.tapTiles.delete(tile);
    return this.tapTiles.size ? Object.fromEntries([...this.tapTiles].map(([tile, h]) => [tile, h.id])) : null;
  }

  /** When something a tap chose or woke ends: the next paint, then. */
  private tapEnds(now: number): number {
    let at = Infinity;
    for (const h of this.tapTiles.values()) at = Math.min(at, h.until);
    // A view a tap chose goes back to the normal one by itself: painted then.
    for (const v of this.views.values()) if (v.until > now) at = Math.min(at, v.until);
    if (this.awakeUntil > now) at = Math.min(at, this.awakeUntil);
    return at;
  }

  /** A button from the Play page, for the interlude being played; false when none is. */
  press(e: PadEvent): boolean {
    if (!this.pad || !PAD_KEYS.includes(e.key)) return false;
    this.pad.send({ key: e.key, pressed: !!e.pressed });
    return true;
  }

  private deviceTaken = false;
  takeDevice(): Device {
    this.deviceTaken = true;
    this.device.owner = null;
    this.unlisten?.();
    this.unlisten = null;
    return this.device;
  }

  close(): void {
    this.closed = true;
    this.interlude = null;
    this.unlisten?.();
    this.unlisten = null;
    if (!this.deviceTaken) this.device.close();
  }
}

