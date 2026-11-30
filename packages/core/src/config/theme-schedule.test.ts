import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAt, parseAt, scheduleAt, themeChoice, ThemeClock, validPoints, type ThemePoint } from './theme-schedule.ts';

/** Runs `fn` with the machine in time zone `tz`. */
function inTz<T>(tz: string, fn: () => T): T {
  const was = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
}
/** A local time of the machine's zone. */
const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const hhmm = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;
const minutesOf = (t: number) => new Date(t).getHours() * 60 + new Date(t).getMinutes();
const near = (t: number, want: string, tol = 4) => {
  const [h, m] = want.split(':').map(Number) as [number, number];
  assert.ok(Math.abs(minutesOf(t) - (h * 60 + m)) <= tol, `${hhmm(t)} vs ${want}`);
};

const MADRID = { latitude: 40.4168, longitude: -3.7038 };
const DAY_NIGHT: ThemePoint[] = [{ at: '07:00', theme: 'paper' }, { at: '20:00', theme: 'midnight' }];

test('theme schedule: "at" forms, and back', () => {
  assert.deepEqual(parseAt('07:30'), { kind: 'time', minutes: 450 });
  assert.deepEqual(parseAt('sunset'), { kind: 'sunset', offset: 0 });
  assert.deepEqual(parseAt('sunset+30'), { kind: 'sunset', offset: 30 });
  assert.deepEqual(parseAt('sunrise-15'), { kind: 'sunrise', offset: -15 });
  assert.deepEqual(parseAt('sunrise+720'), { kind: 'sunrise', offset: 720 });
  for (const bad of ['7:30', '24:00', '12:60', 'sunset+721', 'sunset 30', 'dusk', 'sunrise+', '', 7, null]) assert.equal(parseAt(bad), null, String(bad));
  for (const s of ['00:00', '23:59', 'sunrise', 'sunset+30', 'sunrise-15']) assert.equal(formatAt(parseAt(s)!), s);
});

test('theme schedule: the latest point at or before now holds, across midnight', () => {
  inTz('Europe/Madrid', () => {
    // Before the first point of the day: the last one of the day before.
    const early = scheduleAt(DAY_NIGHT, at(2026, 6, 21, 3), null)!;
    assert.equal(early.theme, 'midnight');
    assert.equal(early.since, at(2026, 6, 20, 20));
    assert.deepEqual(early.next, { at: at(2026, 6, 21, 7), theme: 'paper' });
    // Exactly at a point: that point's theme.
    assert.equal(scheduleAt(DAY_NIGHT, at(2026, 6, 21, 7), null)!.theme, 'paper');
    assert.equal(scheduleAt(DAY_NIGHT, at(2026, 6, 21, 6, 59), null)!.theme, 'midnight');
    const noon = scheduleAt(DAY_NIGHT, at(2026, 6, 21, 12), null)!;
    assert.equal(noon.theme, 'paper');
    assert.deepEqual(noon.next, { at: at(2026, 6, 21, 20), theme: 'midnight' });
    const late = scheduleAt(DAY_NIGHT, at(2026, 6, 21, 23, 30), null)!;
    assert.equal(late.theme, 'midnight');
    assert.deepEqual(late.next, { at: at(2026, 6, 22, 7), theme: 'paper' });
    // The list's order doesn't matter, only the times.
    assert.equal(scheduleAt([...DAY_NIGHT].reverse(), at(2026, 6, 21, 3), null)!.theme, 'midnight');
  });
});

test('theme schedule: one point is all day; points of one theme never "change"', () => {
  const one = scheduleAt([{ at: '09:00', theme: 'aurora' }], at(2026, 1, 5, 3), null)!;
  assert.equal(one.theme, 'aurora');
  assert.equal(one.next, null);
  assert.ok(one.until > at(2026, 1, 5, 3), 'still rechecked at its point');
  const same = scheduleAt([{ at: '09:00', theme: 'paper' }, { at: '18:00', theme: 'paper' }, { at: '22:00', theme: 'midnight' }], at(2026, 1, 5, 10), null)!;
  assert.deepEqual(same.next, { at: at(2026, 1, 5, 22), theme: 'midnight' }, 'the next change, not the next point');
  assert.equal(same.until, at(2026, 1, 5, 18));
});

