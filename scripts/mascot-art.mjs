#!/usr/bin/env node
// Draws Kioskito, Kiosko's mascot, flat, as SVG: for stickers, posters, slides and the
// web. Same proportions and colours as the 3D model (packages/web/src/mascot/model.ts),
// seen from the front, so the sticker and the figure are the same character.
//
//   node scripts/mascot-art.mjs [--out brand/mascot] [--colorway tangerine|cloud|violet]
//
// Writes into <out>:
//   kioskito-<pose>-<face>.svg        the character alone, transparent, for any background
//   kioskito-lockup.svg               Kioskito next to the word Kiosko (posters, slides, the stand)
//   stickers/<name>.svg          die-cut stickers: Kioskito with a white border around it
//   stickers/sheet-a4.svg        a sheet of them, A4, for a print shop (or a test at home)
//
// Each sticker's border is its cut line: a print shop takes the outline of the white
// shape (most ask for it as a separate path or spot colour: brand/mascot/README.md).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const out = resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : join(root, 'brand/mascot'));

// The model's colourways (KIOSKITO_PALETTES), plus a lighter and a darker tone for flat shading.
const PALETTES = {
  tangerine: { shell: '#FF7A1A', shellLight: '#FFA45C', shellDark: '#E25F00', body: '#F4EFE6', limb: '#2B2F38', limbLight: '#4B5260', plug: '#2B2F38', port: '#2B2F38', cheek: '#FF8FAB', line: '#2B2F38' },
  cloud: { shell: '#F4EFE6', shellLight: '#FFFFFF', shellDark: '#DDD5C7', body: '#F4EFE6', limb: '#FF7A1A', limbLight: '#FFA45C', plug: '#FF7A1A', port: '#2B2F38', cheek: '#FF8FAB', line: '#2B2F38' },
  violet: { shell: '#8B5CF6', shellLight: '#A78BFA', shellDark: '#7C3AED', body: '#6366F1', limb: '#22D3EE', limbLight: '#67E8F9', plug: '#E2E8F0', port: '#1E1B4B', cheek: '#F472B6', line: '#1E1B4B' },
};
const colorway = args.includes('--colorway') ? args[args.indexOf('--colorway') + 1] : 'tangerine';
if (!PALETTES[colorway]) throw new Error(`--colorway: one of ${Object.keys(PALETTES).join(', ')}`);
const C = { ...PALETTES[colorway], screen: '#0B1020', screenTop: '#172554', face: '#A5F3FC' };

// Model units to pixels: 1 = 360 px, the floor at y = 430, the middle at x = 200.
const S = 360;
const X = (x) => +(200 + x * S).toFixed(1);
const Y = (y) => +(430 - y * S).toFixed(1);
const L = (v) => +(v * S).toFixed(1);

const POSES = {
  stand: { l: -0.38, r: 0.38 },
  wave: { l: -0.38, r: 2.3 },
  hello: { l: -2.3, r: 2.3 },
};

/** A rounded rectangle centred at (cx, cy) in model units. */
const rrect = (cx, cy, w, h, r, attrs) => `<rect x="${X(cx - w / 2)}" y="${Y(cy + h / 2)}" width="${L(w)}" height="${L(h)}" rx="${L(r)}" ${attrs}/>`;
const circle = (cx, cy, r, attrs) => `<circle cx="${X(cx)}" cy="${Y(cy)}" r="${L(r)}" ${attrs}/>`;

/** The end of an arm turned `a` radians from hanging straight down (the model's rotation.z). */
const armEnd = (side, a, len) => [side * 0.18 + len * Math.sin(a), 0.36 - len * Math.cos(a)];

