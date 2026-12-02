/**
 * Touch (docs/es/estudio-tactil.md): what a person does on a screen, as the
 * screen tells Kiosko. The screen sees the finger and decides it was a tap;
 * Kiosko decides what the tap does (dismiss an alert, wake the screen, the
 * next widget of a stack, the next page).
 *
 * Pure types: no Node. The core, the browser viewer and plugins that bring a
 * screen use them.
 */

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
