/**
 * `kiosko streamdeck`: a Stream Deck Mini shows the agents, answers the
 * permission prompts that `agent-sessions-hook --ask` leaves and sends what is
 * said to those where `--wait` runs. A program of its own: it needs no
 * running Kiosko, and takes the whole deck while it runs.
 *
 * With `--voice-model`, one of its keys takes an answer by voice (voice.ts).
 */
import { CANVAS, loadConfig, registerFonts, setFontLocale } from '@kiosko/core';
import { LISTEN_EVERY_MS, answerAsk, listen, readAsks, stopListening, defaultAsksDir } from '@loksly/agent-sessions/asks';
import { pruneZombies, readSessions, type SessionRecord } from '@loksly/agent-sessions';
import { canReach, isPending, sendMessage, withdrawMessage } from '@loksly/agent-sessions/messages';
import type { Graphics } from '@kiosko/sdk';
import { DeckAgents } from './agents.ts';
import { DeckAnswers } from './answer.ts';
import { watchLock } from './lock.ts';
import { DeckPanel } from './panel.ts';
import { findVoice } from './voice.ts';
import { KEYS, KEY_PX, findDeck, openDeck, type Deck } from './mini.ts';

const TICK_MS = 150;
const RETRY_MS = 3_000;
const SESSIONS_MS = 500;
/** An agent that works in silence for longer is gone, and any other in a day's work; one that waits for messages is there. */
const ZOMBIE_MS = 30 * 60_000;
const STALE_MS = 8 * 3600_000;

function liveSessions(now: number): SessionRecord[] {
  const all = readSessions();
  const alive = new Set(pruneZombies(all, now, ZOMBIE_MS, STALE_MS));
  return all.filter((s) => alive.has(s) || canReach(s.session_id));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Paints on the deck the keys whose picture changed. */
export function deckPainter(panel: { readonly look: string; drawKey(g: Graphics, key: number): void }, deck: Pick<Deck, 'setKey'>): () => void {
  const canvas = CANVAS.createCanvas(KEY_PX, KEY_PX);
  const g = canvas.getContext('2d') as unknown as Graphics;
  const last: Buffer[] = [];
  let look: string | null = null;
  return () => {
    if (panel.look === look) return;
    look = panel.look;
    for (let k = 0; k < KEYS; k++) {
      panel.drawKey(g, k);
      const px = Buffer.from(g.getImageData(0, 0, KEY_PX, KEY_PX).data);
      if (last[k]?.equals(px)) continue;
      last[k] = px;
      deck.setKey(k, px);
    }
  };
}

export async function streamDeckCommand(o: { configPath: string; whisper?: string; voiceModel?: string }): Promise<number> {
  if (process.platform !== 'linux') {
    console.error('kiosko streamdeck: only on Linux for now');
    return 1;
  }
  const locale = loadConfig(o.configPath).config.locale;
  registerFonts();
  setFontLocale(locale);
  const dir = defaultAsksDir();
  const found = findVoice({ locale, whisper: o.whisper, model: o.voiceModel, log: (line) => console.error(line) });
  const voice = typeof found === 'string' ? null : found;
  if (typeof found === 'string') console.log(`no microphone key: ${found}`);
  let deck: Deck | null = null;
  let panel: DeckPanel | null = null;
  const lock = await watchLock();
  if (!lock.known) console.log('can\'t tell whether the session is locked: the keys work also then');
  const stop = () => {
    panel?.hush();
    stopListening(dir);
    const black = new Uint8Array(KEY_PX * KEY_PX * 4);
    if (deck) for (let k = 0; k < KEYS; k++) deck.setKey(k, black);
    process.exit(0);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, stop);

  let told = '';
  const say = (line: string) => {
    if (line !== told) console.log(line);
    told = line;
  };
  for (;;) {
    const path = findDeck();
    if (!path) {
      say('no Stream Deck Mini plugged in (other models are not supported yet): waiting for one');
      await sleep(RETRY_MS);
      continue;
    }
    const answers = new DeckAnswers(
      (id, a) => {
        const ok = answerAsk(id, a, dir);
        // Not the words: a log is no place for them.
        console.log(`${new Date().toLocaleTimeString()} ${!ok ? 'already answered' : a.said ? 'deny, by voice' : a.behavior}: ${answers.ask?.project} · ${answers.ask?.tool}`);
        return ok;
      },
      locale,
      voice,
    );
    const agents = new DeckAgents(
      {
        canReach: (id) => canReach(id),
        isPending: (id) => isPending(id),
        withdraw: (id) => withdrawMessage(id),
        send: (id, text) => {
          const ok = sendMessage(id, text);
          console.log(`${new Date().toLocaleTimeString()} ${ok ? 'message to' : 'no way to'} ${sessions.find((s) => s.session_id === id)?.project}`);
          return ok;
        },
      },
      locale,
      voice,
    );
    const keys = (panel = new DeckPanel(answers, agents));
    let sessions: SessionRecord[] = [];
    let readAt = 0;
    let gone = false;
    let paint = () => {};
    try {
      deck = openDeck(path, ({ key, down }) => (down ? keys.press(key, Date.now()) : keys.release(key, Date.now()), paint()), () => (gone = true));
    } catch (e) {
      say(`${path}: ${(e as Error).message}${(e as NodeJS.ErrnoException).code === 'EACCES' ? ' (it needs a udev rule that gives your user the device)' : ''}`);
      await sleep(RETRY_MS);
      continue;
    }
    paint = deckPainter(keys, deck);
    say(`Stream Deck Mini at ${path}: on, with the permission prompts of ${dir}`);
    let beat = 0;
    while (!gone) {
      if (Date.now() - beat >= LISTEN_EVERY_MS) {
        beat = Date.now();
        if (!listen(dir)) {
          console.error(`${dir} belongs to another user`);
          return 1;
        }
      }
      const now = Date.now();
      if (now - readAt >= SESSIONS_MS) {
        readAt = now;
        sessions = liveSessions(now);
      }
      keys.update({ asks: readAsks(dir), sessions, locked: lock.locked }, now);
      paint();
      await sleep(TICK_MS);
    }
    // Unplugged: the hooks don't wait for a deck that isn't there.
    keys.hush();
    deck = null;
    stopListening(dir);
  }
}