function face(kind) {
  const f = `fill="${C.face}"`;
  const stroke = (w) => `fill="none" stroke="${C.face}" stroke-width="${L(w)}" stroke-linecap="round"`;
  const eyeOpen = (side) => `<ellipse cx="${X(side * 0.12)}" cy="${Y(0.7)}" rx="${L(0.046)}" ry="${L(0.066)}" ${f}/>${circle(side * 0.12 - 0.014, 0.724, 0.013, `fill="${C.screen}"`)}`;
  const eyeHappy = (side) => `<path d="M${X(side * 0.12 - 0.042)} ${Y(0.68)} A${L(0.042)} ${L(0.042)} 0 0 1 ${X(side * 0.12 + 0.042)} ${Y(0.68)}" ${stroke(0.028)}/>`;
  const eyeDash = (side) => `<path d="M${X(side * 0.12 - 0.04)} ${Y(0.69)} H${X(side * 0.12 + 0.04)}" ${stroke(0.026)}/>`;
  const heart = (side) => {
    const cx = X(side * 0.12);
    const cy = Y(0.7);
    const s = L(0.05);
    return `<path d="M${cx} ${cy + s * 0.9} C${cx - s * 1.6} ${cy - s * 0.1} ${cx - s * 0.8} ${cy - s * 1.3} ${cx} ${cy - s * 0.45} C${cx + s * 0.8} ${cy - s * 1.3} ${cx + s * 1.6} ${cy - s * 0.1} ${cx} ${cy + s * 0.9}Z" fill="${C.cheek}"/>`;
  };
  const smile = (r) => `<path d="M${X(-r)} ${Y(0.62)} A${L(r)} ${L(r)} 0 0 0 ${X(r)} ${Y(0.62)}" ${stroke(0.032)}/>`;
  const cheeks = [-1, 1].map((s) => circle(s * 0.2, 0.6, 0.036, `fill="${C.cheek}" opacity=".85"`)).join('');
  switch (kind) {
    case 'happy':
      return eyeHappy(-1) + eyeHappy(1) + smile(0.06) + cheeks;
    case 'wink':
      return eyeOpen(-1) + eyeHappy(1) + smile(0.075) + cheeks;
    case 'wow':
      return eyeOpen(-1) + eyeOpen(1) + circle(0, 0.585, 0.034, `fill="none" stroke="${C.face}" stroke-width="${L(0.028)}"`) + cheeks;
    case 'love':
      return heart(-1) + heart(1) + smile(0.075);
    case 'sleep':
      return (
        eyeDash(-1) +
        eyeDash(1) +
        circle(0, 0.59, 0.018, `fill="none" stroke="${C.face}" stroke-width="${L(0.02)}"`) +
        `<path d="M${X(0.17)} ${Y(0.8)} H${X(0.215)} L${X(0.17)} ${Y(0.755)} H${X(0.215)}" fill="none" stroke="${C.face}" stroke-width="${L(0.016)}" stroke-linecap="round" stroke-linejoin="round"/>`
      );
    default:
      return eyeOpen(-1) + eyeOpen(1) + smile(0.075) + cheeks;
  }
}

/**
 * Kioskito's shapes, back to front. With `cut`, every shape is the sticker's white
 * border instead: filled white and stroked wide, which together make its outline.
 */
