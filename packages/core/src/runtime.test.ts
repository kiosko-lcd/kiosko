import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineWidget, t } from '@kiosko/sdk';
import { normalize } from './config/store.ts';
import { Registry } from './registry.ts';
import { Runtime, type FrameInfo } from './runtime.ts';

process.env.KIOSKO_QUIET = '1';

// Every screen on the main thread here: threads/threads.test.ts tests them in threads of their own.
const norm = (raw: Record<string, unknown>) => normalize({ threads: 'never', ...raw });

const drawn: { anim: boolean; frame?: number; data: unknown }[] = [];

function setup(widget: Parameters<typeof defineWidget>[0]) {
  const reg = new Registry();
  reg.add(definePlugin({ id: 't', name: 'T', version: '1', widgets: [defineWidget(widget)] }));
  const cfg = norm({
    screens: [
      {
        id: 's1',
        name: 'S',
        width: 160,
        height: 80,
        maxFps: 30,
        device: { driver: 'virtual' },
        pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'tile', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 't/anim', options: {} }] }] }],
      },
    ],
  });
  const rt = new Runtime(reg, cfg);
  rt.rnd = () => 0;
  return rt;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(20);
  assert.ok(cond(), 'timed out');
}
const sent = (rt: Runtime) => rt.status().screens[0]!.device.framesSent;

let played = 0;

test('runtime: a widget animates by itself, only the frames between the two stills are sent, and the still comes back', async () => {
  drawn.length = 0;
  const rt = setup({
    id: 'anim',
    name: 'Anim',
    chrome: 'bare',
    render: (g, ctx) => {
      drawn.push({ anim: !!ctx.anim, ...(ctx.frame !== undefined ? { frame: ctx.frame } : {}), data: ctx.data });
      g.fillStyle = ctx.anim ? '#00f' : '#0f0';
      g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w * (ctx.anim?.t ?? 0.5), ctx.box.h);
    },
    animationGap: { minMs: 0, maxMs: 0 },
    // Once: with a zero gap it would start again at once.
    animation: ({ trigger }) => (trigger === 'idle' && !played++ ? { id: 'slide', frames: 6, fps: 30 } : null),
  });
  const animFrames: FrameInfo[] = [];
  rt.on('frame', (f: FrameInfo) => f.animation && animFrames.push(f));
  rt.start();
  try {
    await until(() => drawn.filter((d) => d.anim).length >= 4);
    // 6 frames: the first and the last are the still picture, not painted as animation.
    assert.deepEqual(drawn.filter((d) => d.anim).slice(0, 4).map((d) => d.frame), [1, 2, 3, 4]);
    // The still picture, the 4 frames between the stills, and the still again (it comes from the tile cache, but is sent anew).
    await until(() => rt.status().screens[0]!.animation === null && sent(rt) >= 6);
    await sleep(300);
    assert.equal(sent(rt), 6, 'nothing more is sent once it is over');
    assert.ok(animFrames.length >= 1, 'the editor is told about frames of the animation');
    assert.equal(animFrames[0]!.animation, 't/anim');
  } finally {
    rt.stop();
  }
});

let longPlayed = 0;

test('runtime: new data cuts an interruptible animation short and the screen repaints with it', async () => {
  drawn.length = 0;
  let version = 0;
  const rt = setup({
    id: 'anim',
    name: 'Anim',
    chrome: 'bare',
    fetch: async () => ({ version: ++version }),
    intervalMs: 5000,
    render: (g, ctx) => {
      drawn.push({ anim: !!ctx.anim, ...(ctx.frame !== undefined ? { frame: ctx.frame } : {}), data: ctx.data });
      g.fillStyle = '#0f0';
      g.fillRect(ctx.box.x, ctx.box.y, 10, 10);
    },
    animationGap: { minMs: 0, maxMs: 0 },
    // Long enough to be cut: 60 frames at 30 fps = 2 s.
    animation: ({ trigger }) => (trigger === 'idle' && !longPlayed++ ? { id: 'long', frames: 60, fps: 30 } : null),
  });
  rt.start();
  try {
    await until(() => rt.status().screens[0]!.animation === 't/anim');
    const before = sent(rt);
    rt.refreshWidget('w');
    await until(() => drawn.some((d) => !d.anim && (d.data as { version: number } | undefined)?.version === 2));
    await until(() => rt.status().screens[0]!.animation === null);
    assert.ok(sent(rt) - before < 58, 'it did not play to the end');
  } finally {
    rt.stop();
  }
});

