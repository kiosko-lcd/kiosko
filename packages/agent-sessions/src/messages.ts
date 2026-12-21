/**
 * Messages: what the user tells a session from another program (a panel).
 *
 * `--wait`, as a background hook of Claude Code (`asyncRewake`) on
 * SessionStart and Stop, says it is there in `<messages dir>/<session>.here.json`
 * and waits for `<session>.message.json`. Taking it is a rename, so a message
 * is either delivered once or can be withdrawn, never both: a sender knows
 * which. The folder is the user's alone (0700): a message is an order.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openAsksDir, showHidden } from './asks.ts';
import { defaultSessionsDir } from './paths.ts';

export const MAX_MESSAGE_CHARS = 2000;
/** How long the hook waits by default: a day. Its `timeout` in the settings must not be shorter. */
export const MESSAGE_WAIT_MS = 86_400_000;

/** `<sessions dir>/../messages`. */
export function defaultMessagesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(dirname(defaultSessionsDir(env)), 'messages');
}

/**
 * Where the hook may wait. Not in `claude -p` (`sdk-cli`): it doesn't end while
 * a background hook runs, and a script would hang. The apps are asked for
 * apart: they get the messages, but one that closed Claude Code without a
 * signal would leave it running.
 */
export function mayWait(entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT, apps = false): boolean {
  return entrypoint === 'cli' || (apps && (entrypoint === 'claude-desktop' || entrypoint === 'claude-vscode'));
}

/** Session ids come from outside: one with anything else never becomes a path. */
const ID = /^[\w-]{1,128}$/;
const hereFile = (dir: string, id: string) => join(dir, `${id}.here.json`);
const messageFile = (dir: string, id: string) => join(dir, `${id}.message.json`);

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** Takes the file away; false: it wasn't there, or another took it first. */
function take(path: string): any {
  const mine = `${path}.${process.pid}.taken`;
  try {
    renameSync(path, mine);
  } catch {
    return null;
  }
  const data = readJson(mine);
  rmSync(mine, { force: true });
  return data ?? {};
}

/** Whether something waits for messages for this session. */
export function canReach(id: string, dir = defaultMessagesDir()): boolean {
  const pid = ID.test(id) ? readJson(hereFile(dir, id))?.pid : null;
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Leaves a message. False: nobody waits for it, or the one before is still there. */
export function sendMessage(id: string, text: string, dir = defaultMessagesDir()): boolean {
  const message = showHidden(text).trim().slice(0, MAX_MESSAGE_CHARS);
  if (!message || !canReach(id, dir)) return false;
  try {
    writeFileSync(messageFile(dir, id), JSON.stringify({ message, at: Date.now() }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

/** A message is still there for the session to take. */
export function isPending(id: string, dir = defaultMessagesDir()): boolean {
  return ID.test(id) && existsSync(messageFile(dir, id));
}

/** Takes back a message nobody took. False: it was delivered. */
export function withdrawMessage(id: string, dir = defaultMessagesDir()): boolean {
  return ID.test(id) && take(messageFile(dir, id)) !== null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for a message for this session. Null: none came, a later hook of the session waits now, or the CLI is gone. */
export async function waitForMessage(id: string, dir = defaultMessagesDir(), waitMs = MESSAGE_WAIT_MS, pollMs = 300): Promise<string | null> {
  if (!ID.test(id) || !openAsksDir(dir)) return null;
  const token = randomUUID();
  const parent = process.ppid;
  const until = Date.now() + waitMs;
  // What was left for a hook that is gone is not for this one.
  if (!canReach(id, dir)) withdrawMessage(id, dir);
  const temp = join(dir, `${id}.${process.pid}.tmp`);
  writeFileSync(temp, JSON.stringify({ pid: process.pid, token }), { mode: 0o600 });
  renameSync(temp, hereFile(dir, id));
  const mine = () => readJson(hereFile(dir, id))?.token === token;
  const leave = () => {
    if (mine()) rmSync(hereFile(dir, id), { force: true });
  };
  const quit = () => {
    leave();
    process.exit(0);
  };
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;
  for (const s of signals) process.on(s, quit);
  try {
    while (mine() && Date.now() < until && process.ppid === parent) {
      const m = take(messageFile(dir, id));
      if (typeof m?.message === 'string') return m.message;
      await sleep(pollMs);
    }
    return null;
  } finally {
    for (const s of signals) process.off(s, quit);
    leave();
  }
}

/** What the hook says on stderr, with exit code 2, for Claude Code to go on with it. */
export function messageOutput(message: string): string {
  return `The user sent this message from their Kiosko panel:\n${message}`;
}
