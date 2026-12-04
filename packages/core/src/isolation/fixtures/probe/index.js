// A plugin that tries what an isolated plugin may and may not do (isolation.test.ts).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const attempt = async (fn) => {
  try {
    await fn();
    return 'ok';
  } catch (err) {
    return err.code ?? err.cause?.code ?? err.name ?? String(err);
  }
};

export default {
  id: 'probe',
  name: 'Probe',
  version: '1.0.0',
  permissions: {},
  widgets: [
    {
      id: 'tile',
      name: 'Tile',
      async fetch({ options, now, size, canvas }) {
        if (options.crash) process.exit(3);
        if (options.scaled) {
          // A 12-megapixel photo, shown at 300×200, six times: what loadImageScaled keeps, here, where worker
          // threads are refused, and how much more the process holds meanwhile (each full-size one collected).
          const big = canvas.createCanvas(4000, 3000);
          const bg = big.getContext('2d');
          for (let k = 0; k < 200; k++) {
            bg.fillStyle = `hsl(${(k * 37) % 360} 50% 50%)`;
            bg.fillRect((k * 997) % 4000, (k * 613) % 3000, 300, 250);
          }
          const jpeg = await big.encode('jpeg', 85);
          const start = process.memoryUsage.rss();
          let most = 0;
          let img;
          for (let i = 0; i < 6; i++) {
            img = await canvas.loadImageScaled(jpeg, { width: 300, height: 200 });
            most = Math.max(most, process.memoryUsage.rss() - start);
          }
          let worker = 'ok';
          try {
            const { Worker } = await import('node:worker_threads');
            new Worker('0', { eval: true }).terminate();
          } catch (err) {
            worker = err.code ?? String(err);
          }
          return { scaled: [img.width, img.height], worker, mostMb: Math.round(most / 1048576) };
        }
        if (options.hog) {
          const keep = [];
          for (;;) keep.push(Buffer.alloc(16 * 1024 * 1024, 1));
        }
        return { n: options.n ?? 1, now, pic: options.withPicture ? undefined : null, ...(size ? { size } : {}) };
      },
      visible: ({ data }) => (data?.n ?? 1) > 0,
      empty: ({ data }) => data?.n === 0,
      alerts: ({ data }) => (data?.n > 10 ? [{ id: 'big', level: 'warn', title: { en: `n is ${data.n}` } }] : []),
      render(g, { box, data, options }) {
        g.fillStyle = options.color ?? '#ff0000';
        g.fillRect(box.x, box.y, box.w, box.h);
        if (options.boom) throw new Error('render broke');
      },
      demo: () => ({ data: { n: 5 } }),
    },
    {
      // Touch (T2): its tap tells what it was asked with; its right edge passes; its view paints red.
      id: 'tapper',
      name: 'Tapper',
      viewMs: 5000,
      tap({ event, box, view, data }) {
        if (event.fx > 0.9) return { pass: true };
        return { view: { x: event.x, y: event.y, w: box.w, bx: box.x, n: data?.n ?? null, prev: view ?? null } };
      },
      render(g, { box, view, touch }) {
        g.fillStyle = view ? '#ff0000' : touch ? '#00ff00' : '#0000ff';
        g.fillRect(box.x, box.y, box.w, box.h);
      },
    },
  ],
  sources: [
    {
      id: 'tries',
      name: 'Tries',
      async read({ options, dataDir, cacheDir }) {
        const out = {};
        writeFileSync(join(dataDir, 'mine.txt'), 'hello');
        out.ownData = readFileSync(join(dataDir, 'mine.txt'), 'utf8') === 'hello' ? 'ok' : 'wrong';
        out.ownCache = await attempt(() => writeFileSync(join(cacheDir, 'c.txt'), 'x'));
        for (const [k, p] of Object.entries(options.read ?? {})) out[k] = await attempt(() => readFileSync(p));
        for (const [k, p] of Object.entries(options.write ?? {})) out[k] = await attempt(() => writeFileSync(p, 'x'));
        out.exec = await attempt(() => execFileSync(process.execPath, ['-e', '1']));
        if (options.url) out.net = await attempt(async () => { await fetch(options.url, { signal: AbortSignal.timeout(3000) }); });
        out.env = Object.keys(process.env).filter((k) => /SECRET|TOKEN/.test(k)).join(',');
        out.pid = process.pid;
        return out;
      },
      alerts: ({ data }) => (data?.exec === 'ok' ? [{ id: 'exec', level: 'info', title: 'ran' }] : []),
      choices: { keys: (data) => Object.keys(data ?? {}).map((value) => ({ value })) },
    },
    {
      id: 'ticks',
      name: 'Ticks',
      watch(ctx, emit) {
        let n = 0;
        const t = setInterval(() => emit({ n: ++n }), 50);
        return () => clearInterval(t);
      },
    },
  ],
  interludes: [
    {
      id: 'flash',
      name: 'Flash',
      fps: 10,
      async prepare({ width, height }) {
        return { frames: 3, draw: (g, i) => { g.fillStyle = ['#ff0000', '#00ff00', '#0000ff'][i]; g.fillRect(0, 0, width, height); } };
      },
    },
  ],
};