test('theme schedule: sunrise and sunset with offsets, for Madrid on the solstices (Europe/Madrid)', () => {
  inTz('Europe/Madrid', () => {
    const s: ThemePoint[] = [{ at: 'sunrise-15', theme: 'paper' }, { at: 'sunset+30', theme: 'midnight' }];
    // 21 June 2026 in Madrid: sunrise 06:44, sunset 21:48 (summer time).
    const dawn = scheduleAt(s, at(2026, 6, 21, 6), MADRID)!;
    assert.equal(dawn.theme, 'midnight');
    near(dawn.next!.at, '06:29');
    assert.equal(dawn.sunGuessed, false);
    const evening = scheduleAt(s, at(2026, 6, 21, 22), MADRID)!;
    assert.equal(evening.theme, 'paper');
    near(evening.next!.at, '22:18');
    assert.equal(scheduleAt(s, at(2026, 6, 21, 22, 30), MADRID)!.theme, 'midnight');
    // 21 December: sunrise 08:33, sunset 17:51 (winter time).
    const winter = scheduleAt(s, at(2026, 12, 21, 12), MADRID)!;
    assert.equal(winter.theme, 'paper');
    near(winter.since, '08:18');
    near(winter.next!.at, '18:21');
  });
});

test('theme schedule: the same place and day on a machine in UTC', () => {
  inTz('UTC', () => {
    const s: ThemePoint[] = [{ at: 'sunrise', theme: 'paper' }, { at: 'sunset', theme: 'midnight' }];
    const r = scheduleAt(s, at(2026, 6, 21, 4), MADRID)!;
    assert.equal(r.theme, 'midnight');
    near(r.next!.at, '04:44');
    near(scheduleAt(s, at(2026, 6, 21, 12), MADRID)!.next!.at, '19:48');
  });
});

test('theme schedule: across the spring clock change, a time stays a wall-clock time', () => {
  inTz('Europe/Madrid', () => {
    // 29 March 2026: 02:00 becomes 03:00.
    const r = scheduleAt(DAY_NIGHT, at(2026, 3, 29, 1), null)!;
    assert.equal(r.theme, 'midnight');
    assert.equal(hhmm(r.next!.at), '07:00');
    assert.equal(r.next!.at - r.since, 10 * 3_600_000, '20:00 to 07:00 is 10 h that night, not 11');
  });
});

test('theme schedule: with no location, sunrise is 07:00 and sunset 20:00; near the poles too', () => {
  const s: ThemePoint[] = [{ at: 'sunrise', theme: 'paper' }, { at: 'sunset-60', theme: 'midnight' }];
  const r = scheduleAt(s, at(2026, 6, 21, 12), null)!;
  assert.equal(r.theme, 'paper');
  assert.equal(r.since, at(2026, 6, 21, 7));
  assert.equal(r.next!.at, at(2026, 6, 21, 19));
  assert.equal(r.sunGuessed, true);
  // Svalbard at midsummer: the sun never sets, the fallback times stand in.
  const polar = scheduleAt(s, at(2026, 6, 21, 12), { latitude: 78.2, longitude: 15.6 })!;
  assert.equal(polar.since, at(2026, 6, 21, 7));
  assert.equal(polar.sunGuessed, false);
  // Only clock times: nothing is guessed.
  assert.equal(scheduleAt(DAY_NIGHT, at(2026, 6, 21, 12), null)!.sunGuessed, false);
});

