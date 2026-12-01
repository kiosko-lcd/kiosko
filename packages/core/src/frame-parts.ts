/**
 * Frames in parts: what changed between two frames of a screen, as a few
 * rectangles, so a screen that takes parts (docs/remote-screen.md, PATCH) is
 * sent only those. A clock ticking on a 1920×462 page is a 140×55 piece of
 * ~2.5 KB instead of a ~66 KB frame, and the screen decodes only that.
 *
 * The rectangles sit on a grid of `CELL` px (16: a JPEG's 4:2:0 block), so a
 * part's blocks line up with the whole frame's, and so the driver can tell
 * cheaply which earlier parts a later one covers (frame-log.ts). Only the
 * right and bottom edges of the frame cut a cell short.
 *
 * Pure: no Node, no canvas. The runner (screen-runner.ts) compares the
 * pixels it painted and encodes the parts.
 */

/** The grid the parts sit on, px. */
export const CELL = 16;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A piece of a frame: where it goes, and its picture (a baseline JPEG, or a PNG for browsers). */
export interface FramePart extends Rect {
  data: Uint8Array;
}

/**
 * What a screen is sent instead of a whole frame: the parts that changed,
 * drawn in order over what it shows. A whole frame is one part covering it
 * all (`isFull`).
 */
export interface FrameUpdate {
  /** The whole picture's size: the parts lie inside it. */
  width: number;
  height: number;
  parts: FramePart[];
  /**
   * When the screen shows it, on Kiosko's clock (ms since the epoch): the
   * same instant on every screen (the driver turns it into each screen's
   * clock, see remote/clock.ts). Missing: as soon as it arrives.
   */
  at?: number;
}

/** Whether `u` is a whole frame: one part covering the picture. */
export function isFull(u: Pick<FrameUpdate, 'width' | 'height' | 'parts'>): boolean {
  const p = u.parts[0];
  return u.parts.length === 1 && !!p && p.x === 0 && p.y === 0 && p.w === u.width && p.h === u.height;
}

/** Columns and rows of cells of a `width × height` picture. */
export function gridOf(width: number, height: number): { cols: number; rows: number } {
  return { cols: Math.ceil(width / CELL), rows: Math.ceil(height / CELL) };
}

type Pixels = Uint8Array | Uint8ClampedArray;

/** A view of RGBA pixels as one 32-bit word each (aligned buffers), else null. */
function words(p: Pixels): Uint32Array | null {
  return p.byteOffset % 4 === 0 && p.length % 4 === 0 ? new Uint32Array(p.buffer, p.byteOffset, p.length / 4) : null;
}

/**
 * The cells whose pixels differ between two RGBA pictures of `width ×
 * height`: one byte per cell, row by row (`gridOf`), 1 when it changed.
 * Returns the number of changed cells too.
 */
export function changedCells(prev: Pixels, next: Pixels, width: number, height: number): { mask: Uint8Array; count: number } {
  const { cols, rows } = gridOf(width, height);
  const mask = new Uint8Array(cols * rows);
  let count = 0;
  const a = words(prev);
  const b = words(next);
  for (let y = 0; y < height; y++) {
    const row = (y / CELL) | 0;
    const base = y * width;
    for (let cx = 0; cx < cols; cx++) {
      const m = row * cols + cx;
      if (mask[m]) continue;
      const x0 = cx * CELL;
      const x1 = Math.min(width, x0 + CELL);
      let differs = false;
      if (a && b) {
        for (let i = base + x0, end = base + x1; i < end; i++) {
          if (a[i] !== b[i]) {
            differs = true;
            break;
          }
        }
      } else {
        for (let i = (base + x0) * 4, end = (base + x1) * 4; i < end; i++) {
          if (prev[i] !== next[i]) {
            differs = true;
            break;
          }
        }
      }
      if (differs) {
        mask[m] = 1;
        count++;
      }
    }
  }
  return { mask, count };
}

/** Cell rectangle (in cells, end exclusive), and how many of its cells changed. */
interface CellRect {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
  n: number;
}

const cellArea = (r: CellRect) => (r.c1 - r.c0) * (r.r1 - r.r0);