function kioskito({ pose = 'stand', expr = 'smile', cut = 0 } = {}) {
  const p = POSES[pose];
  const line = cut ? `stroke="#fff" stroke-width="${cut}" stroke-linejoin="round" stroke-linecap="round"` : `stroke="${C.line}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"`;
  const fill = (c) => (cut ? `fill="#fff" ${line}` : `fill="${c}" ${line}`);
  const parts = [];

  // The cable and its plug, behind, out to the right.
  const cable = `M${X(0.1)} ${Y(0.24)} C${X(0.22)} ${Y(0.2)} ${X(0.2)} ${Y(0.05)} ${X(0.32)} ${Y(0.045)}`;
  if (cut) parts.push(`<path d="${cable}" fill="none" ${line.replace(`stroke-width="${cut}"`, `stroke-width="${cut + L(0.04)}"`)}/>`);
  else parts.push(`<path d="${cable}" fill="none" stroke="${C.line}" stroke-width="${L(0.038) + 10}" stroke-linecap="round"/><path d="${cable}" fill="none" stroke="${C.body}" stroke-width="${L(0.038)}" stroke-linecap="round"/>`);
  parts.push(rrect(0.36, 0.045, 0.09, 0.055, 0.022, fill(C.plug)));
  if (!cut) parts.push(rrect(0.4, 0.045, 0.016, 0.026, 0.006, `fill="${C.port}"`));

  // Legs and feet.
  for (const s of [-1, 1]) {
    parts.push(rrect(s * 0.085, 0.13, 0.092, 0.17, 0.046, fill(C.body)));
    parts.push(rrect(s * 0.093, 0.0375, 0.15, 0.075, 0.034, fill(C.limb)));
    if (!cut) parts.push(rrect(s * 0.093, 0.058, 0.1, 0.018, 0.009, `fill="${C.limbLight}" opacity=".7"`));
  }

  // Arms: behind the body when down, in front of the head when up.
  const arm = (s, a) => {
    const [ex, ey] = armEnd(s, a, 0.21);
    const [mx, my] = armEnd(s, a, 0.17);
    const seg = `M${X(s * 0.18)} ${Y(0.36)} L${X(mx)} ${Y(my)}`;
    return cut
      ? `<path d="${seg}" ${line.replace(`stroke-width="${cut}"`, `stroke-width="${cut + L(0.076)}"`)} fill="none"/>${circle(ex, ey, 0.056, fill(C.limb))}`
      : `<path d="${seg}" fill="none" stroke="${C.line}" stroke-width="${L(0.076) + 10}" stroke-linecap="round"/><path d="${seg}" fill="none" stroke="${C.body}" stroke-width="${L(0.076)}" stroke-linecap="round"/>${circle(ex, ey, 0.056, fill(C.limb))}${circle(ex - 0.018, ey + 0.018, 0.016, `fill="${C.limbLight}"`)}`;
  };
  const up = (a) => Math.abs(a) > 1.2;
  for (const [s, a] of [[-1, p.l], [1, p.r]]) if (!up(a)) parts.push(arm(s, a));

  // The torso and its USB-C port.
  parts.push(rrect(0, 0.3, 0.34, 0.24, 0.1, fill(C.body)));
  if (!cut) {
    parts.push(rrect(0, 0.36, 0.22, 0.05, 0.025, `fill="#fff" opacity=".18"`));
    parts.push(rrect(0, 0.285, 0.11, 0.04, 0.02, `fill="${C.port}"`));
  }

  // The antenna, then the head.
  const stem = `M${X(0.16)} ${Y(0.9)} L${X(0.185)} ${Y(0.985)}`;
  parts.push(
    cut
      ? `<path d="${stem}" fill="none" ${line.replace(`stroke-width="${cut}"`, `stroke-width="${cut + L(0.04)}"`)}/>`
      : `<path d="${stem}" fill="none" stroke="${C.line}" stroke-width="${L(0.04) + 10}" stroke-linecap="round"/><path d="${stem}" fill="none" stroke="${C.shell}" stroke-width="${L(0.04)}" stroke-linecap="round"/>`,
  );
  parts.push(circle(0.185, 0.99, 0.044, fill(C.limb)));
  if (!cut) parts.push(circle(0.172, 1.003, 0.013, `fill="${C.limbLight}"`));
  parts.push(rrect(0, 0.66, 0.66, 0.5, 0.1, fill(C.shell)));
  if (!cut) {
    // Flat shading: light along the top, a darker band at the bottom.
    parts.push(rrect(0, 0.885, 0.5, 0.03, 0.015, `fill="${C.shellLight}"`));
    parts.push(rrect(0, 0.432, 0.5, 0.022, 0.011, `fill="${C.shellDark}" opacity=".7"`));
    parts.push(`<defs><linearGradient id="kioskito-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.screenTop}"/><stop offset="1" stop-color="${C.screen}"/></linearGradient></defs>`);
    parts.push(rrect(0, 0.66, 0.54, 0.38, 0.06, `fill="url(#kioskito-glass)" stroke="${C.line}" stroke-width="4"`));
    // A glint across the glass.
    parts.push(`<path d="M${X(-0.25)} ${Y(0.82)} L${X(-0.16)} ${Y(0.82)} L${X(-0.25)} ${Y(0.7)} Z" fill="#fff" opacity=".08"/>`);
    parts.push(face(expr));
  }
  for (const [s, a] of [[-1, p.l], [1, p.r]]) if (up(a)) parts.push(arm(s, a));
  return parts.join('\n');
}

