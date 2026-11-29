/**
 * Screens from plugins: a plugin can bring the support for a kind of screen
 * (a USB panel, an e-ink board, a frame on the network) without touching
 * Kiosko's core. It declares a `DeviceDefinition` in `devices`, and a screen
 * whose config says `device: { driver: '<plugin>/<id>', ...options }` sends
 * its frames there.
 *
 * The device says what it can show (`DeviceCapabilities`): the formats it
 * takes, how many colours, how big and how often. Kiosko adapts every frame
 * to that before the plugin sees it (rotation, quantizing and dithering to
 * grays, black and white or a palette, packing the bytes, the frame rate,
 * leaving out frames equal to the last one), so `send` gets something the
 * screen can show as it is.
 *
 * Two ways of getting the frame there:
 *
 *   - **push** (the default): Kiosko calls `send` with each new frame, as it
 *     does for an LCD on USB.
 *   - **pull**: the screen asks for its picture when it wakes (a battery
 *     e-ink display that sleeps for minutes). The plugin serves
 *     `ctx.latest()` when it is asked, and says when the screen will ask
 *     next with `ctx.wakeAt()`: Kiosko paints that screen only then, just
 *     before, and not in between.
 *
 * Pure types and a few pure helpers: no Node.
 */
import type { Capability } from './capabilities.ts';
import type { BaseContext } from './plugin.ts';
import type { Localized } from './i18n.ts';
import type { Infer, ObjectField } from './schema.ts';

/**
 * The name of this feature for capability negotiation (backlog item 65):
 * an engine that runs device plugins has `devices`. A plugin that only
 * brings a device can require it.
 */
export const DEVICES_CAPABILITY = 'devices' as const satisfies Capability;

/**
 * How the bytes of a frame come, one of the device's `formats`:
 *
 *   - `jpeg`, `png`: an encoded image (a PNG of a grayscale, 1-bit or
 *     palette screen is a grayscale or indexed PNG of that depth);
 *   - `rgba`: 4 bytes a pixel, rows top to bottom (`stride` = width × 4),
 *     already reduced to the device's colours;
 *   - `gray8`: 1 byte a pixel, 0 black … 255 white, only the device's levels;
 *   - `mono1`: 1 bit a pixel, 8 pixels a byte, the leftmost in the highest
 *     bit, 1 = white, each row padded to a whole byte (`stride` = ⌈width/8⌉);
 *   - `index8`: 1 byte a pixel, the index of its colour in the palette.
 */
export type DeviceFormat = 'jpeg' | 'png' | 'rgba' | 'gray8' | 'mono1' | 'index8';
export const DEVICE_FORMATS: readonly DeviceFormat[] = ['jpeg', 'png', 'rgba', 'gray8', 'mono1', 'index8'];

/**
 * The colours a screen shows:
 *
 *   - `rgb`: full colour (an LCD);
 *   - `gray` with `levels` (2–256): evenly spaced grays from black to white
 *     (4 for most e-ink panels in their gray mode, 16 for an Inkplate);
 *   - `mono`: black and white only (the same as 2 levels);
 *   - `palette`: exactly these colours, `#rrggbb` (a Spectra 6 panel:
 *     black, white, red, yellow, blue, green).
 */
export type ColorMode = { kind: 'rgb' } | { kind: 'gray'; levels: number } | { kind: 'mono' } | { kind: 'palette'; colors: readonly string[] };

/**
 * How a picture is brought down to few colours:
 *
 *   - `ordered` (Bayer 8×8, the default): each pixel decided by its own
 *     value and place alone. Flat areas get an even, regular pattern; a
 *     change in one corner changes only that corner, so the next frame of
 *     an unchanged page is identical, partial refreshes stay small and
 *     nothing shimmers between frames.
 *   - `floyd-steinberg`: error diffusion; finer for photographs, but a
 *     change anywhere moves the pattern below and to the right of it.
 *   - `atkinson`: error diffusion that drops a quarter of the error: more
 *     contrast, flat areas closer to pure black and white.
 *   - `none`: the nearest colour, no dithering (line art, pure text).
 */
export type Dither = 'ordered' | 'floyd-steinberg' | 'atkinson' | 'none';
export const DITHERS: readonly Dither[] = ['ordered', 'floyd-steinberg', 'atkinson', 'none'];

export interface DeviceCapabilities {
  /** What `send` (or `latest`) accepts, in the order the device prefers them. Kiosko uses the first. */
  formats: readonly DeviceFormat[];
  /** The colours it shows. Default: `rgb`. */
  color?: ColorMode;
  /** How to dither down to `color` (see `Dither`). Default: `ordered`; the screen's config may change it. */
  dither?: Dither;
  /** Largest frame it takes, in bytes; a JPEG over it is encoded again at a lower quality. 0 or missing: no limit. */
  maxBytes?: number;
  /** Most frames a second it can show (0.2: one every 5 s, an e-ink refresh). Frames in between are merged: the last one wins. */
  maxFps?: number;
  /** It turns the picture itself: Kiosko paints it upright and tells it the angle (`setRotation`). */
  rotates?: boolean;
  /** `push` (the default) or `pull` (see the top of this file). */
  mode?: 'push' | 'pull';
  /**
   * Pull screens: how long before the screen's next wake (`ctx.wakeAt`)
   * Kiosko paints, so the picture is ready. Default 3000 ms.
   */
  leadMs?: number;
  /** It tells whether its screen is there (`ctx.setPresence`): while it is absent, Kiosko paints nothing for it. */
  presence?: boolean;
  /** It wants to know what changed since the last frame (`DeviceFrame.changed`), for partial refreshes. Raw formats only. */
  partial?: boolean;
}

