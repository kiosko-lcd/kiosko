import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerFonts } from '@kiosko/core';
import { askFrom, type Ask } from '@loksly/agent-sessions/asks';
import { ALLOW, ARMED_MS, DENY, DeckAnswers, MIC } from './answer.ts';
import { HINT_MS, MIN_SPEECH_MS } from './dictation.ts';
import { KEY_CELLS, KEY_LINES, MAX_PAGES, SETTLE_MS, deckPages } from './keys.ts';
import { KEY_PX, findDeck, keyBmp, keyChanges, keyReports } from './mini.ts';
import { deckPainter } from './streamdeck-cli.ts';
import { MAX_SPEECH_MS, cleanTranscript, findVoice, isSilence, localVoice, onPath, recorder, wav, type Voice } from './voice.ts';

const ask = (command: string): Ask => askFrom('claude', { session_id: 's', cwd: '/w/repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command } }, 0)!;
function setup(...commands: string[]) {
  return setupVoice(null, commands);
}
function setupVoice(voice: Voice | null, commands: string[], clock = () => 0) {
  const asks = commands.map(ask);
  const sent: string[] = [];
  const d = new DeckAnswers((id, a) => (sent.push(`${a.behavior} ${asks.find((x) => x.id === id)!.text.slice(0, 20)}${a.said ? `: ${a.said}` : ''}`), true), 'es', voice, clock);
  d.update(asks, 0);
  return { d, asks, sent };
}
const T = SETTLE_MS;

test('mini: finds the deck by its USB ids, and only that one', { skip: process.platform === 'win32' }, (t) => {
  const sys = mkdtempSync(join(tmpdir(), 'hidraw-'));
  t.after(() => rmSync(sys, { recursive: true, force: true }));
  const put = (n: string, id: string) => {
    mkdirSync(join(sys, n, 'device'), { recursive: true });
    writeFileSync(join(sys, n, 'device', 'uevent'), `DRIVER=hid-generic\nHID_ID=${id}\n`);
  };
  put('hidraw0', '0003:0000046D:0000C52B');
  put('hidraw1', '0003:00000FD9:0000006D');
  assert.equal(findDeck(sys, '/dev'), null, 'another Stream Deck speaks otherwise');
  put('hidraw2', '0003:00000FD9:00000063');
  assert.equal(findDeck(sys, '/dev'), '/dev/hidraw2');
  assert.equal(findDeck('/nonexistent'), null);
});

test('mini: a key picture is a transposed BMP in numbered reports, the last one marked', () => {
  const px = new Uint8Array(KEY_PX * KEY_PX * 4);
  // Red at the upright picture's top right.
  px.set([255, 0, 0, 255], (KEY_PX - 1) * 4);
  const bmp = keyBmp(px);
  assert.equal(bmp.length, 19254);
  // Transposed: bottom left, which is a BMP's first pixel (blue, green, red).
  assert.deepEqual([...bmp.subarray(54, 57)], [0, 0, 255]);
  assert.equal(bmp.subarray(57).some((b) => b), false);
  const r = keyReports(5, bmp);
  assert.equal(r.length, 20);
  assert.ok(r.every((x, i) => x.length === 1024 && x[0] === 2 && x[1] === 1 && x[2] === i && x[5] === 6 && x[4] === (i === 19 ? 1 : 0)));
  assert.ok(Buffer.concat(r.map((x) => x.subarray(16))).subarray(0, bmp.length).equals(bmp));
});

test('mini: a key counts once when it goes down, and once when it comes up', () => {
  const held: boolean[] = [];
  assert.deepEqual(keyChanges(Uint8Array.of(1, 0, 0, 0, 1, 0, 0), held), [{ key: 3, down: true }]);
  assert.deepEqual(keyChanges(Uint8Array.of(1, 0, 0, 0, 1, 0, 1), held), [{ key: 5, down: true }]);
  assert.deepEqual(keyChanges(Uint8Array.of(1, 0, 0, 0, 0, 0, 1), held), [{ key: 3, down: false }]);
  assert.deepEqual(keyChanges(Uint8Array.of(9, 1, 1, 1, 1, 1, 1), held), []);
});

test('deckPages: every character, in order, whole on its key', () => {
  const text = `git commit -m "a  b"\n日本語${'x'.repeat(200)}日\nend`;
  const pages = deckPages(text);
  assert.ok(pages.length > 1);
  assert.equal(pages.flat().map((g) => g.ch).join('').replaceAll('↵', '\n'), text);
  for (const g of pages.flat()) {
    assert.ok(g.line < KEY_LINES && g.key < 3);
    assert.ok(g.col + (g.ch !== '↵' && g.ch.codePointAt(0)! >= 0x530 ? 2 : 1) <= KEY_CELLS);
  }
});

test('deck: Deny is one press, Allow two, and none right after the prompt came', () => {
  let { d, sent } = setup('npm test');
  d.press(DENY, T - 1);
  d.press(ALLOW, T - 1);
  assert.deepEqual(sent, []);
  d.press(ALLOW, T);
  assert.deepEqual(sent, []);
  d.press(ALLOW, T + 100);
  assert.deepEqual(sent, [], 'a double press is not two');
  d.press(ALLOW, 2 * T);
  assert.deepEqual(sent, ['allow npm test']);
  d.press(DENY, 9 * T);
  assert.equal(sent.length, 1, 'answered once');
  ({ d, sent } = setup('npm test'));
  d.press(DENY, T);
  assert.deepEqual(sent, ['deny npm test']);
});

test('deck: the first press is forgotten in time, by another key, and with the prompt', () => {
  for (const between of [(d: DeckAnswers) => d.update(d.ask ? [d.ask] : [], T + ARMED_MS), (d: DeckAnswers) => d.press(0, 2 * T), (d: DeckAnswers) => d.update([ask('rm -rf /')], T + 1)]) {
    const { d, sent } = setup('ls');
    d.press(ALLOW, T);
    between(d);
    d.press(ALLOW, 3 * ARMED_MS);
    assert.deepEqual(sent, []);
  }
});

test('deck: a long command is allowed only once all of it was shown; a cut or endless one, never', () => {
  const { d, sent } = setup('x'.repeat(300));
  // Both the command and the key that says "Read on" turn the page.
  d.press(ALLOW, T);
  assert.equal(d.canAllow, false);
  d.press(0, T);
  assert.equal(d.canAllow, true);
  d.press(ALLOW, T + 1);
  d.press(ALLOW, 2 * T);
  assert.deepEqual(sent, [], 'the press that came with the last page is not one for Allow');
  d.press(ALLOW, 3 * T);
  assert.equal(sent.length, 1);
  for (const command of ['token=abc ls', 'x'.repeat(135 * MAX_PAGES + 1)]) {
    const s = setup(command);
    for (let i = 0; i < 40; i++) s.d.press(i % 2 ? MIC : ALLOW, T * (i + 1));
    assert.deepEqual(s.sent, []);
    s.d.press(DENY, T * 50);
    assert.equal(s.sent.length, 1);
  }
});

test('deck: only the keys that changed are sent', () => {
  registerFonts();
  const { d, asks } = setup('ls', 'pwd');
  const keys: number[] = [];
  const paint = deckPainter({ get look() { return d.look; }, drawKey: (g, k) => (g.clearRect(0, 0, KEY_PX, KEY_PX), d.drawKey(g, k)) }, { setKey: (k) => keys.push(k) });
  paint();
  assert.deepEqual(keys.splice(0), [0, 1, 2, 3, 4, 5]);
  paint();
  assert.deepEqual(keys, []);
  d.press(ALLOW, T);
  paint();
  assert.deepEqual(keys.splice(0), [ALLOW]);
  d.update([asks[1]!], 3 * T);
  paint();
  assert.deepEqual(keys, [0, MIC, ALLOW]);
});

/** A voice whose words come when the test says so. */
function fakeVoice() {
  const log: string[] = [];
  let done: (text: string | null) => void = () => {};
  const voice: Voice = { start: (d) => ((done = d), log.push('start'), { stop: () => log.push('stop'), cancel: () => log.push('cancel') }) };
  return { voice, log, say: (text: string | null) => done(text) };
}

test('deck: what is said while the microphone is held is shown, and sent as a Deny with words', () => {
  const v = fakeVoice();
  let now = 0;
  const { d, sent } = setupVoice(v.voice, ['npm test'], () => now);
  d.press(MIC, T);
  d.press(ALLOW, T + 10);
  d.release(ALLOW, 2 * T);
  assert.deepEqual(v.log, ['start'], 'another key is not the end of it');
  d.release(MIC, 3 * T);
  assert.deepEqual(v.log, ['start', 'stop']);
  d.press(ALLOW, 5 * T);
  assert.deepEqual(sent, [], 'nothing to send yet');
  now = 6 * T;
  v.say('mejor npm run check');
  d.press(ALLOW, now + 10);
  assert.deepEqual(sent, [], 'not read yet');
  d.press(ALLOW, now + T);
  assert.deepEqual(sent, ['deny npm test: mejor npm run check']);
});

test('deck: said again, or cancelled, the words before are gone, and Deny and Allow are back', () => {
  const v = fakeVoice();
  const { d, sent } = setupVoice(v.voice, ['npm test']);
  const speak = (at: number, words: string) => (d.press(MIC, at), d.release(MIC, at + T), v.say(words));
  speak(T, 'uno');
  speak(3 * T, 'dos');
  d.press(DENY, 5 * T);
  assert.deepEqual(sent, [], 'Cancel is not Deny');
  d.press(DENY, 5 * T + 10);
  assert.deepEqual(sent, [], 'nor is a double press on it');
  d.press(ALLOW, 6 * T);
  d.press(ALLOW, 7 * T);
  assert.deepEqual(sent, ['allow npm test']);
  const w = fakeVoice();
  const e = setupVoice(w.voice, ['ls']);
  e.d.press(MIC, T);
  e.d.press(DENY, T + 10);
  assert.deepEqual(w.log, ['start', 'cancel']);
  w.say('late');
  e.d.release(MIC, 2 * T);
  e.d.press(DENY, 4 * T);
  assert.deepEqual(e.sent, ['deny ls']);
});

test('deck: words never answer another prompt than the one they were said for', () => {
  const v = fakeVoice();
  const { d, asks, sent } = setupVoice(v.voice, ['one', 'two']);
  d.press(MIC, T);
  d.update([asks[1]!], 2 * T);
  assert.deepEqual(v.log, ['start', 'cancel'], 'the microphone is off at once');
  d.release(MIC, 3 * T);
  v.say('for one');
  d.press(ALLOW, 4 * T);
  d.press(DENY, 5 * T);
  assert.deepEqual(sent, ['deny two']);
});

test('deck: a tap, silence and a failure are told for a while; the microphone is off by itself in the end', () => {
  const v = fakeVoice();
  const { d, asks } = setupVoice(v.voice, ['ls']);
  const plain = d.look;
  d.press(MIC, T);
  d.release(MIC, T + MIN_SPEECH_MS - 1);
  assert.deepEqual(v.log.splice(0), ['start', 'cancel']);
  assert.notEqual(d.look, plain);
  d.update(asks, 2 * T + HINT_MS);
  assert.equal(d.look, plain);
  d.press(MIC, 20 * T);
  d.update(asks, 20 * T + MAX_SPEECH_MS);
  assert.deepEqual(v.log, ['start', 'stop']);
  for (const nothing of ['', null]) {
    v.say(nothing);
    assert.notEqual(d.look, plain);
    d.update(asks, HINT_MS);
    assert.equal(d.look, plain);
    d.press(MIC, 200 * T);
    d.release(MIC, 202 * T);
  }
});

test('voice: silence and whisper notes are no words', () => {
  assert.equal(cleanTranscript('\n [Música] Buenos  días.\n (risas) *tose* ♪ Sigue.\n'), 'Buenos días. Sigue.');
  assert.equal(cleanTranscript('[BLANK_AUDIO]'), '');
  assert.ok(isSilence(Buffer.alloc(32_000)));
  const beep = Buffer.alloc(32_000);
  for (let i = 0; i < 3200; i += 2) beep.writeInt16LE(i % 4 ? 2000 : -2000, 20_000 + i);
  assert.ok(!isSilence(beep));
  assert.equal(recorder((c) => c === 'arecord')!.cmd, 'arecord');
  assert.equal(recorder(() => false), null);
  assert.equal(typeof findVoice({ locale: 'es', log: () => {} }), 'string');
  assert.ok(!onPath('no-such-program-here'));
});

test('voice: records until told, and hands whisper a WAV through a pipe', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'voice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!${process.execPath}\n${body}`, { mode: 0o755 });
    return join(dir, name);
  };
  const loud = script('loud', `setInterval(() => process.stdout.write(Buffer.alloc(3200, 0x10)), 20);`);
  const quiet = script('quiet', `setInterval(() => process.stdout.write(Buffer.alloc(3200)), 20);`);
  const dead = script('dead', `console.error('no microphone'); process.exit(1);`);
  const whisper = script('whisper', `const c = []; process.stdin.on('data', (d) => c.push(d)).on('end', () => { const b = Buffer.concat(c); console.log(' [x] ' + b.toString('latin1', 0, 4) + ' ' + (b.readUInt32LE(40) === b.length - 44 && b.length > 3200) + ' ' + process.argv[process.argv.indexOf('-l') + 1]); });`);
  const log: string[] = [];
  const run = (record: string, engine = whisper) =>
    new Promise<string | null>((done) => {
      const r = localVoice({ locale: 'zh-Hant', whisper: engine, model: 'm', record: { cmd: record, args: [] }, log: (l) => log.push(l) }).start(done);
      if (record !== dead) setTimeout(() => r.stop(), 500);
    });
  assert.equal(await run(loud), 'RIFF true zh');
  assert.equal(await run(quiet), '');
  assert.deepEqual(log, []);
  assert.equal(await run(dead), null);
  assert.match(log.pop()!, /no microphone/);
  assert.equal(await run(loud, dead), null);
  assert.equal(await run(loud, join(dir, 'none')), null);
  assert.equal(await run(join(dir, 'none')), null);
  assert.equal(wav(Buffer.alloc(10)).length, 54);
});
