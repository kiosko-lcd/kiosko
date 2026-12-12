import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { THEMES } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import { registerFonts } from './fonts.ts';
import { Registry } from './registry.ts';
import { Runtime, type FrameInfo } from './runtime.ts';
import { BOOT_MS, BOOT_STILL_MS, BOOT_WINDOW_MS, acquireBootSprite, CARD_EVERY_MS, cardUrl, editorUrl, loadCardSprite, paintBoot, paintCard, shapeOf, welcomeDue, welcomeTexts } from './welcome.ts';

process.env.KIOSKO_QUIET = '1';

const screen = { id: 'a', name: 'a', width: 192, height: 46, maxFps: 30, device: { driver: 'virtual' as const }, pages: [{ id: 'p', name: 'Home', tiles: [] }] };
const first = normalize({ setup: 'pending', screens: [screen] });
const normal = normalize({ setup: 'done', screens: [screen] });
const off = normalize({ setup: 'done', bootAnimation: false, screens: [screen] });

test('when it plays: the boot animation at start (unless off; always on a first run), the card only on a first run', () => {
  const at = (cfg: typeof first, o: Partial<{ sinceStartMs: number; now: number; booted: boolean; cardSlot: number }>) => welcomeDue(cfg, { sinceStartMs: 0, now: 5 * CARD_EVERY_MS + 1000, booted: false, cardSlot: -1, ...o });
  assert.equal(at(normal, {}), 'boot');
  assert.equal(at(off, {}), null, 'switched off');
  assert.equal(at(normalize({ ...off, setup: 'pending' }), {}), 'boot', 'a first run says hello anyway');
  assert.equal(at(normal, { sinceStartMs: BOOT_WINDOW_MS + 1 }), null, 'a screen added later goes straight to its pages');
  assert.equal(at(first, { sinceStartMs: BOOT_WINDOW_MS + 1 }), 'card');
  // After the start: the card now and then while the setup is pending, never otherwise.
  assert.equal(at(normal, { booted: true }), null);
  assert.equal(at(first, { booted: true }), 'card');
  assert.equal(at(first, { booted: true, cardSlot: 5 }), null, 'once per slot');
  assert.equal(at(first, { booted: true, now: 5 * CARD_EVERY_MS + 61_000 }), null, 'only in the first minute of its slot');
  assert.equal(at(normalize({ ...first, setup: 'skipped' }), { booted: true }), null);
  // A config from before `setup` that is still the first run's counts as pending.
  const old = normalize({ screens: [{ ...screen, name: 'My panel' }] });
  assert.equal(at(normalize({ ...old, screens: [{ ...old.screens[0]!, pages: [{ id: 'p', name: 'Home', tiles: [] }] }] }), { booted: true }), 'card');
});

test('the card speaks the panel’s language and gives the editor’s address as the config says it listens', () => {
  assert.equal(welcomeTexts('es-ES').running, 'Kiosko está en marcha');
  assert.match(welcomeTexts('zh-CN').open, /副屏/);
  assert.match(welcomeTexts('zh-TW').open, /面板/);
  assert.equal(welcomeTexts('fr').running, 'Kiosko is running', 'English where Kiosko has no words');
  assert.equal(editorUrl({ server: { host: '127.0.0.1', port: 7420 } }), 'http://127.0.0.1:7420');
  assert.equal(editorUrl({ server: { host: '0.0.0.0', port: 7421 } }), 'http://127.0.0.1:7421');
  // Started with --port: the card gives where it really listens, not the config's port.
  assert.equal(cardUrl('http://127.0.0.1:7499', { server: { host: '127.0.0.1', port: 7420 } }), 'http://127.0.0.1:7499');
  assert.equal(cardUrl(undefined, { server: { host: '127.0.0.1', port: 7420 } }), 'http://127.0.0.1:7420');
  assert.equal(new Runtime(new Registry(), first, { editorUrl: 'http://127.0.0.1:7499' }).editorUrl, 'http://127.0.0.1:7499');
  assert.equal(editorUrl({ server: { host: '::1', port: 7420 } }), 'http://[::1]:7420');
});

