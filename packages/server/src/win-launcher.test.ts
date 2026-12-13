import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureLauncher, exeSubsystem, guiExecutable } from './win-launcher.ts';

/** A minimal PE32+ console program: DOS header, PE header, optional header, a body, and a certificate table at the end. */
function fakeExe(o: { cert?: number; magic?: number } = {}): Uint8Array {
  const pe = 0x80, opt = pe + 24, size = 0x400, cert = o.cert ?? 0;
  const b = new Uint8Array(size + cert);
  const v = new DataView(b.buffer);
  b[0] = 0x4d; b[1] = 0x5a; // MZ
  v.setUint32(0x3c, pe, true);
  v.setUint32(pe, 0x00004550, true); // PE\0\0
  const magic = o.magic ?? 0x20b;
  v.setUint16(opt, magic, true);
  v.setUint32(opt + 64, 0x1234, true); // checksum
  v.setUint16(opt + 68, 3, true); // console
  if (cert) {
    const sec = opt + (magic === 0x20b ? 112 : 96) + 32;
    v.setUint32(sec, size, true);
    v.setUint32(sec + 4, cert, true);
    b.fill(0xcc, size);
  }
  return b;
}

test('guiExecutable: console becomes windowed, the checksum is cleared, the rest is the same', () => {
  const src = fakeExe();
  const out = guiExecutable(src);
  assert.equal(exeSubsystem(src), 3);
  assert.equal(exeSubsystem(out), 2);
  assert.equal(new DataView(out.buffer, out.byteOffset).getUint32(0x80 + 24 + 64, true), 0);
  assert.equal(out.byteLength, src.byteLength);
  assert.equal(exeSubsystem(src), 3, 'the original is left alone');
});

test('guiExecutable: the signature, invalid after the change, is dropped (table and its directory entry)', () => {
  for (const magic of [0x20b, 0x10b]) {
    const out = guiExecutable(fakeExe({ cert: 0x100, magic }));
    assert.equal(out.byteLength, 0x400);
    const sec = 0x80 + 24 + (magic === 0x20b ? 112 : 96) + 32;
    const v = new DataView(out.buffer, out.byteOffset);
    assert.deepEqual([v.getUint32(sec, true), v.getUint32(sec + 4, true)], [0, 0]);
  }
});

test('guiExecutable: refuses what is not a Windows program', () => {
  assert.throws(() => guiExecutable(new TextEncoder().encode('\x7fELF'.padEnd(512, '\0'))), /not a Windows executable/);
});

test('ensureLauncher: made once, again only when node.exe is newer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-launcher-'));
  const node = join(dir, 'node.exe'), to = join(dir, 'sub', 'kioskow.exe');
  writeFileSync(node, fakeExe());
  assert.equal(ensureLauncher(node, to), true);
  assert.equal(exeSubsystem(readFileSync(to)), 2);
  assert.equal(ensureLauncher(node, to), false);
  const later = new Date(Date.now() + 60_000);
  utimesSync(node, later, later);
  assert.equal(ensureLauncher(node, to), true, 'Node updated: the copy follows');
});
