import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerFonts } from '@kiosko/core';
import { askFrom, type Ask } from '@loksly/agent-sessions/asks';
import { ALLOW, ARMED_MS, DENY, DeckAnswers, KEY_CELLS, KEY_LINES, MAX_PAGES, PAGE, SETTLE_MS, deckPages } from './answer.ts';
import { KEY_PX, findDeck, keyBmp, keyReports, pressed } from './mini.ts';
import { deckPainter } from './streamdeck-cli.ts';

const ask = (command: string): Ask => askFrom('claude', { session_id: 's', cwd: '/w/repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command } }, 0)!;
function setup(...commands: string[]) {
  const asks = commands.map(ask);
  const sent: string[] = [];
  const d = new DeckAnswers((id, as) => (sent.push(`${as} ${asks.find((a) => a.id === id)!.text.slice(0, 20)}`), true), 'es');
  d.update(asks, 0);
  return { d, asks, sent };
}
const T = SETTLE_MS;

test('mini: finds the deck by its USB ids, and only that one', (t) => {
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

test('mini: a key counts once, when it goes down', () => {
  const held: boolean[] = [];
  assert.deepEqual(pressed(Uint8Array.of(1, 0, 0, 0, 1, 0, 0), held), [3]);
  assert.deepEqual(pressed(Uint8Array.of(1, 0, 0, 0, 1, 0, 1), held), [5]);
  assert.deepEqual(pressed(Uint8Array.of(1, 0, 0, 0, 0, 0, 0), held), []);
  assert.deepEqual(pressed(Uint8Array.of(9, 1, 1, 1, 1, 1, 1), held), []);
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
  d.press(ALLOW, T);
  assert.equal(d.canAllow, false);
  d.press(PAGE, T);
  assert.equal(d.canAllow, false);
  d.press(PAGE, T);
  assert.equal(d.canAllow, true);
  d.press(ALLOW, T);
  d.press(ALLOW, 2 * T);
  assert.equal(sent.length, 1);
  for (const command of ['token=abc ls', 'x'.repeat(135 * MAX_PAGES + 1)]) {
    const s = setup(command);
    for (let i = 0; i < 40; i++) s.d.press(i % 2 ? PAGE : ALLOW, T * (i + 1));
    assert.deepEqual(s.sent, []);
    s.d.press(DENY, T * 50);
    assert.equal(s.sent.length, 1);
  }
});

test('deck: only the keys that changed are sent', () => {
  registerFonts();
  const { d, asks } = setup('ls', 'pwd');
  const keys: number[] = [];
  const paint = deckPainter(d, { setKey: (k) => keys.push(k) });
  paint();
  assert.deepEqual(keys.splice(0), [0, 1, 2, 3, 4, 5]);
  paint();
  assert.deepEqual(keys, []);
  d.press(ALLOW, T);
  paint();
  assert.deepEqual(keys.splice(0), [ALLOW]);
  d.update([asks[1]!], 3 * T);
  paint();
  assert.deepEqual(keys, [0, PAGE, ALLOW]);
});
