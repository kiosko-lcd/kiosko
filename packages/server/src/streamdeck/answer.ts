/**
 * Permission prompts on a Stream Deck Mini: the three keys above are one
 * strip with what the agent wants to run, and those below Deny, the page and
 * Allow.
 *
 * The rules of the `core/approvals` widget hold (plugins/core/src/approvals.ts):
 * Allow needs a complete text, two presses, and here, where a long command
 * takes several pages, all of them shown first. A press right after the
 * prompt changed was meant for the one before and does nothing.
 *
 * No hardware and no files here: `press` and `update` in, `drawKey` out.
 */
import type { Ask, AskBehavior } from '@loksly/agent-sessions/asks';
import { drawKioskito } from '@kiosko/plugin-core';
import { FONT_FAMILIES, localize, type Graphics, type Localized } from '@kiosko/sdk';
import { COLS, KEY_PX } from './mini.ts';

export const DENY = 3;
export const PAGE = 4;
export const ALLOW = 5;
export const SETTLE_MS = 500;
export const ARMED_MS = 5_000;
/** More pages than this is not something to read on six keys: the terminal. */
export const MAX_PAGES = 8;

const TEXT = 14;
const CELL = 8.6;
const LINE = 15.5;
/** Characters of a key, and lines. */
export const KEY_CELLS = 9;
export const KEY_LINES = 5;
const ROW = KEY_CELLS * COLS;

const COLORS = { bg: '#000000', ink: '#E6EDF3', dim: '#8B98A5', deny: '#FF453A', allow: '#3DCC7E', warn: '#FFB020' };
const L = (en: string, es: string, de: string, hant: string, hans: string): Localized => ({ en, es, de, 'zh-Hant': hant, 'zh-Hans': hans });
const WORDS = {
  deny: L('Deny', 'Denegar', 'Ablehnen', '拒絕', '拒绝'),
  allow: L('Allow', 'Permitir', 'Erlauben', '允許', '允许'),
  again: L('Again', 'Otra vez', 'Nochmal', '再按一次', '再按一次'),
  read: L('Read on', 'Sigue leyendo', 'Weiterlesen', '繼續閱讀', '继续阅读'),
  terminal: L('In the terminal', 'En el terminal', 'Im Terminal', '在終端機', '在终端'),
  denied: L('Denied', 'Denegado', 'Abgelehnt', '已拒絕', '已拒绝'),
  allowed: L('Allowed', 'Permitido', 'Erlaubt', '已允許', '已允许'),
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

export class DeckAnswers {
  private asks: Ask[] = [];
  private pages: Glyph[][] = [];
  private page = 0;
  private seen = new Set<number>();
  private armedAt: number | null = null;
  private done: AskBehavior | 'late' | null = null;
  private changedAt = 0;
  private readonly answer: (id: string, as: AskBehavior) => boolean;
  private readonly locale: string;

  constructor(answer: (id: string, as: AskBehavior) => boolean, locale: string) {
    this.answer = answer;
    this.locale = locale;
  }

  get ask(): Ask | null {
    return this.asks[0] ?? null;
  }

  /** Every page has been on the keys, and they say all there is. */
  get canAllow(): boolean {
    return !!this.ask?.complete && this.pages.length <= MAX_PAGES && this.seen.size === this.pages.length;
  }

  /** What the keys show depends on this alone: the same, nothing to paint. */
  get look(): string {
    return [this.ask?.id, this.asks.length, this.page, this.canAllow, this.armedAt !== null, this.done].join();
  }

  update(asks: Ask[], now: number): void {
    const was = this.ask?.id;
    this.asks = asks;
    if (this.armedAt !== null && now - this.armedAt >= ARMED_MS) this.armedAt = null;
    if (this.ask?.id === was) return;
    this.pages = this.ask ? deckPages(this.ask.text) : [];
    this.page = 0;
    this.seen = new Set([0]);
    this.armedAt = null;
    this.done = null;
    this.changedAt = now;
  }

  press(key: number, now: number): void {
    const ask = this.ask;
    if (!ask || this.done || now - this.changedAt < SETTLE_MS) return;
    if (key === DENY) {
      this.done = this.answer(ask.id, 'deny') ? 'deny' : 'late';
    } else if (key === ALLOW && this.canAllow) {
      if (this.armedAt === null || now - this.armedAt >= ARMED_MS) {
        this.armedAt = now;
        this.changedAt = now;
      } else this.done = this.answer(ask.id, 'allow') ? 'allow' : 'late';
    } else {
      this.armedAt = null;
      if (key === PAGE && this.pages.length > 1) {
        this.page = (this.page + 1) % this.pages.length;
        this.seen.add(this.page);
      }
    }
  }

  /** Paints a key, upright, in an 80×80 canvas. */
  drawKey(g: Graphics, key: number): void {
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, KEY_PX, KEY_PX);
    const ask = this.ask;
    if (!ask) {
      // Nobody waits: Kioskito, so that it is seen to be on.
      if (key === PAGE) drawKioskito(g, { x: 6, y: 6, w: KEY_PX - 12, h: KEY_PX - 12 }, 'smile', { glass: false });
      return;
    }
    if (key < COLS) {
      g.font = `${TEXT}px "${FONT_FAMILIES.mono}"`;
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      for (const c of this.pages[this.page]!) {
        if (c.key !== key || c.ch === ' ') continue;
        g.fillStyle = c.ch === '↵' ? COLORS.dim : COLORS.ink;
        g.fillText(c.ch, 1.5 + c.col * CELL, 13 + c.line * LINE);
      }
      return;
    }
    if (this.done) {
      const color = this.done === 'allow' ? COLORS.allow : this.done === 'deny' ? COLORS.deny : COLORS.dim;
      if (key === PAGE) this.label(g, this.done === 'allow' ? WORDS.allowed : this.done === 'deny' ? WORDS.denied : WORDS.late, color, false);
      return;
    }
    if (key === DENY) return this.label(g, WORDS.deny, COLORS.deny, false);
    if (key === ALLOW) {
      if (this.canAllow) return this.label(g, this.armedAt !== null ? WORDS.again : WORDS.allow, COLORS.allow, this.armedAt !== null);
      return this.label(g, ask.complete && this.pages.length <= MAX_PAGES ? WORDS.read : WORDS.terminal, COLORS.warn, false, true);
    }
    this.line(g, ask.project, 22, 14, COLORS.ink);
    this.line(g, ask.tool, 41, 13, COLORS.dim);
    if (this.pages.length > 1) this.line(g, `${this.page + 1}/${this.pages.length} ▶`, 66, 17, COLORS.warn);
    else if (this.asks.length > 1) this.line(g, `+${this.asks.length - 1}`, 66, 15, COLORS.dim);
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