let urgentPlayed = 0;

test('runtime: an animation that is not interruptible plays to the end with the data it started with', async () => {
  drawn.length = 0;
  let version = 0;
  const rt = setup({
    id: 'anim',
    name: 'Anim',
    chrome: 'bare',
    fetch: async () => ({ version: ++version }),
    intervalMs: 5000,
    render: (g, ctx) => {
      drawn.push({ anim: !!ctx.anim, ...(ctx.frame !== undefined ? { frame: ctx.frame } : {}), data: ctx.data });
      g.fillStyle = '#0f0';
      g.fillRect(ctx.box.x, ctx.box.y, 10, 10);
    },
    animationGap: { minMs: 0, maxMs: 0 },
    animation: ({ trigger }) => (trigger === 'idle' && !urgentPlayed++ ? { id: 'urgent', frames: 20, fps: 30, interruptible: false } : null),
  });
  rt.start();
  try {
    await until(() => rt.status().screens[0]!.animation === 't/anim');
    rt.refreshWidget('w'); // new data while it plays
    await until(() => rt.status().screens[0]!.animation === null && sent(rt) >= 20);
    const during = drawn.filter((d) => d.anim);
    assert.equal(during.length, 18, 'every frame between the stills was painted');
    assert.equal(new Set(during.map((d) => (d.data as { version: number }).version)).size, 1, 'always the same data');
    // Afterwards the screen is repainted with the new data.
    await until(() => drawn.some((d) => !d.anim && (d.data as { version: number } | undefined)?.version === 2));
  } finally {
    rt.stop();
  }
});

// ---------- two widgets that both want to animate ----------
const asked: Record<string, number> = {};

function setupTwo(maxConcurrent: number) {
  const reg = new Registry();
  const seen: { tag: string; i: number }[] = [];
  reg.add(
    definePlugin({
      id: 't',
      name: 'T',
      version: '1',
      widgets: [
        defineWidget({
          id: 'anim',
          name: 'Anim',
          chrome: 'bare',
          options: t.object({ tag: t.string({ default: 'x' }), frames: t.number({ default: 6 }) }),
          render: (g, ctx) => {
            if (ctx.anim) seen.push({ tag: ctx.options.tag, i: ctx.anim.i });
            g.fillStyle = '#0f0';
            g.fillRect(ctx.box.x, ctx.box.y, 10, 10);
          },
          animationGap: { minMs: 0, maxMs: 0 },
          animation: ({ options }) => (asked[options.tag] === undefined ? ((asked[options.tag] = 1), { id: options.tag, frames: options.frames, fps: 30 }) : null),
        }),
      ],
    }),
  );
  const tile = (id: string, x: number, tag: string, frames: number) => ({ id, x, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: `w-${tag}`, type: 't/anim', options: { tag, frames } }] });
  const cfg = norm({
    screens: [{ id: 's1', name: 'S', width: 160, height: 80, maxFps: 30, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'p', grid: { cols: 2, rows: 1, gap: 0, padding: 0 }, tiles: [tile('ta', 0, 'a', 6), tile('tb', 1, 'b', 10)] }] }],
  });
  const rt = new Runtime(reg, cfg);
  rt.rnd = () => 0;
  rt.maxConcurrent = maxConcurrent;
  const statuses = new Set<string>();
  rt.on('frame', (f: FrameInfo) => f.animation && statuses.add(f.animation));
  return { rt, seen, statuses };
}

test('runtime: two widgets animate one after the other by default', async () => {
  for (const k of Object.keys(asked)) delete asked[k];
  const { rt, seen } = setupTwo(1);
  rt.start();
  try {
    await until(() => asked.a === 1 && asked.b === 1 && rt.status().screens[0]!.animation === null && seen.some((x) => x.tag === 'a') && seen.some((x) => x.tag === 'b'), 6000);
    // Never both in the same moment: all of a's frames come before b's (or the other way round).
    const order = seen.map((x) => x.tag).join('');
    assert.match(order, /^(a+b+|b+a+)$/);
  } finally {
    rt.stop();
  }
});

