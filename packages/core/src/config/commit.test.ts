import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalize } from './normalize.ts';
import { commitConfig, onConfigCommit, type ConfigCommit } from './store.ts';

test('commitConfig writes the config as saveConfig does, then tells every listener who committed it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-commit-'));
  const file = join(dir, 'config.json');
  const heard: { commit: ConfigCommit; onDisk: unknown }[] = [];
  const off = onConfigCommit((commit) => heard.push({ commit, onDisk: JSON.parse(readFileSync(commit.path, 'utf8')) }));
  const second: string[] = [];
  const off2 = onConfigCommit((c) => second.push(c.by.kind));
  try {
    const first = normalize({ theme: 'paper' });
    const c = commitConfig(first, { path: file, by: { kind: 'cli', command: 'config import' } });
    assert.deepEqual(c, { config: first, path: file, by: { kind: 'cli', command: 'config import' } });
    assert.equal(heard.length, 1);
    assert.equal(heard[0]!.commit.config, first, 'the very config committed');
    assert.equal((heard[0]!.onDisk as { theme: string }).theme, 'paper', 'written before the listeners hear of it');
    assert.equal(existsSync(`${file}.bak`), false);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);

    commitConfig(normalize({ theme: 'ink' }), { path: file, by: { kind: 'editor', tab: 'tab-1' } });
    assert.equal(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).theme, 'paper', 'the previous one kept');
    assert.deepEqual(heard.map((h) => h.commit.by), [{ kind: 'cli', command: 'config import' }, { kind: 'editor', tab: 'tab-1' }]);
    assert.deepEqual(second, ['cli', 'editor'], 'every listener, in order');

    off();
    commitConfig(normalize({}), { path: file, by: { kind: 'plugin', id: 'x', change: 'enabled' } });
    assert.equal(heard.length, 2, 'not after it stopped listening');
    assert.equal(second.length, 3);
  } finally {
    off();
    off2();
    rmSync(dir, { recursive: true, force: true });
  }
});
