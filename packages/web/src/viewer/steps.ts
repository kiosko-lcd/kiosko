/**
 * The browser screen's steps (PATCH, docs/remote-screen.md "Frames in
 * parts"): each step shown whole, in order, not before its time, once its
 * parts are decoded. A step is queued as it starts decoding; one due before
 * its parts are ready is shown as soon as they are.
 *
 * Decoded parts are held under a budget of pixels. An animation sent ahead
 * is up to 2 s of frames: decoded all at once, a whole-tile one on a tablet
 * held 180 MB. Over the budget, the next step waits for one to be shown, and
 * the ACK with it, so Kiosko waits too.
 *
 * No DOM: viewer.ts says how to decode, draw and release a picture, and the
 * tests run it in Node.
 */
import type { Patch } from '@kiosko/core/viewer-kit';

export interface StepPart<I> {
  x: number;
  y: number;
  img: I;
}

export interface StepsOptions<I> {
  decode: (bytes: Uint8Array) => Promise<I>;
  release: (img: I) => void;
  /** Draws a step's parts over the picture; false when they don't fit it (a picture it doesn't have). `n`: the PATCH it came in. */
  draw: (parts: StepPart<I>[], width: number, height: number, n: number) => boolean;
  /** The steps due were drawn: show them. `lost`: one couldn't be, the queue was cleared (ask for the whole picture again). */
  shown: (lost: boolean) => void;
  /** Its clock, the one the steps' `at` is on. */
  now: () => number;
  /** Pixels decoded (or being decoded) and not shown yet, at most. 8 Mpx is 32 MB, three whole frames of a 1200×1920 tablet. */
  maxPx?: number;
}

interface Step<I> {
  /** The PATCH it came in (a tap names the frame on the glass by it). */
  n: number;
  at: number;
  width: number;
  height: number;
  px: number;
  /** Decoded; null until then, and when one part couldn't be (`failed`). */
  parts: StepPart<I>[] | null;
  ready: Promise<void>;
  failed: boolean;
  /** Dropped (a RESET, a whole frame): parts decoded later are released at once. */
  gone: boolean;
}

/** A step due more than this after it came is taken as "at once". */
const LATE_MS = 5000;

export class StepQueue<I> {
  private readonly o: Required<StepsOptions<I>>;
  private readonly queue: Step<I>[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The step due and still decoding, waited for. */
  private awaited: Step<I> | null = null;
  private held = 0;
  private onShown: (() => void)[] = [];

  constructor(o: StepsOptions<I>) {
    this.o = { maxPx: 8_000_000, ...o };
  }

  /** Steps waiting (decoded or not). */
  get length(): number {
    return this.queue.length;
  }

  /** Pixels decoded or being decoded, not shown yet. */
  get heldPx(): number {
    return this.held;
  }

  /**
   * Queues a PATCH's steps, each as there is room for it, and starts
   * showing them. Resolves once all are decoded (the ACK): `ok` false when
   * one couldn't be, and none still waiting is shown then.
   */
  async take(p: Patch): Promise<{ ok: boolean; decodeMs: number }> {
    if (p.reset) this.clear();
    const t0 = this.o.now();
    let waited = 0;
    const mine: Step<I>[] = [];
    for (const st of p.steps) {
      const px = st.parts.reduce((n, part) => n + part.w * part.h, 0);
      while (this.held > 0 && this.held + px > this.o.maxPx) {
        const w0 = this.o.now();
        await new Promise<void>((r) => this.onShown.push(r));
        waited += this.o.now() - w0;
      }
      mine.push(this.add(p, st, px));
      if (!this.timer && !this.awaited) this.run();
    }
    await Promise.all(mine.map((s) => s.ready));
    if (mine.some((s) => s.failed)) {
      // Not taken: Kiosko sends it all again, after a RESET.
      for (const s of mine) {
        const i = this.queue.indexOf(s);
        if (i < 0) continue;
        this.queue.splice(i, 1);
        this.drop(s);
      }
      return { ok: false, decodeMs: this.o.now() - t0 - waited };
    }
    return { ok: true, decodeMs: this.o.now() - t0 - waited };
  }

  /** Forgets every step waiting (a whole frame came, the page is hidden). */
  clear(): void {
    for (const s of this.queue.splice(0)) this.drop(s);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.awaited = null;
  }

  private add(p: Patch, st: Patch['steps'][number], px: number): Step<I> {
    // Kiosko sends steps at most 2 s ahead: one much later comes from a clock it misjudged, and is shown at once (as the ESP32 does).
    const at = st.at > this.o.now() + LATE_MS ? 0 : st.at;
    const s: Step<I> = { n: p.n, at, width: p.width, height: p.height, px, parts: null, ready: Promise.resolve(), failed: false, gone: false };
    this.held += px;
    s.ready = Promise.all(st.parts.map((part) => this.o.decode(part.data).then((img) => ({ x: part.x, y: part.y, img }), () => null))).then((parts) => {
      if (s.gone || parts.some((part) => !part)) {
        for (const part of parts) if (part) this.o.release(part.img);
        s.failed = !s.gone;
        return;
      }
      s.parts = parts as StepPart<I>[];
    });
    this.queue.push(s);
    return s;
  }

  /** Its pixels are not held any more: a step waiting for room may come. */
  private letGo(s: Step<I>): void {
    this.held -= s.px;
    for (const f of this.onShown.splice(0)) f();
  }

  private drop(s: Step<I>): void {
    s.gone = true;
    this.letGo(s);
    for (const part of s.parts ?? []) this.o.release(part.img);
    s.parts = null;
  }

  /** Shows the steps that are due; waits for the next one. */
  private run(): void {
    this.timer = null;
    let drew = false;
    let lost = false;
    while (this.queue.length) {
      const s = this.queue[0]!;
      const wait = s.at ? s.at - this.o.now() : 0;
      if (wait > 1) {
        this.timer = setTimeout(() => this.run(), wait);
        break;
      }
      if (!s.parts && !s.failed) {
        // Due, still decoding: shown as soon as it is.
        if (this.awaited !== s) {
          this.awaited = s;
          void s.ready.then(() => {
            if (this.awaited !== s) return;
            this.awaited = null;
            if (!this.timer) this.run();
          });
        }
        break;
      }
      this.queue.shift();
      this.letGo(s);
      const parts = s.parts;
      s.parts = null;
      const ok = !!parts && this.o.draw(parts, s.width, s.height, s.n);
      for (const part of parts ?? []) this.o.release(part.img);
      drew = true;
      if (!ok) {
        // Parts for a picture this viewer doesn't have (it was hidden, a step got lost), or that didn't decode.
        this.clear();
        lost = true;
        break;
      }
    }
    if (drew) this.o.shown(lost);
  }
}