test('frames of every shape, theme and language paint, and differ as the animation goes', () => {
  registerFonts();
  assert.deepEqual([shapeOf(1920, 462), shapeOf(480, 480), shapeOf(462, 1920), shapeOf(320, 240)], ['wide', 'square', 'tall', 'square']);
  for (const [w, h] of [[1920, 462], [480, 480], [462, 1920], [320, 240], [640, 172]] as const) {
    for (const theme of [THEMES[0]!, THEMES.at(-1)!]) {
      for (const locale of ['en', 'zh-CN']) {
        const c = createCanvas(w, h);
        const g = c.getContext('2d');
        const frames = [0, 600, 1200, 1800, BOOT_MS - 200].map((ms) => {
          paintBoot(g, w, h, ms, { theme, locale, url: 'http://127.0.0.1:7420' });
          return createHash('sha256').update(g.getImageData(0, 0, w, h).data).digest('hex');
        });
        assert.equal(new Set(frames).size, frames.length, `${w}×${h}: the animation moves`);
        paintCard(g, w, h, { theme, locale, url: 'http://127.0.0.1:7420' });
      }
    }
  }
});

test('a screen: boot animation frames first, then its pages; with it off, the pages at once; a first run gets the card', async () => {
  const run = async (cfg: ReturnType<typeof normalize>, ms: number) => {
    const rt = new Runtime(new Registry(), cfg, { welcome: true });
    const seen: (string | null)[] = [];
    rt.on('frame', (f: FrameInfo) => seen.push(f.interlude));
    rt.start();
    await new Promise((r) => setTimeout(r, ms));
    rt.stop();
    return seen;
  };
  const booting = await run(normal, BOOT_MS + 900);
  assert.equal(booting[0], 'kiosko/boot');
  assert.equal(booting.at(-1), null, 'then the page');
  assert.ok(!booting.includes('kiosko/welcome'));
  const plain = await run(off, 400);
  assert.ok(plain.length > 0 && plain.every((x) => x === null), plain.join());
  const welcome = await run(first, BOOT_MS + 900);
  assert.equal(welcome[0], 'kiosko/boot');
  assert.equal(welcome.at(-1), 'kiosko/welcome', 'the card stays');
  // Off by default (tests, the browser demo): nothing before the pages.
  const rt = new Runtime(new Registry(), normal);
  const seen: (string | null)[] = [];
  rt.on('frame', (f: FrameInfo) => seen.push(f.interlude));
  rt.start();
  await new Promise((r) => setTimeout(r, 300));
  rt.stop();
  assert.ok(seen.every((x) => x === null));
});

