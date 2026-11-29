/**
 * Bringing a painted frame down to what a screen can show (screens from
 * plugins, see the SDK's device.ts): quantizing to its grays, black and
 * white or palette, dithering, packing the bytes in its format, and the
 * part that changed since the last frame (for partial refreshes).
 *
 * The dithering Kiosko uses by default is **ordered** (an 8×8 Bayer
 * matrix), not error diffusion. Kiosko's pages are mostly flat colour and
 * text that change a little at a time (a clock, a number), shown on screens
 * that refresh slowly and partially. With ordered dithering each pixel
 * depends on its own value and place only, so:
 *
 *   - a page that didn't change gives the same bytes (the frame is not sent
 *     again), and one that changed in a corner changes only that corner:
 *     the partial refresh stays small and the rest doesn't flash or ghost;
 *   - flat surfaces get an even pattern instead of the drifting "worms"
 *     error diffusion leaves, which shimmer from one frame to the next;
 *   - colours that are already on the device's lattice (the ink theme's
 *     black, white and, on 4 grays, its two grays) come out exactly, with
 *     no stray dots around text.
 *
 * Floyd–Steinberg (serpentine) and Atkinson are there for photographs,
 * where error diffusion keeps more detail: a screen picks them with its
 * `dither`, or a device suggests one.
 *
 * Pure but for `zlib` (the PNG encoder).
 */
import { deflateSync } from 'node:zlib';
import type { ColorMode, DeviceFormat, DeviceRect, Dither } from '@kiosko/sdk';

export type Rgb = [number, number, number];

/** The colours of a mode, darkest first for grays (index = level). Null for `rgb`. */
export function paletteOf(c: ColorMode): Rgb[] | null {
  if (c.kind === 'rgb') return null;
  if (c.kind === 'mono') return [[0, 0, 0], [255, 255, 255]];
  if (c.kind === 'gray') {
    const n = grayLevels(c);
    return Array.from({ length: n }, (_, k) => {
      const g = Math.round((k * 255) / (n - 1));
      return [g, g, g] as Rgb;
    });
  }
  return c.colors.map(parseHex);
}

export function grayLevels(c: ColorMode): number {
  if (c.kind === 'mono') return 2;
  if (c.kind === 'gray') return Math.max(2, Math.min(256, Math.round(c.levels)));
  return 0;
}