const svg = (w, h, body, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"${extra}>\n${body}\n</svg>\n`;

/** Kioskito fits in 400 × 450 at (0, 0); a few poses reach higher (hands up). */
const BOX = { x: 40, y: 20, w: 320, h: 420 };

function sticker(o) {
  const pad = 26;
  const vb = `${BOX.x - pad} ${BOX.y - pad} ${BOX.w + pad * 2} ${BOX.h + pad * 2}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${BOX.w + pad * 2}" height="${BOX.h + pad * 2}">
<g opacity=".25" transform="translate(0 4)"><g filter="blur(0)">${kioskito({ ...o, cut: 34 }).replaceAll('#fff', '#000')}</g></g>
<g>${kioskito({ ...o, cut: 34 })}</g>
<g>${kioskito(o)}</g>
</svg>
`;
}

mkdirSync(join(out, 'stickers'), { recursive: true });
const written = [];
const write = (name, text) => {
  writeFileSync(join(out, name), text);
  written.push(name);
};

const VARIANTS = [
  ['wave', 'smile'],
  ['hello', 'happy'],
  ['stand', 'smile'],
  ['stand', 'wink'],
  ['stand', 'wow'],
  ['wave', 'love'],
  ['stand', 'sleep'],
];
for (const [pose, expr] of VARIANTS) {
  write(`kioskito-${pose}-${expr}.svg`, svg(400, 450, `<g>${kioskito({ pose, expr })}</g>`, ` viewBox="${BOX.x - 10} ${BOX.y - 10} ${BOX.w + 20} ${BOX.h + 20}"`).replace(/ viewBox="0 0 400 450" width="400" height="450"/, ` width="${BOX.w + 20}" height="${BOX.h + 20}"`));
  write(`stickers/kioskito-${pose}-${expr}.svg`, sticker({ pose, expr }));
}

// Kioskito and the word, side by side.
write(
  'kioskito-lockup.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="30 10 900 440" width="900" height="440">
<defs><linearGradient id="kioskito-word" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF7A1A"/><stop offset="1" stop-color="#FF4F6D"/></linearGradient></defs>
<g>${kioskito({ pose: 'wave', expr: 'smile' })}</g>
<text x="400" y="290" font-family="Inter, 'Segoe UI', system-ui, sans-serif" font-size="150" font-weight="800" letter-spacing="-6" fill="url(#kioskito-word)">Kiosko</text>
</svg>
`,
);

// A4 sheet: 210 × 297 mm, the stickers 60 mm tall, in a grid with room to cut.
const cells = [...VARIANTS, ['hello', 'happy'], ['wave', 'smile']];
const cellW = 64;
const cellH = 84;
const ox = (210 - cellW * 3) / 2;
const oy = 30;
const pad = 26;
const vbW = BOX.w + pad * 2;
const vbH = BOX.h + pad * 2;
const scale = 60 / vbH;
const tiles = cells
  .map(([pose, expr], i) => {
    const cx = ox + (i % 3) * cellW + (cellW - vbW * scale) / 2;
    const cy = oy + Math.floor(i / 3) * cellH;
    return `<g transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(${scale.toFixed(5)}) translate(${-(BOX.x - pad)} ${-(BOX.y - pad)})">${kioskito({ pose, expr, cut: 34 })}${kioskito({ pose, expr })}</g>`;
  })
  .join('\n');
write(
  'stickers/sheet-a4.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210mm" height="297mm">
<rect width="210" height="297" fill="#EEF0F5"/>
<text x="105" y="18" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="7" font-weight="700" fill="#E25F00">Kioskito · Kiosko</text>
${tiles}
<text x="105" y="290" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="3.2" fill="#838DA0">kioskolcd.dev</text>
</svg>
`,
);

console.log(written.map((n) => join(out, n)).join('\n'));
