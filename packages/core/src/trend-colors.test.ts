// Rises and falls (`theme.colors.up` / `down`): Kiosko swaps them where rises are red (the config's
// `risesIn`, or the language when it's `auto`), for screens, the runtime's own theme and thumbnails,
// so a widget only ever paints `up` for a rise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { definePlugin, defineWidget, themeById } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import { screenTheme } from './device-plugins.ts';
import { trendTheme } from './env.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';

const midnight = themeById('midnight');
const GREEN = midnight.colors.up;
const RED = midnight.colors.down;
const rgb = { color: { kind: 'rgb' as const } };

test('risesIn in the config: auto when missing or unknown, kept when it says green or red', () => {
  assert.equal(normalize({}).risesIn, 'auto');
  assert.equal(normalize({ risesIn: 'purple' }).risesIn, 'auto');
  assert.equal(normalize({ risesIn: 'red' }).risesIn, 'red');
  assert.equal(normalize({ risesIn: 'green' }).risesIn, 'green');
});

test('trendTheme: by risesIn, and by the language when it is auto', () => {
  const up = (locale: string, risesIn?: string) => trendTheme(midnight, { locale, risesIn }).colors.up;
  assert.equal(up('zh-Hant', 'auto'), RED);
  assert.equal(up('zh-Hans'), RED, 'missing is auto');
  assert.equal(up('es', 'auto'), GREEN);
  assert.equal(up('zh-Hant', 'green'), GREEN);
  assert.equal(up('es', 'red'), RED);
  assert.equal(trendTheme(midnight, { locale: 'zh-Hant' }).colors.down, GREEN);
});

test('a screen gets its theme with rises as the config says; an e-ink one keeps the ink for both', () => {
  const screen = { theme: undefined, themeSchedule: undefined };
  const cfg = (locale: string, risesIn: string) => normalize({ locale, risesIn, theme: 'paper' });
  assert.equal(screenTheme(cfg('zh-Hant', 'auto'), screen, rgb).colors.up, themeById('paper').colors.down);
  assert.equal(screenTheme(cfg('es', 'auto'), screen, rgb).colors.up, themeById('paper').colors.up);
  assert.equal(screenTheme(cfg('es', 'red'), screen, rgb).colors.up, themeById('paper').colors.down);
  // A screen's own theme too.
  assert.equal(screenTheme(cfg('zh-Hant', 'auto'), { theme: 'midnight', themeSchedule: undefined }, rgb).colors.up, RED);
  const ink = screenTheme(cfg('zh-Hant', 'auto'), screen, { color: { kind: 'mono' } });
  assert.deepEqual([ink.colors.up, ink.colors.down], ['#000000', '#000000']);
});

/** A widget that paints its whole box with `theme.colors.up`. */
const probe = definePlugin({
  id: 'probe',
  name: 'Probe',
  version: '1.0.0',
  widgets: [
    defineWidget({
      id: 'rise',
      name: 'Rise',
      chrome: 'bare',
      render: (g, ctx) => {
        g.fillStyle = ctx.theme.colors.up;
        g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
      },
      demo: () => ({}),
    }),
  ],
});

async function middle(png: Buffer): Promise<string> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const [r, gr, b] = g.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data;
  return `#${[r!, gr!, b!].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

test('the runtime: its theme and the widgets it paints, in the language of the config or of the look asked for', async () => {
  const registry = new Registry();
  registry.add(probe);
  const rt = new Runtime(registry, normalize({ locale: 'zh-Hant', theme: 'midnight', screens: [] }), { demo: true });
  try {
    assert.equal(rt.theme().colors.up, RED);
    assert.equal(await middle(rt.thumbnail('probe/rise', 60, 40)), RED, 'painted red for a rise in Chinese');
    assert.equal(await middle(rt.thumbnail('probe/rise', 60, 40, {}, undefined, { locale: 'es' })), GREEN, 'the look\'s language decides');
    rt.apply(normalize({ locale: 'zh-Hant', theme: 'midnight', risesIn: 'green', screens: [] }));
    assert.equal(rt.theme().colors.up, GREEN, 'the user said green');
    assert.equal(await middle(rt.thumbnail('probe/rise', 60, 40)), GREEN);
  } finally {
    rt.stop();
  }
});
