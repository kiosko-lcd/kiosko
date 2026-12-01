/**
 * A screen's clock as Kiosko sees it, for showing parts of a frame at a
 * given time (PATCH steps' `at`, docs/remote-screen.md):
 *
 *   Kiosko → screen  TIME {"k": id}
 *   screen → Kiosko  TIME {"k": id, "d": its clock now, ms}
 *
 * The screen answers at once with a monotonic clock of its own (ESP32: time
 * since boot; a browser: `performance.now()`). The reading `d` was taken
 * about half a round trip after Kiosko asked, so the screen's clock is
 * Kiosko's plus `d − (asked + rtt/2)`. Of the recent exchanges the one with
 * the shortest round trip wins (the least queued, as in NTP): on a LAN that
 * puts every screen within a few milliseconds of Kiosko's clock, and so of
 * each other. Kiosko's clock is the system's (ms since the epoch): screens of
 * Kiosko instances on NTP-synced machines share it too.
 *
 * Pure but for the clocks it is given.
 */

export interface ClockSample {
  /** Screen clock minus Kiosko's (epoch ms). */
  offset: number;
  rtt: number;
  /** When it was taken (Kiosko's monotonic clock). */
  at: number;
}

export interface ClockOptions {
  /** Samples older than this are forgotten (clocks drift). Default 120 s. */
  maxAgeMs?: number;
  /** Ask this often once settled. Default 15 s. */
  everyMs?: number;
  /** Answers slower than this are ignored (a congested link says little). Default 1 s. */
  maxRttMs?: number;
}

/** First exchanges come quickly, so a screen knows the time within a second of connecting. */
const FIRST_ASKS = 3;
const FIRST_EVERY_MS = 300;

export class ScreenClock {
  private readonly o: Required<ClockOptions>;
  private samples: ClockSample[] = [];
  private asked = new Map<number, { epoch: number; mono: number }>();
  private lastAsk = -Infinity;
  private asks = 0;
  private nextId = 1;

  constructor(o: ClockOptions = {}) {
    this.o = { maxAgeMs: 120_000, everyMs: 15_000, maxRttMs: 1000, ...o };
  }

  /** Whether it is time to ask again. */
  due(mono = performance.now()): boolean {
    return mono - this.lastAsk >= (this.asks < FIRST_ASKS ? FIRST_EVERY_MS : this.o.everyMs);
  }

  /** The TIME message to send now. */
  ask(mono = performance.now(), epoch = Date.now()): { k: number } {
    const k = this.nextId++;
    this.asked.set(k, { epoch, mono });
    // Unanswered ones don't pile up.
    for (const id of this.asked.keys()) if (id < k - 8) this.asked.delete(id);
    this.lastAsk = mono;
    this.asks++;
    return { k };
  }

  /** The screen's answer; false if it is not one this clock asked for, or useless. */
  answer(j: Record<string, unknown>, mono = performance.now()): boolean {
    const k = typeof j.k === 'number' ? j.k : NaN;
    const d = typeof j.d === 'number' && Number.isFinite(j.d) ? j.d : NaN;
    const q = this.asked.get(k);
    if (!q || Number.isNaN(d)) return false;
    this.asked.delete(k);
    const rtt = mono - q.mono;
    if (rtt < 0 || rtt > this.o.maxRttMs) return false;
    this.samples.push({ offset: d - (q.epoch + rtt / 2), rtt, at: mono });
    this.samples = this.samples.filter((s) => mono - s.at <= this.o.maxAgeMs).slice(-16);
    return true;
  }

  private best(): ClockSample | null {
    let b: ClockSample | null = null;
    for (const s of this.samples) if (!b || s.rtt < b.rtt) b = s;
    return b;
  }

  /** Screen clock minus Kiosko's, ms; null until it has heard an answer. */
  get offset(): number | null {
    return this.best()?.offset ?? null;
  }

  /** How sure it is: half the best round trip, ms (null: no answer yet). */
  get uncertaintyMs(): number | null {
    const b = this.best();
    return b ? b.rtt / 2 : null;
  }

  /**
   * A time on Kiosko's clock (epoch ms) on the screen's, for a PATCH step;
   * 0 ("as soon as it is ready") when it is not later than `now` or the
   * screen's clock is not known yet.
   */
  toScreen(at: number | undefined, now = Date.now()): number {
    const off = this.offset;
    if (off === null || at === undefined || at <= now) return 0;
    return Math.max(1, Math.round(at + off));
  }

  /** Forget everything (a new session: the screen may have restarted, its clock with it). */
  reset(): void {
    this.samples = [];
    this.asked.clear();
    this.lastAsk = -Infinity;
    this.asks = 0;
  }
}
