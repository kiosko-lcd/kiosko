/**
 * What a panel shows when Kiosko starts, before its pages: a short boot
 * animation (Kioskito, the mascot, walking in asleep and plugging the logo in;
 * the logo lights up, it wakes and waves; the logo's four tiles coming
 * together if its pictures can't be read), and on a first run a card saying
 * Kiosko is running and how to open the editor, Kioskito pointing at it,
 * until its setup is done or skipped (`offersSetup`).
 *
 * Part of core, not a plugin: it must work with no plugin installed. It is
 * painted by each screen's runner (on its own thread too) at the screen's
 * own fps, in the theme's colours and the panel's language, and it is cheap:
 * the animation is 3.8 s of pictures rendered beforehand (one sheet of 57
 * frames, assets/kioskito-boot.webp, read when a screen boots and let go
 * after), the card a single still frame (Kioskito from assets/kioskito-card.webp,
 * read for it and let go). scripts/mascot-boot-frames.mjs makes both from the
 * 3D model.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as kit from '@loksly/lcd-canvas-kit';
import { loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { localize, type Localized } from '@kiosko/sdk/i18n';
import type { Theme } from '@kiosko/sdk';
import type { Config } from './config/model.ts';
import { offersSetup } from './config/starter.ts';

/** How long the boot animation lasts: as long as Kioskito's pictures (frames / fps). */
export const BOOT_MS = 3800;
/** The moment of it shown alone, where a screen can't animate (e-paper): the logo lit, Kioskito waving. */
export const BOOT_STILL_MS = 3000;
/** The boot animation plays only this soon after Kiosko started (a screen added later, or moved to a thread, goes straight to its pages). */
export const BOOT_WINDOW_MS = 60_000;
/** On a first run, the card comes back this often… */
export const CARD_EVERY_MS = 10 * 60_000;
/** …for this long (the first time, right after the animation, a bit longer). */
export const CARD_MS = 15_000;
export const FIRST_CARD_MS = 30_000;
/** The boot animation's own pace; slower panels play fewer frames of it, never longer. */
export const BOOT_FPS = 15;

export type WelcomeKind = 'boot' | 'card';

/**
 * What the screen shows now instead of its pages, if anything. `booted`:
 * this screen already went through its start; `cardSlot`: the last
 * `CARD_EVERY_MS` slot the card was shown in.
 *
 * - The boot animation: once, at start, if `bootAnimation` isn't off; on a
 *   first run always (it is how the panel says hello).
 * - The card: on a first run, after the animation and then every
 *   `CARD_EVERY_MS`, until the setup is done or skipped.
 */
export function welcomeDue(cfg: Pick<Config, 'screens' | 'setup' | 'bootAnimation'>, s: { sinceStartMs: number; now: number; booted: boolean; cardSlot: number }): WelcomeKind | null {
  const pending = offersSetup(cfg);
  if (!s.booted) {
    if (s.sinceStartMs < BOOT_WINDOW_MS && (cfg.bootAnimation !== false || pending)) return 'boot';
    return pending ? 'card' : null;
  }
  if (!pending) return null;
  const slot = Math.floor(s.now / CARD_EVERY_MS);
  return slot !== s.cardSlot && s.now - slot * CARD_EVERY_MS < 60_000 ? 'card' : null;
}

const TEXTS = {
  running: { en: 'Kiosko is running', es: 'Kiosko está en marcha', de: 'Kiosko läuft', 'zh-Hant': 'Kiosko 已在執行', 'zh-Hans': 'Kiosko 已在运行' },
  open: { en: 'Open the editor to set up this panel:', es: 'Abre el editor para configurar este panel:', de: 'Öffne den Editor, um dieses Panel einzurichten:', 'zh-Hant': '開啟編輯器來設定這塊面板：', 'zh-Hans': '打开编辑器来设置这块副屏：' },
  or: { en: 'or go to', es: 'o entra en', de: 'oder öffne', 'zh-Hant': '或前往', 'zh-Hans': '或访问' },
  hint: { en: 'This card goes away once the setup is done.', es: 'Esta tarjeta se va cuando termines la configuración.', de: 'Diese Karte verschwindet, sobald die Einrichtung fertig ist.', 'zh-Hant': '完成設定後，這張卡片就會消失。', 'zh-Hans': '完成设置后，这张卡片就会消失。' },
} satisfies Record<string, Localized>;

