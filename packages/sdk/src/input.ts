/**
 * Touch (docs/es/estudio-tactil.md): what a person does on a screen, as the
 * screen tells Kiosko. The screen sees the finger and decides it was a tap;
 * Kiosko decides what the tap does (dismiss an alert, wake the screen, the
 * next widget of a stack, the next page).
 *
 * Pure types: no Node. The core, the browser viewer, plugins that bring a
 * screen and widgets that answer a tap use them.
 */
import type { Capability } from './capabilities.ts';

/**
 * A Kiosko that hands taps to the widget under the finger (`tap`, `view`,
 * `tapActs` in `WidgetDefinition`) has this capability.
 */
export const TOUCH_CAPABILITY = 'touch' as const satisfies Capability;

/**
 * What a person did on a screen. Only `tap` for now; a long press, a swipe
 * and others may come: whoever handles them ignores the kinds it doesn't
 * know.
 */
export type InputKind = 'tap';
export const INPUT_KINDS: readonly InputKind[] = ['tap'];

/**
 * A tap as a screen sends it to Kiosko: in pixels of the frame it was
 * showing (the frame as the device got it: its `width × height`), with the
 * device's own turning, scaling or calibration already undone.
 */
export interface DeviceInput {
  kind: InputKind;
  x: number;
  y: number;
  /**
   * The number of the frame on the glass when the finger went down, as the
   * device counts the frames it is given (`DeviceFrame.seq`). Missing: the
   * latest.
   */
  seq?: number;
  /** Ms from the finger going down to sending this. Missing: 0. */
  age?: number;
}

/**
 * A tap as a widget gets it (`WidgetDefinition.tap`): where on the widget,
 * and how long what it showed there had been on the glass.
 */
export interface TapEvent {
  kind: InputKind;
  /**
   * Where, in the coordinates `render` paints in (those of `ctx.box`), the
   * widget's zoom undone. Always inside the box: a tap on a card's title or
   * padding goes to the tile (the next widget of its stack), not to the
   * widget.
   */
  x: number;
  y: number;
  /** The same, as fractions of the widget's box: 0 left/top … 1 right/bottom. */
  fx: number;
  fy: number;
  /** When the finger went down (ms since the epoch, Kiosko's clock). */
  at: number;
  /**
   * How long what the widget showed (its data, sources, options and view)
   * had been on the glass when the finger went down, in ms. Little means it
   * had just changed: a list whose rows moved may prefer to do nothing.
   * Widgets that act (`tapActs`) are not even asked then, unless a tap made
   * the change. Being painted again as time passes (a clock, a running
   * stopwatch) is no change: from Kiosko 0.2.30 it doesn't count (before,
   * every new picture did).
   */
  changedMs: number;
}