test('runtime: with a higher limit they play together, each at its own length, on one timeline', async () => {
  for (const k of Object.keys(asked)) delete asked[k];
  const { rt, seen, statuses } = setupTwo(2);
  rt.start();
  try {
    await until(() => seen.some((x) => x.tag === 'a') && seen.some((x) => x.tag === 'b') && rt.status().screens[0]!.animation === null, 6000);
    assert.ok([...statuses].some((s) => s.includes(',')), 'both reported as playing');
    // Fast and slow share the timeline: a (6 frames) has finished by the time b (10) has, and both start at once.
    const a = seen.filter((x) => x.tag === 'a').map((x) => x.i), b = seen.filter((x) => x.tag === 'b').map((x) => x.i);
    assert.deepEqual(a, [1, 2, 3, 4]);
    assert.deepEqual(b, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.ok(seen.findIndex((x) => x.tag === 'b') < seen.findLastIndex((x) => x.tag === 'a'), 'interleaved, not one after the other');
  } finally {
    rt.stop();
  }
});

const endings: { id: string; completed: boolean; version: unknown }[] = [];
let endedPlayed = 0;

test('runtime: the widget is told how its animation ended, played through or cut short', async () => {
  endings.length = 0;
  let version = 0;
  const rt = setup({
    id: 'anim',
    name: 'Anim',
    chrome: 'bare',
    fetch: async () => ({ version: ++version }),
    intervalMs: 5000,
    render: (g, ctx) => {
      g.fillStyle = '#0f0';
      g.fillRect(ctx.box.x, ctx.box.y, 10, 10);
    },
    animationGap: { minMs: 0, maxMs: 0 },
    animation: ({ trigger }) => (trigger === 'idle' && endedPlayed++ < 2 ? { id: `p${endedPlayed}`, frames: endedPlayed === 1 ? 5 : 60, fps: 30 } : null),
    animationEnded: ({ plan, completed, data }) => void endings.push({ id: plan.id, completed, version: (data as { version: number } | undefined)?.version }),
  });
  rt.start();
  try {
    // The first, short one plays through.
    await until(() => endings.length >= 1);
    assert.deepEqual(endings[0], { id: 'p1', completed: true, version: 1 });
    // The second, long one is cut by new data.
    await until(() => rt.status().screens[0]!.animation !== null);
    rt.refreshWidget('w');
    await until(() => endings.length >= 2);
    assert.equal(endings[1]!.id, 'p2');
    assert.equal(endings[1]!.completed, false);
  } finally {
    rt.stop();
  }
});

test('runtime: two screens play their interludes at the same time, even when frames are slow to make', async () => {
  // A frame takes 20 ms of the thread, its slot lasts 33 ms: one screen alone
  // keeps up, two don't. The one that fell behind caught up in a burst that
  // never let go of the thread, so the other one (waiting on its timer, on
  // time) froze until the burst was over, and then the other way round.
  const busy = (ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end);
  };
  const reg = new Registry();
  reg.add(definePlugin({
    id: 'i', name: 'I', version: '1',
    interludes: [{ id: 'slow', name: 'Slow', fps: 30, prepare: async () => ({ frames: 45, draw: () => busy(20) }) }],
  }));
  const screen = (id: string) => ({
    id, name: id, width: 64, height: 32, maxFps: 30, device: { driver: 'virtual' },
    interludes: [{ id: `${id}-i`, type: 'i/slow', enabled: false, everyMs: 3_600_000, maxSeconds: 10, options: {} }],
    pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [] }],
  });
  const rt = new Runtime(reg, norm({ screens: [screen('a'), screen('b')] }));
  const order: string[] = [];
  rt.start();
  try {
    await sleep(300);
    // Every frame each screen hands its panel, in order.
    for (const [id, r] of (rt as unknown as { runners: Map<string, { device: { send: (b: Buffer) => Promise<void> } }> }).runners) {
      const send = r.device.send.bind(r.device);
      r.device.send = (b) => (order.push(id), send(b));
    }
    rt.playInterlude('a', 'a-i');
    await sleep(150);
    rt.playInterlude('b', 'b-i');
    await until(() => order.filter((x) => x === 'b').length >= 30, 10_000);
    // From when b starts, both advance together: neither runs on while the other waits.
    const both = order.slice(order.indexOf('b')).join('').slice(0, 50);
    const runs = both.match(/a+|b+/g)!.map((r) => r.length);
    assert.ok(Math.max(...runs) <= 3, `no screen runs ahead of the other: ${both}`);
  } finally {
    rt.stop();
  }
});