/** The card's words in the panel's language. */
export function welcomeTexts(locale: string): Record<keyof typeof TEXTS, string> {
  return Object.fromEntries(Object.entries(TEXTS).map(([k, v]) => [k, localize(v, locale)])) as Record<keyof typeof TEXTS, string>;
}

/** The editor's address on this machine, as the config says it listens. */
export function editorUrl(cfg: Pick<Config, 'server'>): string {
  const host = !cfg.server.host || cfg.server.host === '0.0.0.0' || cfg.server.host === '::' ? '127.0.0.1' : cfg.server.host;
  return `http://${host.includes(':') ? `[${host}]` : host}:${cfg.server.port}`;
}

/** The address the card gives: where Kiosko really listens when the server says so (`--port`), else the config's. */
export function cardUrl(listening: string | undefined, cfg: Pick<Config, 'server'>): string {
  return listening ?? editorUrl(cfg);
}

export interface WelcomeLook {
  theme: Theme;
  locale: string;
  /** The editor's address (`editorUrl`). */
  url: string;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;
/** A small overshoot, settling: the tiles snap into place. */
const easeBack = (x: number) => {
  const t = clamp01(x) - 1;
  return 1 + 2.2 * t ** 3 + 1.2 * t ** 2;
};

/** Kioskito's orange: its shell, its plug, the spark. */
/** Kioskito's orange (packages/web/src/mascot/colors.ts: core can't import it). */
const ORANGE = '#FF7A1A';

/** The logo's four tiles, in its 64-unit box (the editor's and the site's mark). */
const TILES = [
  { x: 6, y: 6, w: 30, h: 22, grad: true, alpha: 1 },
  { x: 40, y: 6, w: 18, h: 22, grad: false, tone: 1, alpha: 0.55 },
  { x: 6, y: 32, w: 18, h: 26, grad: false, tone: 0, alpha: 0.55 },
  { x: 28, y: 32, w: 30, h: 26, grad: true, alpha: 0.85 },
] as const;

/** The two colours of the mark in a theme: its accent, and its informative colour. */
function brand(theme: Theme): [string, string] {
  return [theme.colors.accent, theme.colors.info];
}

/**
 * The mark at `x, y`, `size` px square. `t` (0..1) brings each tile in, one
 * after the other, from a little smaller and further out; `glint` (0..1)
 * runs a light across it; `warm` (0..1) turns its colours towards Kioskito's orange.
 */
function paintMark(g: SKRSContext2D, x: number, y: number, size: number, theme: Theme, t = 1, glint = -1, warm = 0): void {
  const k = size / 64;
  const [c1, c2] = brand(theme).map((c) => (warm > 0 ? kit.css(kit.mix(kit.hex(c), kit.hex(ORANGE), warm)) : c)) as [string, string];
  TILES.forEach((tile, i) => {
    const p = clamp01((t - i * 0.12) / 0.52);
    if (p <= 0) return;
    const s = 0.55 + 0.45 * easeBack(p);
    const cx = x + (tile.x + tile.w / 2) * k;
    const cy = y + (tile.y + tile.h / 2) * k;
    // Out from the centre of the mark, coming in.
    const dx = (tile.x + tile.w / 2 - 32) * k * 0.6 * (1 - easeOut(p));
    const dy = (tile.y + tile.h / 2 - 32) * k * 0.6 * (1 - easeOut(p));
    const w = tile.w * k * s;
    const h = tile.h * k * s;
    g.save();
    g.globalAlpha = tile.alpha * easeOut(p);
    if (tile.grad) {
      const gr = g.createLinearGradient(x, y, x + size, y + size);
      gr.addColorStop(0, c1);
      gr.addColorStop(1, c2);
      g.fillStyle = gr;
    } else g.fillStyle = 'tone' in tile && tile.tone ? c2 : c1;
    g.beginPath();
    g.roundRect(cx + dx - w / 2, cy + dy - h / 2, w, h, 5 * k * s);
    g.fill();
    g.restore();
  });
  if (glint >= 0 && glint <= 1) {
    // A diagonal band of light crossing the mark, clipped to its tiles.
    g.save();
    g.beginPath();
    for (const tile of TILES) g.roundRect(x + tile.x * k, y + tile.y * k, tile.w * k, tile.h * k, 5 * k);
    g.clip();
    const bx = x - size * 0.6 + glint * size * 2.2;
    const gr = g.createLinearGradient(bx, y, bx + size * 0.5, y + size);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(x, y, size, size);
    g.restore();
  }
}

/** The panel's background: the theme's, with a faint glow of the mark's colour behind `cx, cy`. */
function paintBackground(g: SKRSContext2D, w: number, h: number, theme: Theme, cx: number, cy: number, glow: number): void {
  g.fillStyle = theme.colors.bg;
  g.fillRect(0, 0, w, h);
  if (glow <= 0) return;
  const r = Math.max(w, h) * 0.55;
  const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  const [c1] = brand(theme);
  gr.addColorStop(0, kit.css(kit.hex(c1), 0.16 * glow));
  gr.addColorStop(1, kit.css(kit.hex(c1), 0));
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
}

/**
 * Kioskito's boot animation as pictures (scripts/mascot-boot-frames.mjs): one sheet
 * of square frames, `columns` a row, of it walking on the spot. Positions in a frame
 * are fractions of its square.
 */
export interface BootSprite {
  image: Image;
  cell: number;
  columns: number;
  frames: number;
  fps: number;
  /** The story's moments, in seconds: it stops walking, plugs in, wakes up. */
  arrive: number;
  plug: number;
  awake: number;
  /** Its soles' height; its widest, left and right, once it has turned to the camera. */
  feet: number;
  left: number;
  right: number;
  /** Per frame, [x, y]: its belly's port (where the cable starts) and its right hand (the plug's). */
  port: [number, number][];
  hand: [number, number][];
}

/** A file shipped next to the code: in the repo (`../assets`) or in the bundle (`assets/`, next to it). */
function shipped(name: string): string | null {
  for (const p of [join(import.meta.dirname, '../assets', name), join(import.meta.dirname, 'assets', name)]) if (existsSync(p)) return p;
  return null;
}

let sprite: { users: number; ready: Promise<BootSprite | null> } | null = null;

/**
 * Kioskito's pictures, for as long as a screen boots: read once for every screen
 * booting at the same time, and let go (its ~11 MB decoded) when the last of them
 * calls `release`. Null when they can't be read: the logo plays instead.
 */
export function acquireBootSprite(): { ready: Promise<BootSprite | null>; release: () => void } {
  if (!sprite) {
    const ready = (async (): Promise<BootSprite | null> => {
      try {
        const file = shipped('kioskito-boot.webp');
        const meta = shipped('kioskito-boot.json');
        if (!file || !meta) return null;
        const m = JSON.parse(readFileSync(meta, 'utf8')) as Omit<BootSprite, 'image'>;
        return { ...m, image: await loadImage(readFileSync(file)) };
      } catch {
        return null;
      }
    })();
    sprite = { users: 0, ready };
  }
  const held = sprite;
  held.users++;
  let done = false;
  return {
    ready: held.ready,
    release: () => {
      if (done) return;
      done = true;
      if (--held.users === 0 && sprite === held) sprite = null;
    },
  };
}

/** Kioskito still for the first-run card: pointing (beside the text) and waving (above it), in squares side by side. */
export interface CardSprite {
  image: Image;
  cell: number;
  poses: ('point' | 'wave')[];
  /** Per pose, where it is in its square, as fractions: [left, top, right, bottom]. */
  boxes: [number, number, number, number][];
}

/** The card's Kioskito, read each time the card is painted (rarely: it changes only with the theme, language or address). Null when it can't be read: the logo instead. */
export async function loadCardSprite(): Promise<CardSprite | null> {
  try {
    const file = shipped('kioskito-card.webp');
    const meta = shipped('kioskito-card.json');
    if (!file || !meta) return null;
    const m = JSON.parse(readFileSync(meta, 'utf8')) as Omit<CardSprite, 'image'>;
    return { ...m, image: await loadImage(readFileSync(file)) };
  } catch {
    return null;
  }
}

const CABLE = '#F4EFE6';

/** A point along the cable from `a` to `b`, sagging by `sag` (0..1 along it). */
function cableAt(a: [number, number], b: [number, number], sag: number, u: number): [number, number] {
  const c: [number, number] = [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) + sag];
  const v = 1 - u;
  return [v * v * a[0] + 2 * v * u * c[0] + u * u * b[0], v * v * a[1] + 2 * v * u * c[1] + u * u * b[1]];
}

