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
import { MAX_SAID_CHARS, showHidden, type Ask, type AskAnswer } from '@loksly/agent-sessions/asks';
import { drawKioskito } from '@kiosko/plugin-core';
import { FONT_FAMILIES, localize, type Graphics, type Localized } from '@kiosko/sdk';
import { COLS, KEY_PX } from './mini.ts';
import { MAX_SPEECH_MS, type Recording, type Voice } from './voice.ts';

export const DENY = 3;
export const MIC = 4;
export const ALLOW = 5;
export const SETTLE_MS = 500;
export const ARMED_MS = 5_000;
/** A shorter press is not somebody speaking: they are told to hold it. */
export const MIN_SPEECH_MS = 400;
/** How long the microphone key says what went wrong. */
export const HINT_MS = 2_500;
/** More pages than this is not something to read on six keys: the terminal. */
export const MAX_PAGES = 8;

const TEXT = 14;
const CELL = 8.6;
const LINE = 15.5;
/** Characters of a key, and lines. */
export const KEY_CELLS = 9;
export const KEY_LINES = 5;
const ROW = KEY_CELLS * COLS;

const COLORS = { bg: '#000000', ink: '#E6EDF3', dim: '#8B98A5', deny: '#FF453A', allow: '#3DCC7E', warn: '#FFB020', said: '#7CC7FF' };
const L = (en: string, es: string, de: string, hant: string, hans: string): Localized => ({ en, es, de, 'zh-Hant': hant, 'zh-Hans': hans });
const WORDS = {
  deny: L('Deny', 'Denegar', 'Ablehnen', '拒絕', '拒绝'),
  allow: L('Allow', 'Permitir', 'Erlauben', '允許', '允许'),
  again: L('Again', 'Otra vez', 'Nochmal', '再按一次', '再按一次'),
  read: L('Read on', 'Sigue leyendo', 'Weiterlesen', '繼續閱讀', '继续阅读'),
  terminal: L('In the terminal', 'En el terminal', 'Im Terminal', '在終端機', '在终端'),
  denied: L('Denied', 'Denegado', 'Abgelehnt', '已拒絕', '已拒绝'),
  allowed: L('Allowed', 'Permitido', 'Erlaubt', '已允許', '已允许'),
  instead: L('Told', 'Dicho', 'Gesagt', '已告知', '已告知'),
  cancel: L('Cancel', 'Cancelar', 'Abbruch', '取消', '取消'),
  send: L('Send', 'Enviar', 'Senden', '傳送', '发送'),
  hold: L('Hold to talk', 'Mantén y habla', 'Halten und sprechen', '按住 說話', '按住 说话'),
  silence: L('Heard nothing', 'No te oigo', 'Nichts gehört', '沒有 聲音', '没有 声音'),
  failed: L('Voice failed', 'Falló la voz', 'Sprache fehlgeschlagen', '語音 失敗', '语音 失败'),
  late: L('Already answered', 'Ya contestado', 'Schon beantwortet', '已回覆', '已回复'),
};

export interface Glyph {
  ch: string;
  key: number;
  col: number;
  line: number;
}

/** The text in pages of glyphs, each whole on its key: none is cut by the gap between two. */
export function deckPages(text: string): Glyph[][] {
  const pages: Glyph[][] = [[]];
  let col = 0;
  let line = 0;
  const newLine = () => {
    col = 0;
    if (++line === KEY_LINES) {
      line = 0;
      pages.push([]);
    }
  };
  const lines = text.split('\n');
  lines.forEach((row, i) => {
    if (i) newLine();
    for (const ch of i < lines.length - 1 ? `${row}↵` : row) {
      const wide = ch !== '↵' && ch.codePointAt(0)! >= 0x530;
      if (wide && col % KEY_CELLS === KEY_CELLS - 1) col++;
      if (col >= ROW) newLine();
      pages.at(-1)!.push({ ch, key: Math.floor(col / KEY_CELLS), col: col % KEY_CELLS, line });
      col += wide ? 2 : 1;
    }
  });
  return pages;
}

/** A text on the three keys above, and which of its pages have been there. */
class Reader {
  readonly pages: Glyph[][];
  page = 0;
  private readonly seen = new Set([0]);

  constructor(text: string) {
    this.pages = deckPages(text);
  }

  get tooLong(): boolean {
    return this.pages.length > MAX_PAGES;
  }

  /** All of it has been on the keys. */
  get read(): boolean {
    return !this.tooLong && this.seen.size === this.pages.length;
  }

  turn(): void {
    this.page = (this.page + 1) % this.pages.length;
    this.seen.add(this.page);
  }
}

type Hint = 'hold' | 'silence' | 'failed';
type Speech =
  | { is: 'recording'; since: number; recording: Recording }
  | { is: 'writing'; recording: Recording }
  | { is: 'said'; text: string; reader: Reader }
  | { is: Hint; since: number };

