// Films the panels' boot animation (Kioskito switching Kiosko on, core's welcome.ts)
// on a 1920×462 panel, for the site's front page: the 3D panel plays it in its
// section. One second of the empty panel after it, so that it loops.
//
//   node --conditions=source scripts/mascot-boot-film.ts
//
// Writes packages/web/landing/kioskito.webm (VP9), kioskito.mp4 (H.264) and
// kioskito.jpg (its last picture: the logo lit, Kioskito waving). The encoding
// runs ffmpeg in Docker (linuxserver/ffmpeg), so nothing gets installed.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { THEMES } from '@kiosko/sdk';
import { registerFonts } from '../packages/core/src/fonts.ts';
import { BOOT_FPS, BOOT_MS, BOOT_STILL_MS, acquireBootSprite, paintBoot } from '../packages/core/src/welcome.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'packages/web/landing');
const W = 1920;
const H = 462;
registerFonts();
const held = acquireBootSprite();
const sp = await held.ready;
if (!sp) throw new Error('no packages/core/assets/kioskito-boot.webp: run scripts/mascot-boot-frames.mjs');
const theme = THEMES.find((t) => t.id === 'midnight') ?? THEMES[0]!;
const look = { theme, locale: 'en', url: '' };
const scratch = mkdtempSync(join(tmpdir(), 'kioskito-film-'));
try {
  const c = createCanvas(W, H);
  const g = c.getContext('2d');
  const frames = Math.round((BOOT_MS / 1000) * BOOT_FPS);
  let n = 0;
  const save = () => writeFileSync(join(scratch, `f${String(n++).padStart(4, '0')}.png`), c.toBuffer('image/png'));
  for (let i = 0; i <= frames; i++) {
    paintBoot(g, W, H, Math.min(BOOT_MS, (i * 1000) / BOOT_FPS), look, sp);
    save();
  }
  for (let i = 0; i < BOOT_FPS; i++) save();
  paintBoot(g, W, H, BOOT_STILL_MS, look, sp);
  writeFileSync(join(out, 'kioskito.jpg'), c.toBuffer('image/jpeg', 86));
  const ffmpeg = (...args: string[]) => {
    const r = spawnSync('docker', ['run', '--rm', '-v', `${scratch}:/in`, '-v', `${out}:/out`, '--entrypoint', 'ffmpeg', 'linuxserver/ffmpeg', '-y', '-loglevel', 'error', '-framerate', String(BOOT_FPS), '-i', '/in/f%04d.png', ...args], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.at(-1)}`);
  };
  ffmpeg('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '36', '-pix_fmt', 'yuv420p', '-row-mt', '1', '/out/kioskito.webm');
  ffmpeg('-c:v', 'libx264', '-crf', '26', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '/out/kioskito.mp4');
  console.log(`${out}/kioskito.{webm,mp4,jpg}: ${n} frames at ${BOOT_FPS} fps`);
} finally {
  held.release();
  rmSync(scratch, { recursive: true, force: true });
}
