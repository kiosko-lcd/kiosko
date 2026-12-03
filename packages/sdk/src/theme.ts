/**
 * Themes are design tokens, not CSS: every widget paints with `ctx.theme`, so
 * switching the theme restyles the whole panel without touching a plugin.
 *
 * The default (`midnight`) is the art direction of the original aimonitor:
 * the normal state is darkness, and colour is spent only on what claims you.
 *
 * `ink` is for screens of few colours (e-ink, reflective LCDs): black on
 * white paper, nothing in between that would have to be dithered. A screen
 * whose device shows only grays, black and white or a palette gets it by
 * itself (`inkTheme`), with its grays and colours snapped to the device's.
 */
import type { ColorMode } from './color-mode.ts';

export interface ThemeColors {
  /** Panel background. Kept near black: it's the backlight that wears out. */
  bg: string;
  /** Card background and its 1 px edge. */
  surface: string;
  surfaceEdge: string;
  /** Text: primary, secondary and hints. */
  ink: string;
  inkDim: string;
  inkFaint: string;
  /** Brand/selection colour. */
  accent: string;
  /** Semaphore shared by every widget: needs you now / soon / informative / fine. */
  alert: string;
  warn: string;
  info: string;
  ok: string;
  /**
   * A variation, not a state: what went up and what went down (a price, a
   * score, a count against yesterday). Green and red in the West; red and
   * green where rises are red (China, Taiwan, Japan, Korea: Settings → Rises
   * in), already swapped by Kiosko, so a widget just paints `up` or `down`.
   * Never for good or bad (that is `ok`/`alert`), and never alone: an arrow
   * or a sign next to the number carries it too (e-ink, colour blindness).
   */
  up: string;
  down: string;
}

export interface ThemeFonts {
  /** Condensed sans: titles, numbers. */
  sans: string;
  sansBold: string;
  mono: string;
  monoBold: string;
}

export interface Theme {
  id: string;
  name: string;
  colors: ThemeColors;
  fonts: ThemeFonts;
  /** Card corner radius in px. */
  radius: number;
  /** Card title size in px (scaled for small panels by the compositor). */
  titleSize: number;
}

/** Font families registered by the runtime (see core/fonts.ts). */
export const FONT_FAMILIES: ThemeFonts = {
  sans: 'KioskoSans',
  sansBold: 'KioskoSansBold',
  mono: 'KioskoMono',
  monoBold: 'KioskoMonoBold',
};

const base = { fonts: FONT_FAMILIES, radius: 12, titleSize: 30 };

export const THEMES: Theme[] = [
  {
    id: 'midnight',
    name: 'Midnight',
    ...base,
    colors: { bg: '#05080D', surface: '#0D131A', surfaceEdge: '#1C2631', ink: '#D3DFEA', inkDim: '#627180', inkFaint: '#384450', accent: '#4DA3FF', alert: '#F5453D', warn: '#FFB020', info: '#4DA3FF', ok: '#3FCB7E', up: '#3FCB7E', down: '#F5453D' },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    ...base,
    radius: 6,
    colors: { bg: '#111214', surface: '#1A1C1F', surfaceEdge: '#2A2D31', ink: '#ECEDEE', inkDim: '#8B9096', inkFaint: '#4A4F55', accent: '#E8E8E8', alert: '#FF5F57', warn: '#FEBC2E', info: '#64B5F6', ok: '#28C840', up: '#28C840', down: '#FF5F57' },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    ...base,
    radius: 16,
    colors: { bg: '#0B0A1A', surface: '#15132B', surfaceEdge: '#2A2550', ink: '#EDE9FF', inkDim: '#8D86B8', inkFaint: '#4A4475', accent: '#9F7AEA', alert: '#FF4D8D', warn: '#FFC857', info: '#4CC9F0', ok: '#43E5A0', up: '#43E5A0', down: '#FF4D8D' },
  },
  {
    id: 'phosphor',
    name: 'Phosphor',
    ...base,
    radius: 2,
    fonts: { ...FONT_FAMILIES, sans: FONT_FAMILIES.mono, sansBold: FONT_FAMILIES.monoBold },
    colors: { bg: '#020602', surface: '#061006', surfaceEdge: '#0F2A0F', ink: '#7CFF7C', inkDim: '#2F9E3A', inkFaint: '#165C1E', accent: '#7CFF7C', alert: '#FF5A3C', warn: '#FFD23C', info: '#5CE1E6', ok: '#7CFF7C', up: '#7CFF7C', down: '#FF5A3C' },
  },
  {
    id: 'paper',
    name: 'Paper',
    ...base,
    radius: 10,
    colors: { bg: '#F2EFE8', surface: '#FFFFFF', surfaceEdge: '#DDD8CC', ink: '#1F2328', inkDim: '#6B6F76', inkFaint: '#B4B0A6', accent: '#2F6FEB', alert: '#D92D20', warn: '#C27803', info: '#2F6FEB', ok: '#1E8E3E', up: '#1E8E3E', down: '#D92D20' },
  },
  {
    id: 'ink',
    name: 'Ink',
    ...base,
    radius: 6,
    // Black on white and nothing else: a gray would be dithered into dots, and small text in dots can't be read.
    colors: { bg: '#FFFFFF', surface: '#FFFFFF', surfaceEdge: '#000000', ink: '#000000', inkDim: '#000000', inkFaint: '#000000', accent: '#000000', alert: '#000000', warn: '#000000', info: '#000000', ok: '#000000', up: '#000000', down: '#000000' },
  },
];

