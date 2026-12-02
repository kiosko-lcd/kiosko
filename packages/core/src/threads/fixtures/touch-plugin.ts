/**
 * A plugin for the touch tests (runtime-touch.test.ts), loaded from this
 * file by the main thread and again by each screen's thread: widgets with
 * something to show from the start, one that is always idle, and a long
 * interlude.
 */
import { definePlugin, defineWidget, t } from '@kiosko/sdk';

const fill = (g: { fillStyle: unknown; fillRect(x: number, y: number, w: number, h: number): void }, box: { x: number; y: number; w: number; h: number }, color: string) => {
  g.fillStyle = color;
  g.fillRect(box.x, box.y, box.w, box.h);
};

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
    defineWidget({
      id: 'idle',
      name: 'Idle',
      chrome: 'bare',
      idle: () => true,
      render: (g, ctx) => fill(g, ctx.box, '#808080'),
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
