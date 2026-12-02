/**
 * What the remote and browser drivers share for touch screens
 * (docs/es/estudio-tactil.md): who hears their taps, and which frame a tap
 * names.
 *
 * The screen names the frame it showed when the finger went down by the
 * number of the message it came in: a FRAME's (its picture's number) or a
 * PATCH's (numbers of its own; one PATCH may carry several frames). The
 * runner names the frames it hands the driver by `Device.seq`. `FrameSeqs`
 * ties the two, and keeps when each message was ACKed (it was on the glass),
 * for the last few seconds.
 */
import type { DeviceInput, InputKind } from '@kiosko/sdk';

/** Listeners for `DeviceInputs.on`: each called safely, all dropped at once when the driver closes. */
export class InputListeners {
  private readonly set = new Set<(e: DeviceInput) => void>();
  on(l: (e: DeviceInput) => void): () => void {
    this.set.add(l);
    return () => void this.set.delete(l);
  }
  emit(e: DeviceInput, log?: (m: string) => void): void {
    for (const l of [...this.set]) {
      try {
        l(e);
      } catch (err) {
        log?.(`input failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  clear(): void {
    this.set.clear();
  }
}

/** How long the messages sent are remembered: a tap names a frame from less than this ago (or the one still on the glass). */
export const SEQS_KEEP_MS = 10_000;

export class FrameSeqs {
  /** `Device.seq`: the number of the last frame handed to the driver, from 1. */
  seq = 0;
  private list: { wire: number; seq: number; at: number; ackAt: number | null }[] = [];
  private readonly keepMs: number;
  private readonly now: () => number;
  constructor(keepMs = SEQS_KEEP_MS, now: () => number = Date.now) {
    this.keepMs = keepMs;
    this.now = now;
  }

  /** A frame handed to the driver: its number. */
  hand(): number {
    this.seq = (this.seq + 1) >>> 0 || 1;
    return this.seq;
  }

  /** The message numbered `wire` went: once drawn, the screen shows the frames up to `seq`. */
  went(wire: number, seq: number): void {
    const now = this.now();
    this.list.push({ wire, seq, at: now, ackAt: null });
    // Those sent in the last `keepMs`, and the one before them (still on the glass, however old).
    const cut = now - this.keepMs;
    let i = 0;
    while (i + 1 < this.list.length && this.list[i + 1]!.at <= cut) i++;
    if (i) this.list.splice(0, i);
    if (this.list.length > 512) this.list.splice(0, this.list.length - 512);
  }

  /** The screen ACKed the message `wire`: it is on the glass. */
  acked(wire: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i]!;
      if (e.wire !== wire) continue;
      e.ackAt ??= this.now();
      return;
    }
  }

  /** The frame the screen showed with the message `wire`; null: not one sent lately. */
  seqOf(wire: number): number | null {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i]!.wire === wire) return this.list[i]!.seq || null;
    return null;
  }

  /** When the frame `seq` reached the glass: the first ACKed message that showed it, or a later one (a frame replaced before it went never showed). */
  shownAt(seq: number): number | null {
    for (const e of this.list) if (e.seq >= seq && e.ackAt !== null) return e.ackAt;
    return null;
  }
}

/**
 * A tap as a screen sends it (INPUT, `{"k":"tap","x","y","n","age"}`):
 * checked, its frame number turned into the driver's (`seqOf`). Null when
 * it isn't one, or names a frame not sent lately.
 */
export function readTap(raw: unknown, seqOf: (wire: number) => number | null): DeviceInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { k, x, y, n, age } = raw as Record<string, unknown>;
  if (k !== 'tap') return null;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 65_535 || y > 65_535) return null;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 0xffffffff) return null;
  const seq = seqOf(n);
  if (seq === null) return null;
  const a = typeof age === 'number' && Number.isFinite(age) ? Math.min(60_000, Math.max(0, Math.round(age))) : 0;
  return { kind: 'tap', x, y, seq, age: a };
}

/** The kinds of input a screen says it sends (`"input":["tap"]` in its INFO or STATE); the ones Kiosko knows. */
export function inputKinds(v: unknown): InputKind[] {
  return Array.isArray(v) && v.includes('tap') ? ['tap'] : [];
}