test('runtime: an interlude asked for while the screen is busy plays right after, it is not dropped', async () => {
  const reg = new Registry();
  let played = 0;
  reg.add(definePlugin({
    id: 'i', name: 'I', version: '1',
    interludes: [{ id: 'once', name: 'Once', fps: 30, prepare: async () => (played++, { frames: 2, draw: () => undefined }) }],
  }));
  const rt = new Runtime(reg, norm({ screens: [{ id: 'a', name: 'a', width: 32, height: 16, device: { driver: 'virtual' }, interludes: [{ id: 'x', type: 'i/once', enabled: false, everyMs: 3_600_000 }], pages: [] }] }));
  const r = (rt as unknown as { runners: Map<string, { busy: boolean }> }).runners;
  rt.start();
  try {
    await sleep(100);
    // As if a paint were under way.
    r.get('a')!.busy = true;
    rt.playInterlude('a', 'x');
    await sleep(100);
    assert.equal(played, 0, 'not while busy');
    r.get('a')!.busy = false;
    await until(() => played === 1);
  } finally {
    rt.stop();
  }
});

test('runtime: an interlude played from the Play page gets the buttons, outlasts maxSeconds and ends when nobody plays', async () => {
  const reg = new Registry();
  const got: string[] = [];
  let input: unknown = 'not asked';
  let drawn = 0;
  reg.add(definePlugin({
    id: 'g', name: 'G', version: '1',
    interludes: [{
      id: 'game', name: 'Game', fps: 30, input: true,
      prepare: async (ctx) => {
        input = ctx.input;
        ctx.input?.on((e) => got.push(`${e.key}${e.pressed ? '↓' : '↑'}`));
        return { frames: Infinity, draw: () => void drawn++ };
      },
    }],
  }));
  // maxSeconds 1: a slot would stop it after a second; being played, it doesn't.
  const rt = new Runtime(reg, norm({ screens: [{ id: 'a', name: 'a', width: 32, height: 16, maxFps: 30, device: { driver: 'virtual' }, interludes: [{ id: 'x', type: 'g/game', enabled: false, everyMs: 3_600_000, maxSeconds: 1 }], pages: [] }] }));
  const idle = (rt as unknown as { runners: Map<string, unknown> }).runners;
  rt.start();
  try {
    await sleep(100);
    assert.equal(rt.press('a', { key: 'a', pressed: true }), false, 'nothing being played yet');
    // At its slot (not played): no buttons.
    rt.playInterlude('a', 'x');
    await until(() => input !== 'not asked');
    assert.equal(input, undefined);
    await until(() => rt.status().screens[0]!.interlude === null);
    input = 'not asked';
    rt.playInterlude('a', 'x', true);
    await until(() => rt.status().screens[0]!.playing);
    assert.ok(input && typeof (input as { on: unknown }).on === 'function');
    assert.equal(rt.press('a', { key: 'up', pressed: true }), true);
    rt.press('a', { key: 'up', pressed: false });
    assert.equal(rt.press('a', { key: 'nope' as never, pressed: true }), false, 'only the pad’s buttons');
    assert.deepEqual(got, ['up↓', 'up↑']);
    // Past maxSeconds, still playing while buttons come.
    for (let k = 0; k < 6; k++) {
      await sleep(250);
      rt.press('a', { key: 'a', pressed: k % 2 === 0 });
    }
    assert.ok(rt.status().screens[0]!.playing, 'still being played after 1.5 s');
    assert.ok(drawn > 30, `${drawn} frames`);
    rt.stopInterlude('a');
    await until(() => !rt.status().screens[0]!.playing);
    assert.equal(rt.press('a', { key: 'a', pressed: true }), false, 'over: the buttons go nowhere');
    // Played again, and left alone: it ends by itself.
    rt.playIdleMs = 400;
    rt.playInterlude('a', 'x', true);
    await until(() => rt.status().screens[0]!.playing);
    await until(() => !rt.status().screens[0]!.playing, 3000);
    assert.match(rt.logs.map((l) => l.message).join('\n'), /nobody playing, back to the pages/);
    void idle;
  } finally {
    rt.stop();
  }
});

