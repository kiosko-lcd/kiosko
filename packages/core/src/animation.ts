/**
 * When a widget's animation plays. The planning is here, apart from the
 * painting and the sending (runtime.ts), so it can be tested without a
 * screen: which shown widget is asked, and why (`idle`, now and then, or
 * `data`, because what it paints with changed), and what the answer is worth.
 *
 * One animation at a time per screen is the caller's business (it asks
 * only while nothing plays); what is kept here is per widget instance: when
 * it was last asked, when its last animation ended and what it had then.
 */
import type { AnimationPlan } from '@kiosko/sdk';
import { hashString, rng } from '@loksly/lcd-canvas-kit';
import type { Animatable } from './compositor.ts';

/** The most frames one animation may have: 30 s at 20 fps. A wrong plan must not eat the CPU. */
export const MAX_FRAMES = 600;

/**
 * How many animations the runtime plays together on a screen. Widgets don't
 * know: every one asks as if it were alone, and what doesn't fit waits its
 * turn. The whole chain (planner, compositor, player) works for any number;
 * one is what the panel's USB budget is sized for.
 */
export const MAX_CONCURRENT = 1;

/** Default time between the `idle` questions of a widget. */
export const DEFAULT_GAP = { minMs: 20_000, maxMs: 60_000 };

/*
 * Synchronized animations (`WidgetDefinition.animationSync`). Every screen
 * that shows the widget with the same options asks it at the same moments,
 * with the same `rnd`, and plays the answer from the same instant. What
 * decides is the widget's type, its options and Kiosko's clock, never the
 * screen or the instance: Kiosko on two machines whose clocks are synced
 * agree too, as long as they run the same versions.
 *
 * The moments (slots) are as uneven as the gaps of a widget that isn't
 * synchronized. Slot k is at k·P + offset + h(k)·J, where P is the middle of
 * `animationGap`, J half its width, the offset comes from the key and h(k)
 * from the key and k. So two slots in a row are between `minMs` and `maxMs`
 * apart, P on average, as many gestures as before.
 */

/** A slot is asked this long before its moment: time to paint its frames. */
export const SYNC_LEAD_MS = 1500;
/** Not asked by this long before its moment, a slot is let go: its frames would come late. */
export const SYNC_LATE_MS = 500;
/** A `data` animation of a synchronized widget starts on this grid of Kiosko's clock: screens that see the change in the same step start it together. */
export const SYNC_GRID_MS = 500;
/** And at least this long after it is asked: time to paint it. */
export const SYNC_DATA_LEAD_MS = 500;

/** A moment a synchronized widget is asked for an `idle` animation: its number and when it starts (epoch ms). */
export interface Slot {
  k: number;
  at: number;
}

/** Plain data as JSON with its keys sorted: the same options give the same text on every machine. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** The key of a synchronized widget: its type and options. Neither the screen nor the instance count. */
export function syncKey(type: string, options: unknown): number {
  return hashString(`${type}\n${stableJson(options)}`);
}

/** A seed from a key, what it is for (`salt`) and a number: the same on every machine. */
function seedOf(key: number, salt: number, i: number): number {
  return (Math.imul(key ^ salt, 0x85ebca6b) ^ Math.imul(i | 0, 0x9e3779b1)) | 0;
}

const SALT = { offset: 0x0f0f, jitter: 0x1e1e, idle: 0x2d2d, data: 0x3c3c } as const;

/** How long a key's slots last on average (P) and how far each moves (J). Never under the lead: a slot is painted before the next one is asked. */
function shape(gap: { minMs: number; maxMs: number }): { period: number; jitter: number } {
  const lo = Math.max(SYNC_LEAD_MS, gap.minMs);
  const hi = Math.max(lo, gap.maxMs);
  return { period: (lo + hi) / 2, jitter: (hi - lo) / 2 };
}

/** When slot `k` of a key is. */
export function slotAt(key: number, gap: { minMs: number; maxMs: number }, k: number): number {
  const { period, jitter } = shape(gap);
  return Math.round(k * period + rng(seedOf(key, SALT.offset, 0))() * period + rng(seedOf(key, SALT.jitter, k))() * jitter);
}

