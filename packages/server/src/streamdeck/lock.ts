/** Whether the desktop session is locked, as systemd-logind knows it (GNOME and KDE tell it). */
import { execFile } from 'node:child_process';

const EVERY_MS = 2_000;
const ask = (args: string[]) => new Promise<string>((r) => execFile('loginctl', [...args, '--value'], { timeout: 2000 }, (e, out) => r(e ? '' : out.trim())));

/** `yes`, `no`, or null when it can't be told. */
export async function lockedHint(run = ask, uid = process.getuid!()): Promise<boolean | null> {
  const session = await run(['show-user', String(uid), '-p', 'Display']);
  const hint = session && (await run(['show-session', session, '-p', 'LockedHint']));
  return hint === 'yes' ? true : hint === 'no' ? false : null;
}

/** Looks every two seconds. `locked` is the last that was known: false until then. */
export async function watchLock(read: () => Promise<boolean | null> = lockedHint): Promise<{ readonly locked: boolean; readonly known: boolean }> {
  const first = await read();
  const state = { locked: first ?? false, known: first !== null };
  const look = async () => {
    state.locked = (await read()) ?? state.locked;
    setTimeout(look, EVERY_MS).unref();
  };
  setTimeout(look, EVERY_MS).unref();
  return state;
}
