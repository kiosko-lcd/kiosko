import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Runtime } from './runtime.ts';
import { Registry } from './registry.ts';
import { normalize } from './config/normalize.ts';

test('debug lines are kept for the editor but not written to the console (and so not to the journal) unless KIOSKO_DEBUG=1', (t) => {
  const prevQuiet = process.env.KIOSKO_QUIET;
  const prevDebug = process.env.KIOSKO_DEBUG;
  delete process.env.KIOSKO_QUIET;
  delete process.env.KIOSKO_DEBUG;
  const printed: string[] = [];
  t.mock.method(console, 'log', (...a: unknown[]) => void printed.push(a.join(' ')));
  t.after(() => {
    if (prevQuiet === undefined) delete process.env.KIOSKO_QUIET;
    else process.env.KIOSKO_QUIET = prevQuiet;
    if (prevDebug === undefined) delete process.env.KIOSKO_DEBUG;
    else process.env.KIOSKO_DEBUG = prevDebug;
  });
  const rt = new Runtime(new Registry(), normalize({ screens: [] }), { demo: true, processes: null });
  rt.log('screen:Gatos', 'animating cats/room: 28 frames', 'debug');
  rt.log('screen:Gatos', 'panel connected');
  assert.deepEqual(printed.filter((l) => l.includes('screen:Gatos')).map((l) => l.replace(/^\[[^\]]*\] /, '')), ['screen:Gatos: panel connected']);
  assert.ok(rt.logs.some((e) => e.message === 'animating cats/room: 28 frames'), 'still in the editor log');
  process.env.KIOSKO_DEBUG = '1';
  rt.log('screen:Gatos', 'animating again', 'debug');
  assert.ok(printed.some((l) => l.endsWith('screen:Gatos: animating again')));
});
