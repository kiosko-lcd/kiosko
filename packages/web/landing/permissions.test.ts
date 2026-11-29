/**
 * Every kind of permission (the SDK's `PERMISSION_KEYS`: 66's `sources`, 68's
 * `screens`, 70's `env` among them) is shown everywhere permissions are: the
 * store's chips (store-kit `PERMS`) and their words on the site in every
 * language, the editor's chips and their words and help in every language.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LANGUAGES, PERMISSION_KEYS } from '@kiosko/sdk';
import { DICTIONARIES } from '../src/lang/index.ts';
import { PERMS } from '../store-kit/render.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

test('every permission has its store chip and its words on the site, in every language', () => {
  assert.deepEqual(PERMS.map(([k]) => k).sort(), [...PERMISSION_KEYS].sort());
  for (const l of LANGUAGES) {
    const words = JSON.parse(readFileSync(join(here, 'i18n', `${l.id}.json`), 'utf8')) as Record<string, string>;
    for (const k of PERMISSION_KEYS) assert.ok(words[`store-perm-${k}`], `store-perm-${k} in ${l.id}`);
  }
});

test('every permission has its chip in the editor, with its words and help in every language', () => {
  const others = readFileSync(join(here, '..', 'src', 'views', 'Others.tsx'), 'utf8');
  const icons = /const PERMISSION_ICONS[^=]*= \{([^}]*)\}/.exec(others)![1]!;
  assert.deepEqual(icons.split(',').map((x) => x.split(':')[0]!.trim()).filter(Boolean).sort(), [...PERMISSION_KEYS].sort());
  for (const [code, dict] of Object.entries(DICTIONARIES)) {
    for (const k of PERMISSION_KEYS) {
      assert.ok((dict as Record<string, string>)[`perm.${k}`], `perm.${k} in ${code}`);
      assert.ok((dict as Record<string, string>)[`perm.${k}Help`], `perm.${k}Help in ${code}`);
    }
    assert.ok((dict as Record<string, string>)['iso.devices'], `iso.devices in ${code}`);
  }
});
