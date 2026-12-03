import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RISES_IN, THEMES, inkTheme, isDarkTheme, risesRed, themeById, withTrend } from './theme.ts';

test('isDarkTheme: by the background, for every built-in theme', () => {
  assert.deepEqual(
    THEMES.map((t) => [t.id, isDarkTheme(t)]),
    [['midnight', true], ['graphite', true], ['aurora', true], ['phosphor', true], ['paper', false], ['ink', false]],
  );
  assert.equal(isDarkTheme({ colors: { ...THEMES[0]!.colors, bg: '#808080' } }), false, 'mid gray reads as light');
});

test('up and down: every theme has them, apart from the semaphore; one-ink themes use the ink and leave it to the arrow', () => {
  for (const t of THEMES) {
    assert.match(t.colors.up, /^#[0-9A-F]{6}$/, t.id);
    assert.match(t.colors.down, /^#[0-9A-F]{6}$/, t.id);
    if (t.id !== 'ink') assert.notEqual(t.colors.up, t.colors.down, t.id);
  }
  assert.deepEqual([themeById('ink').colors.up, themeById('ink').colors.down], ['#000000', '#000000']);
  assert.deepEqual([inkTheme({ kind: 'gray', levels: 4 }).colors.up, inkTheme({ kind: 'gray', levels: 4 }).colors.down], ['#000000', '#000000']);
  // On a palette (Spectra 6), the palette's own green and red.
  const six = inkTheme({ kind: 'palette', colors: ['#000000', '#FFFFFF', '#C8281E', '#E6C800', '#1E3C9B', '#28783C'] });
  assert.deepEqual([six.colors.up, six.colors.down], ['#28783C', '#C8281E']);
});

test('risesIn: auto is red in Chinese, Japanese and Korean, green elsewhere; green and red say so whatever the language', () => {
  assert.deepEqual([...RISES_IN], ['auto', 'green', 'red']);
  for (const l of ['zh-Hant', 'zh-Hans', 'zh-TW', 'zh_CN', 'ja', 'ja-JP', 'ko-KR', 'ZH-hk']) assert.equal(risesRed('auto', l), true, l);
  for (const l of ['en', 'es', 'de', 'en-US', 'fr-FR', '']) assert.equal(risesRed('auto', l), false, l);
  assert.equal(risesRed(undefined, 'zh-Hant'), true, 'missing is auto');
  assert.equal(risesRed('purple', 'zh-Hant'), true, 'unknown is auto');
  assert.equal(risesRed('green', 'zh-Hant'), false);
  assert.equal(risesRed('red', 'es'), true);
});

test('withTrend: up and down swapped and nothing else, the same object each time, the theme itself when rises are green', () => {
  const t = themeById('midnight');
  assert.equal(withTrend(t, false), t);
  const red = withTrend(t, true);
  assert.deepEqual([red.colors.up, red.colors.down], [t.colors.down, t.colors.up]);
  assert.equal(red.id, t.id);
  assert.deepEqual({ ...red.colors, up: t.colors.up, down: t.colors.down }, t.colors);
  assert.equal(withTrend(t, true), red, 'cached: tile caches keyed by it keep working');
  assert.equal(t.colors.up, '#3FCB7E', 'the theme itself is left as it was');
});
