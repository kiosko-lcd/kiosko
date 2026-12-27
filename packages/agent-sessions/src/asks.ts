/**
 * Asks: a permission prompt that another program (a touch panel) may answer.
 *
 * With `--ask`, the hook of a PermissionRequest writes what the agent wants to
 * run to `<asks dir>/<id>.ask.json` and waits for `<id>.answer.json`. The
 * CLI's own prompt is on the terminal meanwhile, and whichever answers first
 * wins, so waiting here never blocks anyone.
 *
 * What it must not do, whatever fails, is allow something nobody allowed:
 *
 *   - no answer, a broken one or one for another ask: the hook says nothing
 *     and the terminal decides;
 *   - an ask is only `complete` when its text is all there is to it. Cut,
 *     with a secret hidden or from a tool whose answer is more than yes or no,
 *     it isn't, and it can be denied from a panel but not allowed;
 *   - characters that don't show, or that reorder the ones around them, are
 *     written out (`\u{202e}`): what is read is what would run;
 *   - the folder must be the user's alone (0700).
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { defaultSessionsDir } from './paths.ts';
import { adapterFor } from './providers.ts';
import { redact } from './redact.ts';

export const ASK_VERSION = 1;
/** Longest text an ask carries; a longer one is cut, and not `complete`. */
export const MAX_ASK_CHARS = 4000;
/** How long the hook waits by default: under the 600 s Claude Code gives a hook. */
export const ASK_WAIT_MS = 570_000;
/** A panel that can show asks says so this often, and counts as gone after this long. */
export const LISTEN_EVERY_MS = 5_000;
export const LISTEN_STALE_MS = 15_000;

/** Longest instruction that may go with a Deny. */
export const MAX_SAID_CHARS = 1000;

export type AskBehavior = 'allow' | 'deny';

export interface AskAnswer {
  behavior: AskBehavior;
  /** With `deny`: what the user wants instead, in their words. */
  said?: string;
}

export interface Ask {
  askVersion: typeof ASK_VERSION;
  id: string;
  session_id: string;
  provider: string;
  /** Basename of `cwd`. */
  project: string;
  cwd: string;
  tool: string;
  /** What it wants to run, whole, with its line breaks. */
  text: string;
  /** `text` is everything there is to know: it may be allowed from what it says. */
  complete: boolean;
  /** ms epoch. */
  asked: number;
  expires: number;
}

/** Tools whose prompt is a question or a plan: yes or no is not an answer to them. */
const NOT_YES_OR_NO = new Set(['AskUserQuestion', 'ExitPlanMode']);

/** `<sessions dir>/../asks`. */
export function defaultAsksDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(dirname(defaultSessionsDir(env)), 'asks');
}

const askFile = (dir: string, id: string) => join(dir, `${id}.ask.json`);
const answerFile = (dir: string, id: string) => join(dir, `${id}.answer.json`);
/** One per process: a panel that stops must not speak for another that goes on. */
const LISTENING = 'listening-';
const listeningFile = (dir: string) => join(dir, `${LISTENING}${process.pid}`);
/** Ids are ours (`randomUUID`): anything else never becomes a path. */
const ID = /^[0-9a-f-]{36}$/;

/** Writes out what would not be seen: control and invisible characters, bidi marks, odd spaces. Line breaks stay. */
export function showHidden(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[^\n\P{Cc}]|[\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/gu, (c) => (c === '\t' ? '\\t' : `\\u{${c.codePointAt(0)!.toString(16)}}`));
}

/** The text of a tool call: its command first, then every other input. Bash's `description` is the model's word, not what runs: left out. */
export function askText(tool: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) return input === undefined ? '' : String(input);
  const { command, ...rest } = input as Record<string, unknown>;
  if (tool === 'Bash') delete rest.description;
  const lines = Object.entries(rest).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
  if (command !== undefined) lines.unshift(typeof command === 'string' ? command : JSON.stringify(command));
  return lines.join('\n');
}

/** The ask of a PermissionRequest; null when it isn't one, or can't be answered with yes or no. */
export function askFrom(provider: string, data: Record<string, any>, now: number, waitMs = ASK_WAIT_MS, cwd = process.cwd()): Ask | null {
  const e = adapterFor(provider).normalize(data, cwd);
  if (e.event !== 'PermissionRequest' || !e.tool || NOT_YES_OR_NO.has(e.tool)) return null;
  const raw = askText(e.tool, e.toolInput);
  const safe = redact(raw);
  const shown = showHidden(safe);
  const cut = shown.length > MAX_ASK_CHARS;
  return {
    askVersion: ASK_VERSION,
    id: randomUUID(),
    session_id: e.sessionId,
    provider: adapterFor(provider).name,
    project: showHidden(basename(e.cwd)),
    cwd: e.cwd,
    tool: showHidden(e.tool),
    text: cut ? `${shown.slice(0, MAX_ASK_CHARS)}…` : shown,
    complete: raw.trim() !== '' && safe === raw && !cut,
    asked: now,
    expires: now + waitMs,
  };
}

/** The asks folder, made if missing, for this user alone; false when it is somebody else's or others can write in it. */
export function openAsksDir(dir: string): boolean {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') return true;
  if (statSync(dir).uid !== process.getuid!()) return false;
  chmodSync(dir, 0o700);
  return true;
}

function writeAtomic(path: string, data: unknown): void {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
  renameSync(temp, path);
}

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function listeners(dir: string): [string, number][] {
  try {
    return readdirSync(dir).filter((n) => n.startsWith(LISTENING)).map((n) => [n, statSync(join(dir, n), { throwIfNoEntry: false })?.mtimeMs ?? 0]);
  } catch {
    return [];
  }
}

