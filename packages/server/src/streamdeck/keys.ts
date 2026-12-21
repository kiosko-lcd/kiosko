/** What the keys of a Stream Deck Mini are painted with, whoever has them. */
import { FONT_FAMILIES, localize, type Graphics, type Localized } from '@kiosko/sdk';
import { COLS, KEY_PX } from './mini.ts';

/** A press this soon after what the keys say changed was meant for what they said before. */
export const SETTLE_MS = 500;
/** More pages than this is not something to read on six keys: the terminal. */
export const MAX_PAGES = 8;

const TEXT = 14;
const CELL = 8.6;
const LINE = 15.5;
/** Characters of a key, and lines. */
export const KEY_CELLS = 9;
export const KEY_LINES = 5;
const ROW = KEY_CELLS * COLS;

export const COLORS = { bg: '#000000', ink: '#E6EDF3', dim: '#8B98A5', deny: '#FF453A', allow: '#3DCC7E', warn: '#FFB020', said: '#7CC7FF' };
export const L = (en: string, es: string, de: string, hant: string, hans: string): Localized => ({ en, es, de, 'zh-Hant': hant, 'zh-Hans': hans });
export const KEY_WORDS = {
  read: L('Read on', 'Sigue leyendo', 'Weiterlesen', '繼續閱讀', '继续阅读'),
  cancel: L('Cancel', 'Cancelar', 'Abbruch', '取消', '取消'),
  send: L('Send', 'Enviar', 'Senden', '傳送', '发送'),
  hold: L('Hold to talk', 'Mantén y habla', 'Halten und sprechen', '按住 說話', '按住 说话'),
  silence: L('Heard nothing', 'No te oigo', 'Nichts gehört', '沒有 聲音', '没有 声音'),
  failed: L('Voice failed', 'Falló la voz', 'Sprache fehlgeschlagen', '語音 失敗', '语音 失败'),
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
export class Reader {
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

  /** The next page; true when that was the last one to be read. */
  turn(): boolean {
    const was = this.read;
    this.page = (this.page + 1) % this.pages.length;
    this.seen.add(this.page);
    return this.read !== was;
  }
}

/** One of the three keys of a text. */
export function textKey(g: Graphics, key: number, page: readonly Glyph[], ink: string): void {
  g.font = `${TEXT}px "${FONT_FAMILIES.mono}"`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  for (const c of page) {
    if (c.key !== key || c.ch === ' ') continue;
    g.fillStyle = c.ch === '↵' ? COLORS.dim : ink;
    g.fillText(c.ch, 1.5 + c.col * CELL, 13 + c.line * LINE);
  }
}

/** A microphone in the middle of the key, 30 × `scale` high. */
export function mic(g: Graphics, top: number, scale: number, color: string): void {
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
export function line(g: Graphics, text: string, y: number, size: number, color: string, bold = false, room = KEY_PX - 6): void {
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

export function label(g: Graphics, text: Localized, color: string, locale: string, solid = false, words = false): void {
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
  const s = localize(text, locale);
  const parts = words && s.includes(' ') ? [s.slice(0, s.lastIndexOf(' ')), s.slice(s.lastIndexOf(' ') + 1)] : [s];
  parts.forEach((p, i) => line(g, p, 46 + (i - (parts.length - 1) / 2) * 18, words ? 14 : 18, solid ? COLORS.bg : color, true, words ? KEY_PX - 6 : KEY_PX - 18));
}