export function parseHex(c: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) throw new Error(`not a colour: ${JSON.stringify(c)} (use #rrggbb)`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Why a colour mode can't be used, or null. */
export function colorProblem(c: ColorMode): string | null {
  if (c.kind === 'gray' && !(c.levels >= 2 && c.levels <= 256)) return `gray levels must be 2-256, not ${c.levels}`;
  if (c.kind === 'palette') {
    if (!Array.isArray(c.colors) || c.colors.length < 2 || c.colors.length > 256) return 'a palette needs 2-256 colours';
    for (const x of c.colors) if (!/^#?[0-9a-f]{6}$/i.test(String(x).trim())) return `not a colour: ${JSON.stringify(x)} (use #rrggbb)`;
  }
  return null;
}

/** Whether `format` can carry frames of colour mode `c`. */
export function formatFits(format: DeviceFormat, c: ColorMode): boolean {
  if (format === 'mono1') return c.kind === 'mono' || (c.kind === 'gray' && grayLevels(c) === 2) || (c.kind === 'palette' && c.colors.length === 2);
  if (format === 'gray8') return c.kind === 'mono' || c.kind === 'gray';
  if (format === 'index8') return c.kind !== 'rgb';
  return true;
}

/** Luma of sRGB values (Rec. 709 weights), 0..255. */
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** "Redmean" distance squared: close to how different two colours look, cheaply. */
function dist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const rm = (r1 + r2) / 2;
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}

/**
 * How much of the way between two levels ordered dithering spreads its
 * pattern over: the middle 60 %. The fifth of a step at either end snaps to
 * the level: the anti-aliased edges of text and the faint shadows widgets
 * paint would otherwise be a fringe of loose dots around every letter on a
 * 1-bit screen. (Tuned on the showcase pages: 1 makes fuzzy letters, 0.4
 * starts to lose light fills.)
 */
export const ORDERED_SPAN = 0.6;

/** The 8×8 Bayer matrix, as thresholds in (0, 1). */
export const BAYER8: Float32Array = (() => {
  const m = new Float32Array(64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      // Bit-reversed interleave of x^y and y: the classic recursive construction.
      let v = 0;
      const a = x ^ y;
      for (let bit = 0; bit < 3; bit++) v |= (((a >> bit) & 1) << (5 - 2 * bit)) | (((y >> bit) & 1) << (4 - 2 * bit));
      m[y * 8 + x] = (v + 0.5) / 64;
    }
  return m;
})();

/**
 * Quantizes RGBA pixels (unpremultiplied, any alpha taken over `over`,
 * white by default: paper) to the colours of `color`: one palette index a
 * pixel. Grays and black and white work on luma alone; a palette on the
 * three channels.
 */
export function quantize(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, color: ColorMode, dither: Dither, over: Rgb = [255, 255, 255]): Uint8Array {
  const pal = paletteOf(color);
  if (!pal) throw new Error('rgb frames are not quantized');
  const n = width * height;
  const out = new Uint8Array(n);
  const levels = grayLevels(color);
  const flat = (i: number, ch: number) => {
    const a = rgba[i * 4 + 3]! / 255;
    return a >= 1 ? rgba[i * 4 + ch]! : rgba[i * 4 + ch]! * a + over[ch]! * (1 - a);
  };
  if (levels) {
    const step = 255 / (levels - 1);
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = luma(flat(i, 0), flat(i, 1), flat(i, 2));
    if (dither === 'ordered') {
      // The pattern covers the middle of each step only (`ORDERED_SPAN`): tones close to a level
      // snap to it. And an edge (a pixel between much darker and much lighter neighbours: the
      // anti-aliased rim of a letter) takes the nearest level: no fringe of loose dots around text.
      const lo = (1 - ORDERED_SPAN) / 2;
      const edge = Math.max(64, step * 0.75);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const q = v[i]! / step;
          if (isEdge(v, width, height, x, y, edge)) {
            out[i] = Math.min(levels - 1, Math.round(q));
            continue;
          }
          const base = Math.floor(q + 1e-6);
          // On the lattice (frac 0): exactly that level, no dots.
          out[i] = Math.min(levels - 1, base + (q - base > lo + ORDERED_SPAN * BAYER8[(y & 7) * 8 + (x & 7)]! ? 1 : 0));
        }
      return out;
    }
    if (dither === 'none') {
      for (let i = 0; i < n; i++) out[i] = Math.round(v[i]! / step);
      return out;
    }
    diffuse(v, width, height, dither, (val) => {
      const k = Math.max(0, Math.min(levels - 1, Math.round(val / step)));
      return [k, k * step];
    }, out);
    return out;
  }
  // A palette: three channels.
  const pr = pal.map((c) => c[0]), pg = pal.map((c) => c[1]), pb = pal.map((c) => c[2]);
  const nearest = (r: number, g: number, b: number) => {
    let best = 0, bd = Infinity;
    for (let k = 0; k < pal.length; k++) {
      const d = dist(r, g, b, pr[k]!, pg[k]!, pb[k]!);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  };
  if (dither === 'ordered' || dither === 'none') {
    const spread = dither !== 'none';
    const memo = new Map<number, number>();
    /**
     * Knoll's pattern dithering: for a colour, the 16 palette entries whose
     * average comes closest to it (each one picked against the error the
     * ones before left), darkest first; the Bayer threshold picks one. A gray
     * becomes black and white dots, not the palette's green that happens to
     * be nearest to it, and the result still depends on the pixel alone.
     */
    // Plain RGB distance here: the plan is about averages, which add up in RGB (tried against the
    // perceptual one on the showcase pages: that one drifted to blue on beige and gray).
    const nearestRgb = (r: number, g: number, b: number) => {
      let best = 0, bd = Infinity;
      for (let k = 0; k < pal.length; k++) {
        const d = (r - pr[k]!) ** 2 + (g - pg[k]!) ** 2 + (b - pb[k]!) ** 2;
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
      return best;
    };
    const plans = new Map<number, Uint8Array>();
    const planFor = (r: number, g: number, b: number): Uint8Array => {
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let plan = plans.get(key);
      if (plan) return plan;
      plan = new Uint8Array(16);
      let er = 0, eg = 0, eb = 0;
      for (let k = 0; k < 16; k++) {
        const c = nearestRgb(clamp(r + er), clamp(g + eg), clamp(b + eb));
        plan[k] = c;
        er += r - pr[c]!;
        eg += g - pg[c]!;
        eb += b - pb[c]!;
      }
      plan.sort((a, c) => luma(pr[a]!, pg[a]!, pb[a]!) - luma(pr[c]!, pg[c]!, pb[c]!));
      if (plans.size < 65536) plans.set(key, plan);
      return plan;
    };
    const lv = new Float32Array(n);
    for (let i = 0; i < n; i++) lv[i] = luma(flat(i, 0), flat(i, 1), flat(i, 2));
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const r = flat(i, 0), g = flat(i, 1), b = flat(i, 2);
        // Exactly a palette colour: that one (text and lines stay clean).
        const key = (r << 16) | (g << 8) | b;
        let k = memo.get(key);
        if (k === undefined) {
          k = nearest(r, g, b);
          if (pr[k] !== r || pg[k] !== g || pb[k] !== b) k = -1;
          if (memo.size < 65536) memo.set(key, k);
        }
        if (k >= 0) {
          out[i] = k;
          continue;
        }
        if (spread && isEdge(lv, width, height, x, y, 96)) {
          // The rim of a letter: one of the two colours it sits between (not a third one that
          // happens to be near its blend, like green between black and white on a Spectra 6).
          let dark = i, light = i;
          for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
            if (j < 0) continue;
            if (lv[j]! < lv[dark]!) dark = j;
            if (lv[j]! > lv[light]!) light = j;
          }
          const a = nearest(flat(dark, 0), flat(dark, 1), flat(dark, 2)), c = nearest(flat(light, 0), flat(light, 1), flat(light, 2));
          out[i] = dist(r, g, b, pr[a]!, pg[a]!, pb[a]!) <= dist(r, g, b, pr[c]!, pg[c]!, pb[c]!) ? a : c;
          continue;
        }
        out[i] = spread ? planFor(r, g, b)[Math.floor(BAYER8[(y & 7) * 8 + (x & 7)]! * 16)]! : nearest(r, g, b);
      }
    return out;
  }
  const cr = new Float32Array(n), cg = new Float32Array(n), cb = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    cr[i] = flat(i, 0);
    cg[i] = flat(i, 1);
    cb[i] = flat(i, 2);
  }
  const taps = dither === 'atkinson' ? ATKINSON : FLOYD;
  for (let y = 0; y < height; y++) {
    const ltr = dither === 'atkinson' || y % 2 === 0;
    for (let s = 0; s < width; s++) {
      const x = ltr ? s : width - 1 - s;
      const i = y * width + x;
      const r = clamp(cr[i]!), g = clamp(cg[i]!), b = clamp(cb[i]!);
      const k = nearest(r, g, b);
      out[i] = k;
      const er = r - pr[k]!, eg = g - pg[k]!, eb = b - pb[k]!;
      for (const [dx, dy, w] of taps) {
        const xx = x + (ltr ? dx : -dx), yy = y + dy;
        if (xx < 0 || xx >= width || yy >= height) continue;
        const j = yy * width + xx;
        cr[j] = cr[j]! + er * w;
        cg[j] = cg[j]! + eg * w;
        cb[j] = cb[j]! + eb * w;
      }
    }
  }
  return out;
}