/** The first slot of a key after `t`. */
export function slotAfter(key: number, gap: { minMs: number; maxMs: number }, t: number): Slot {
  const { period } = shape(gap);
  // Slot k is before (k + 1)·P + offset: this one is at or before t, and they only go up.
  let k = Math.floor((t - rng(seedOf(key, SALT.offset, 0))() * period) / period) - 1;
  while (slotAt(key, gap, k) <= t) k++;
  return { k, at: slotAt(key, gap, k) };
}

/** The `rnd` of a synchronized widget: from its key and the slot (`idle`) or the grid step it starts at (`data`). */
export function syncRnd(key: number, trigger: 'idle' | 'data', i: number): () => number {
  return rng(seedOf(key, SALT[trigger], i));
}

/** When a `data` animation of a synchronized widget seen at `now` starts: on the grid, time enough to paint it. */
export function gridAfter(now: number): number {
  return Math.ceil((now + SYNC_DATA_LEAD_MS) / SYNC_GRID_MS) * SYNC_GRID_MS;
}

/** A plan as the runtime plays it: checked, with the screen's fps ceiling applied. */
export interface PlayablePlan {
  plan: AnimationPlan;
  frames: number;
  fps: number;
  interruptible: boolean;
  /** Index (into 0..frames-1) where it holds, and for how long. */
  hold?: { index: number; ms: number };
}

/** Why a plan isn't playable, or the plan ready to play. */
export function checkPlan(plan: unknown, maxFps: number): PlayablePlan | string {
  const p = plan as Partial<AnimationPlan> | null;
  if (!p || typeof p !== 'object') return 'not an object';
  if (typeof p.id !== 'string' || !p.id) return 'no id';
  if (!Number.isInteger(p.frames) || p.frames! < 3) return `frames must be an integer of at least 3 (got ${String(p.frames)})`;
  if (p.frames! > MAX_FRAMES) return `too many frames (${p.frames}, at most ${MAX_FRAMES})`;
  if (typeof p.fps !== 'number' || !(p.fps > 0)) return `fps must be positive (got ${String(p.fps)})`;
  const frames = p.frames!;
  const hold = p.hold && Number.isFinite(p.hold.at) && p.hold.ms > 0 ? { index: Math.max(1, Math.min(frames - 2, Math.round(p.hold.at * (frames - 1)))), ms: p.hold.ms } : undefined;
  return { plan: p as AnimationPlan, frames, fps: Math.max(1, Math.min(p.fps!, maxFps)), interruptible: p.interruptible !== false, ...(hold ? { hold } : {}) };
}

interface Memory {
  data: unknown;
  sources: Record<string, unknown>;
  nextIdleAt: number;
  endedAt: number;
  /** Since when it has had a question due that was not answered with a plan (Infinity: none). */
  dueSince: number;
  /** A data change that was due but had to wait its turn: what the widget had before it. */
  pending?: { data: unknown; sources: Record<string, unknown> };
  /** A synchronized widget's key, and the slot of its next `idle` question (`nextIdleAt` is when it is asked). */
  sync?: { key: number; slot: Slot };
}

/** An animation to play now; `at`: when it starts, for a synchronized widget (epoch ms). */
export interface DueAnimation {
  animatable: Animatable;
  play: PlayablePlan;
  at?: number;
}

export class AnimationScheduler {
  private memory = new Map<string, Memory>();

  private readonly rnd: () => number;
  private readonly onInvalid: (type: string, why: string) => void;

  constructor(rnd: () => number = Math.random, onInvalid: (type: string, why: string) => void = () => undefined) {
    this.rnd = rnd;
    this.onInvalid = onInvalid;
  }

  private gapAfter(a: Animatable, now: number): number {
    const g = a.def.animationGap ?? DEFAULT_GAP;
    const min = Math.max(0, g.minMs), max = Math.max(min, g.maxMs);
    return now + min + this.rnd() * (max - min);
  }

  /** A synchronized widget's next `idle` question: for its first slot after `t`. */
  private toSlot(m: Memory, a: Animatable, t: number): void {
    const slot = slotAfter(a.sync!, a.def.animationGap ?? DEFAULT_GAP, t);
    m.sync = { key: a.sync!, slot };
    m.nextIdleAt = slot.at - SYNC_LEAD_MS;
  }

