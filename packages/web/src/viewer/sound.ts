/**
 * The viewer's sounds (CUE; docs/browser-screens.md, "Sound"): chimes made
 * here with WebAudio, a few notes each (no sound files), and sentences read
 * aloud by the browser's own speech, in the language Kiosko says.
 *
 * A browser plays nothing until someone has touched the page (its autoplay
 * rule). Until then a cue waits (the last one, for half a minute) and the
 * page says "Tap to turn the sound on" (`onLocked`); the first tap plays it.
 * A browser started to allow it (a kiosk with autoplay on) plays at once.
 */
import type { ViewerCue } from './client.ts';

type ChimeName = NonNullable<ViewerCue['chime']>;
/** The parts of WebAudio it uses: the browser's AudioContext (a fake in the tests, which run in Node). */
interface ParamLike {
  value: number;
  setValueAtTime(v: number, t: number): unknown;
  exponentialRampToValueAtTime(v: number, t: number): unknown;
}
interface NodeLike {
  connect<T>(to: T): T;
}
export interface AudioLike {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: unknown;
  resume(): Promise<unknown>;
  createGain(): NodeLike & { gain: ParamLike };
  createOscillator(): NodeLike & { type: string; frequency: ParamLike; start(t?: number): void; stop(t?: number): void };
}
/** The parts of the browser's speech it uses (speechSynthesis, SpeechSynthesisUtterance). */
export interface UtteranceLike {
  lang: string;
  volume: number;
  rate: number;
  voice: unknown;
  onend: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
}
export interface SpeechLike {
  speak(u: UtteranceLike): void;
  getVoices(): readonly { lang: string }[];
}

interface Note {
  /** Hz. */
  f: number;
  /** Seconds from the chime's start. */
  at: number;
  /** Seconds to fade out. */
  dur: number;
  type: 'sine' | 'triangle';
  gain: number;
}

/** The chimes: a bell (`ding`), a doorbell's two notes (`dingdong`) and a soft one, each with a quieter octave above. */
export const CHIME_NOTES: Record<ChimeName, Note[]> = {
  ding: [
    { f: 1046.5, at: 0, dur: 1.4, type: 'sine', gain: 1 },
    { f: 2093, at: 0, dur: 0.6, type: 'sine', gain: 0.25 },
  ],
  dingdong: [
    { f: 659.25, at: 0, dur: 1.2, type: 'sine', gain: 1 },
    { f: 1318.5, at: 0, dur: 0.5, type: 'sine', gain: 0.2 },
    { f: 523.25, at: 0.55, dur: 1.6, type: 'sine', gain: 1 },
    { f: 1046.5, at: 0.55, dur: 0.6, type: 'sine', gain: 0.2 },
  ],
  soft: [{ f: 783.99, at: 0, dur: 1, type: 'triangle', gain: 0.7 }],
};

/** How long a chime lasts, in seconds. */
export const chimeLength = (c: ChimeName): number => Math.max(...CHIME_NOTES[c].map((n) => n.at + n.dur));

/** The loudest a chime gets at volume 100 (the speech is the browser's own). */
const CHIME_GAIN = 0.35;
/** A cue that came while the page couldn't play is played on the first tap if it came less than this long ago. */
const PENDING_MS = 30_000;
/** At most this many waiting to be played; the oldest goes. */
const MAX_QUEUE = 5;
/** A sentence the browser never says it finished stops being waited for. */
const SAY_TIMEOUT_MS = 15_000;

/** The voice for a language: the browser's for exactly it, or for the language without its region. */
export function pickVoice(voices: readonly { lang: string }[], lang: string): number {
  const norm = (s: string) => s.replace(/_/g, '-').toLowerCase();
  const want = norm(lang);
  const exact = voices.findIndex((v) => norm(v.lang) === want);
  if (exact >= 0) return exact;
  // zh-TW and zh-HK read traditional characters; any other zh, simplified.
  const base = want.split('-')[0]!;
  if (base === 'zh') {
    const trad = /-(tw|hk|mo|hant)/.test(want);
    const i = voices.findIndex((v) => norm(v.lang).startsWith('zh') && /-(tw|hk|mo|hant)/.test(norm(v.lang)) === trad);
    if (i >= 0) return i;
  }
  return voices.findIndex((v) => norm(v.lang).split('-')[0] === base);
}