/**
 * One frame of Kioskito switching Kiosko on, `ms` after it started, on the theme's
 * background. The logo waits, unlit. Kioskito walks in from the left, asleep, with
 * the plug of its cable in its hand, and plugs it into the logo's side. A spark goes
 * along the cable and the logo's tiles light up one after the other. Then it wakes
 * up, the name comes beside the logo, and it turns to the camera and waves. A strip
 * gets all of it. On a square or a screen standing up, where it has no room to walk,
 * it starts beside the logo and the name goes under them. The cable, the plug, the
 * spark and the logo are drawn here; Kioskito is its pictures, moved across.
 */
function paintKioskito(g: SKRSContext2D, w: number, h: number, ms: number, sp: BootSprite, look: WelcomeLook): void {
  const { theme } = look;
  const shape = shapeOf(w, h);
  const wide = shape === 'wide';
  const bold = theme.fonts.sansBold;
  const word = 'Kiosko';
  const t = ms / 1000;
  // The story's time: on a strip, the clock; elsewhere it starts as it arrives (no walk), and holds at the end.
  const last = (sp.frames - 1) / sp.fps;
  const story = Math.min(last, wide ? t : Math.max(sp.arrive + 0.15, t + sp.arrive - 0.45));
  const frame = Math.min(sp.frames - 1, Math.max(0, Math.round(story * sp.fps)));

  // Sizes: Kioskito's square (S), the logo (M), the name.
  const S = wide ? h * 0.88 : Math.min(w * 0.8, h * (shape === 'tall' ? 0.44 : 0.64));
  const M = Math.round(wide ? h * 0.5 : S * 0.42);
  let size = Math.round(M * (wide ? 0.62 : 0.55));
  size = kit.fitSize(g, word, wide ? w * 0.3 : w * 0.86, { size, family: bold }, 8);
  const wordW = kit.measureTracked(g, word, { size, family: bold });
  const gap = Math.round(M * 0.22);
  const L = S * 0.1; // the plug
  const PH = S * 0.05;
  const reach = S * 0.035 + L; // from the hand's centre to the plug's tip

  // Where it all goes: Kioskito where it plugs in, the logo with its socket at its hand.
  const plugFrame = Math.min(sp.frames - 1, Math.round(sp.plug * sp.fps));
  const hp = sp.hand[plugFrame]!;
  const toMark = hp[0] * S + reach - L * 0.25; // from Kioskito's square's left to the logo's
  const figure = (sp.feet - 0.06) * S; // from the top of its antenna to its soles
  const groupW = toMark + M + (wide ? gap + wordW : 0) - sp.left * S;
  const end = Math.round((w - groupW) / 2 - sp.left * S); // its square's left, from where it plugs in
  const ground = Math.round(wide ? (h + figure) / 2 : (h - figure - gap - size) / 2 + figure);
  const top = ground - sp.feet * S;
  const mx = Math.round(end + toMark);
  const my = ground - M;
  const socket: [number, number] = [mx + L * 0.25, top + hp[1] * S];
  // Walking in from off the screen (a strip): steady, stopping where it plugs in.
  const start = -sp.right * S;
  const x = wide && story < sp.arrive ? start + (end - start) * (story / sp.arrive) : end;

  const lit = sp.plug + 0.42; // the spark reaches the logo
  const fade = 1 - clamp01((ms - (BOOT_MS - 380)) / 380);
  paintBackground(g, w, h, theme, mx + M / 2, my + M / 2, easeOut((story - lit) / 0.8) * fade);
  g.save();
  g.globalAlpha = fade;

  // The logo: unlit, its tiles' outlines waiting; then they light up.
  const k = M / 64;
  g.save();
  for (const tile of TILES) {
    g.beginPath();
    g.roundRect(mx + tile.x * k, my + tile.y * k, tile.w * k, tile.h * k, 5 * k);
    g.fillStyle = kit.css(kit.hex(theme.colors.ink), 0.05);
    g.fill();
    g.lineWidth = Math.max(1, M * 0.012);
    g.strokeStyle = kit.css(kit.hex(theme.colors.ink), 0.16);
    g.stroke();
  }
  g.restore();
  // They light up in the spark's orange; the glint, crossing them, leaves the theme's colours behind it.
  if (story > lit) {
    const tiles = (story - lit) * 1.6;
    const glint = (story - lit - 0.55) / 0.6;
    paintMark(g, mx, my, M, theme, tiles, glint);
    if (glint < 1) {
      // Still orange ahead of a line that sweeps across the logo with the glint, down and to the right.
      const n = [0.5, 1];
      const d = n[0]! * mx + n[1]! * my + clamp01(glint) * (n[0]! + n[1]!) * M;
      g.save();
      g.beginPath();
      const far = M * 4;
      // A big quad on the far side of the line n·p = d.
      const along = [1, -0.5];
      const p0 = [(n[0]! * d) / 1.25, (n[1]! * d) / 1.25];
      g.moveTo(p0[0]! - along[0]! * far, p0[1]! - along[1]! * far);
      g.lineTo(p0[0]! + along[0]! * far, p0[1]! + along[1]! * far);
      g.lineTo(p0[0]! + along[0]! * far + n[0]! * far, p0[1]! + along[1]! * far + n[1]! * far);
      g.lineTo(p0[0]! - along[0]! * far + n[0]! * far, p0[1]! - along[1]! * far + n[1]! * far);
      g.closePath();
      g.clip();
      paintMark(g, mx, my, M, theme, tiles, -1, 1);
      g.restore();
    }
  }
  // Its socket, on its side where the hand comes.
  g.fillStyle = '#1a1d24';
  g.beginPath();
  g.roundRect(socket[0] - L * 0.12, socket[1] - PH * 0.75, L * 0.32, PH * 1.5, PH * 0.3);
  g.fill();

  // The name: wiped in beside the logo (a strip) or under it, and its underline.
  const n = easeOut((story - lit - 0.45) / 0.6);
  if (n > 0) {
    const wx = wide ? mx + M + gap : Math.round((w - wordW) / 2);
    const base = wide ? my + M / 2 + size * 0.36 : ground + gap + size * 0.82;
    g.save();
    g.beginPath();
    if (wide) g.rect(wx - 2, 0, (wordW + 4) * n, h);
    else g.rect(0, 0, w, h);
    g.clip();
    g.globalAlpha = fade * (wide ? 1 : n);
    kit.drawTracked(g, word, wx, base + (1 - n) * size * 0.25, { size, family: bold, color: theme.colors.ink });
    g.restore();
    const u = easeOut((story - lit - 0.85) / 0.6);
    if (u > 0) {
      const [c1, c2] = brand(theme);
      const gr = g.createLinearGradient(wx, 0, wx + wordW, 0);
      gr.addColorStop(0, c1);
      gr.addColorStop(1, c2);
      g.fillStyle = gr;
      const uh = Math.max(2, Math.round(size * 0.07));
      g.beginPath();
      g.roundRect(wx, base + size * 0.16, wordW * u, uh, uh / 2);
      g.fill();
    }
  }

  // Kioskito.
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(sp.image, (frame % sp.columns) * sp.cell, Math.floor(frame / sp.columns) * sp.cell, sp.cell, sp.cell, x, top, S, S);

  // Its cable, from its belly to the plug: in its hand, then in the socket.
  const at = (p: [number, number]): [number, number] => [x + p[0] * S, top + p[1] * S];
  const port = at(sp.port[frame]!);
  const plugged = story >= sp.plug;
  const tip: [number, number] = plugged ? socket : (([hx, hy]) => [hx + reach, hy] as [number, number])(at(sp.hand[frame]!));
  const back: [number, number] = [tip[0] - L, tip[1]];
  const sag = S * (plugged ? 0.16 : 0.07);
  const cw = Math.max(2, S * 0.026);
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(port[0], port[1]);
  g.quadraticCurveTo((port[0] + back[0]) / 2, Math.max(port[1], back[1]) + sag, back[0], back[1]);
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = cw + 2;
  g.stroke();
  g.strokeStyle = CABLE;
  g.lineWidth = cw;
  g.stroke();
  // The plug: in Kioskito's orange (bigger than the figure's, to be seen from across a room), its metal tip.
  g.fillStyle = ORANGE;
  g.beginPath();
  g.roundRect(back[0], tip[1] - PH / 2, L * 0.78, PH, PH * 0.35);
  g.fill();
  g.fillStyle = '#C9CED6';
  g.beginPath();
  g.roundRect(back[0] + L * 0.74, tip[1] - PH * 0.3, L * 0.26, PH * 0.6, PH * 0.15);
  g.fill();

  // The spark: a flash as it goes in, then a light running along the cable to the logo.
  const flash = 1 - clamp01((story - sp.plug) / 0.16);
  const run = (story - sp.plug - 0.06) / 0.34;
  const glow = (cx: number, cy: number, r: number, a: number) => {
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, `rgba(255,255,255,${a})`);
    gr.addColorStop(0.3, kit.css(kit.hex(ORANGE), a * 0.9));
    gr.addColorStop(1, kit.css(kit.hex(ORANGE), 0));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
  };
  if (plugged && flash > 0) glow(socket[0], socket[1], S * 0.12, flash);
  if (run > 0 && run < 1.15) {
    for (let i = 0; i < 5; i++) {
      const u = run - i * 0.06;
      if (u < 0 || u > 1) continue;
      const [sx, sy] = cableAt(port, back, sag, u);
      glow(sx, sy, S * (0.075 - i * 0.01), 1 - i * 0.18);
    }
    if (run >= 1) glow(socket[0], socket[1], S * 0.14, 1 - (run - 1) / 0.15);
  }
  g.restore();
}

