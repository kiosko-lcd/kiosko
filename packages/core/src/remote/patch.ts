/**
 * The PATCH message of the screen protocols (docs/remote-screen.md): parts of
 * a frame (frame-parts.ts) in steps, each step shown whole at its time. Used
 * by remote screens (ESP32) and browser screens alike; the viewer bundles the
 * reader. Pure: Uint8Array and DataView only.
 *
 *   u32  n            the message's number, ACKed like a FRAME's
 *   u16  width        the whole picture's size: every part lies inside it
 *   u16  height
 *   u8   flags        bit 0 RESET: forget the steps still waiting to be shown
 *   u8   steps        1..255
 *   per step:
 *     u32 atHi, atLo  when to show it, on the screen's own clock (ms, see
 *                     TIME); 0: as soon as it is ready
 *     u8  parts       0..255
 *     per part:
 *       u16 x, y, w, h
 *       u32 len, then len bytes: a baseline JPEG (or, for browsers, a PNG)
 *
 * All big-endian. A step's parts are drawn in order, all at once.
 */
import type { FramePart } from '../frame-parts.ts';

export const PATCH_RESET = 1;

export interface PatchStep {
  /** On the screen's clock, ms; 0: as soon as it is ready. */
  at: number;
  parts: FramePart[];
}

export interface Patch {
  n: number;
  width: number;
  height: number;
  /** Forget what still waits to be shown (a whole new picture, an alert over an animation). */
  reset: boolean;
  steps: PatchStep[];
}

const HEAD = 10;
const STEP_HEAD = 9;
const PART_HEAD = 12;

/** Bytes a step takes in a PATCH. */
export function stepSize(s: PatchStep): number {
  return STEP_HEAD + s.parts.reduce((n, p) => n + PART_HEAD + p.data.length, 0);
}

/** Bytes of the whole PATCH payload (without the message's own type and framing). */
export function patchSize(steps: readonly PatchStep[]): number {
  return HEAD + steps.reduce((n, s) => n + stepSize(s), 0);
}

export function encodePatch(p: Patch): Uint8Array {
  if (!p.steps.length || p.steps.length > 255) throw new Error(`a PATCH has 1-255 steps, not ${p.steps.length}`);
  const out = new Uint8Array(patchSize(p.steps));
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
  v.setUint32(0, p.n >>> 0);
  v.setUint16(4, p.width);
  v.setUint16(6, p.height);
  out[8] = p.reset ? PATCH_RESET : 0;
  out[9] = p.steps.length;
  let o = HEAD;
  for (const s of p.steps) {
    if (s.parts.length > 255) throw new Error(`a step has at most 255 parts, not ${s.parts.length}`);
    const at = Math.max(0, Math.round(s.at));
    v.setUint32(o, Math.floor(at / 2 ** 32));
    v.setUint32(o + 4, at % 2 ** 32);
    out[o + 8] = s.parts.length;
    o += STEP_HEAD;
    for (const part of s.parts) {
      if (part.x < 0 || part.y < 0 || part.w <= 0 || part.h <= 0 || part.x + part.w > p.width || part.y + part.h > p.height) throw new Error(`part ${part.w}x${part.h}+${part.x}+${part.y} is outside ${p.width}x${p.height}`);
      v.setUint16(o, part.x);
      v.setUint16(o + 2, part.y);
      v.setUint16(o + 4, part.w);
      v.setUint16(o + 6, part.h);
      v.setUint32(o + 8, part.data.length);
      out.set(part.data, o + PART_HEAD);
      o += PART_HEAD + part.data.length;
    }
  }
  return out;
}

/** A PATCH payload, or null if it is malformed (cut short, a part outside the picture, bytes left over). */
export function readPatch(b: Uint8Array): Patch | null {
  if (b.length < HEAD) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const width = v.getUint16(4);
  const height = v.getUint16(6);
  const count = b[9]!;
  if (!width || !height || !count) return null;
  const steps: PatchStep[] = [];
  let o = HEAD;
  for (let s = 0; s < count; s++) {
    if (o + STEP_HEAD > b.length) return null;
    const at = v.getUint32(o) * 2 ** 32 + v.getUint32(o + 4);
    const n = b[o + 8]!;
    o += STEP_HEAD;
    const parts: FramePart[] = [];
    for (let k = 0; k < n; k++) {
      if (o + PART_HEAD > b.length) return null;
      const x = v.getUint16(o);
      const y = v.getUint16(o + 2);
      const w = v.getUint16(o + 4);
      const h = v.getUint16(o + 6);
      const len = v.getUint32(o + 8);
      o += PART_HEAD;
      if (!w || !h || x + w > width || y + h > height || o + len > b.length) return null;
      parts.push({ x, y, w, h, data: b.subarray(o, o + len) });
      o += len;
    }
    steps.push({ at, parts });
  }
  if (o !== b.length) return null;
  return { n: v.getUint32(0), width, height, reset: (b[8]! & PATCH_RESET) !== 0, steps };
}
