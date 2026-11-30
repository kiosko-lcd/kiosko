import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineWidget, themeById } from '@kiosko/sdk';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { normalize } from './config/store.ts';
import type { Screen } from './config/model.ts';
import { Registry } from './registry.ts';
import { Runtime } from './runtime.ts';
import type { ScreenRunner } from './screen-runner.ts';

process.env.KIOSKO_QUIET = '1';

/** The themes each paint of the widget saw. */
const seen: string[] = [];

function setup(raw: Record<string, unknown>, screen: Partial<Screen> = {}) {
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 't',
      name: 'T',
      version: '1',
      widgets: [
        defineWidget({
          id: 'still',
          name: 'Still',
          chrome: 'bare',
          // Never asks to be painted again: only a change of what it shows (here, the theme) repaints it.
          redraw: 'never',
          render: (g, ctx) => {
            seen.push(ctx.theme.id);
            g.fillStyle = ctx.theme.colors.bg;
            g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
          },
        }),
      ],
    }),
  );
  const cfg = normalize({
    threads: 'never',
    ...raw,
    screens: [
      {
        id: 's',
        name: 'S',
        width: 64,
        height: 32,
        device: { driver: 'virtual' },
        pixelShift: { enabled: false, amplitude: 0, periodMs: 60_000 },
        pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'tile', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 't/still', options: {} }] }] }],
        ...screen,
      },
    ],
  });
  const rt = new Runtime(reg, cfg);
  rt.apply(cfg);
  const runner = (rt as unknown as { runners: Map<string, ScreenRunner> }).runners.get('s')!;
  return { rt, runner };
}

/** The colour of the middle of the last frame. */
async function middle(rt: Runtime): Promise<string> {
  const f = rt.lastFrame('s')!;
  const img = await loadImage(await f.image());
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const [r, gg, b] = g.getImageData(img.width >> 1, img.height >> 1, 1, 1).data;
  return `#${[r!, gg!, b!].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
/** Close enough (JPEG). */
const looks = (got: string, want: string) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [p(got), p(want.toLowerCase())];
  assert.ok(a.every((v, i) => Math.abs(v - b[i]!) <= 12), `${got} vs ${want}`);
};
const sent = (rt: Runtime) => rt.status().screens[0]!.device.framesSent;
const local = (h: number, m = 0, s = 0) => new Date(2026, 5, 21, h, m, s).getTime();

test('theme schedule at work: the switch repaints a widget that never redraws, at its minute, without a restart', async () => {
  seen.length = 0;
  const { rt, runner } = setup({ theme: 'graphite', themeSchedule: [{ at: '07:00', theme: 'paper' }, { at: '20:00', theme: 'midnight' }] });
  try {
    await runner.update(local(19, 58, 30));
    assert.deepEqual(seen, ['paper']);
    looks(await middle(rt), themeById('paper').colors.bg);
    const frames = sent(rt);
    // A tick a second for the next two minutes, up to just before 20:00: nothing painted, nothing sent.
    for (let t = local(19, 58, 31); t < local(20, 0); t += 1000) await runner.update(t);
    assert.deepEqual(seen, ['paper']);
    assert.equal(sent(rt), frames);
    // 20:00: the new theme, at once (not at the next minute's check).
    await runner.update(local(20, 0));
    assert.deepEqual(seen, ['paper', 'midnight']);
    looks(await middle(rt), themeById('midnight').colors.bg);
    assert.equal(sent(rt), frames + 1);
    // Painted once more just after (isolated plugins' tiles), from the tile cache: the same frame, not sent again.
    await runner.update(local(20, 0, 1));
    assert.deepEqual(seen, ['paper', 'midnight']);
    assert.equal(sent(rt), frames + 1);
    // The editor's thumbnails and previews follow the same clock.
    assert.equal(rt.theme(local(20, 0)).id, 'midnight');
    assert.equal(rt.theme(local(12)).id, 'paper');
  } finally {
    rt.stop();
  }
});

test('theme schedule at work: a screen\'s own schedule goes before the config\'s, and a fixed screen theme before that', async () => {
  seen.length = 0;
  const cfg = { theme: 'graphite', themeSchedule: [{ at: '07:00', theme: 'paper' }] };
  const own = setup(cfg, { themeSchedule: [{ at: '06:00', theme: 'aurora' }, { at: '12:00', theme: 'phosphor' }] });
  try {
    await own.runner.update(local(11, 59, 59));
    await own.runner.update(local(12));
    assert.deepEqual(seen, ['aurora', 'phosphor']);
  } finally {
    own.rt.stop();
  }
  seen.length = 0;
  const fixed = setup(cfg, { theme: 'aurora' });
  try {
    await fixed.runner.update(local(6, 59));
    await fixed.runner.update(local(7, 1));
    assert.deepEqual(seen, ['aurora'], 'the config\'s schedule doesn\'t touch a screen with a theme of its own');
  } finally {
    fixed.rt.stop();
  }
});