/** The shape a layout is made for: a strip (or wide panel), something squarish, or one standing up. */
export function shapeOf(w: number, h: number): 'wide' | 'square' | 'tall' {
  const r = w / h;
  return r >= 1.6 ? 'wide' : r <= 0.7 ? 'tall' : 'square';
}

/**
 * One frame of the boot animation, `ms` after it started (0..BOOT_MS), on a
 * `w×h` picture: Kioskito switching it on when its pictures are given (`kioskito`);
 * otherwise the logo: the tiles come together, the name appears beside them (a
 * strip) or under them (square, standing), a glint crosses the mark, and
 * all of it fades into the pages.
 */
export function paintBoot(g: SKRSContext2D, w: number, h: number, ms: number, look: WelcomeLook, kioskito?: BootSprite | null): void {
  if (kioskito) return paintKioskito(g, w, h, ms, kioskito, look);
  const { theme } = look;
  const shape = shapeOf(w, h);
  const bold = theme.fonts.sansBold;
  const word = 'Kiosko';
  // The mark and the name as a group, centred.
  const mark = shape === 'wide' ? Math.round(h * 0.5) : Math.round(Math.min(w * (shape === 'tall' ? 0.62 : 0.42), h * 0.42));
  let size = Math.round(mark * (shape === 'wide' ? 0.62 : 0.4));
  size = kit.fitSize(g, word, shape === 'wide' ? w * 0.5 : w * 0.86, { size, family: bold }, 10);
  const wordW = kit.measureTracked(g, word, { size, family: bold });
  const gap = Math.round(mark * 0.22);
  const groupW = shape === 'wide' ? mark + gap + wordW : Math.max(mark, wordW);
  const groupH = shape === 'wide' ? mark : mark + gap + size;
  const gx = Math.round((w - groupW) / 2);
  const gy = Math.round((h - groupH) / 2);
  const mx = shape === 'wide' ? gx : Math.round((w - mark) / 2);
  const fade = 1 - clamp01((ms - (BOOT_MS - 380)) / 380);
  paintBackground(g, w, h, theme, mx + mark / 2, gy + mark / 2, easeOut(ms / 900) * fade);
  g.save();
  g.globalAlpha = fade;
  paintMark(g, mx, gy, mark, theme, ms / 1000, (ms - 1350) / 650);
  // The name: wiped in from the mark's side, rising a little.
  const p = easeOut((ms - 650) / 700);
  if (p > 0) {
    const wx = shape === 'wide' ? gx + mark + gap : Math.round((w - wordW) / 2);
    const base = shape === 'wide' ? gy + mark / 2 + size * 0.36 : gy + mark + gap + size * 0.82;
    g.save();
    g.beginPath();
    if (shape === 'wide') g.rect(wx - 2, 0, (wordW + 4) * p, h);
    else g.rect(0, 0, w, h);
    g.clip();
    g.globalAlpha = fade * (shape === 'wide' ? 1 : p);
    kit.drawTracked(g, word, wx, base + (1 - p) * size * 0.25, { size, family: bold, color: theme.colors.ink });
    g.restore();
    // An underline in the mark's colours, growing after the name.
    const u = easeOut((ms - 1150) / 600);
    if (u > 0) {
      const [c1, c2] = brand(theme);
      const gr = g.createLinearGradient(wx, 0, wx + wordW, 0);
      gr.addColorStop(0, c1);
      gr.addColorStop(1, c2);
      g.fillStyle = gr;
      const uh = Math.max(2, Math.round(size * 0.07));
      g.beginPath();
      g.roundRect(wx, base + size * 0.16, wordW * u, uh, uh / 2);
      g.fill();
    }
  }
  g.restore();
}