  /**
   * The animations to play now, up to `limit`, among the shown widgets that
   * have one. Call it only while nothing is playing. A widget seen for the
   * first time isn't asked: starting up must not set off a gesture. When more
   * are due than fit, the one that has waited longest goes first (the order
   * of the page doesn't decide), so none starves.
   *
   * A synchronized widget (`Animatable.sync`) is asked for `idle` ones at
   * its slots, `SYNC_LEAD_MS` ahead, and its answer comes with `at`, the
   * moment it starts. A slot it can't be asked in time for (the screen was
   * busy) is let go: late, it would not be together with the others.
   */
  next(list: Animatable[], now: number, maxFps: number, limit: number = MAX_CONCURRENT): DueAnimation[] {
    const seen = new Set<string>();
    const due: { a: Animatable; m: Memory; trigger: 'idle' | 'data'; prev: { data: unknown; sources: Record<string, unknown> } }[] = [];
    for (const a of list) {
      seen.add(a.instanceId);
      const m = this.memory.get(a.instanceId);
      if (!m) {
        const first: Memory = { data: a.data, sources: a.sources, nextIdleAt: 0, endedAt: -Infinity, dueSince: Infinity };
        // Not in a slot whose questions have begun either.
        if (a.sync !== undefined) this.toSlot(first, a, now + SYNC_LEAD_MS);
        else first.nextIdleAt = this.gapAfter(a, now);
        this.memory.set(a.instanceId, first);
        continue;
      }
      // New options are a new key; a slot gone by, the next one.
      if (a.sync !== undefined && (m.sync?.key !== a.sync || now > m.sync.slot.at - SYNC_LATE_MS)) this.toSlot(m, a, now + SYNC_LATE_MS);
      const changed = a.data !== m.data || Object.keys(a.sources).some((k) => a.sources[k] !== m.sources[k]);
      const prev = m.pending ?? { data: m.data, sources: m.sources };
      m.data = a.data;
      m.sources = a.sources;
      if ((changed || m.pending) && now - m.endedAt >= (a.def.animationCooldownMs ?? 0)) {
        m.pending = prev;
        due.push({ a, m, trigger: 'data', prev });
      }
      else if (now >= m.nextIdleAt) due.push({ a, m, trigger: 'idle', prev });
    }
    // Forget the instances that are gone (removed, or no longer shown).
    for (const id of this.memory.keys()) if (!seen.has(id)) this.memory.delete(id);
    // Who has waited longest first; a tie keeps the page's order.
    for (const d of due) d.m.dueSince = Math.min(d.m.dueSince, d.trigger === 'data' ? now : d.m.nextIdleAt);
    due.sort((x, y) => x.m.dueSince - y.m.dueSince);
    const out: DueAnimation[] = [];
    for (const { a, m, trigger, prev } of due) {
      if (out.length >= limit) break;
      let rnd = this.rnd;
      let at: number | undefined;
      if (a.sync !== undefined && m.sync) {
        // The same moment and the same numbers on every screen.
        if (trigger === 'idle') {
          at = m.sync.slot.at;
          rnd = syncRnd(a.sync, 'idle', m.sync.slot.k);
          this.toSlot(m, a, at);
        } else {
          at = gridAfter(now);
          rnd = syncRnd(a.sync, 'data', at / SYNC_GRID_MS);
        }
      } else if (trigger === 'idle') m.nextIdleAt = this.gapAfter(a, now);
      if (trigger === 'data') m.pending = undefined;
      const plan = a.ask(trigger, rnd, trigger === 'data' ? prev : undefined, at);
      if (plan === null) {
        m.dueSince = Infinity;
        continue;
      }
      const ok = checkPlan(plan, maxFps);
      if (typeof ok === 'string') {
        this.onInvalid(a.type, ok);
        m.dueSince = Infinity;
        continue;
      }
      out.push({ animatable: a, play: ok, ...(at !== undefined ? { at } : {}) });
    }
    return out;
  }

  /** An animation of `instanceId` has just ended (or was cut): its cooldown starts. */
  ended(instanceId: string, now: number, a?: Animatable): void {
    const m = this.memory.get(instanceId);
    if (!m) return;
    m.endedAt = now;
    m.dueSince = Infinity;
    // A synchronized widget keeps its slots: they are the same on every screen.
    if (a && a.sync === undefined) m.nextIdleAt = Math.max(m.nextIdleAt, this.gapAfter(a, now));
  }
}