/** A rectangle of the frame, in its pixels. */
export interface DeviceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A frame as the device gets it: already its size, its way round and its colours. */
export interface DeviceFrame {
  format: DeviceFormat;
  /** The picture's size as sent (after turning it for the panel). */
  width: number;
  height: number;
  /** Bytes per row of a raw format (`rgba`, `gray8`, `mono1`, `index8`); 0 for `jpeg` and `png`. */
  stride: number;
  data: Buffer;
  /** The colours it was reduced to. */
  color: ColorMode;
  /** Counts the frames sent to this device, from 1. */
  seq: number;
  /** When it was painted (ms since the epoch). */
  at: number;
  /**
   * With `partial`: the part that changed since the frame before, or null
   * when the whole frame should be drawn (the first one, a new size). A
   * frame equal to the one before is never sent.
   */
  changed?: DeviceRect | null;
}

export type DevicePresence = 'present' | 'absent' | 'unknown';

/** What the editor shows on the screen's card. */
export interface DeviceStatusReport {
  ok: boolean;
  /** One line; in the user's language when it is `Localized`. */
  message: Localized;
  /**
   * For built-in drivers: a code the editor says in its own words
   * (`device.<code>`), with `params`. Plugins say it in `message`.
   */
  code?: string;
  params?: Record<string, string | number>;
  /** The size the hardware reports, if it does. */
  detected?: { width: number; height: number; rotate?: number };
}

export interface DeviceContext<O> extends BaseContext {
  options: O;
  /** The screen it shows, as configured (its size before turning it, its rotation). */
  screen: { id: string; name: string; width: number; height: number; rotate: number };
  /** What Kiosko adapts frames to (the definition's, for these options). */
  capabilities: DeviceCapabilities;
  /** The last frame sent (push) or painted for it (pull), or null before the first. */
  latest(): DeviceFrame | null;
  /**
   * Pull screens: the screen will ask again at `at` (ms since the epoch):
   * Kiosko paints it `leadMs` before. Call it each time the screen asks,
   * with the time you told it to sleep until. Null: don't paint until told.
   */
  wakeAt(at: number | null): void;
  /**
   * Pull screens: paint now (the screen woke early, a button was pressed)
   * and resolve with the new frame, or with the latest one if painting
   * takes longer than `timeoutMs` (default 5000).
   */
  paintNow(timeoutMs?: number): Promise<DeviceFrame | null>;
  /** Whether its screen is there (with `capabilities.presence`); `why` for the log. */
  setPresence(state: DevicePresence, why?: string): void;
  /** What the editor says about it. */
  setStatus(status: DeviceStatusReport): void;
  /** Aborted when the device is closed (the screen removed or changed, Kiosko stopping). */
  signal: AbortSignal;
}

/** What `open` returns: how to give the screen its frames, and the rest. */
export interface DeviceHandle {
  /** Push screens: a new frame (never one equal to the last). A rejection is shown on the screen's card. */
  send?(frame: DeviceFrame): void | Promise<void>;
  /** With `rotates`: the screen's rotation changed. */
  setRotation?(rotate: number): void;
  /** Screens with a backlight: 0-100, null back to its own. */
  setDim?(level: number | null): void;
  /** Kiosko paused the screen (its panel is absent) or resumed it. */
  pausedChanged?(paused: boolean): void;
  /** Let go of the hardware, stop servers and timers. */
  close?(): void | Promise<void>;
}

/**
 * A kind of screen a plugin brings. Addressed as `<plugin>/<id>` in a
 * screen's `device.driver`; its options sit next to `driver`.
 */
export interface DeviceDefinition<OF extends ObjectField<any> = ObjectField<any>> {
  /** Unique inside the plugin: lowercase letters, digits and dashes. */
  id: string;
  name: Localized;
  description?: Localized;
  /** An icon of the editor (Lucide name). */
  icon?: string;
  /** Its settings (a folder, a port, a serial number), as a screen's `device` beside `driver`. */
  options?: OF;
  /** What it can show; a function when it depends on the options (a panel in 1-bit or in 4-gray mode). */
  capabilities: DeviceCapabilities | ((options: Infer<OF>) => DeviceCapabilities);
  /** Opens it for a screen. Throwing shows the error on the screen's card; Kiosko tries again when the config changes. */
  open(ctx: DeviceContext<Infer<OF>>): DeviceHandle | Promise<DeviceHandle>;
}

export function defineDevice<OF extends ObjectField<any> = ObjectField<{}>>(d: DeviceDefinition<OF>): DeviceDefinition<OF> {
  return d;
}

/** The capabilities of a device for these options. */
export function capabilitiesOf<OF extends ObjectField<any>>(d: Pick<DeviceDefinition<OF>, 'capabilities'>, options: Infer<OF>): DeviceCapabilities {
  return typeof d.capabilities === 'function' ? d.capabilities(options) : d.capabilities;
}

/** Whether a colour mode has few colours (anything but `rgb`): those screens get the ink theme. */
export function isLimitedColor(c: ColorMode | undefined): boolean {
  return !!c && c.kind !== 'rgb';
}