/** Whether a pixel sits between neighbours (4-connected) at least `jump` apart in luma: an edge, not a flat tone. */
function isEdge(v: Float32Array, width: number, height: number, x: number, y: number, jump: number): boolean {
  const i = y * width + x;
  let lo = v[i]!, hi = lo;
  if (x > 0) {
    const a = v[i - 1]!;
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  if (x < width - 1) {
    const a = v[i + 1]!;
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  if (y > 0) {
    const a = v[i - width]!;
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  if (y < height - 1) {
    const a = v[i + width]!;
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return hi - lo >= jump;
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
/** Floyd–Steinberg's taps, for a row read left to right: [dx, dy, weight]. */
const FLOYD: [number, number, number][] = [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]];
/** Atkinson's: 6/8 of the error, so a quarter is dropped (more contrast). */
const ATKINSON: [number, number, number][] = [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]];

/** Error diffusion on one channel; `pick` gives the index and the value it stands for. Serpentine for Floyd–Steinberg. */
function diffuse(v: Float32Array, width: number, height: number, dither: Dither, pick: (val: number) => [number, number], out: Uint8Array): void {
  const taps = dither === 'atkinson' ? ATKINSON : FLOYD;
  for (let y = 0; y < height; y++) {
    const ltr = dither === 'atkinson' || y % 2 === 0;
    for (let s = 0; s < width; s++) {
      const x = ltr ? s : width - 1 - s;
      const i = y * width + x;
      const val = clamp(v[i]!);
      const [k, q] = pick(val);
      out[i] = k;
      const err = val - q;
      if (!err) continue;
      for (const [dx, dy, w] of taps) {
        const xx = x + (ltr ? dx : -dx), yy = y + dy;
        if (xx < 0 || xx >= width || yy >= height) continue;
        v[yy * width + xx] = v[yy * width + xx]! + err * w;
      }
    }
  }
}

/** Bytes per row of a raw format. */
export function strideOf(format: DeviceFormat, width: number): number {
  if (format === 'rgba') return width * 4;
  if (format === 'mono1') return Math.ceil(width / 8);
  if (format === 'gray8' || format === 'index8') return width;
  return 0;
}

/** Packs palette indices in a raw format (see `DeviceFormat`). */
export function pack(indices: Uint8Array, width: number, height: number, color: ColorMode, format: 'rgba' | 'gray8' | 'mono1' | 'index8'): Buffer {
  const pal = paletteOf(color)!;
  const stride = strideOf(format, width);
  const out = Buffer.alloc(stride * height);
  if (format === 'index8') return Buffer.from(indices.subarray(0, width * height));
  if (format === 'gray8') {
    for (let i = 0; i < indices.length; i++) out[i] = Math.round(luma(...pal[indices[i]!]!));
    return out;
  }
  if (format === 'mono1') {
    // 1 = white: the lighter of the two colours.
    const white = luma(...pal[1]!) >= luma(...pal[0]!) ? 1 : 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) if (indices[y * width + x] === white) out[y * stride + (x >> 3)]! |= 0x80 >> (x & 7);
    return out;
  }
  for (let i = 0; i < indices.length; i++) {
    const c = pal[indices[i]!]!;
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/* ---------- PNG of few colours ---------- */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * A PNG of palette indices, as small as the colours allow: grays as a
 * grayscale PNG of 1, 2, 4 or 8 bits (when the levels fall on that depth's
 * values, else 8 bits), a palette as an indexed PNG. What an e-ink screen
 * fetches: an 800×480 page in 1 bit is a few KB.
 */
export function encodePng(indices: Uint8Array, width: number, height: number, color: ColorMode): Buffer {
  const pal = paletteOf(color)!;
  const levels = grayLevels(color);
  let depth: number, colorType: number, value: (k: number) => number;
  if (levels) {
    const exact = [1, 2, 4, 8].find((d) => levels <= 1 << d && ((1 << d) - 1) % (levels - 1) === 0);
    depth = exact ?? 8;
    colorType = 0;
    const max = (1 << depth) - 1;
    value = exact ? (k) => (k * max) / (levels - 1) : (k) => pal[k]![0];
  } else {
    depth = pal.length <= 2 ? 1 : pal.length <= 4 ? 2 : pal.length <= 16 ? 4 : 8;
    colorType = 3;
    value = (k) => k;
  }
  const rowBytes = Math.ceil((width * depth) / 8);
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (rowBytes + 1) + 1; // filter byte 0: none
    for (let x = 0; x < width; x++) {
      const v = value(indices[y * width + x]!);
      if (depth === 8) raw[o + x] = v;
      else {
        const bit = x * depth;
        raw[o + (bit >> 3)]! |= v << (8 - depth - (bit & 7));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = colorType;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (colorType === 3) parts.push(chunk('PLTE', Buffer.from(pal.flat())));
  parts.push(chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/* ---------- what changed ---------- */

/**
 * The box around what differs between two frames of the same raw format
 * and size, or null when nothing does. `mono1` boxes go by whole bytes (8
 * pixels), the way 1-bit panels take partial updates anyway.
 */
export function changedRect(a: Buffer, b: Buffer, format: 'rgba' | 'gray8' | 'mono1' | 'index8', width: number, height: number): DeviceRect | null {
  const stride = strideOf(format, width);
  const bytesPx = format === 'rgba' ? 4 : 1;
  let x0 = Infinity, y0 = -1, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    let first = -1, last = -1;
    for (let i = 0; i < stride; i++)
      if (a[row + i] !== b[row + i]) {
        if (first < 0) first = i;
        last = i;
      }
    if (first < 0) continue;
    if (y0 < 0) y0 = y;
    y1 = y;
    const fx = format === 'mono1' ? first * 8 : Math.floor(first / bytesPx);
    const lx = format === 'mono1' ? Math.min(width - 1, last * 8 + 7) : Math.floor(last / bytesPx);
    if (fx < x0) x0 = fx;
    if (lx > x1) x1 = lx;
  }
  return y0 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** RGBA pixels of a raw frame (to show it in the editor, or save it as a picture). */
export function unpackToRgba(data: Buffer, format: 'rgba' | 'gray8' | 'mono1' | 'index8', width: number, height: number, color: ColorMode): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  if (format === 'rgba') {
    out.set(data.subarray(0, out.length));
    return out;
  }
  const pal = paletteOf(color) ?? [[0, 0, 0], [255, 255, 255]];
  const stride = strideOf(format, width);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let r: number, g: number, b: number;
      if (format === 'gray8') r = g = b = data[i]!;
      else if (format === 'mono1') r = g = b = (data[y * stride + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 255 : 0;
      else [r, g, b] = pal[data[i]!] ?? [0, 0, 0];
      out[i * 4] = r;
      out[i * 4 + 1] = g;
      out[i * 4 + 2] = b;
      out[i * 4 + 3] = 255;
    }
  return out;
}

/* ---------- the frame between the runner and the device ---------- */

/**
 * How an adapted frame travels from the screen's runner (maybe in its own
 * thread) to the device: the bytes with a small header saying their format
 * and size. Only between Kiosko's own parts: a plugin gets a `DeviceFrame`.
 */
const MAGIC = 0x4b444631; // "KDF1"
const HEADER = 16;
const FORMAT_CODES: DeviceFormat[] = ['jpeg', 'png', 'rgba', 'gray8', 'mono1', 'index8'];

export interface WireFrame {
  format: DeviceFormat;
  width: number;
  height: number;
  stride: number;
  data: Buffer;
}

export function wrapFrame(f: WireFrame): Buffer {
  const h = Buffer.alloc(HEADER);
  h.writeUInt32BE(MAGIC, 0);
  h[4] = FORMAT_CODES.indexOf(f.format);
  h.writeUInt16BE(Math.min(65535, f.width), 6);
  h.writeUInt16BE(Math.min(65535, f.height), 8);
  h.writeUInt32BE(f.stride, 10);
  return Buffer.concat([h, f.data]);
}

/** A wrapped frame, or null for any other buffer (a plain JPEG or PNG). */
export function unwrapFrame(b: Buffer): WireFrame | null {
  if (b.length < HEADER || b.readUInt32BE(0) !== MAGIC) return null;
  const format = FORMAT_CODES[b[4]!];
  if (!format) return null;
  return { format, width: b.readUInt16BE(6), height: b.readUInt16BE(8), stride: b.readUInt32BE(10), data: b.subarray(HEADER) };
}

/** Width and height of a PNG or a baseline/progressive JPEG, or null. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1]!;
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}
