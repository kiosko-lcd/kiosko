/**
 * The editor's undo history (store.ts keeps one for the config), and which key presses undo and redo.
 * Pure, so it is tested without a page (demo/history.test.ts).
 */

/**
 * Snapshots of a value as JSON: `record` the one before each edit, `undo` and `redo` step through them.
 * Quick edits under the same `coalesce` key (typing in a field) are one step.
 */
export class History {
  private past: string[] = [];
  private future: string[] = [];
  private last: { key: string; at: number } | null = null;
  /** Steps kept: the oldest go first. */
  private readonly limit: number;
  /** Edits under the same key this close together are one step (ms). */
  private readonly mergeMs: number;

  constructor(limit = 100, mergeMs = 1500) {
    this.limit = limit;
    this.mergeMs = mergeMs;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** An edit was made from `before`: a step back to it, unless it goes on with the last one. What was undone can't be redone after it. */
  record(before: string, coalesce: string | undefined, now: number): void {
    const merge = !!coalesce && this.last?.key === coalesce && now - this.last.at < this.mergeMs;
    if (!merge) {
      this.past.push(before);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.last = coalesce ? { key: coalesce, at: now } : null;
    this.future.length = 0;
  }

  /** The value one step back (null: none), from `current`, which redo gives back. */
  undo(current: string): string | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    // The next edit is a step of its own, even under the same key.
    this.last = null;
    return prev;
  }

  /** The value undo left (null: none), from `current`, which undo gives back. */
  redo(current: string): string | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    this.last = null;
    return next;
  }

  /** Forgets every step (the value was replaced from elsewhere). */
  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
    this.last = null;
  }
}

/** The parts of a key press that say whether it undoes or redoes. */
export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Ctrl/⌘ + Z undoes; Ctrl/⌘ + ⇧ + Z and Ctrl/⌘ + Y redo. Alt (AltGr on Windows is Ctrl + Alt) is something else. */
export function historyKey(e: KeyPress): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && !e.shiftKey) return 'redo';
  return null;
}

/** Inputs that hold no typed text: their Ctrl+Z is the editor's. */
const NOT_TYPED = new Set(['range', 'checkbox', 'radio', 'color', 'file', 'button', 'submit', 'reset', 'image', 'hidden']);

/**
 * Whether a key press on `el` undoes in `el` itself: in a text field (a name, a URL, a number being
 * typed) Ctrl+Z is the browser's, undoing the typing there. On anything else (a switch, a slider, a
 * list) it is the editor's.
 */
export function undoesItself(el: { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && !NOT_TYPED.has((el.type ?? 'text').toLowerCase());
}
