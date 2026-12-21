/**
 * `kiosko streamdeck`: a Stream Deck Mini answers the permission prompts that
 * `agent-sessions-hook --ask` leaves. A program of its own: it needs no
 * running Kiosko, and takes the whole deck while it runs.
 */
import { CANVAS, loadConfig, registerFonts, setFontLocale } from '@kiosko/core';
import { LISTEN_EVERY_MS, answerAsk, listen, readAsks, stopListening, defaultAsksDir } from '@loksly/agent-sessions/asks';
import type { Graphics } from '@kiosko/sdk';
import { DeckAnswers } from './answer.ts';
import { KEYS, KEY_PX, findDeck, openDeck, type Deck } from './mini.ts';

const TICK_MS = 150;
const RETRY_MS = 3_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Paints on the deck the keys whose picture changed. */
export function deckPainter(answers: DeckAnswers, deck: Pick<Deck, 'setKey'>): () => void {
  const canvas = CANVAS.createCanvas(KEY_PX, KEY_PX);
  const g = canvas.getContext('2d') as unknown as Graphics;
  const last: Buffer[] = [];
  let look: string | null = null;
  return () => {
    if (answers.look === look) return;
    look = answers.look;
    for (let k = 0; k < KEYS; k++) {
      answers.drawKey(g, k);
      const px = Buffer.from(g.getImageData(0, 0, KEY_PX, KEY_PX).data);
      if (last[k]?.equals(px)) continue;
      last[k] = px;
      deck.setKey(k, px);
    }
  };
}

export async function streamDeckCommand(o: { configPath: string }): Promise<number> {
  if (process.platform !== 'linux') {
    console.error('kiosko streamdeck: only on Linux for now');
    return 1;
  }
  const locale = loadConfig(o.configPath).config.locale;
  registerFonts();
  setFontLocale(locale);
  const dir = defaultAsksDir();
  let deck: Deck | null = null;
  const stop = () => {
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
    const answers = new DeckAnswers((id, as) => {
      const ok = answerAsk(id, as, dir);
      console.log(`${new Date().toLocaleTimeString()} ${ok ? as : 'already answered'}: ${answers.ask?.project} · ${answers.ask?.tool}`);
      return ok;
    }, locale);
    let gone = false;
    let paint = () => {};
    try {
      deck = openDeck(path, (key) => (answers.press(key, Date.now()), paint()), () => (gone = true));
    } catch (e) {
      say(`${path}: ${(e as Error).message}${(e as NodeJS.ErrnoException).code === 'EACCES' ? ' (it needs a udev rule that gives your user the device)' : ''}`);
      await sleep(RETRY_MS);
      continue;
    }
    paint = deckPainter(answers, deck);
    say(`Stream Deck Mini at ${path}: waiting for permission prompts in ${dir}`);
    let beat = 0;
    while (!gone) {
      if (Date.now() - beat >= LISTEN_EVERY_MS) {
        beat = Date.now();
        if (!listen(dir)) {
          console.error(`${dir} belongs to another user`);
          return 1;
        }
      }
      answers.update(readAsks(dir), Date.now());
      paint();
      await sleep(TICK_MS);
    }
    // Unplugged: the hooks don't wait for a deck that isn't there.
    deck = null;
    stopListening(dir);
  }
}