export interface SoundDeps {
  /** Makes the page's AudioContext (null: this browser has no WebAudio). */
  audio: () => AudioLike | null;
  speech: SpeechLike | null;
  Utterance: (new (text: string) => UtteranceLike) | null;
  /** Whether a cue is waiting for a tap: the page shows or hides its "tap to turn the sound on". */
  onLocked: (locked: boolean) => void;
  now?: () => number;
}

export class SoundPlayer {
  private ctx: AudioLike | null | undefined;
  private touched = false;
  private queue: ViewerCue[] = [];
  private playing = false;
  private pending: { cue: ViewerCue; at: number } | null = null;
  private readonly d: SoundDeps;

  constructor(d: SoundDeps) {
    this.d = d;
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private context(): AudioLike | null {
    if (this.ctx === undefined) {
      try {
        this.ctx = this.d.audio();
      } catch {
        this.ctx = null;
      }
    }
    return this.ctx;
  }

  /** Whether the page may play now: someone touched it, or the browser lets it play anyway. */
  get locked(): boolean {
    if (this.touched) return false;
    return this.context()?.state !== 'running';
  }

  /**
   * Someone touched the page (a tap, a key): it may play from now on. Speech
   * too, which some browsers only start from a touch the first time (an empty
   * sentence opens it). What was waiting plays now.
   */
  unlock(): void {
    const ctx = this.context();
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    if (!this.touched && this.d.speech && this.d.Utterance) {
      try {
        const u = new this.d.Utterance(' ');
        u.volume = 0;
        this.d.speech.speak(u);
      } catch {
        /* no speech after all */
      }
    }
    this.touched = true;
    const p = this.pending;
    this.pending = null;
    if (p) this.d.onLocked(false);
    if (p && this.now() - p.at < PENDING_MS) this.play(p.cue);
  }

  /** A cue from Kiosko: played after the ones before it, or kept for the first tap. */
  play(c: ViewerCue): void {
    if (this.locked) {
      this.pending = { cue: c, at: this.now() };
      return this.d.onLocked(true);
    }
    this.queue.push(c);
    if (this.queue.length > MAX_QUEUE) this.queue.shift();
    if (!this.playing) this.next();
  }

  private next(): void {
    const c = this.queue.shift();
    if (!c) return void (this.playing = false);
    this.playing = true;
    const long = c.chime ? this.chime(c.chime, c.volume) : 0;
    // The sentence starts as the chime fades.
    setTimeout(() => this.say(c, () => this.next()), Math.max(0, c.say ? long - 0.5 : long) * 1000);
  }

  /** Plays a chime; how long it lasts (0 if it can't). */
  private chime(name: ChimeName, volume: number): number {
    const ctx = this.context();
    if (!ctx || volume <= 0) return 0;
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    const t0 = ctx.currentTime + 0.05;
    const master = ctx.createGain();
    master.gain.value = CHIME_GAIN * Math.min(1, volume / 100);
    master.connect(ctx.destination);
    for (const n of CHIME_NOTES[name]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = n.type;
      osc.frequency.value = n.f;
      const start = t0 + n.at;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(n.gain, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
      osc.connect(g).connect(master);
      osc.start(start);
      osc.stop(start + n.dur + 0.05);
    }
    return chimeLength(name) + 0.05;
  }

  /** Reads a sentence aloud; `done` when it ends (or can't be read). */
  private say(c: ViewerCue, done: () => void): void {
    const speech = this.d.speech, U = this.d.Utterance;
    if (!c.say || !speech || !U || c.volume <= 0) return done();
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(end, SAY_TIMEOUT_MS);
    try {
      const u = new U(c.say);
      u.lang = c.lang;
      u.volume = Math.min(1, c.volume / 100);
      u.rate = 0.95;
      const voices = speech.getVoices();
      const i = pickVoice(voices, c.lang);
      if (i >= 0) u.voice = voices[i]!;
      u.onend = end;
      u.onerror = end;
      speech.speak(u);
    } catch {
      end();
    }
  }
}
