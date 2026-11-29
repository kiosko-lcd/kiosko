import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { FileDevice } from './devices.ts';
import { makeDirSync, pseudoFsDir } from './pseudo-fs.ts';

// Nothing here makes a folder under /proc or /sys: every mkdir is a spy that throws.
// (On Node 22 and 24 a real recursive mkdir under /proc never returns.)
const linux = platform() === 'linux';
// POSIX paths: on Windows `/proc` resolves to `D:\\proc`, and the guard does nothing there anyway.
const posix = platform() !== 'win32';
const spy = () => {
  const calls: string[] = [];
  return {
    calls,
    mkdir: (d: string) => {
      calls.push(d);
      throw new Error(`mkdir called for ${d}`);
    },
  };
};

test('/proc and /sys, and what is in them, are refused by name', { timeout: 10_000, skip: !posix && 'POSIX paths' }, () => {
  for (const d of ['/proc', '/proc/kiosko-test', '/proc/self/kiosko-test', '/sys', '/sys/kiosko-test/a/b', '/proc/../proc/kiosko-test']) {
    const hit = pseudoFsDir(d, { platform: 'linux' });
    assert.ok(hit, d);
    assert.equal(hit.fs, d.startsWith('/sys') ? 'sysfs' : 'proc', d);
  }
  for (const d of ['/process', '/system/x', '/tmp/proc', '/home/u/sys']) assert.equal(pseudoFsDir(d, { platform: 'linux', exists: () => false, statfsType: () => 0xef53 }), null, d);
});

test('on Windows nothing is refused', () => {
  assert.equal(pseudoFsDir('/proc/x', { platform: 'win32' }), null);
});

test('a symlink to /proc on the way, or a procfs mounted elsewhere, is refused too', { timeout: 10_000, skip: !linux && 'Linux only' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'kiosko-pseudo-'));
  try {
    symlinkSync('/proc', join(base, 'link'));
    const hit = pseudoFsDir(join(base, 'link', 'kiosko-test', 'deeper'));
    assert.ok(hit);
    assert.equal(hit.fs, 'proc');
    assert.equal(hit.real, '/proc/kiosko-test/deeper');
    // By filesystem type: a procfs at some other path (a container's /host/proc).
    const elsewhere = join(base, 'host-proc');
    assert.equal(pseudoFsDir(join(elsewhere, 'x')), null);
    assert.equal(pseudoFsDir(join(elsewhere, 'x'), { statfsType: (p) => (p === base ? 0x9fa0 : 0xef53) })?.fs, 'proc');
    assert.equal(pseudoFsDir(join(elsewhere, 'x'), { statfsType: () => 0x62656572 })?.fs, 'sysfs');
    // The real /proc, by its type (where statfs says so).
    assert.equal(pseudoFsDir('/proc/kiosko-test', { realpath: (p) => p })?.fs, 'proc');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('makeDirSync never calls mkdir for /proc or /sys, and does elsewhere', { timeout: 10_000 }, () => {
  const s = spy();
  for (const d of posix ? ['/proc/kiosko-test', '/sys/kiosko-test'] : []) {
    assert.throws(
      () => makeDirSync(d, {}, { platform: 'linux', mkdir: s.mkdir }),
      (e: Error & { code?: string }) => e.code === 'pseudoFs' && e.message.includes(d),
    );
  }
  assert.deepEqual(s.calls, []);
  const base = mkdtempSync(join(tmpdir(), 'kiosko-pseudo-'));
  try {
    const made: string[] = [];
    makeDirSync(join(base, 'a', 'b'), {}, { mkdir: (d) => made.push(d) });
    assert.deepEqual(made, [join(base, 'a', 'b')]);
    // A folder that exists: nothing to make.
    makeDirSync(base, {}, { mkdir: s.mkdir });
    assert.deepEqual(s.calls, []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('a file screen in /proc or /sys says so on its status and makes no folder', { timeout: 10_000, skip: !linux && 'Linux only' }, async () => {
  const jpeg = createCanvas(4, 4).toBuffer('image/jpeg');
  for (const [dir, fs] of [['/proc/kiosko-test', 'proc'], ['/sys/kiosko-test', 'sysfs'], ['/proc/self/kiosko-test/frames', 'proc']] as const) {
    const s = spy();
    const dev = new FileDevice({ driver: 'file', dir }, { mkdir: s.mkdir });
    // Up front, before any frame.
    assert.equal(dev.status.ok, false, dir);
    assert.equal(dev.status.code, 'fileSystemDir', dir);
    assert.deepEqual(dev.status.params, { dir, fs });
    assert.ok(dev.status.message.startsWith(`cannot write in ${dir}: `), dev.status.message);
    // And after one: the same words, nothing counted, no mkdir.
    await dev.send(jpeg);
    assert.equal(dev.status.code, 'fileSystemDir', dir);
    assert.equal(dev.status.framesSent, 0);
    assert.deepEqual(s.calls, [], dir);
    dev.close();
  }
  // Through a symlink in a normal folder: the same.
  const base = mkdtempSync(join(tmpdir(), 'kiosko-pseudo-'));
  try {
    symlinkSync('/proc', join(base, 'frames'));
    const s = spy();
    const dev = new FileDevice({ driver: 'file', dir: join(base, 'frames', 'kiosko-test') }, { mkdir: s.mkdir });
    await dev.send(jpeg);
    assert.equal(dev.status.code, 'fileSystemDir');
    assert.deepEqual(s.calls, []);
    dev.close();
    // A symlink that turns to /proc after the screen opened: caught where the folder is made.
    const later = join(base, 'later');
    const dev2 = new FileDevice({ driver: 'file', dir: join(later, 'kiosko-test') }, { mkdir: s.mkdir });
    assert.equal(dev2.status.code, 'fileWriting');
    symlinkSync('/proc', later);
    await dev2.send(jpeg);
    assert.equal(dev2.status.code, 'fileSystemDir');
    assert.deepEqual(s.calls, []);
    dev2.close();
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