test('runtime: an interlude on a turned screen sends every frame turned, each on a clean canvas', async () => {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const colors = ['#ff0000', '#00ff00', '#0000ff'];
  const reg = new Registry();
  reg.add(definePlugin({
    id: 'i', name: 'I', version: '1',
    interludes: [{
      id: 'half', name: 'Half', fps: 30,
      // The left half of each frame in a colour of its own, the rest clear.
      prepare: async () => ({ frames: 12, draw: (g, i) => { g.clearRect(0, 0, 64, 16); g.fillStyle = colors[i % 3]!; g.fillRect(0, 0, 32, 16); } }),
    }],
  }));
  const rt = new Runtime(reg, norm({ screens: [{ id: 'a', name: 'a', width: 64, height: 16, maxFps: 30, rotate: 180, device: { driver: 'virtual' }, interludes: [{ id: 'x', type: 'i/half', enabled: false, everyMs: 3_600_000, maxSeconds: 10 }], pages: [] }] }));
  const runner = (rt as unknown as { runners: Map<string, { interlude: unknown; device: { send: (b: Buffer) => Promise<void> } }> }).runners;
  const frames: Buffer[] = [];
  rt.start();
  try {
    await sleep(100);
    const device = runner.get('a')!.device;
    const send = device.send.bind(device);
    // The interlude's frames only: the page's comes right after it (or before it starts), on a slow machine too.
    device.send = (b) => (runner.get('a')!.interlude && frames.push(b), send(b));
    const before = frames.length;
    const pictures: Promise<Buffer>[] = [];
    rt.on('frame', (f: FrameInfo) => void (f.interlude === 'i/half' && pictures.push(Promise.resolve(f.image()))));
    rt.playInterlude('a', 'x');
    await until(() => rt.status().screens[0]!.interlude !== null);
    await until(() => rt.status().screens[0]!.interlude === null, 5000);
    const sentFrames = frames.slice(before);
    assert.equal(sentFrames.length, 12, 'every frame went');
    // Rounded to 0 or 1 a channel: the frames are JPEG (no alpha: clear is black).
    const px = async (jpeg: Buffer, x: number) => {
      const img = await loadImage(jpeg);
      const c = createCanvas(img.width, img.height);
      c.getContext('2d').drawImage(img, 0, 0);
      return [...c.getContext('2d').getImageData(x, 8, 1, 1).data.slice(0, 3)].map((v) => Math.round(v / 255));
    };
    const rgb = (hex: string) => [1, 3, 5].map((k) => Math.round(parseInt(hex.slice(k, k + 2), 16) / 255));
    for (const [i, f] of sentFrames.entries()) {
      // Turned 180°: the colour on the right, the left clear (nothing of the frame before).
      assert.deepEqual(await px(f, 48), rgb(colors[i % 3]!), `frame ${i}, turned`);
      assert.deepEqual(await px(f, 16), [0, 0, 0], `frame ${i}: nothing else on it`);
    }
    // The editor's pictures: the page's way round (the colour on the left), each a frame as it was.
    assert.ok(pictures.length >= 4);
    for (const p of pictures) {
      const b = await p;
      const left = await px(b, 16);
      assert.ok(colors.some((h) => JSON.stringify(rgb(h)) === JSON.stringify(left)), `the editor's picture, unturned: ${left}`);
      assert.deepEqual(await px(b, 48), [0, 0, 0]);
    }
  } finally {
    rt.stop();
  }
});