export class DeckAnswers {
  private asks: Ask[] = [];
  private command = new Reader('');
  private speech: Speech | null = null;
  private armedAt: number | null = null;
  private done: 'allow' | 'deny' | 'instead' | 'late' | null = null;
  private changedAt = 0;
  private readonly answer: (id: string, a: AskAnswer) => boolean;
  private readonly locale: string;
  private readonly voice: Voice | null;
  private readonly clock: () => number;

  constructor(answer: (id: string, a: AskAnswer) => boolean, locale: string, voice: Voice | null = null, clock: () => number = Date.now) {
    this.answer = answer;
    this.locale = locale;
    this.voice = voice;
    this.clock = clock;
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
    return this.speech?.is === 'said' ? this.speech.reader : this.command;
  }

  /** What the keys show depends on this alone: the same, nothing to paint. */
  get look(): string {
    return JSON.stringify([this.ask?.id, this.asks.length, this.reader.page, this.reader.read, this.armedAt !== null, this.done, this.speech?.is, this.speech?.is === 'said' && this.speech.text]);
  }

  update(asks: Ask[], now: number): void {
    const was = this.ask?.id;
    this.asks = asks;
    if (this.armedAt !== null && now - this.armedAt >= ARMED_MS) this.armedAt = null;
    if (this.ask?.id !== was) {
      // What was being said was about the one that is gone.
      this.hush();
      this.command = new Reader(this.ask?.text ?? '');
      this.armedAt = null;
      this.done = null;
      this.changedAt = now;
      return;
    }
    const s = this.speech;
    if (s?.is === 'recording' && now - s.since >= MAX_SPEECH_MS) this.release(MIC, now);
    else if (s && 'since' in s && s.is !== 'recording' && now - s.since >= HINT_MS) this.speech = null;
  }

  /** Stops the microphone, and forgets what was said. */
  hush(): void {
    if (this.speech && 'recording' in this.speech) this.speech.recording.cancel();
    this.speech = null;
  }

