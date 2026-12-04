// The viewer's sounds (packages/web/src/viewer/sound.ts) and the reception page's words and tickets
// (packages/web/src/call): what can run without a browser. The real browser is the sandbox check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCue } from '../../web/src/viewer/client.ts';
import { CHIME_NOTES, SoundPlayer, chimeLength, pickVoice } from '../../web/src/viewer/sound.ts';
import { CALL_LANGS, callTexts, fill, numberOf, ticket } from '../../web/src/call/texts.ts';

test('viewer: a CUE is taken only with something to play, its language a tag, its volume 0-100', () => {
  assert.deepEqual(readCue({ chime: 'dingdong', say: ' Turno A 42 ', lang: 'es', vol: 40 }), { chime: 'dingdong', say: 'Turno A 42', lang: 'es', volume: 40 });
  assert.deepEqual(readCue({ chime: 'siren', say: 'Hi', lang: 'x"><script>', vol: 400 }), { chime: null, say: 'Hi', lang: 'en', volume: 100 });
  assert.equal(readCue({ chime: null, say: '  ' }), null);
  assert.equal(readCue({}), null);
  assert.equal(readCue({ say: 'a'.repeat(900) })!.say!.length, 200);
});

test('viewer: the voice for a language, its region or none; Chinese by its script', () => {
  const voices = [{ lang: 'en-US' }, { lang: 'es_ES' }, { lang: 'zh-CN' }, { lang: 'zh-TW' }, { lang: 'de-DE' }];
  assert.equal(pickVoice(voices, 'es-ES'), 1);
  assert.equal(pickVoice(voices, 'es'), 1);
  assert.equal(pickVoice(voices, 'zh-HK'), 3, 'traditional');
  assert.equal(pickVoice(voices, 'zh-CN'), 2);
  assert.equal(pickVoice(voices, 'fr'), -1);
  assert.equal(pickVoice([{ lang: 'zh-CN' }], 'zh-TW'), 0, 'better a Chinese voice than none');
});

test('viewer: the chimes are a few short notes, made in the page', () => {
  for (const [name, notes] of Object.entries(CHIME_NOTES)) {
    assert.ok(notes.length > 0 && notes.length <= 4, name);
    assert.ok(chimeLength(name as keyof typeof CHIME_NOTES) <= 2.5, name);
    for (const n of notes) assert.ok(n.f > 200 && n.f < 4000 && n.gain <= 1, name);
  }
});

/** A browser's audio and speech, enough to see what the player does with them. */
function fakeBrowser(running: boolean) {
  const played: { f: number; at: number }[] = [];
  const said: { text: string; lang: string; volume: number; voice: unknown }[] = [];
  const locked: boolean[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect: (x: unknown) => x });
  const ctx = {
    state: running ? 'running' : 'suspended',
    currentTime: 0,
    destination: {},
    resumed: 0,
    resume() {
      this.resumed++;
      this.state = 'running';
      return Promise.resolve();
    },
    createGain: () => ({ ...node(), gain: param() }),
    createOscillator: () => {
      const o = { ...node(), type: 'sine', frequency: param(), start: (at: number) => played.push({ f: o.frequency.value, at }), stop() {} };
      return o;
    },
  };
  class Utterance {
    text: string;
    lang = '';
    volume = 1;
    rate = 1;
    voice: unknown = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  const speech = {
    getVoices: () => [{ lang: 'es-ES', name: 'Lucía' }],
    speak(u: Utterance) {
      said.push({ text: u.text, lang: u.lang, volume: u.volume, voice: u.voice });
      setTimeout(() => u.onend?.(), 5);
    },
  };
  const player = new SoundPlayer({ audio: () => ctx as never, speech: speech as never, Utterance: Utterance as never, onLocked: (l) => locked.push(l) });
  return { player, ctx, played, said, locked };
}

test('viewer: nothing plays before a touch; the cue waits, the page asks for one, and the touch plays it', async () => {
  const b = fakeBrowser(false);
  assert.equal(b.player.locked, true);
  b.player.play({ chime: 'dingdong', say: 'Turno A 42, consulta 3', lang: 'es', volume: 50 });
  assert.deepEqual(b.locked, [true]);
  assert.equal(b.played.length, 0);
  assert.equal(b.said.length, 0);
  b.player.unlock();
  assert.equal(b.ctx.resumed, 1);
  assert.deepEqual(b.locked, [true, false]);
  // The touch opens speech with a silent sentence, then the chime's notes, then the sentence.
  assert.deepEqual(b.said[0], { text: ' ', lang: '', volume: 0, voice: null });
  assert.deepEqual(b.played.map((n) => n.f), CHIME_NOTES.dingdong.map((n) => n.f));
  await new Promise((r) => setTimeout(r, chimeLength('dingdong') * 1000));
  assert.deepEqual(b.said[1], { text: 'Turno A 42, consulta 3', lang: 'es', volume: 0.5, voice: { lang: 'es-ES', name: 'Lucía' } });
});

test('viewer: a browser that lets it play (a kiosk with autoplay) plays at once, one cue after another', async () => {
  const b = fakeBrowser(true);
  assert.equal(b.player.locked, false);
  b.player.play({ chime: null, say: 'Uno', lang: 'es', volume: 100 });
  b.player.play({ chime: null, say: 'Dos', lang: 'es', volume: 100 });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(b.said.map((s) => s.text), ['Uno', 'Dos']);
  assert.deepEqual(b.locked, []);
  // Volume 0: nothing at all.
  b.player.play({ chime: 'ding', say: 'Tres', lang: 'es', volume: 0 });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(b.played, []);
  assert.equal(b.said.length, 2);
});

test('reception page: the same words in every language, with the same placeholders; tickets numbered', () => {
  const en = callTexts('en');
  const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const lang of CALL_LANGS) {
    const tx = callTexts(lang);
    assert.deepEqual(Object.keys(tx).sort(), Object.keys(en).sort(), lang);
    for (const k of Object.keys(en) as (keyof typeof en)[]) assert.deepEqual(holes(tx[k]), holes(en[k]), `${lang} ${k}`);
  }
  assert.equal(fill(en.called, { id: 'A-042', to: 'Room 3' }), 'Called A-042 to Room 3.');
  assert.equal(ticket('A', 42), 'A-042');
  assert.equal(ticket(' ', 7), '007');
  assert.equal(ticket('B', 1234), 'B-1234');
  assert.equal(numberOf('A-042'), 42);
  assert.equal(numberOf('Box'), null);
});