test('runtime: maxSeconds is a time, even on a screen slower than the interlude', async () => {
  const reg = new Registry();
  let drawn = 0;
  const busy = (ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      /* a frame slow to make */
    }
  };
  reg.add(definePlugin({
    id: 's', name: 'S', version: '1',
    // 30 fps asked, but each frame takes 100 ms to make: 10 fps at most.
    interludes: [{ id: 'slow', name: 'Slow', fps: 30, prepare: async () => ({ frames: 10_000, draw: () => { drawn++; busy(100); } }) }],
  }));
  const rt = new Runtime(reg, norm({ screens: [{ id: 'a', name: 'a', width: 32, height: 16, maxFps: 30, device: { driver: 'virtual' }, interludes: [{ id: 'x', type: 's/slow', enabled: false, everyMs: 3_600_000, maxSeconds: 1 }], pages: [] }] }));
  rt.start();
  try {
    await sleep(100);
    const t0 = Date.now();
    rt.playInterlude('a', 'x');
    await until(() => rt.status().screens[0]!.interlude !== null);
    await until(() => rt.status().screens[0]!.interlude === null, 5000);
    const took = Date.now() - t0;
    // 30 frames would have taken 3 s here.
    assert.ok(took < 1800, `played ${took} ms for maxSeconds 1 (${drawn} frames)`);
  } finally {
    rt.stop();
  }
});

test('runtime: an alert takes every screen over, above an interlude and sleep, at 2 frames a second, and "seen" gives them back', async () => {
  const reg = new Registry();
  reg.add(definePlugin({
    id: 'i', name: 'I', version: '1',
    widgets: [defineWidget({ id: 'quiet', name: 'Quiet', render: () => undefined, idle: () => true })],
    interludes: [{ id: 'long', name: 'Long', fps: 10, prepare: async () => ({ frames: 1000, draw: () => undefined }) }],
  }));
  const page = { id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, widgets: [{ id: 'q', type: 'i/quiet', options: {} }] }] };
  const rt = new Runtime(reg, norm({
    screens: [
      { id: 'play', name: 'Play', width: 192, height: 46, maxFps: 30, device: { driver: 'virtual' }, pages: [page], interludes: [{ id: 'x', type: 'i/long', enabled: false, everyMs: 3_600_000, maxSeconds: 100 }] },
      { id: 'asleep', name: 'Asleep', width: 192, height: 46, sleepWhenIdle: true, device: { driver: 'virtual' }, pages: [page] },
      { id: 'calm', name: 'Calm', width: 192, height: 46, alerts: { minLevel: 'critical' }, device: { driver: 'virtual' }, pages: [page] },
    ],
  }));
  const shown = (id: string) => rt.lastFrame(id);
  const events: unknown[][] = [];
  rt.on('alerts', (l: unknown[]) => events.push(l));
  rt.start();
  try {
    rt.playInterlude('play', 'x');
    await until(() => shown('play')?.interlude === 'i/long' && !!shown('asleep')?.sleeping);
    rt.postAlert({ id: 'smoke', level: 'warn', title: 'Smoke', text: 'Kitchen' });
    await until(() => shown('play')?.alert === 'smoke' && shown('asleep')?.alert === 'smoke');
    assert.equal(rt.status().screens.find((s) => s.id === 'play')!.interlude, null, 'the interlude stopped');
    assert.equal(shown('asleep')!.sleeping, false);
    // Below this screen's level: its pages go on.
    assert.equal(shown('calm')?.alert, undefined);
    assert.equal(rt.status().screens.find((s) => s.id === 'calm')!.alert, null);
    assert.deepEqual(events.at(-1)!.map((a) => (a as { id: string }).id), ['smoke']);
    // While it flashes: a frame every half second, not one per tick.
    const sentBefore = rt.status().screens[1]!.device.framesSent;
    await sleep(2000);
    const sent = rt.status().screens[1]!.device.framesSent - sentBefore;
    assert.ok(sent >= 3 && sent <= 5, `${sent} frames in 2 s`);
    // Nothing plays over it.
    rt.playInterlude('play', 'x');
    await sleep(300);
    assert.equal(shown('play')!.alert, 'smoke');

    assert.equal(rt.ackAlert('smoke'), 'ok');
    await until(() => !shown('play')?.alert && !!shown('asleep')?.sleeping);
    assert.deepEqual(events.at(-1), []);
  } finally {
    rt.stop();
  }
});

