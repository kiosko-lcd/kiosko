/**
 * Permission prompts on a Stream Deck Mini: the three keys above are one
 * strip with what the agent wants to run (a press turns its page), and those
 * below Deny, the microphone and Allow.
 *
 * The rules of the `core/approvals` widget hold (plugins/core/src/approvals.ts):
 * Allow needs a complete text, two presses, and here, where a long command
 * takes several pages, all of them shown first. A press right after the
 * prompt changed was meant for the one before and does nothing.
 *
 * The microphone is the third answer, "no, do this instead": held, it
 * records; what was understood takes the place of the command, in another
 * colour, to be read and sent. It is a Deny with words: nothing that is said
 * allows anything.
 *
 * No hardware and no files here: `press`, `release` and `update` in, `drawKey` out.
 */
import { MAX_SAID_CHARS, type Ask, type AskAnswer } from '@loksly/agent-sessions/asks';
import type { Graphics } from '@kiosko/sdk';
import { Dictation } from './dictation.ts';
import { COLORS, KEY_WORDS, L, Reader, SETTLE_MS, label, line, mic, textKey } from './keys.ts';
import { COLS, KEY_PX } from './mini.ts';
import type { Voice } from './voice.ts';

export const DENY = 3;
export const MIC = 4;
export const ALLOW = 5;
export const ARMED_MS = 5_000;

const WORDS = {
  deny: L('Deny', 'Denegar', 'Ablehnen', '拒絕', '拒绝'),
  allow: L('Allow', 'Permitir', 'Erlauben', '允許', '允许'),
  again: L('Again', 'Otra vez', 'Nochmal', '再按一次', '再按一次'),
  terminal: L('In the terminal', 'En el terminal', 'Im Terminal', '在終端機', '在终端'),
  denied: L('Denied', 'Denegado', 'Abgelehnt', '已拒絕', '已拒绝'),
  allowed: L('Allowed', 'Permitido', 'Erlaubt', '已允許', '已允许'),
  instead: L('Told', 'Dicho', 'Gesagt', '已告知', '已告知'),
  late: L('Already answered', 'Ya contestado', 'Schon beantwortet', '已回覆', '已回复'),
};

export class DeckAnswers {
  private asks: Ask[] = [];
  private command = new Reader('');
  private armedAt: number | null = null;
  private done: 'allow' | 'deny' | 'instead' | 'late' | null = null;
  private changedAt = 0;
  private readonly answer: (id: string, a: AskAnswer) => boolean;
  private readonly locale: string;
  private readonly speech: Dictation;

  constructor(answer: (id: string, a: AskAnswer) => boolean, locale: string, voice: Voice | null = null, clock: () => number = Date.now) {
    this.answer = answer;
    this.locale = locale;
    this.speech = new Dictation(voice, clock, MAX_SAID_CHARS, (at) => (this.changedAt = at));
  }

  get ask(): Ask | null {
    return this.asks[0] ?? null;
  }

  /** Every page has been on the keys, and they say all there is. */
  get canAllow(): boolean {
    return !!this.ask?.complete && this.command.read;
  }

  /** What the three keys above show: what was said, once there is something, or the command. */
  private get reader(): Reader {
    return this.speech.said?.reader ?? this.command;
  }

  /** What the keys show depends on this alone: the same, nothing to paint. */
  get look(): string {
    return JSON.stringify([this.ask?.id, this.asks.length, this.command.page, this.command.read, this.armedAt !== null, this.done, this.speech.look]);
  }

  update(asks: Ask[], now: number): void {
    const was = this.ask?.id;
    this.asks = asks;
    if (this.armedAt !== null && now - this.armedAt >= ARMED_MS) this.armedAt = null;
    if (this.ask?.id === was) return this.speech.tick(now);
    // What was being said was about the one that is gone.
    this.speech.hush();
    this.command = new Reader(this.ask?.text ?? '');
    this.armedAt = null;
    this.done = null;
    this.changedAt = now;
  }