test('theme schedule: invalid points are skipped; none valid, no schedule', () => {
  const s = [{ at: '25:00', theme: 'paper' }, { at: 'sunset+800', theme: 'paper' }, { at: '08:00', theme: 'nope' }, { theme: 'paper' }, 'x', null, { at: '10:00', theme: 'graphite' }];
  assert.deepEqual(validPoints(s), [{ at: { kind: 'time', minutes: 600 }, theme: 'graphite' }]);
  assert.equal(scheduleAt(s, at(2026, 6, 21, 3), null)!.theme, 'graphite');
  assert.equal(scheduleAt(s.slice(0, 4), at(2026, 6, 21, 3), null), null);
  assert.equal(scheduleAt([], Date.now(), null), null);
  assert.equal(scheduleAt(undefined, Date.now(), null), null);
});

test('theme schedule: a screen\'s own schedule, then its theme, then ink, then the config\'s schedule, then its theme', () => {
  const noon = at(2026, 6, 21, 12);
  const cfg = { theme: 'graphite', themeSchedule: DAY_NIGHT };
  const night: ThemePoint[] = [{ at: '00:00', theme: 'aurora' }];
  assert.deepEqual(pick(themeChoice(cfg, { theme: 'phosphor', themeSchedule: night }, true, noon)), ['aurora', 'screenSchedule']);
  assert.deepEqual(pick(themeChoice(cfg, { theme: 'phosphor' }, true, noon)), ['phosphor', 'screen']);
  assert.deepEqual(pick(themeChoice(cfg, {}, true, noon)), ['ink', 'ink'], 'a screen of few colours keeps its ink theme over the config\'s schedule');
  assert.deepEqual(pick(themeChoice(cfg, {}, false, noon)), ['paper', 'schedule']);
  assert.deepEqual(pick(themeChoice(cfg, null, false, noon)), ['paper', 'schedule']);
  assert.deepEqual(pick(themeChoice({ theme: 'graphite' }, {}, false, noon)), ['graphite', 'config']);
  // A schedule with nothing valid in it: the fixed theme, as without one.
  assert.deepEqual(pick(themeChoice({ theme: 'graphite', themeSchedule: [{ at: 'noon', theme: 'paper' }] }, { themeSchedule: [] }, false, noon)), ['graphite', 'config']);
  assert.deepEqual(pick(themeChoice(cfg, { theme: 'phosphor', themeSchedule: [{ at: 'x', theme: 'aurora' }] }, false, noon)), ['phosphor', 'screen']);
  // Until when it holds: the next point of the schedule in use; a fixed theme, until the config changes.
  assert.equal(themeChoice(cfg, {}, false, noon).until, at(2026, 6, 21, 20));
  assert.equal(themeChoice(cfg, { theme: 'phosphor' }, false, noon).until, null);
});
const pick = (c: ReturnType<typeof themeChoice>) => [c.id, c.from];

test('theme schedule: the clock works a schedule out once per switch point, and again on an edit or a new place', () => {
  const clock = new ThemeClock();
  const a = clock.at(DAY_NIGHT, at(2026, 6, 21, 8), null)!;
  assert.equal(clock.at(DAY_NIGHT, at(2026, 6, 21, 19, 59), null), a, 'the same answer until 20:00');
  const b = clock.at(DAY_NIGHT, at(2026, 6, 21, 20), null)!;
  assert.notEqual(b, a);
  assert.equal(b.theme, 'midnight');
  // A clock that goes back (a test, a corrected clock): worked out again.
  assert.equal(clock.at(DAY_NIGHT, at(2026, 6, 21, 8), null)!.theme, 'paper');
  // An edited copy: worked out again, and the memory stays small.
  for (let h = 0; h < 50; h++) clock.at([{ at: `${String(h % 24).padStart(2, '0')}:00`, theme: 'paper' }], at(2026, 6, 21, 8), null);
  assert.ok((clock as unknown as { memo: Map<string, unknown> }).memo.size <= 8);
  // Sun points: a new place gives new times.
  const sun: ThemePoint[] = [{ at: 'sunrise', theme: 'paper' }, { at: 'sunset', theme: 'midnight' }];
  const here = clock.at(sun, at(2026, 6, 21, 12), MADRID)!;
  const north = clock.at(sun, at(2026, 6, 21, 12), { latitude: 60, longitude: 10 })!;
  assert.notEqual(here.since, north.since);
});