/**
 * The changed cells as few rectangles covering exactly them: runs of
 * changed cells in each row, stacked while the next row has the same run,
 * then neighbours merged when the box around both wastes little (each part
 * carries a JPEG header, ~600 bytes, so a few unchanged cells are cheaper
 * than another part).
 */
export function cellsToRects(mask: Uint8Array, width: number, height: number): Rect[] {
  const { cols, rows } = gridOf(width, height);
  const done: CellRect[] = [];
  let open = new Map<string, CellRect>();
  for (let r = 0; r < rows; r++) {
    const next = new Map<string, CellRect>();
    for (let c = 0; c < cols; ) {
      if (!mask[r * cols + c]) {
        c++;
        continue;
      }
      const c0 = c;
      while (c < cols && mask[r * cols + c]) c++;
      const key = `${c0},${c}`;
      const was = open.get(key);
      if (was) {
        was.r1 = r + 1;
        next.set(key, was);
        open.delete(key);
      } else next.set(key, { c0, r0: r, c1: c, r1: r + 1, n: 0 });
    }
    for (const left of open.values()) done.push(left);
    open = next;
  }
  for (const left of open.values()) done.push(left);
  // Runs are all changed cells.
  for (const r of done) r.n = cellArea(r);
  return mergeRects(done).map((r) => {
    const x = r.c0 * CELL;
    const y = r.r0 * CELL;
    return { x, y, w: Math.min(width, r.c1 * CELL) - x, h: Math.min(height, r.r1 * CELL) - y };
  });
}

/**
 * Merges two rectangles while the box around them is at most this much
 * bigger than the changed cells in both (plus a few cells): counted on the
 * changed cells, not on the boxes, so merges don't snowball into big boxes
 * of mostly unchanged cells.
 */
const MERGE_WASTE = 1.3;
const MERGE_SLACK_CELLS = 4;

function mergeRects(list: CellRect[]): CellRect[] {
  const rs = list.slice();
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i]!;
        const b = rs[j]!;
        const box = { c0: Math.min(a.c0, b.c0), r0: Math.min(a.r0, b.r0), c1: Math.max(a.c1, b.c1), r1: Math.max(a.r1, b.r1), n: a.n + b.n };
        if (cellArea(box) <= box.n * MERGE_WASTE + MERGE_SLACK_CELLS) {
          rs[i] = box;
          rs.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return rs;
}

export interface PartsPlan {
  /** Send the whole frame (nothing to compare with, a new size, or too much changed). */
  full: boolean;
  /** The parts to send when not `full`. */
  rects: Rect[];
}

export interface PlanOptions {
  /** More than this share of the picture changed: the whole frame is cheaper. Default 0.5. */
  maxShare?: number;
  /** More parts than this: the whole frame. Default 24. */
  maxRects?: number;
}

/**
 * What to send for `next` after `prev` (both RGBA, `width × height`): null
 * when nothing changed, the whole frame when there's nothing to compare with
 * or most of it changed (a new page, the anti burn-in shift), else the
 * changed rectangles.
 */
export function planParts(prev: { pixels: Pixels; width: number; height: number } | null, next: Pixels, width: number, height: number, o: PlanOptions = {}): PartsPlan | null {
  if (!prev || prev.width !== width || prev.height !== height || prev.pixels.length !== next.length) return { full: true, rects: [] };
  const { mask, count } = changedCells(prev.pixels, next, width, height);
  if (!count) return null;
  const { cols, rows } = gridOf(width, height);
  if (count / (cols * rows) > (o.maxShare ?? 0.5)) return { full: true, rects: [] };
  const rects = cellsToRects(mask, width, height);
  if (rects.length > (o.maxRects ?? 24)) return { full: true, rects: [] };
  const area = rects.reduce((n, r) => n + r.w * r.h, 0);
  if (area / (width * height) > (o.maxShare ?? 0.5)) return { full: true, rects: [] };
  return { full: false, rects };
}

/** The RGBA pixels of `r` cut out of a `width`-wide picture. */
export function cropPixels(pixels: Pixels, width: number, r: Rect): Uint8ClampedArray {
  const out = new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const from = ((r.y + y) * width + r.x) * 4;
    out.set(pixels.subarray(from, from + r.w * 4), y * r.w * 4);
  }
  return out;
}