test('runtime: widgets and sources say their alerts from their data; a switched-off screen shows only critical ones', async () => {
  const reg = new Registry();
  reg.add(definePlugin({
    id: 'ha', name: 'HA', version: '1',
    sources: [{ id: 'states', name: 'States', watch: (_ctx, emit) => (emit({ leak: true }), () => undefined), alerts: ({ data }) => ((data as { leak?: boolean } | undefined)?.leak ? [{ id: 'leak', level: 'critical', title: 'Water leak', icon: 'droplet' }] : []) }],
    widgets: [defineWidget({
      id: 'smoke', name: 'Smoke', sources: ['ha/states'], render: () => undefined,
      options: t.object({ on: t.boolean({ default: false }) }),
      alerts: ({ options }) => (options.on ? [{ id: 'kitchen', level: 'warn', title: { en: 'Smoke', es: 'Humo' } }] : []),
    })],
  }));
  const cfg = (on: boolean) => norm({
    locale: 'es',
    screens: [{ id: 's', name: 'S', width: 96, height: 32, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 't', x: 0, y: 0, w: 1, h: 1, widgets: [{ id: 'w', type: 'ha/smoke', options: { on } }] }] }] }],
  });
  const rt = new Runtime(reg, cfg(false));
  rt.start();
  try {
    await until(() => rt.listAlerts().length === 1);
    assert.deepEqual(rt.listAlerts().map((a) => [a.id, a.origin, a.title]), [['ha/states:leak', 'source', 'Water leak']]);
    rt.apply(cfg(true));
    await until(() => rt.listAlerts().length === 2);
    assert.deepEqual(rt.listAlerts().map((a) => [a.id, a.origin, a.title]), [['ha/states:leak', 'source', 'Water leak'], ['ha/smoke:kitchen', 'widget', 'Humo']]);
    assert.equal(rt.ackAlert('ha/states:leak'), 'ok');
    await until(() => rt.lastFrame('s')?.alert === 'ha/smoke:kitchen');
    rt.setOff('s', true);
    await until(() => rt.status().screens[0]!.alert === null);
    rt.postAlert({ id: 'fire', level: 'critical', title: 'Fire' });
    await until(() => rt.lastFrame('s')?.alert === 'fire');
    // A test alert is shown whatever the settings say.
    rt.removeAlert('fire');
    assert.equal(rt.testAlert('s', 'info')!.title, 'Alerta de prueba');
    await until(() => rt.lastFrame('s')?.alert === 'test:s');
    assert.equal(rt.testAlert('nope'), null);
  } finally {
    rt.stop();
  }
});

test('runtime: an unchanged page encodes and writes nothing, however often data it does not show changes', async () => {
  let version = 0;
  const painted: string[] = [];
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 't',
      name: 'T',
      version: '1',
      widgets: [
        defineWidget({ id: 'still', name: 'Still', chrome: 'bare', render: (g, ctx) => (painted.push('still'), (g.fillStyle = '#0f0'), g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h)) }),
        // Behind it in the same tile: its data changes, but it is not the one shown.
        defineWidget({ id: 'busy', name: 'Busy', chrome: 'bare', fetch: async () => ({ version: ++version }), intervalMs: 60_000, render: () => void painted.push('busy') }),
      ],
    }),
  );
  const cfg = norm({
    screens: [
      {
        id: 's1',
        name: 'S',
        width: 160,
        height: 80,
        device: { driver: 'virtual' },
        // The pixel shift moves the page every 8 minutes of the wall clock: a run across one of those
        // (CI, 16:24:00 UTC twice) rightly paints a new frame. The page here must be the same throughout.
        pixelShift: { enabled: false, amplitude: 2, periodMs: 8 * 60_000 },
        pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'tile', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', rotateMs: 0, widgets: [{ id: 'a', type: 't/still', options: {} }, { id: 'b', type: 't/busy', options: {} }] }] }],
      },
    ],
  });
  const rt = new Runtime(reg, cfg);
  const encoded = () => rt.status().screens[0]!.frames.frames;
  rt.start();
  try {
    await until(() => sent(rt) === 1 && version >= 1);
    await sleep(300);
    const [e0, s0] = [encoded(), sent(rt)];
    for (let i = 0; i < 4; i++) {
      const v = version;
      rt.refreshWidget('b');
      await until(() => version > v);
      await sleep(300);
    }
    assert.ok(version >= 5);
    assert.deepEqual(painted.filter((p) => p === 'busy'), [], 'the hidden widget was never painted');
    assert.equal(encoded(), e0, 'no frame encoded');
    assert.equal(sent(rt), s0, 'no frame sent');
  } finally {
    rt.stop();
  }
});

