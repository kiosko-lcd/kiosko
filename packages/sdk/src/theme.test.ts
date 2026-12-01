import assert from 'node:assert/strict';
import { test } from 'node:test';
import { THEMES, isDarkTheme } from './theme.ts';

test('isDarkTheme: by the background, for every built-in theme', () => {
  assert.deepEqual(
    THEMES.map((t) => [t.id, isDarkTheme(t)]),
    [['midnight', true], ['graphite', true], ['aurora', true], ['phosphor', true], ['paper', false], ['ink', false]],
  );
  assert.equal(isDarkTheme({ colors: { ...THEMES[0]!.colors, bg: '#808080' } }), false, 'mid gray reads as light');
});