test('Kioskito: its pictures last the animation, it switches the logo on, on any shape, and they are let go after', async () => {
  const held = acquireBootSprite();
  const sp = await held.ready;
  assert.ok(sp, 'assets/kioskito-boot.webp and .json are read');
  assert.equal(Math.round((sp.frames / sp.fps) * 1000), BOOT_MS, 'as long as the animation');
  assert.equal(sp.image.width, sp.columns * sp.cell);
  assert.ok(sp.image.height >= Math.ceil(sp.frames / sp.columns) * sp.cell);
  assert.equal(sp.port.length, sp.frames);
  assert.equal(sp.hand.length, sp.frames);
  assert.ok(sp.arrive < sp.plug && sp.plug < sp.awake && sp.awake < BOOT_MS / 1000);
  // Two screens booting at once share one decoded sheet.
  const again = acquireBootSprite();
  assert.equal(await again.ready, sp);
  const theme = THEMES[0]!;
  const near = (px: number[], hex: string, tol: number) => [1, 3, 5].every((i, k) => Math.abs(px[k]! - parseInt(hex.slice(i, i + 2), 16)) <= tol);
  for (const [w, h] of [[1920, 462], [480, 480], [462, 1920], [320, 240], [172, 320]] as const) {
    const c = createCanvas(w, h);
    const g = c.getContext('2d');
    const look = { theme, locale: 'en', url: 'http://127.0.0.1:7420' };
    const frames: string[] = [0, (sp.plug + 0.1) * 1000, (sp.awake + 0.3) * 1000, BOOT_STILL_MS].map((ms) => {
      paintBoot(g, w, h, ms, look, sp);
      const all = g.getImageData(0, 0, w, h).data;
      const px = (x: number, y: number) => [...g.getImageData(x, y, 1, 1).data];
      assert.ok(near(px(0, 0), theme.colors.bg, 12) && near(px(w - 1, h - 1), theme.colors.bg, 12), `${w}×${h} at ${ms}: the theme's background around it`);
      // Kioskito's orange is on it (on a strip, from as it walks in).
      let orange = 0;
      for (let k = 0; k < all.length; k += 4) if (all[k]! > 200 && all[k + 1]! > 90 && all[k + 1]! < 150 && all[k + 2]! < 80) orange++;
      assert.ok(orange > 20, `${w}×${h} at ${ms}: Kioskito`);
      return createHash('sha256').update(all).digest('hex');
    });
    assert.equal(new Set(frames).size, frames.length, `${w}×${h}: it moves`);
    // At the end the logo is lit in the theme's colours.
    paintBoot(g, w, h, BOOT_STILL_MS, look, sp);
    const all = g.getImageData(0, 0, w, h).data;
    let lit = 0;
    for (let k = 0; k < all.length; k += 4) if (near([all[k]!, all[k + 1]!, all[k + 2]!], theme.colors.accent, 24)) lit++;
    assert.ok(lit > 20, `${w}×${h}: the logo lit`);
  }
  held.release();
  again.release();
  // Let go: the next boot reads them again.
  const next = acquireBootSprite();
  assert.notEqual(await next.ready, sp);
  next.release();
});

test('the card: Kioskito beside the text on a strip (pointing at it), above it otherwise; the logo if its picture is missing', async () => {
  registerFonts();
  const sp = await loadCardSprite();
  assert.ok(sp, 'assets/kioskito-card.webp and .json are read');
  assert.deepEqual(sp.poses, ['point', 'wave']);
  assert.equal(sp.image.width, sp.poses.length * sp.cell);
  const theme = THEMES[0]!;
  const look = { theme, locale: 'en', url: 'http://127.0.0.1:7420' };
  const orangeIn = (g: ReturnType<ReturnType<typeof createCanvas>['getContext']>, x: number, y: number, w: number, h: number) => {
    const d = g.getImageData(x, y, w, h).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k]! > 200 && d[k + 1]! > 90 && d[k + 1]! < 150 && d[k + 2]! < 80) n++;
    return n;
  };
  for (const [w, h] of [[1920, 462], [480, 480], [462, 1920], [320, 240]] as const) {
    const c = createCanvas(w, h);
    const g = c.getContext('2d');
    paintCard(g, w, h, look, sp);
    const withIt = createHash('sha256').update(g.getImageData(0, 0, w, h).data).digest('hex');
    // Where it stands: the left of a strip, the top half otherwise.
    const [x, y, bw, bh] = shapeOf(w, h) === 'wide' ? [0, 0, Math.round(w * 0.25), h] : [0, 0, w, Math.round(h / 2)];
    assert.ok(orangeIn(g, x, y, bw, bh) > w * h * 0.002, `${w}×${h}: Kioskito`);
    paintCard(g, w, h, look, null);
    assert.ok(orangeIn(g, x, y, bw, bh) < 50, `${w}×${h}: without it, the logo in the theme's colours`);
    assert.notEqual(createHash('sha256').update(g.getImageData(0, 0, w, h).data).digest('hex'), withIt);
  }
});