test('runtime: a screen paints its frames, and its animations, on the same two canvases; the editor still gets each frame as it is', async () => {
  const { loadImage, createCanvas } = await import('@napi-rs/canvas');
  const { FrameCanvases } = await import('./screen-runner.ts');
  // Never the canvas the editor may still ask for; two of each size, taking turns.
  const pool = new FrameCanvases();
  const a = pool.take(10, 10);
  const b = pool.take(10, 10, a);
  assert.notEqual(a, b);
  for (let i = 0; i < 4; i++) {
    assert.equal(pool.take(10, 10, a), b);
    assert.equal(pool.take(10, 10, b), a);
  }
  assert.equal(pool.made, 2);
  assert.notEqual(pool.take(20, 10, null).width, 10, 'another size: another canvas');

  const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'];
  let n = 0;
  let anims = 0;
  const reg = new Registry();
  reg.add(
    definePlugin({
      id: 't',
      name: 'T',
      version: '1',
      widgets: [
        defineWidget({
          id: 'anim',
          name: 'Anim',
          chrome: 'bare',
          fetch: async () => ({ n: n++ }),
          intervalMs: 60_000,
          render: (g, ctx) => {
            g.fillStyle = ctx.anim ? '#ffffff' : colors[((ctx.data as { n: number } | undefined)?.n ?? 0) % colors.length]!;
            g.fillRect(ctx.box.x, ctx.box.y, ctx.box.w, ctx.box.h);
          },
          animationGap: { minMs: 0, maxMs: 0 },
          animation: ({ trigger }) => (trigger === 'idle' && anims++ < 2 ? { id: 'flash', frames: 12, fps: 30 } : null),
        }),
      ],
    }),
  );
  const cfg = norm({
    screens: [{ id: 's1', name: 'S', width: 160, height: 80, maxFps: 30, rotate: 180, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'p', grid: { cols: 1, rows: 1, gap: 0, padding: 0 }, tiles: [{ id: 'tile', x: 0, y: 0, w: 1, h: 1, chrome: 'bare', widgets: [{ id: 'w', type: 't/anim', options: {} }] }] }] }],
  });
  const rt = new Runtime(reg, cfg);
  rt.rnd = () => 0;
  const pixel = async (jpeg: Buffer) => {
    const img = await loadImage(jpeg);
    const c = createCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    return [...c.getContext('2d').getImageData(80, 40, 1, 1).data.slice(0, 3)].map((v) => Math.round(v / 255));
  };
  const rgb = (hex: string) => [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) / 255));
  const animPictures: Promise<Buffer>[] = [];
  rt.on('frame', (f: FrameInfo) => void (f.animation && animPictures.push(Promise.resolve(f.image()))));
  rt.start();
  try {
    await until(() => sent(rt) >= 1 && anims >= 2 && rt.status().screens[0]!.animation === null, 8000);
    for (let i = 1; i <= 5; i++) {
      const before = sent(rt);
      const want = n;
      rt.refreshWidget('w');
      await until(() => sent(rt) > before && rt.lastFrame('s1')?.animation === undefined && rt.lastFrame('s1')!.at > 0);
      await sleep(50);
      assert.deepEqual(await pixel(await rt.lastFrame('s1')!.image()), rgb(colors[want % colors.length]!), `frame ${i}: the editor's picture is that frame`);
    }
    assert.ok(animPictures.length >= 2, 'frames of the animations went to the editor');
    for (const p of animPictures) assert.deepEqual(await pixel(await p), [1, 1, 1], 'an animation frame, as painted');
    const runner = (rt as unknown as { runners: Map<string, { canvases: { made: number }; animCanvases: { made: number } }> }).runners.get('s1')!;
    assert.ok(sent(rt) >= 10);
    assert.equal(runner.canvases.made, 2, 'every page frame on two canvases');
    assert.equal(runner.animCanvases.made, 2, 'every animation frame on two others');
  } finally {
    rt.stop();
  }
});
