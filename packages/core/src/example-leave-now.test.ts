/**
 * The example of docs/plugins.md (examples/leave-now): a source derived from
 * the calendar and a fake travel time, run as Kiosko runs it, plus its job.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { definePlugin, type PluginDefinition } from '@kiosko/sdk';
import { renderWidget } from '@kiosko/sdk/testing';
import { normalize } from './config/normalize.ts';
import { SourceHub } from './data.ts';
import { lintPlugin } from './plugin-lint.ts';
import { Registry } from './registry.ts';

process.env.KIOSKO_QUIET = '1';
const MIN = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const url = new URL('../../../examples/leave-now/index.js', import.meta.url).href;

test('example leave-now: the derived source combines the calendar and the travel time, and follows them', async () => {
  const mod = (await import(url)) as { default: PluginDefinition; leaveFor: (...a: unknown[]) => unknown };
  const plugin = mod.default;
  const now = Date.now();
  let emit: ((d: unknown) => void) | undefined;
  const reg = new Registry();
  reg.add(plugin);
  // A calendar fed by the test, as kiosko-plugin-calendar's `calendar/events`.
  reg.add(definePlugin({ id: 'calendar', name: 'Calendar', version: '1.0.0', sources: [{ id: 'events', name: 'Events', watch: (_c, e) => ((emit = e), () => undefined) }] }));
  assert.deepEqual(reg.refused, []);
  const cfg = normalize({ locale: 'en', sources: { 'leave-now/travel': { minutes: 20 }, 'leave-now/leave': { marginMin: 5 } } });
  const hub = new SourceHub(reg, () => undefined, () => undefined);
  hub.retain(new Set(['leave-now/leave']), cfg);
  assert.deepEqual(hub.running().map((r) => r.key).sort(), ['calendar/events', 'leave-now/leave', 'leave-now/travel']);
  const meeting = { title: 'Standup', startsAt: now + 60 * MIN, endsAt: now + 75 * MIN };
  emit!([meeting]);
  for (let i = 0; i < 40 && !hub.data('leave-now/leave'); i++) {
    hub.tick(cfg, Date.now());
    await sleep(20);
  }
  const l = hub.data('leave-now/leave') as { title: string; travelMin: number; leaveAt: number };
  assert.equal(l.title, 'Standup');
  assert.ok(l.travelMin === 20 || l.travelMin === 30, 'the fake travel time, maybe at rush hour');
  assert.equal(l.leaveAt, meeting.startsAt - (l.travelMin + 5) * MIN);
  // The meeting moves: the derived source follows without waiting for its minute.
  emit!([{ ...meeting, startsAt: meeting.startsAt + 30 * MIN }]);
  for (let i = 0; i < 40 && (hub.data('leave-now/leave') as { leaveAt: number }).leaveAt === l.leaveAt; i++) {
    hub.tick(cfg, Date.now());
    await sleep(20);
  }
  assert.equal((hub.data('leave-now/leave') as { leaveAt: number }).leaveAt, l.leaveAt + 30 * MIN);
  hub.stop();
  // Its card paints its demo, and the plugin passes the linter's errors.
  const r = renderWidget(plugin.widgets![0]!, { locale: 'en' });
  assert.equal(r.error, undefined);
  assert.match(r.texts[0]!, /^Leave at /);
  assert.deepEqual(lintPlugin(plugin).filter((i) => i.level === 'error'), []);
});

test('example leave-now: its job keeps a week of travel times in the plugin\'s folder', async () => {
  const mod = (await import(url)) as { log: { run: (ctx: unknown) => Promise<string> } };
  const { createBaseContext } = await import('@kiosko/sdk');
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-leave-'));
  try {
    const ctl = new AbortController();
    const base = createBaseContext({ now: Date.now(), locale: 'en', log: () => undefined });
    const out = await mod.log.run({ ...base, dataDir: dir, signal: ctl.signal });
    assert.equal(out, '1 time kept');
    assert.equal(JSON.parse(readFileSync(join(dir, 'travel-week.json'), 'utf8')).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
