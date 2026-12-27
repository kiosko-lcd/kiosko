/**
 * The microphone key: held, it records; what was understood is there to be
 * read before anything is done with it.
 */
import { showHidden } from '@loksly/agent-sessions/asks';
import type { Graphics } from '@kiosko/sdk';
import { COLORS, KEY_WORDS, Reader, label, line, mic } from './keys.ts';
import { KEY_PX } from './mini.ts';
import { MAX_SPEECH_MS, type Recording, type Voice } from './voice.ts';

/** A shorter press is not somebody speaking: they are told to hold it. */
export const MIN_SPEECH_MS = 400;
/** How long the microphone key says what went wrong. */
export const HINT_MS = 2_500;

type Hint = 'hold' | 'silence' | 'failed';
type Speech =
  | { is: 'recording'; since: number; recording: Recording }
  | { is: 'writing'; recording: Recording }
  | { is: 'said'; since: number; text: string; reader: Reader }
  | { is: Hint; since: number };

export class Dictation {
  private speech: Speech | null = null;
  readonly voice: Voice | null;
  private readonly clock: () => number;
  private readonly maxChars: number;
  private readonly onChange: (at: number) => void;

  /** `onChange`: the words are there, or won't be. */
  constructor(voice: Voice | null, clock: () => number, maxChars: number, onChange: (at: number) => void) {
    this.voice = voice;
    this.clock = clock;
    this.maxChars = maxChars;
    this.onChange = onChange;
  }

  /** Recording, or being written down. */
  get speaking(): boolean {
    return this.speech?.is === 'recording' || this.speech?.is === 'writing';
  }

  get said(): { text: string; reader: Reader; since: number } | null {
    return this.speech?.is === 'said' ? this.speech : null;
  }

  get look(): string {
    return `${this.speech?.is} ${this.said?.reader.page} ${this.said?.reader.read} ${this.said?.text}`;
  }

  start(now: number): void {
    if (!this.voice || this.speaking) return;
    const recording = this.voice.start((text) => {
      // Cancelled, or another one since.
      if (!this.speech || !('recording' in this.speech) || this.speech.recording !== recording) return;
      const since = this.clock();
      const said = showHidden(text ?? '').trim().slice(0, this.maxChars);
      this.speech = said ? { is: 'said', since, text: said, reader: new Reader(said) } : { is: text === null ? 'failed' : 'silence', since };
      this.onChange(since);
    });
    this.speech = { is: 'recording', since: now, recording };
  }

  /** The key came up: what was said is written down. */
  release(now: number): void {
    const s = this.speech;
    if (s?.is !== 'recording') return;
    if (now - s.since < MIN_SPEECH_MS) {
      s.recording.cancel();
      this.speech = { is: 'hold', since: now };
      return;
    }
    this.speech = { is: 'writing', recording: s.recording };
    s.recording.stop();
  }

  tick(now: number): void {
    const s = this.speech;
    if (s?.is === 'recording' && now - s.since >= MAX_SPEECH_MS) this.release(now);
    else if ((s?.is === 'hold' || s?.is === 'silence' || s?.is === 'failed') && now - s.since >= HINT_MS) this.speech = null;
  }

  /** Stops the microphone, and forgets what was said. */
  hush(): void {
    if (this.speech && 'recording' in this.speech) this.speech.recording.cancel();
    this.speech = null;
  }

  /** The microphone's key while there is something to tell of it; false: there isn't. */
  drawKey(g: Graphics, locale: string): boolean {
    const s = this.speech;
    if (!s || s.is === 'said') return false;
    if (s.is === 'recording') {
      g.fillStyle = COLORS.deny;
      g.fillRect(0, 0, KEY_PX, KEY_PX);
      mic(g, 10, 1.5, '#FFFFFF');
      line(g, '● REC', 72, 14, '#FFFFFF', true);
    } else if (s.is === 'writing') {
      mic(g, 10, 1.5, COLORS.said);
      line(g, '· · ·', 72, 18, COLORS.said, true);
    } else label(g, KEY_WORDS[s.is], COLORS.warn, locale, false, true);
    return true;
  }
}
