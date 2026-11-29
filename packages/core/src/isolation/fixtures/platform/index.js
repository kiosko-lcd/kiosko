// A plugin with what 66 and 67 bring, run isolated (isolation.test.ts): sources that read sources, and jobs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    }, { once: true });
  });

export default {
  id: 'plat',
  name: 'Platform',
  version: '1.0.0',
  requires: ['source-deps', 'jobs'],
  permissions: {},
  sources: [
    { id: 'base', name: 'Base', async read({ options }) { return { v: options.v ?? 1 }; } },
    {
      id: 'derived',
      name: 'Derived',
      sources: ['plat/base'],
      async read({ sources }) {
        return { fromBase: sources?.['plat/base']?.v ?? null, keys: Object.keys(sources ?? {}) };
      },
    },
    {
      id: 'live',
      name: 'Live',
      sources: ['plat/base'],
      watch({ sources, signal }, emit) {
        const t = setInterval(() => emit({ fromBase: sources?.['plat/base']?.v ?? null }), 100);
        signal.addEventListener('abort', () => clearInterval(t));
        return () => clearInterval(t);
      },
    },
  ],
  jobs: [
    {
      id: 'write',
      name: 'Write',
      everyMs: 3_600_000,
      async run({ dataDir, lastSuccessAt, timeoutMs, signal }) {
        const file = join(dataDir, 'runs.txt');
        const n = (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0) + 1;
        writeFileSync(file, String(n));
        return { en: `run ${n}`, es: `vez ${n}`, pid: String(process.pid), last: String(lastSuccessAt ?? ''), timeoutMs: String(timeoutMs), aborted: String(signal.aborted) };
      },
    },
    {
      id: 'slow',
      name: 'Slow',
      everyMs: 3_600_000,
      timeoutMs: 1_000,
      async run({ dataDir, signal }) {
        try {
          await wait(60_000, signal);
        } catch {
          writeFileSync(join(dataDir, 'aborted.txt'), 'yes');
          throw new Error('stopped by its signal');
        }
      },
    },
    {
      id: 'stubborn',
      name: 'Stubborn',
      everyMs: 3_600_000,
      async run() {
        await wait(1_500);
        return 'done';
      },
    },
  ],
};