/** A panel says it is there to show asks (call it every `LISTEN_EVERY_MS`). */
export function listen(dir = defaultAsksDir()): boolean {
  if (!openAsksDir(dir)) return false;
  writeFileSync(listeningFile(dir), '', { mode: 0o600 });
  // Those of panels that were killed.
  for (const [name, at] of listeners(dir)) if (Date.now() - at > 10 * LISTEN_STALE_MS) rmSync(join(dir, name), { force: true });
  return true;
}

export function stopListening(dir = defaultAsksDir()): void {
  rmSync(listeningFile(dir), { force: true });
}

export function isListening(dir = defaultAsksDir(), now = Date.now()): boolean {
  return listeners(dir).some(([, at]) => now - at < LISTEN_STALE_MS);
}

function isAsk(x: any): x is Ask {
  return !!x && x.askVersion === ASK_VERSION && ID.test(x.id) && ['session_id', 'provider', 'project', 'tool', 'text'].every((k) => typeof x[k] === 'string') && typeof x.complete === 'boolean' && typeof x.asked === 'number' && typeof x.expires === 'number';
}

/** The asks waiting for an answer, the oldest first. Those past their time (a hook that was killed) are deleted. */
export function readAsks(dir = defaultAsksDir(), now = Date.now()): Ask[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const asks: Ask[] = [];
  for (const name of names) {
    if (!name.endsWith('.ask.json')) continue;
    const ask = readJson(join(dir, name));
    if (!isAsk(ask) || name !== `${ask.id}.ask.json`) continue;
    if (now >= ask.expires) dropAsk(dir, ask.id);
    else if (!existsSync(answerFile(dir, ask.id))) asks.push(ask);
  }
  return asks.sort((a, b) => a.asked - b.asked || a.id.localeCompare(b.id));
}

/** An answer that may be taken for this ask; null for anything else. An Allow carries no words: they would go unheard. */
function validAnswer(ask: Ask, a: any): AskAnswer | null {
  if (a?.behavior === 'allow') return ask.complete && a.said === undefined ? { behavior: 'allow' } : null;
  if (a?.behavior !== 'deny') return null;
  const said = typeof a.said === 'string' ? showHidden(a.said).trim().slice(0, MAX_SAID_CHARS) : '';
  return said ? { behavior: 'deny', said } : { behavior: 'deny' };
}

/** Answers an ask. False when it is gone, was answered already, or is to be allowed without being `complete`. */
export function answerAsk(id: string, answer: AskAnswer, dir = defaultAsksDir(), now = Date.now()): boolean {
  if (!ID.test(id)) return false;
  const ask = readJson(askFile(dir, id));
  if (!isAsk(ask) || ask.id !== id || now >= ask.expires) return false;
  const valid = validAnswer(ask, answer);
  if (!valid) return false;
  try {
    // `wx`: two panels answering at once, the first one counts.
    writeFileSync(answerFile(dir, id), JSON.stringify({ id, ...valid, at: now }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

function dropAsk(dir: string, id: string): void {
  rmSync(askFile(dir, id), { force: true });
  rmSync(answerFile(dir, id), { force: true });
}

/**
 * Takes away the asks the terminal answered: the CLI doesn't tell the hook
 * that is waiting. The tool ran (an ask with its same text), or the turn or the session is
 * over (all of the session's).
 */
export function settleAsks(provider: string, data: Record<string, any>, dir = defaultAsksDir(), now = Date.now()): void {
  const e = adapterFor(provider).normalize(data, process.cwd());
  const ran = e.event === 'PostToolUse' || e.event === 'PostToolUseFailure';
  if (!ran && !['Stop', 'UserPromptSubmit', 'SessionEnd'].includes(e.event)) return;
  const mine = readAsks(dir, now).filter((a) => a.session_id === e.sessionId);
  if (!mine.length) return;
  const like = ran ? askFrom(provider, { ...data, hook_event_name: 'PermissionRequest', event: undefined, type: undefined }, now) : null;
  const done = ran ? mine.filter((a) => a.tool === like?.tool && a.text === like.text).slice(0, 1) : mine;
  for (const a of done) dropAsk(dir, a.id);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Puts the ask where the panels see it and waits. Null: nobody answered here
 * (no panel, no answer in time, the terminal did, Kiosko stopped).
 */
export async function waitForAnswer(ask: Ask, dir = defaultAsksDir(), pollMs = 150): Promise<AskAnswer | null> {
  if (!isListening(dir) || !openAsksDir(dir)) return null;
  writeAtomic(askFile(dir, ask.id), ask);
  const drop = () => dropAsk(dir, ask.id);
  const quit = () => {
    drop();
    process.exit(0);
  };
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;
  for (const s of signals) process.on(s, quit);
  try {
    while (Date.now() < ask.expires && existsSync(askFile(dir, ask.id)) && isListening(dir)) {
      const a = readJson(answerFile(dir, ask.id));
      const valid = a?.id === ask.id ? validAnswer(ask, a) : null;
      if (valid) return valid;
      await sleep(pollMs);
    }
    return null;
  } finally {
    for (const s of signals) process.off(s, quit);
    drop();
  }
}

/**
 * What the hook prints for Claude Code to take the answer. "The user said" is
 * how Claude Code itself passes on what is typed when a prompt is rejected:
 * worded otherwise, or in another language, the agent takes it for a tool's output
 * and doesn't follow it. It still answers in the language of what was said.
 */
export function decisionOutput({ behavior, said }: AskAnswer): string {
  const message = said ? `The user doesn't want to run this. To tell you how to proceed, the user said:\n${said}` : 'The user denied this from their Kiosko panel.';
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: behavior === 'allow' ? { behavior } : { behavior, message } },
  });
}
