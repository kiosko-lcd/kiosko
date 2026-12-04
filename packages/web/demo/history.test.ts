import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, historyKey, undoesItself, type KeyPress } from '../src/history.ts';

/** A value edited through a history, as the store does: `set` records the value before it. */
function editor(h = new History()) {
  let value = '0';
  return {
    h,
    get value() {
      return value;
    },
    set(next: string, coalesce?: string, at = 0) {
      h.record(value, coalesce, at);
      value = next;
    },
    undo() {
      const v = h.undo(value);
      if (v !== null) value = v;
      return v !== null;
    },
    redo() {
      const v = h.redo(value);
      if (v !== null) value = v;
      return v !== null;
    },
  };
}

test('history: undo steps back through the edits, redo forwards again', () => {
  const e = editor();
  assert.equal(e.h.canUndo, false);
  assert.equal(e.undo(), false);
  e.set('1');
  e.set('2');
  e.set('3');
  assert.equal(e.h.canUndo, true);
  assert.equal(e.h.canRedo, false);
  assert.ok(e.undo());
  assert.equal(e.value, '2');
  assert.ok(e.undo());
  assert.equal(e.value, '1');
  assert.equal(e.h.canRedo, true);
  assert.ok(e.redo());
  assert.equal(e.value, '2');
  assert.ok(e.redo());
  assert.equal(e.value, '3');
  assert.equal(e.redo(), false);
  assert.equal(e.value, '3');
  // All the way back, and no further.
  while (e.undo());
  assert.equal(e.value, '0');
  assert.equal(e.h.canUndo, false);
});

test('history: an edit after undoing drops what could be redone', () => {
  const e = editor();
  e.set('1');
  e.set('2');
  e.undo();
  e.set('x');
  assert.equal(e.h.canRedo, false);
  assert.equal(e.redo(), false);
  e.undo();
  assert.equal(e.value, '1');
});

test('history: quick edits under the same key are one step; a pause, another key or an undo starts a new one', () => {
  const e = editor(new History(100, 1500));
  // Typing a name: one step.
  e.set('T', 'name', 0);
  e.set('Tr', 'name', 400);
  e.set('Tro', 'name', 800);
  e.undo();
  assert.equal(e.value, '0');
  e.redo();
  assert.equal(e.value, 'Tro');
  // After an undo or redo, the same key is a new step.
  e.set('Trof', 'name', 900);
  e.undo();
  assert.equal(e.value, 'Tro');
  e.redo();
  // A pause longer than the window: a new step.
  e.set('Trofe', 'name', 5000);
  e.set('Trofeo', 'name', 7000);
  e.undo();
  assert.equal(e.value, 'Trofe');
  e.undo();
  assert.equal(e.value, 'Trof');
  // Another key, or none: steps of their own.
  e.set('a', 'name', 8000);
  e.set('b', 'size', 8100);
  e.set('c', undefined, 8200);
  e.set('d', undefined, 8300);
  e.undo();
  assert.equal(e.value, 'c');
  e.undo();
  assert.equal(e.value, 'b');
  e.undo();
  assert.equal(e.value, 'a');
});

test('history: the oldest steps go past the limit', () => {
  const e = editor(new History(3));
  for (const v of ['1', '2', '3', '4', '5']) e.set(v);
  let steps = 0;
  while (e.undo()) steps++;
  assert.equal(steps, 3);
  assert.equal(e.value, '2');
});

test('history: clear forgets every step', () => {
  const e = editor();
  e.set('1');
  e.set('2');
  e.undo();
  e.h.clear();
  assert.equal(e.h.canUndo, false);
  assert.equal(e.h.canRedo, false);
  assert.equal(e.undo(), false);
  assert.equal(e.redo(), false);
  assert.equal(e.value, '1');
});

test('keys: Ctrl/⌘+Z undoes; with ⇧, or Ctrl+Y, redoes; Alt (AltGr) and other keys are something else', () => {
  const k = (key: string, o: Partial<KeyPress> = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
  assert.equal(historyKey(k('z', { ctrlKey: true })), 'undo');
  assert.equal(historyKey(k('z', { metaKey: true })), 'undo');
  // Caps Lock on.
  assert.equal(historyKey(k('Z', { ctrlKey: true })), 'undo');
  assert.equal(historyKey(k('Z', { ctrlKey: true, shiftKey: true })), 'redo');
  assert.equal(historyKey(k('z', { metaKey: true, shiftKey: true })), 'redo');
  assert.equal(historyKey(k('y', { ctrlKey: true })), 'redo');
  assert.equal(historyKey(k('y', { ctrlKey: true, shiftKey: true })), null);
  assert.equal(historyKey(k('z')), null);
  assert.equal(historyKey(k('z', { shiftKey: true })), null);
  assert.equal(historyKey(k('z', { ctrlKey: true, altKey: true })), null);
  assert.equal(historyKey(k('s', { ctrlKey: true })), null);
});

test('keys: in a text field Ctrl+Z is the browser\'s; on a switch, a slider or a button it is the editor\'s', () => {
  const input = (type?: string) => ({ tagName: 'INPUT', type });
  for (const type of [undefined, 'text', 'search', 'url', 'email', 'number', 'password', 'tel', 'time', 'Text']) assert.equal(undoesItself(input(type)), true, `input ${type}`);
  for (const type of ['range', 'checkbox', 'radio', 'color', 'file', 'button', 'submit', 'reset', 'hidden']) assert.equal(undoesItself(input(type)), false, `input ${type}`);
  assert.equal(undoesItself({ tagName: 'TEXTAREA' }), true);
  assert.equal(undoesItself({ tagName: 'textarea' }), true);
  assert.equal(undoesItself({ tagName: 'DIV', isContentEditable: true }), true);
  for (const tagName of ['BUTTON', 'A', 'SELECT', 'DIV', 'BODY']) assert.equal(undoesItself({ tagName }), false, tagName);
  assert.equal(undoesItself(null), false);
  assert.equal(undoesItself(undefined), false);
});
