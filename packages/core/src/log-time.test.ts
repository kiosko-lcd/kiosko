import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { logClock, logStamp } from './log-time.ts';

// The zone is read once per process, so each case runs in a child with its own TZ.
function inZone(tz: string, at: number): string {
  const code = `import { logClock, logStamp } from ${JSON.stringify(new URL('./log-time.ts', import.meta.url).href)}; console.log(logClock(${at}) + '|' + logStamp(${at}));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test('log times are local, not UTC: 15:13 UTC is 16:13 in Madrid in winter and 17:13 in summer', () => {
  assert.equal(inZone('Europe/Madrid', Date.UTC(2026, 10, 30, 15, 13, 0)), '16:13:00|2026-11-30 16:13:00');
  assert.equal(inZone('Europe/Madrid', Date.UTC(2026, 6, 1, 15, 13, 0)), '17:13:00|2026-07-01 17:13:00');
  assert.equal(inZone('UTC', Date.UTC(2026, 10, 30, 15, 13, 0)), '15:13:00|2026-11-30 15:13:00');
  // The local date can differ from the UTC date.
  assert.equal(inZone('Europe/Madrid', Date.UTC(2026, 11, 31, 23, 30, 5)), '00:30:05|2027-01-01 00:30:05');
});

test('logClock and logStamp agree with the Date getters of this process', () => {
  const at = Date.UTC(2026, 0, 2, 3, 4, 5);
  const d = new Date(at);
  assert.equal(logClock(at), [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':'));
  assert.ok(logStamp(at).endsWith(logClock(at)));
});