/**
 * The first run's card: the mark, "Kiosko is running", and how to open the
 * editor (`kiosko editor`, or its address), in the panel's language, laid out
 * for the panel's shape. Still: one frame.
 */
export function paintCard(g: SKRSContext2D, w: number, h: number, look: WelcomeLook, kioskito?: CardSprite | null): void {
  const { theme } = look;
  const tx = welcomeTexts(look.locale);
  const shape = shapeOf(w, h);
  const pad = Math.round(Math.min(w, h) * 0.08);
  const mark = shape === 'wide' ? Math.round(h * 0.42) : shape === 'tall' ? Math.round(w * 0.5) : Math.round(Math.min(w * 0.3, h * 0.28));
  const gap = Math.round(pad * 0.8);
  // What goes beside the text (on a strip) or above it: Kioskito, pointing at it or
  // waving, a little taller than the logo would be; the logo when it can't be read.
  const pose = kioskito ? kioskito.poses.indexOf(shape === 'wide' ? 'point' : 'wave') : -1;
  const box = pose >= 0 ? kioskito!.boxes[pose]! : null;
  const artH = box ? Math.round(shape === 'wide' ? h * 0.74 : mark * 1.3) : mark;
  const cellPx = box ? artH / (box[3] - box[1]) : 0;
  const artW = box ? Math.round((box[2] - box[0]) * cellPx) : mark;
  const mx = shape === 'wide' ? pad + Math.round(mark * 0.1) : Math.round((w - artW) / 2);
  // The text block: beside the art on a strip, under it otherwise (the two centred together).
  const bx = shape === 'wide' ? mx + artW + Math.round(mark * 0.35) : pad;
  const bw = w - bx - pad;
  const bh = shape === 'wide' ? h - 2 * pad : h - 2 * pad - artH - gap;
  const bold = theme.fonts.sansBold;
  const sans = theme.fonts.sans;
  const mono = theme.fonts.monoBold;
  const center = shape !== 'wide';
  /** The block at a title size of `k`: its lines and height. */
  const layout = (k: number) => {
    const body = Math.max(9, Math.round(k * 0.5));
    const chip = Math.max(9, Math.round(k * 0.5));
    const hint = Math.max(8, Math.round(k * 0.34));
    const title = kit.wrapLines(g, tx.running, bw, 2, { size: k, family: bold });
    const open = kit.wrapLines(g, tx.open, bw, 3, { size: body, family: sans });
    const cmd = 'kiosko editor';
    const cmdW = kit.measureTracked(g, cmd, { size: chip, family: mono }) + chip * 1.1;
    const orW = kit.measureTracked(g, tx.or, { size: body, family: sans });
    const urlW = kit.measureTracked(g, look.url, { size: chip, family: mono });
    // The command, "or go to" and the address on one line when they fit, else one under another.
    const oneLine = cmdW + body * 0.6 + orW + body * 0.6 + urlW <= bw;
    // Too small to be read from where a panel is looked at: left out.
    const hints = hint >= 10 ? kit.wrapLines(g, tx.hint, bw, 2, { size: hint, family: sans }) : [];
    const lineH = (s: number) => Math.round(s * 1.3);
    const height = title.length * lineH(k) + k * 0.25 + open.length * lineH(body) + body * 0.35 + (oneLine ? chip * 1.9 : chip * 1.9 * 2 + lineH(body)) + hint * 0.6 + hints.length * lineH(hint);
    const fits = urlW <= bw && cmdW <= bw && title.length === 1;
    return { k, body, chip, hint, title, open, cmd, cmdW, orW, urlW, oneLine, hints, height, fits, lineH };
  };
  let k = Math.round(shape === 'wide' ? h * 0.17 : shape === 'tall' ? w * 0.12 : Math.min(w * 0.085, h * 0.11));
  let L = layout(k);
  while (k > 12 && (L.height > bh || !L.fits)) L = layout(--k);
  // At the smallest size the title may take two lines.
  const my = shape === 'wide' ? Math.round((h - artH) / 2) : Math.max(pad, Math.round((h - artH - gap - L.height) / 2));
  paintBackground(g, w, h, theme, mx + artW / 2, my + artH / 2, 1);
  if (box) {
    const c = kioskito!.cell;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(kioskito!.image, pose * c, 0, c, c, mx - box[0] * cellPx, my - box[1] * cellPx, cellPx, cellPx);
  } else {
    paintMark(g, mx, my, mark, theme);
  }
  let y = shape === 'wide' ? pad + Math.max(0, Math.round((bh - L.height) / 2)) : my + artH + gap;
  const ax = center ? w / 2 : bx;
  const align = center ? 'center' : 'left';
  for (const line of L.title) {
    kit.drawTracked(g, line, ax, y + L.k * 0.95, { size: L.k, family: bold, color: theme.colors.ink, align });
    y += L.lineH(L.k);
  }
  y += L.k * 0.25;
  for (const line of L.open) {
    kit.drawTracked(g, line, ax, y + L.body * 0.95, { size: L.body, family: sans, color: theme.colors.inkDim, align });
    y += L.lineH(L.body);
  }
  y += L.body * 0.35;
  const chipH = Math.round(L.chip * 1.6);
  const drawChip = (x: number, text: string, cw: number) => {
    g.fillStyle = theme.colors.surface;
    g.strokeStyle = theme.colors.surfaceEdge;
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(x, y, cw, chipH, chipH / 3);
    g.fill();
    g.stroke();
    kit.drawTracked(g, text, x + cw / 2, y + chipH / 2 + L.chip * 0.36, { size: L.chip, family: mono, color: theme.colors.ink, align: 'center' });
  };
  const drawUrl = (x: number) => kit.drawTracked(g, look.url, x, y + chipH / 2 + L.chip * 0.36, { size: L.chip, family: mono, color: theme.colors.accent });
  if (L.oneLine) {
    const total = L.cmdW + L.body * 0.6 + L.orW + L.body * 0.6 + L.urlW;
    let x = center ? Math.round((w - total) / 2) : bx;
    drawChip(x, L.cmd, L.cmdW);
    x += L.cmdW + L.body * 0.6;
    kit.drawTracked(g, tx.or, x, y + chipH / 2 + L.body * 0.36, { size: L.body, family: sans, color: theme.colors.inkDim });
    x += L.orW + L.body * 0.6;
    drawUrl(x);
    y += L.chip * 1.9;
  } else {
    drawChip(center ? Math.round((w - L.cmdW) / 2) : bx, L.cmd, L.cmdW);
    y += L.chip * 1.9;
    kit.drawTracked(g, tx.or, ax, y + L.body * 0.95, { size: L.body, family: sans, color: theme.colors.inkDim, align });
    y += L.lineH(L.body);
    drawUrl(center ? Math.round((w - L.urlW) / 2) : bx);
    y += L.chip * 1.9;
  }
  y += L.hint * 0.6;
  for (const line of L.hints) {
    kit.drawTracked(g, line, ax, y + L.hint * 0.95, { size: L.hint, family: sans, color: theme.colors.inkFaint, align });
    y += L.lineH(L.hint);
  }
}