  /** The keys are shown again after something else had them: no press was for this. */
  shown(now: number): void {
    this.armedAt = null;
    this.changedAt = now;
  }

  hush(): void {
    this.speech.hush();
  }

  press(key: number, now: number): void {
    const ask = this.ask;
    if (!ask || this.done || now - this.changedAt < SETTLE_MS) return;
    if (key !== ALLOW) this.armedAt = null;
    if (key < COLS || (key === MIC && !this.speech.voice)) return this.turn(now);
    if (key === MIC) return this.speech.start(now);
    const { said } = this.speech;
    if (said || this.speech.speaking) {
      if (key === DENY) {
        this.speech.hush();
        this.changedAt = now;
      } else if (said) {
        if (!said.reader.read) this.turn(now);
        else this.done = this.answer(ask.id, { behavior: 'deny', said: said.text }) ? 'instead' : 'late';
      }
      return;
    }
    if (key === DENY) {
      this.done = this.answer(ask.id, { behavior: 'deny' }) ? 'deny' : 'late';
    } else if (this.canAllow) {
      if (this.armedAt === null || now - this.armedAt >= ARMED_MS) {
        this.armedAt = now;
        this.changedAt = now;
      } else this.done = this.answer(ask.id, { behavior: 'allow' }) ? 'allow' : 'late';
    } else if (ask.complete && !this.command.tooLong) this.turn(now);
  }

  release(key: number, now: number): void {
    if (key === MIC) this.speech.release(now);
  }

  private turn(now: number): void {
    // The key that said "Read on" says something else now: a press that was already coming is not for it.
    if (this.reader.turn()) this.changedAt = now;
  }

  /** Paints a key, upright, on a black 80×80 canvas. */
  drawKey(g: Graphics, key: number): void {
    const { ask, locale } = this;
    if (!ask) return;
    const { said, speaking } = this.speech;
    if (key < COLS) return textKey(g, key, this.reader.pages[this.reader.page]!, said ? COLORS.said : COLORS.ink);
    if (this.done) {
      const color = { allow: COLORS.allow, deny: COLORS.deny, instead: COLORS.said, late: COLORS.dim }[this.done];
      const word = { allow: WORDS.allowed, deny: WORDS.denied, instead: WORDS.instead, late: WORDS.late }[this.done];
      if (key === MIC) label(g, word, color, locale);
      return;
    }
    if (key === DENY) return said || speaking ? label(g, KEY_WORDS.cancel, COLORS.dim, locale) : label(g, WORDS.deny, COLORS.deny, locale);
    if (key === ALLOW) {
      if (speaking) return;
      if (said) return said.reader.read ? label(g, KEY_WORDS.send, COLORS.said, locale) : label(g, KEY_WORDS.read, COLORS.warn, locale, false, true);
      if (this.canAllow) return label(g, this.armedAt !== null ? WORDS.again : WORDS.allow, COLORS.allow, locale, this.armedAt !== null);
      return label(g, ask.complete && !this.command.tooLong ? KEY_WORDS.read : WORDS.terminal, COLORS.warn, locale, false, true);
    }
    if (this.speech.drawKey(g, locale)) return;
    const { pages, page } = this.reader;
    const where = pages.length > 1 ? `${page + 1}/${pages.length}` : this.asks.length > 1 ? `+${this.asks.length - 1}` : '';
    const color = pages.length > 1 ? COLORS.warn : COLORS.dim;
    if (!this.speech.voice) {
      line(g, ask.project, 22, 14, COLORS.ink);
      line(g, ask.tool, 41, 13, COLORS.dim);
      line(g, pages.length > 1 ? `${where} ▶` : where, 66, 17, color);
      return;
    }
    mic(g, 4, 0.8, COLORS.said);
    line(g, ask.project, 46, 13, COLORS.ink);
    line(g, ask.tool, 60, 12, COLORS.dim);
    line(g, where, 76, 14, color);
  }
}
