/**
 * What a driver keeps of the frames it was given in parts (frame-parts.ts),
 * so that:
 *
 *   - a slow screen gets, when it is ready, what changed since the last
 *     batch it took, the newest over the oldest: a part covered by a newer
 *     one before it went out is not sent ("the newest frame wins", as with
 *     whole frames), unless it has a time of its own still to come (a frame
 *     of an animation sent ahead is meant to be seen);
 *   - a screen that comes back (a new session, a reload) gets everything
 *     needed to rebuild the current picture at once, without painting again:
 *     the last whole frame and the parts since, minus those covered later;
 *   - the screen shows steps in the order they were painted, each not
 *     before its `at` (its queue is first in, first out), so a part never
 *     shows over a newer one.
 *
 * The parts sit on a grid of `CELL` px, so "covered" is exact and cheap: the
 * cells of a part, all taken by later parts.
 *
 * Pure.
 */
import { CELL, gridOf, isFull, type FramePart, type FrameUpdate } from './frame-parts.ts';

export interface LogEntry {
  part: FramePart;
  /** When to show it, Kiosko's clock (epoch ms); 0: at once. */
  at: number;
  /** The update it came in: its parts go in one step, shown together. */
  group: number;
  /** `new` (not sent), `flying` (in a batch not ACKed yet), `sent`. */
  state: 'new' | 'flying' | 'sent';
  /** The driver's number for the frame it came in (`Device.seq`; 0: none): a touch names frames by it. */
  seq: number;
  /** Its cells (end exclusive). */
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

export interface LogStep {
  /** Kiosko's clock (epoch ms); 0: at once. */
  at: number;
  parts: FramePart[];
}

export interface LogBatch {
  /** Forget what the screen still has waiting (a whole frame replaced everything). */
  reset: boolean;
  steps: LogStep[];
  /** The entries it carries (to mark them sent on the ACK). */
  entries: LogEntry[];
}

export interface BatchLimits {
  now?: number;
  /** Bytes of parts in one batch at most (the screen's message size). A single part bigger than this still goes alone. */
  maxBytes?: number;
  /** Steps due later than `now + aheadMs` wait (the screen's queue is short). Default 2 s. */
  aheadMs?: number;
  /** Steps in one batch at most (a PATCH carries 255). */
  maxSteps?: number;
}

export class FrameLog {
  width = 0;
  height = 0;
  private entries: LogEntry[] = [];
  private group = 0;
  /** A whole frame came after the last batch: the next one says RESET. */
  private resetDue = false;

  /** Nothing to rebuild the picture from yet (no whole frame since the start or a new size). */
  get empty(): boolean {
    return this.entries.length === 0;
  }

  /** The bytes kept (what a returning screen is sent). */
  get bytes(): number {
    return this.entries.reduce((n, e) => n + e.part.data.length, 0);
  }

  /**
   * The bytes kept that are due by `now`: what is left once the steps still
   * to come (an animation sent ahead) have been shown and the covered ones
   * pruned.
   */
  bytesDue(now = Date.now()): number {
    return this.entries.reduce((n, e) => (e.at <= now ? n + e.part.data.length : n), 0);
  }

  /** Entries not sent yet. */
  get pending(): number {
    return this.entries.filter((e) => e.state === 'new').length;
  }

  /** For tests and the status line. */
  get size(): number {
    return this.entries.length;
  }

  /** When the first entry not sent yet is due (Kiosko's clock; 0: at once), or null when everything went. */
  get firstPendingAt(): number | null {
    for (const e of this.entries) if (e.state === 'new') return e.at;
    return null;
  }

