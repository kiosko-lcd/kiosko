/**
 * A plugin for the touch tests (runtime-touch.test.ts), loaded from this
 * file by the main thread and again by each screen's thread: widgets with
 * something to show from the start, one that is always idle, and a long
 * interlude; and widgets that answer a tap (touch T2): views by colour, a
 * half that passes, one that acts (ticking or not), one that acts on data
 * that changes by itself all the time, one that fetches again, one slow,
 * one that throws; and two that show whether a tap would reach them
 * (`ctx.touch`).
 */
import { definePlugin, defineSource, defineWidget, t } from '@kiosko/sdk';

const fill = (g: { fillStyle: unknown; fillRect(x: number, y: number, w: number, h: number): void }, box: { x: number; y: number; w: number; h: number }, color: string) => {
  g.fillStyle = color;
  g.fillRect(box.x, box.y, box.w, box.h);
};

/** How many times `again` fetched, in this module's copy (fetches run on the main thread). */
export let fetched = 0;

export default definePlugin({
  id: 'tp',
  name: 'Touch test',
  version: '1.0.0',
  widgets: [
    defineWidget({
      id: 'solid',
      name: 'Solid',
      chrome: 'bare',
      options: t.object({ color: t.string({ default: '#000000' }) }),
      render: (g, ctx) => fill(g, ctx.box, ctx.options.color),
    }),
    // Each tap shows the next colour (view 1, 2), then back to the normal one; a view lasts 1.2 s.
    defineWidget({
      id: 'views',
      name: 'Views',
      chrome: 'bare',
      viewMs: 1200,
      tap: ({ view }) => ({ view: view === 2 ? null : (typeof view === 'number' ? view : 0) + 1 }),
      render: (g, ctx) => fill(g, ctx.box, ['#000000', '#ff0000', '#00ff00'][typeof ctx.view === 'number' ? ctx.view : 0]!),
    }),
    // Its left half is a button (a view); its right half is the tile's: passed on.
    defineWidget({
      id: 'half',
      name: 'Half',
      chrome: 'bare',
      tap: ({ event }) => (event.fx < 0.5 ? { view: 'left' } : { pass: true }),
      render: (g, ctx) => fill(g, ctx.box, ctx.view === 'left' ? '#ffff00' : '#404040'),
    }),
    // Acts outside the panel: asked only with `touch.mode: all`, and never about what just changed.
    defineWidget({
      id: 'act',
      name: 'Act',
      chrome: 'bare',
      tapActs: true,
      options: t.object({ blink: t.boolean({ default: false }) }),
      // With `blink`, it is painted again every 250 ms (a running stopwatch): a new picture, the same thing to tap on.
      redraw: ({ options }) => (options.blink ? { everyMs: 250 } : 'never'),
      tap: () => ({ view: 'done' }),
      render: (g, ctx) => fill(g, ctx.box, ctx.view === 'done' ? '#00ffff' : ctx.options.blink && Math.floor(ctx.now / 250) % 2 ? '#101010' : '#303030'),
    }),
    // Acts, on data that changes by itself every 150 ms (`ticker`): what it shows has always just changed.
    defineWidget({
      id: 'restless',
      name: 'Restless',
      chrome: 'bare',
      tapActs: true,
      sources: ['tp/ticker'],
      tap: () => ({ view: 'done' }),
      render: (g, ctx) => fill(g, ctx.box, ctx.view === 'done' ? '#00ffff' : ((ctx.sources['tp/ticker'] as { n?: number } | undefined)?.n ?? 0) % 2 ? '#101010' : '#303030'),
    }),
    // White where a tap would reach it (`ctx.touch`), black elsewhere: one that acts, and one that only shows.
    defineWidget({
      id: 'acthint',
      name: 'Act hint',
      chrome: 'bare',
      tapActs: true,
      tap: () => ({ view: 'done' }),
      render: (g, ctx) => fill(g, ctx.box, ctx.touch ? '#ffffff' : '#000000'),
    }),
    defineWidget({
      id: 'viewhint',
      name: 'View hint',
      chrome: 'bare',
      tap: () => ({ view: 'done' }),
      render: (g, ctx) => fill(g, ctx.box, ctx.touch ? '#ffffff' : '#000000'),
    }),
    // Fetches a counter; a tap asks for it again.
    defineWidget({
      id: 'again',
      name: 'Again',
      chrome: 'bare',
      intervalMs: 3_600_000,
      fetch: async () => ({ n: ++fetched }),
      tap: () => ({ refresh: true }),
      render: (g, ctx) => fill(g, ctx.box, '#505050'),
    }),
    defineWidget({
      id: 'slow',
      name: 'Slow',
      chrome: 'bare',
      tap: async ({ signal }) => {
        await new Promise((r) => setTimeout(r, 400));
        return signal.aborted ? undefined : { view: 'slow' };
      },
      render: (g, ctx) => fill(g, ctx.box, '#606060'),
    }),
    defineWidget({
      id: 'throws',
      name: 'Throws',
      chrome: 'bare',
      tap: () => {
        throw new Error('no');
      },
      render: (g, ctx) => fill(g, ctx.box, '#707070'),
    }),
    defineWidget({
      id: 'idle',
      name: 'Idle',
      chrome: 'bare',
      idle: () => true,
      render: (g, ctx) => fill(g, ctx.box, '#808080'),
    }),
  ],
  sources: [
    defineSource({
      id: 'ticker',
      name: 'Ticker',
      watch: (_ctx, emit) => {
        let n = 0;
        emit({ n });
        const timer = setInterval(() => emit({ n: ++n }), 150);
        return () => clearInterval(timer);
      },
    }),
  ],
  interludes: [
    {
      id: 'long',
      name: 'Long',
      fps: 10,
      prepare: async (ctx) => ({ frames: 100_000, draw: (g) => fill(g, { x: 0, y: 0, w: ctx.width, h: ctx.height }, '#ff00ff') }),
    },
  ],
});
