/**
 * Windows: start Kiosko with no console window, and without a script host.
 *
 * A scheduled task (or a Start menu shortcut) that runs `node.exe` opens a
 * console window for as long as Kiosko lives. Kiosko used to hide it with a
 * VBScript run by `wscript.exe`, but Microsoft Defender now takes "a logon task
 * that runs wscript on a .vbs in AppData" for a trojan (Trojan:Win32/Commando.C!ml)
 * and kills `schtasks` as it creates the task.
 *
 * So the launcher is `kioskow.exe`: a copy of node.exe marked as a windowed
 * program (the PE "subsystem" GUI instead of console), the way pythonw.exe is to
 * python.exe. It runs `cli.js launch`, which starts the real `node.exe cli.js
 * start` hidden (CREATE_NO_WINDOW) with its output appended to kiosko.log, and
 * exits. No script, no PowerShell, nothing a scanner reads as a dropper.
 *
 * Dependency-free on purpose: scripts/build-windows-installer.mjs imports it too.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The launcher's file name, next to node.exe in an installed Kiosko. */
export const LAUNCHER_EXE = 'kioskow.exe';

/**
 * `exe` (a Windows program, PE32 or PE32+) as a windowed one: subsystem GUI,
 * no checksum, and no Authenticode signature, which the change would leave
 * invalid (an invalid signature looks worse to a scanner than none).
 */
export function guiExecutable(exe: Uint8Array): Uint8Array {
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const pe = view.getUint32(0x3c, true);
  if (pe + 24 + 96 > exe.byteLength || view.getUint32(pe, true) !== 0x00004550) throw new Error('not a Windows executable');
  const opt = pe + 24;
  const magic = view.getUint16(opt, true);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error('not a Windows executable (unknown optional header)');
  const dirs = opt + (magic === 0x20b ? 112 : 96);
  const security = dirs + 4 * 8; // data directory 4: the certificate table (a file offset, not an RVA)
  const certOff = view.getUint32(security, true);
  const certLen = view.getUint32(security + 4, true);
  // The certificate table is the file's tail when present; anything else is left as it is.
  const out = new Uint8Array(certOff && certOff + certLen === exe.byteLength ? exe.subarray(0, certOff) : exe);
  const w = new DataView(out.buffer, out.byteOffset, out.byteLength);
  w.setUint16(opt + 68, 2, true); // Subsystem: IMAGE_SUBSYSTEM_WINDOWS_GUI
  w.setUint32(opt + 64, 0, true); // CheckSum: only drivers and boot programs need it
  if (out.byteLength !== exe.byteLength) {
    w.setUint32(security, 0, true);
    w.setUint32(security + 4, 0, true);
  }
  return out;
}

/** The subsystem of a Windows program: 2 windowed, 3 console. */
export function exeSubsystem(exe: Uint8Array): number {
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  return view.getUint16(view.getUint32(0x3c, true) + 24 + 68, true);
}

/**
 * Writes `to` from `from` (node.exe) when it's missing or older than node.exe
 * (Node was updated). Returns whether it wrote it.
 */
export function ensureLauncher(from: string, to: string): boolean {
  if (existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs) return false;
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, guiExecutable(readFileSync(from)));
  return true;
}

/**
 * Starts `node <execArgv> <cli> start <args>` detached, without a window, its
 * output appended to `log`.
 */
export function startHidden(o: { node: string; execArgv?: string[]; cli: string; args?: string[]; log: string }): void {
  mkdirSync(dirname(o.log), { recursive: true });
  const fd = openSync(o.log, 'a');
  spawn(o.node, [...(o.execArgv ?? []), o.cli, 'start', ...(o.args ?? [])], { detached: true, windowsHide: true, stdio: ['ignore', fd, fd] }).unref();
}