  /**
   * Adds what the runner painted. A whole frame due now (or a new size)
   * replaces everything: the screen forgets what it still had waiting. A
   * whole frame with its moment still to come (a frame of an animation sent
   * ahead that changed a lot) is not that: it goes in the queue like any
   * part, after the frames due before it. Parts are returned as false when
   * they can't be applied (nothing whole to apply them to): the driver then
   * asks the runner for a whole frame. `seq`: the driver's number for it.
   */
  push(u: FrameUpdate, now = Date.now(), seq = 0): boolean {
    const later = (u.at ?? 0) > now && this.entries.length > 0 && u.width === this.width && u.height === this.height;
    const full = isFull(u) && !later;
    if (full || u.width !== this.width || u.height !== this.height) {
      if (!full) return false;
      this.width = u.width;
      this.height = u.height;
      this.entries = [];
      this.resetDue = true;
    } else if (!this.entries.length) return false;
    const g = ++this.group;
    const at = u.at ?? 0;
    for (const part of u.parts) {
      this.entries.push({
        part,
        at,
        group: g,
        state: 'new',
        seq,
        c0: Math.floor(part.x / CELL),
        r0: Math.floor(part.y / CELL),
        c1: Math.ceil((part.x + part.w) / CELL),
        r1: Math.ceil((part.y + part.h) / CELL),
      });
    }
    this.prune(now);
    return true;
  }

  /**
   * Drops the entries nobody will ever see: covered by later ones, and
   * either already sent (kept only to rebuild the picture) or due already
   * (a part waiting with a time still to come is part of something meant to
   * be seen, like the frames of an animation). Those in flight stay.
   */
  prune(now = Date.now()): void {
    const { cols, rows } = gridOf(this.width, this.height);
    const covered = new Uint8Array(cols * rows);
    const keep: LogEntry[] = [];
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      let all = true;
      for (let r = e.r0; r < e.r1 && all; r++) for (let c = e.c0; c < e.c1; c++) if (!covered[r * cols + c]) {
        all = false;
        break;
      }
      const droppable = e.state === 'sent' || (e.state === 'new' && e.at <= now);
      if (all && droppable) continue;
      keep.push(e);
      for (let r = e.r0; r < e.r1; r++) covered.fill(1, r * cols + e.c0, r * cols + e.c1);
    }
    this.entries = keep.reverse();
  }

  /**
   * The next batch: the entries not sent yet, in order, a step per update,
   * within the limits; null when there is nothing to send now. The entries
   * are `flying` until `acked`.
   */
  next(o: BatchLimits = {}): LogBatch | null {
    const now = o.now ?? Date.now();
    this.prune(now);
    const maxBytes = o.maxBytes ?? Infinity;
    const until = now + (o.aheadMs ?? 2000);
    const maxSteps = Math.min(255, o.maxSteps ?? 255);
    const steps: LogStep[] = [];
    const taken: LogEntry[] = [];
    let bytes = 0;
    let lastGroup = -1;
    for (const e of this.entries) {
      if (e.state !== 'new') continue;
      // In order: what comes after one that must wait, waits too.
      if (e.at > until) break;
      const size = e.part.data.length + 32;
      if (taken.length && bytes + size > maxBytes) break;
      // A new step per update (and, past a step's 255 parts, another with the same time).
      if (e.group !== lastGroup || steps[steps.length - 1]!.parts.length >= 255) {
        if (steps.length >= maxSteps) break;
        steps.push({ at: e.at, parts: [] });
        lastGroup = e.group;
      }
      steps[steps.length - 1]!.parts.push(e.part);
      taken.push(e);
      bytes += size;
    }
    if (!taken.length) return null;
    for (const e of taken) e.state = 'flying';
    const reset = this.resetDue;
    this.resetDue = false;
    return { reset, steps, entries: taken };
  }

  /** The screen took a batch (or couldn't: its entries go again, after a RESET with the rest). */
  acked(batch: LogBatch, ok: boolean): void {
    for (const e of batch.entries) if (e.state === 'flying') e.state = ok ? 'sent' : 'new';
    if (!ok) this.replay();
  }

  /**
   * A screen that starts again (a new session): everything kept goes to it
   * again, after a RESET. What was due already goes "at once".
   */
  replay(now = Date.now()): void {
    for (const e of this.entries) {
      e.state = 'new';
      if (e.at <= now) e.at = 0;
    }
    this.resetDue = true;
    this.prune(now);
  }

  /** Forget everything (the screen's size changed, the driver closes). */
  clear(): void {
    this.entries = [];
    this.width = this.height = 0;
    this.resetDue = false;
  }
}
