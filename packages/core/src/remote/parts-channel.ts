/**
 * What the remote and browser drivers share to send frames in parts
 * (docs/remote-screen.md, PATCH and TIME): the log of what they were given
 * (frame-log.ts), the screen's clock (clock.ts), and the PATCH messages
 * built from them, one in flight at a time.
 */
import { imageSize } from '../frame-adapt.ts';
import { FrameLog, type LogBatch } from '../frame-log.ts';
import type { FrameUpdate } from '../frame-parts.ts';
import { ScreenClock } from './clock.ts';
import { encodePatch } from './patch.ts';

/** How far ahead of its time a step goes to the screen (its queue is short): an animation sent ahead goes in batches. */
export const AHEAD_MS = 2000;

export class PartsChannel {
  readonly log = new FrameLog();
  readonly clock = new ScreenClock();
  private flying: { n: number; batch: LogBatch } | null = null;
  /** Bytes of the last whole frame: the log growing well past it asks for a new one. */
  private wholeBytes = 0;

  /** A whole frame given as before (JPEG or PNG bytes, to a screen that took whole frames then): the base for the parts that follow. `seq`: the driver's number for it. */
  keepWhole(frame: Buffer, seq = 0): void {
    const s = imageSize(frame);
    if (!s) return;
    this.log.push({ width: s.width, height: s.height, parts: [{ x: 0, y: 0, w: s.width, h: s.height, data: frame }] }, Date.now(), seq);
    this.wholeBytes = frame.length;
  }

  /** Parts or a whole frame from the runner; false when they can't be applied (the driver asks for a whole one). `seq`: the driver's number for it. */
  push(u: FrameUpdate, now = Date.now(), seq = 0): boolean {
    const ok = this.log.push(u, now, seq);
    const p = u.parts[0];
    if (ok && u.parts.length === 1 && p && p.w === u.width && p.h === u.height) this.wholeBytes = p.data.length;
    return ok;
  }

  /**
   * The parts kept add up to a few whole frames: time for a new whole one
   * (what a returning screen is sent stays small). Steps still to come (an
   * animation sent ahead) don't count: a whole frame now would cut them off
   * at the screen, and once shown they are pruned.
   */
  tooBig(now = Date.now()): boolean {
    return this.wholeBytes > 0 && this.log.bytesDue(now) > this.wholeBytes * 4 + 64 * 1024;
  }

  get busy(): boolean {
    return !!this.flying;
  }

  /** The newest frame (the driver's number) in the batch in flight: what the screen shows once it is drawn. 0: none. */
  get flyingSeq(): number {
    return this.flying ? Math.max(0, ...this.flying.batch.entries.map((e) => e.seq)) : 0;
  }

  /**
   * The next PATCH payload (numbered `n`), with every step's time on the
   * screen's clock; null when there is nothing to send now (or one is in
   * flight).
   */
  next(n: number, o: { now?: number; maxBytes?: number; aheadMs?: number } = {}): Uint8Array | null {
    if (this.flying) return null;
    const now = o.now ?? Date.now();
    const b = this.log.next({ now, maxBytes: o.maxBytes ?? Infinity, aheadMs: o.aheadMs ?? AHEAD_MS });
    if (!b) return null;
    const payload = encodePatch({
      n,
      width: this.log.width,
      height: this.log.height,
      reset: b.reset,
      steps: b.steps.map((s) => ({ at: this.clock.toScreen(s.at || undefined, now), parts: s.parts })),
    });
    this.flying = { n, batch: b };
    return payload;
  }

  /** An ACK: true when it was for the batch in flight. A batch the screen couldn't take goes again, everything with it. */
  acked(n: number, ok: boolean): boolean {
    if (!this.flying || this.flying.n !== n) return false;
    this.log.acked(this.flying.batch, ok);
    this.flying = null;
    return true;
  }

  /** How long until something kept waits no more (a step due later than `AHEAD_MS` from now), or null. */
  dueIn(now = Date.now(), aheadMs = AHEAD_MS): number | null {
    const at = this.log.firstPendingAt;
    return at === null ? null : Math.max(0, at - aheadMs - now);
  }

  /** The screen needs the picture again (back from the background): everything kept goes again. */
  replay(): void {
    this.flying = null;
    this.log.replay();
  }

  /** A new session: everything again, and its clock is not known any more (it may have restarted). */
  restart(): void {
    this.replay();
    this.clock.reset();
  }
}