export const DEFAULT_THEME = THEMES[0]!;

export function themeById(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? DEFAULT_THEME;
}

const hex = (c: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const n = m ? parseInt(m[1]!, 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const luma = ([r, g, b]: [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Whether a theme is dark: its background is (light text on it). For pictures made elsewhere, like a Grafana panel, to match. */
export function isDarkTheme(theme: Pick<Theme, 'colors'>): boolean {
  return luma(hex(theme.colors.bg)) < 128;
}
/** "Redmean" distance: close to how far apart two colours look, cheaply. */
const dist = (a: [number, number, number], b: [number, number, number]) => {
  const rm = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
};

/**
 * The theme for a screen of few colours: `ink`, with its gray on one of the
 * device's own levels (4 grays: 85 exactly, so text and lines are never
 * dithered) and, on a palette, the semaphore colours taken from the palette
 * (red for alerts on a Spectra 6). `rgb`: `ink` as it is.
 */
export function inkTheme(color: ColorMode): Theme {
  const ink = THEMES.find((t) => t.id === 'ink')!;
  if (color.kind === 'rgb' || color.kind === 'mono' || (color.kind === 'gray' && color.levels <= 2)) return ink;
  if (color.kind === 'gray') {
    const n = Math.max(2, Math.min(256, Math.round(color.levels)));
    const level = (v: number) => {
      const k = Math.round((v / 255) * (n - 1));
      const g = Math.round((k * 255) / (n - 1));
      return toHex(g, g, g);
    };
    // One dark gray for what is secondary (text included: a light gray is too faint on paper), black for the rest.
    return { ...ink, id: `ink-gray${n}`, name: `Ink (${n} grays)`, colors: { ...ink.colors, inkDim: level(85), inkFaint: level(85), surfaceEdge: level(85), warn: level(85), info: level(85) } };
  }
  const pal = color.colors.map(hex);
  if (!pal.length) return ink;
  const byLuma = [...pal].sort((a, b) => luma(a) - luma(b));
  const dark = byLuma[0]!, light = byLuma[byLuma.length - 1]!;
  const others = pal.filter((c) => c !== dark && c !== light);
  const nearest = (want: string, fallback: [number, number, number]) => {
    const w = hex(want);
    // Only a colour that reads on the paper (not a pale yellow for text): at least a third darker than it.
    const usable = others.filter((c) => luma(c) < luma(light) * 0.67);
    return usable.length ? usable.reduce((best, c) => (dist(c, w) < dist(best, w) ? c : best)) : fallback;
  };
  const c = (x: [number, number, number]) => toHex(...x);
  return {
    ...ink,
    id: 'ink-palette',
    name: 'Ink (palette)',
    colors: { ...ink.colors, bg: c(light), surface: c(light), ink: c(dark), inkDim: c(dark), inkFaint: c(dark), surfaceEdge: c(dark), accent: c(nearest('#2F6FEB', dark)), alert: c(nearest('#D92D20', dark)), warn: c(nearest('#C27803', dark)), info: c(nearest('#2F6FEB', dark)), ok: c(nearest('#1E8E3E', dark)), up: c(nearest('#1E8E3E', dark)), down: c(nearest('#D92D20', dark)) },
  };
}

/** Where a rise is painted: `auto` follows the language (red in Chinese, Japanese and Korean), or always green, or always red. */
export const RISES_IN = ['auto', 'green', 'red'] as const;
export type RisesIn = (typeof RISES_IN)[number];

/** Languages whose readers see red as a rise (prices, scores, any variation), by their primary subtag. */
const RED_RISES = new Set(['zh', 'ja', 'ko']);

/** Whether rises are red for `risesIn` (missing or unknown: `auto`) in `locale` (a resolved tag: `zh-Hant`, `ja-JP`, `es`). */
export function risesRed(risesIn: string | undefined, locale: string): boolean {
  if (risesIn === 'red') return true;
  if (risesIn === 'green') return false;
  return RED_RISES.has(locale.trim().toLowerCase().split(/[-_]/)[0] ?? '');
}

const SWAPPED = new WeakMap<Theme, Theme>();
/**
 * `theme` as a widget gets it where rises are red: `up` and `down` swapped,
 * the rest as it is (the same id: it is the same theme). The same object for
 * the same theme, so caches keyed by it keep working; `theme` itself when
 * rises are green.
 */
export function withTrend(theme: Theme, red: boolean): Theme {
  if (!red) return theme;
  let t = SWAPPED.get(theme);
  if (!t) SWAPPED.set(theme, (t = { ...theme, colors: { ...theme.colors, up: theme.colors.down, down: theme.colors.up } }));
  return t;
}
