import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CANVAS, registerFonts } from '@kiosko/core';
import type { Graphics } from '@kiosko/sdk';
import type { SessionRecord, SessionState } from '@loksly/agent-sessions';
import { askFrom } from '@loksly/agent-sessions/asks';
import { BACK, DeckAgents, HOLD_MS, NEXT, SEND, TAKE_MS, TALK, age } from './agents.ts';
import { ALLOW, DENY, DeckAnswers } from './answer.ts';
import { SETTLE_MS as T } from './keys.ts';
import { lockedHint } from './lock.ts';
import { KEYS, KEY_PX } from './mini.ts';
import { DeckPanel } from './panel.ts';
import type { Voice } from './voice.ts';

const session = (project: string, state: SessionState = 'ready', id = project): SessionRecord => ({ schemaVersion: 1, session_id: id, provider: 'claude', state, detail: `doing ${project}`, project, cwd: `/w/${project}`, since: 0, updated: 0, event: 'Stop' }) as SessionRecord;
const ask = askFrom('claude', { session_id: 'z', cwd: '/w/repo', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }, 0)!;

/** Time goes by hand, and so do the voice and the post. */
function setup(...names: string[]) {
  const w = { now: 0, sessions: names.map((n) => session(n)), asks: [] as (typeof ask)[], locked: false, log: [] as string[], reach: true, pending: false, say: (_: string | null) => {} };
  const voice: Voice = { start: (done) => ((w.say = done), w.log.push('mic on'), { stop: () => w.log.push('mic off'), cancel: () => w.log.push('mic cancelled') }) };
  const clock = () => w.now;
  const answers = new DeckAnswers((_, a) => (w.log.push(a.behavior), true), 'es', voice, clock);
  const agents = new DeckAgents(
    { canReach: () => w.reach, isPending: () => w.pending, send: (id, text) => (w.log.push(`${id}: ${text}`), (w.pending = true)), withdraw: () => (w.log.push('withdrawn'), !(w.pending = false)) },
    'es',
    voice,
    clock,
  );
  const panel = new DeckPanel(answers, agents);
  const tick = (ms = T) => panel.update(w, (w.now += ms));
  const press = (key: number) => (tick(), panel.press(key, w.now), tick(0));
  const talk = (words: string | null) => (press(TALK), tick(), panel.release(TALK, w.now), w.say(words), tick(0));
  tick();
  return { w, panel, tick, press, talk };
}

test('agents: what is said goes to the one that is open, after being read', () => {
  const { w, panel, tick, press, talk } = setup('web', 'api', 'docs');
  press(0); // By name: api.
  talk('corre los tests');
  panel.press(SEND, w.now + 10);
  assert.deepEqual(w.log.splice(0), ['mic on', 'mic off'], 'not read yet');
  press(SEND);
  assert.deepEqual(w.log.splice(0), ['api: corre los tests']);
  press(SEND);
  assert.deepEqual(w.log, [], 'once');
  const sending = panel.look;
  w.pending = false;
  tick();
  assert.notEqual(panel.look, sending);
  press(SEND);
  press(BACK);
  press(1);
  talk('otra cosa');
  press(SEND);
  assert.deepEqual(w.log, ['mic on', 'mic off', 'docs: otra cosa']);
});

test('agents: a message nobody takes is taken back, and its words stay', () => {
  const { w, tick, press, talk } = setup('api');
  press(0);
  talk('hola');
  press(SEND);
  tick(TAKE_MS);
  assert.deepEqual(w.log.splice(0), ['mic on', 'mic off', 'api: hola', 'withdrawn']);
  press(SEND);
  assert.deepEqual(w.log, ['api: hola']);
});

test('agents: one that cannot be reached has no microphone; one that goes takes its words away', () => {
  const { w, panel, tick, press } = setup('api', 'web');
  w.reach = false;
  press(0);
  press(TALK);
  assert.deepEqual(w.log, []);
  w.reach = true;
  press(TALK);
  w.sessions = [session('web')];
  tick();
  assert.deepEqual(w.log.splice(0), ['mic on', 'mic cancelled']);
  w.say('tarde');
  tick();
  panel.press(SEND, w.now + T);
  assert.deepEqual(w.log, []);
});

