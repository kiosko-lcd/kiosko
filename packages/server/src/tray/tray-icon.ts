/**
 * Kioskito's head for the tray: the panel with its face, and nothing else,
 * since below 24 px the whole figure is a smudge (brand/mascot/README.md).
 * Three faces: a smile while Kiosko runs, surprise with a dot of the alert's
 * colour while one is on, and asleep in grey while no Kiosko answers.
 *
 * Drawn from the brand's flat drawing (kioskito-stand-smile.svg) in its own
 * coordinates, with thicker lines so they survive 16 px.
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { AlertLevel } from '@kiosko/sdk';

export type TrayFace = { kind: 'ok' } | { kind: 'alert'; level: AlertLevel } | { kind: 'off' };

const INK = '#2B2F38';
const ORANGE = '#FF7A1A';
const ASLEEP = '#8A8F99';
const GLASS = '#0B1020';
const EYES = '#A5F3FC';
// alert-paint.ts LEVEL_COLORS: the same colours the panels frame an alert with.
const LEVEL: Record<AlertLevel, string> = { info: '#38bdf8', warn: '#f59e0b', critical: '#ef4444' };

/** The face as SVG text (a square: 268 units around the head and its antenna). */
export function trayFaceSvg(face: TrayFace): string {
  const head = face.kind === 'off' ? ASLEEP : ORANGE;
  const eye = (cx: number) =>
    face.kind === 'off'
      ? `<path d="M${cx - 20} 176 Q${cx} 194 ${cx + 20} 176" fill="none" stroke="${EYES}" stroke-width="13" stroke-linecap="round" opacity=".7"/>`
      : `<ellipse cx="${cx}" cy="176" rx="21" ry="29" fill="${EYES}"/>`;
  const mouth =
    face.kind === 'ok'
      ? `<path d="M170 212 A30 30 0 0 0 230 212" fill="none" stroke="${EYES}" stroke-width="15" stroke-linecap="round"/>`
      : face.kind === 'alert'
        ? `<circle cx="200" cy="224" r="15" fill="none" stroke="${EYES}" stroke-width="13"/>`
        : `<path d="M186 226 L214 226" stroke="${EYES}" stroke-width="12" stroke-linecap="round" opacity=".7"/>`;
  const dot = face.kind === 'alert' ? `<circle cx="296" cy="104" r="38" fill="${LEVEL[face.level]}" stroke="${INK}" stroke-width="10"/>` : '';
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="66 40 268 268">',
    `<path d="M257.6 106 L266.6 75.4" stroke="${INK}" stroke-width="28" stroke-linecap="round"/>`,
    `<path d="M257.6 106 L266.6 75.4" stroke="${head}" stroke-width="15" stroke-linecap="round"/>`,
    `<circle cx="266.6" cy="70" r="18" fill="${INK}"/>`,
    `<rect x="81.2" y="102.4" width="237.6" height="180" rx="40" fill="${head}" stroke="${INK}" stroke-width="10"/>`,
    `<rect x="102.8" y="124" width="194.4" height="136.8" rx="22" fill="${GLASS}"/>`,
    eye(156.8),
    eye(243.2),
    mouth,
    dot,
    '</svg>',
  ].join('');
}

export interface Pixmap {
  width: number;
  height: number;
  /** ARGB32 in network byte order (A, R, G, B per pixel), as StatusNotifierItem's IconPixmap wants it. */
  argb: Buffer;
}

async function draw(face: TrayFace, size: number) {
  const img = await loadImage(Buffer.from(trayFaceSvg(face)));
  const c = createCanvas(size, size);
  c.getContext('2d').drawImage(img, 0, 0, size, size);
  return c;
}

/** The face at each size, for a tray to pick from. */
export async function trayPixmaps(face: TrayFace, sizes: readonly number[] = [16, 22, 24, 32, 48, 64]): Promise<Pixmap[]> {
  const out: Pixmap[] = [];
  for (const size of sizes) {
    const rgba = (await draw(face, size)).getContext('2d').getImageData(0, 0, size, size).data;
    const argb = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      argb[i * 4] = rgba[i * 4 + 3]!;
      argb[i * 4 + 1] = rgba[i * 4]!;
      argb[i * 4 + 2] = rgba[i * 4 + 1]!;
      argb[i * 4 + 3] = rgba[i * 4 + 2]!;
    }
    out.push({ width: size, height: size, argb });
  }
  return out;
}

/** The face as a PNG, for a notification's icon. */
export async function trayPng(face: TrayFace, size = 128): Promise<Buffer> {
  return (await draw(face, size)).encode('png');
}