  press(key: number, now: number): void {
    const ask = this.ask;
    if (!ask || this.done || now - this.changedAt < SETTLE_MS) return;
    if (key !== ALLOW) this.armedAt = null;
    const s = this.speech;
    if (key < COLS) return this.turn(now);
    if (key === MIC) {
      if (!this.voice) this.turn(now);
      else if (s?.is !== 'recording' && s?.is !== 'writing') this.record(this.voice, now);
      return;
    }
    if (s?.is === 'recording' || s?.is === 'writing' || s?.is === 'said') {
      if (key === DENY) {
        this.hush();
        this.changedAt = now;
      } else if (s.is === 'said') {
        if (!s.reader.read) this.turn(now);
        else this.done = this.answer(ask.id, { behavior: 'deny', said: s.text }) ? 'instead' : 'late';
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

  /** A key came up: the microphone's, and what was said is written down. */
  release(key: number, now: number): void {
    const s = this.speech;
    if (key !== MIC || s?.is !== 'recording') return;
    if (now - s.since < MIN_SPEECH_MS) {
      s.recording.cancel();
      this.speech = { is: 'hold', since: now };
      return;
    }
    this.speech = { is: 'writing', recording: s.recording };
    s.recording.stop();
  }

  private turn(now: number): void {
    const r = this.reader;
    const was = r.read;
    r.turn();
    // The key that said "Read on" says something else now: a press that was already coming is not for it.
    if (r.read !== was) this.changedAt = now;
  }

  private record(voice: Voice, now: number): void {
    const recording = voice.start((text) => {
      // Cancelled, or another one since.
      if (!this.speech || !('recording' in this.speech) || this.speech.recording !== recording) return;
      const at = this.clock();
      const said = showHidden(text ?? '').trim().slice(0, MAX_SAID_CHARS);
      this.speech = said ? { is: 'said', text: said, reader: new Reader(said) } : { is: text === null ? 'failed' : 'silence', since: at };
      this.changedAt = at;
    });
    this.speech = { is: 'recording', since: now, recording };
  }

  /** Paints a key, upright, in an 80×80 canvas. */
  drawKey(g: Graphics, key: number): void {
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, KEY_PX, KEY_PX);
    const ask = this.ask;
    if (!ask) {
      // Nobody waits: Kioskito, so that it is seen to be on.
      if (key === MIC) drawKioskito(g, { x: 6, y: 6, w: KEY_PX - 12, h: KEY_PX - 12 }, 'smile', { glass: false });
      return;
    }
    const s = this.speech;
    if (key < COLS) {
      g.font = `${TEXT}px "${FONT_FAMILIES.mono}"`;
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      for (const c of this.reader.pages[this.reader.page]!) {
        if (c.key !== key || c.ch === ' ') continue;
        g.fillStyle = c.ch === '↵' ? COLORS.dim : s?.is === 'said' ? COLORS.said : COLORS.ink;
        g.fillText(c.ch, 1.5 + c.col * CELL, 13 + c.line * LINE);
      }
      return;
    }
    if (this.done) {
      const color = { allow: COLORS.allow, deny: COLORS.deny, instead: COLORS.said, late: COLORS.dim }[this.done];
      const word = { allow: WORDS.allowed, deny: WORDS.denied, instead: WORDS.instead, late: WORDS.late }[this.done];
      if (key === MIC) this.label(g, word, color, false);
      return;
    }
    const speaking = s?.is === 'recording' || s?.is === 'writing';
    if (key === DENY) return this.label(g, speaking || s?.is === 'said' ? WORDS.cancel : WORDS.deny, speaking || s?.is === 'said' ? COLORS.dim : COLORS.deny, false);
    if (key === ALLOW) {
      if (speaking) return;
      if (s?.is === 'said') return s.reader.read ? this.label(g, WORDS.send, COLORS.said, false) : this.label(g, WORDS.read, COLORS.warn, false, true);
      if (this.canAllow) return this.label(g, this.armedAt !== null ? WORDS.again : WORDS.allow, COLORS.allow, this.armedAt !== null);
      return this.label(g, ask.complete && !this.command.tooLong ? WORDS.read : WORDS.terminal, COLORS.warn, false, true);
    }
    if (s?.is === 'recording') {
      g.fillStyle = COLORS.deny;
      g.fillRect(0, 0, KEY_PX, KEY_PX);
      this.mic(g, 10, 1.5, '#FFFFFF');
      this.line(g, '● REC', 72, 14, '#FFFFFF', true);
      return;
    }
    if (s?.is === 'writing') {
      this.mic(g, 10, 1.5, COLORS.said);
      this.line(g, '· · ·', 72, 18, COLORS.said, true);
      return;
    }
    if (s?.is === 'hold' || s?.is === 'silence' || s?.is === 'failed') return this.label(g, WORDS[s.is], COLORS.warn, false, true);
    const { pages, page } = this.reader;
    const where = pages.length > 1 ? `${page + 1}/${pages.length}` : this.asks.length > 1 ? `+${this.asks.length - 1}` : '';
    const color = pages.length > 1 ? COLORS.warn : COLORS.dim;
    if (!this.voice) {
      this.line(g, ask.project, 22, 14, COLORS.ink);
      this.line(g, ask.tool, 41, 13, COLORS.dim);
      this.line(g, pages.length > 1 ? `${where} ▶` : where, 66, 17, color);
      return;
    }
    this.mic(g, 4, 0.8, COLORS.said);
    this.line(g, ask.project, 46, 13, COLORS.ink);
    this.line(g, ask.tool, 60, 12, COLORS.dim);
    this.line(g, where, 76, 14, color);
  }

  /** A microphone in the middle of the key, 30 × `scale` high. */
  private mic(g: Graphics, top: number, scale: number, color: string): void {
    const x = KEY_PX / 2;
    const at = (n: number) => top + n * scale;
    g.fillStyle = color;
    g.strokeStyle = color;
    g.lineWidth = 2.4 * scale;
    g.beginPath();
    g.roundRect(x - 5 * scale, at(0), 10 * scale, 18 * scale, 5 * scale);
    g.fill();
    g.beginPath();
    g.arc(x, at(13), 9.5 * scale, 0, Math.PI);
    g.moveTo(x, at(22.5));
    g.lineTo(x, at(28.5));
    g.moveTo(x - 6 * scale, at(28.8));
    g.lineTo(x + 6 * scale, at(28.8));
    g.stroke();
  }

  /** A line in the middle of the key, smaller when it is long, cut when it is longer. */
  private line(g: Graphics, text: string, y: number, size: number, color: string, bold = false, room = KEY_PX - 6): void {
    const font = (px: number) => (g.font = `${px}px "${bold ? FONT_FAMILIES.sansBold : FONT_FAMILIES.sans}"`);
    font(size);
    while (size > 10 && g.measureText(text).width > room) font(--size);
    let s = text;
    while (s.length > 1 && g.measureText(s).width > room) s = `${s.replace(/…$/, '').slice(0, -1)}…`;
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillText(s, KEY_PX / 2, y);
  }

  private label(g: Graphics, text: Localized, color: string, solid: boolean, words = false): void {
    const b = 3;
    g.beginPath();
    g.roundRect(b, b, KEY_PX - 2 * b, KEY_PX - 2 * b, 10);
    if (solid) {
      g.fillStyle = color;
      g.fill();
    } else if (!words) {
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.stroke();
    }
    const s = localize(text, this.locale);
    const parts = words && s.includes(' ') ? [s.slice(0, s.lastIndexOf(' ')), s.slice(s.lastIndexOf(' ') + 1)] : [s];
    parts.forEach((p, i) => this.line(g, p, 46 + (i - (parts.length - 1) / 2) * 18, words ? 14 : 18, solid ? COLORS.bg : color, true, words ? KEY_PX - 6 : KEY_PX - 18));
  }
}