test('agents: Cancel forgets the words, and only then Back leaves', () => {
  const { w, panel, press, talk } = setup('api');
  const list = panel.look;
  press(0);
  talk('hola');
  press(BACK);
  assert.notEqual(panel.look, list);
  press(SEND);
  press(BACK);
  assert.equal(panel.look, list);
  assert.deepEqual(w.log, ['mic on', 'mic off']);
});

test('agents: more than keys take pages, and a press right after the list changed picks nobody', () => {
  const { w, panel, tick, press, talk } = setup(...'abcdefgh');
  press(NEXT);
  press(0);
  talk('x');
  press(SEND);
  assert.equal(w.log.at(-1), 'f: x');
  const s = setup('b');
  s.tick();
  s.w.sessions = [session('a'), session('b')];
  s.tick();
  const list = s.panel.look;
  s.panel.press(0, s.w.now + T - 1);
  s.tick(0);
  assert.equal(s.panel.look, list);
  void panel;
  void tick;
});

test('panel: a permission prompt takes the keys, but not from what is being said', () => {
  const { w, panel, tick, press, talk } = setup('api');
  w.asks = [ask];
  tick();
  panel.press(DENY, w.now + 10);
  assert.deepEqual(w.log, [], 'a press for the list is no answer');
  w.asks = [];
  tick();
  press(0);
  press(TALK);
  w.asks = [ask];
  tick();
  panel.press(ALLOW, w.now);
  panel.release(TALK, w.now);
  w.say('sigue');
  assert.deepEqual(w.log, ['mic on', 'mic off']);
  press(SEND);
  assert.equal(w.log.at(-1), 'api: sigue');
  w.pending = false;
  tick();
  press(DENY);
  assert.equal(w.log.at(-1), 'deny');
  // Words left there don't hold it for ever.
  w.asks = [];
  tick();
  talk('nada');
  w.asks = [ask];
  tick();
  assert.ok(panel.look.startsWith('agents'));
  tick(HOLD_MS);
  assert.ok(panel.look.startsWith('asks'));
});

test('panel: with the session locked no key does anything, and the microphone goes off', () => {
  const { w, panel, tick, press } = setup('api');
  press(0);
  press(TALK);
  w.asks = [ask];
  w.locked = true;
  tick();
  assert.deepEqual(w.log.splice(0), ['mic on', 'mic cancelled']);
  for (let k = 0; k < KEYS; k++) for (let i = 0; i < 3; i++) press(k);
  assert.deepEqual(w.log, []);
  w.locked = false;
  tick();
  panel.press(DENY, w.now + 1);
  assert.deepEqual(w.log, []);
  press(DENY);
  assert.deepEqual(w.log, ['deny']);
});

test('panel: every state paints', () => {
  registerFonts();
  const s = setup();
  const g = CANVAS.createCanvas(KEY_PX, KEY_PX).getContext('2d') as unknown as Graphics;
  const paint = () => Array.from({ length: KEYS }, (_, k) => (s.panel.drawKey(g, k), g.getImageData(0, 0, KEY_PX, KEY_PX).data.some((b, i) => i % 4 < 3 && b > 60)));
  assert.deepEqual(paint(), [false, false, false, false, true, false], 'Kioskito');
  s.w.sessions = [session('', 'idle', '1'), session('😀', 'active', '2'), session('a', 'waiting', '3'), session('a', 'permission', '4'), session('b', 'ready', '5')];
  s.tick();
  assert.deepEqual(paint(), [true, true, true, true, true, false]);
  s.press(1);
  assert.equal(paint()[SEND], true);
  s.talk(null);
  paint();
  s.w.locked = true;
  s.tick();
  assert.deepEqual(paint(), [false, false, false, false, true, false], 'only the padlock');
  assert.deepEqual([age(59_000), age(60_000), age(7_300_000)], ['', '1m', '2h']);
});

test('lockedHint: what logind says of the desktop session; null when it says nothing', async () => {
  const logind = (hint: string) => async (args: string[]) => (args[0] === 'show-user' ? '3' : args[1] === '3' ? hint : '');
  assert.equal(await lockedHint(logind('yes'), 1000), true);
  assert.equal(await lockedHint(logind('no'), 1000), false);
  assert.equal(await lockedHint(async () => '', 1000), null);
});
