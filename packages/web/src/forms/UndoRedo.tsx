/**
 * Undo and redo for a view that edits the config outside the Editor's stage (which has its own):
 * two buttons, and the keys Ctrl/⌘ + Z, Ctrl/⌘ + ⇧ + Z and Ctrl/⌘ + Y while the view is open. In a
 * text field the keys are the browser's: they undo what was typed there. Each step is read out to
 * screen readers, since what changes is often somewhere else on the page.
 */
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { Icon } from '../icons.tsx';
import { tr } from '../i18n.ts';
import { historyKey, undoesItself } from '../history.ts';
import { canRedo, canUndo, redo, undo } from '../store.ts';

/** What the last step was, for screen readers (a different text each time, so the same step is read again). */
const said = signal('');
function step(what: 'undo' | 'redo'): boolean {
  const done = what === 'undo' ? undo() : redo();
  if (done) said.value = `${tr(what === 'undo' ? 'history.undone' : 'history.redone')}${said.value.endsWith('​') ? '' : '​'}`;
  return done;
}

/**
 * The keys, while the calling view is mounted. A step can take away the element that had the focus
 * (undoing a new screen): `refocus` says where the focus goes then, given the element it was on.
 */
export function useUndoKeys(refocus: (was: Element | null) => HTMLElement | null | undefined): void {
  const where = useRef(refocus);
  where.current = refocus;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const what = historyKey(e);
      if (!what || e.defaultPrevented || undoesItself(e.target as HTMLElement | null)) return;
      e.preventDefault();
      const was = document.activeElement;
      if (!step(what)) return;
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (!now || now === document.body || !now.isConnected) where.current(was)?.focus();
      });
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
}

/** The two buttons, each with its keys in its tooltip; the one that runs out passes the focus to the other. */
export function UndoRedo() {
  const box = useRef<HTMLDivElement>(null);
  const click = (what: 'undo' | 'redo') => {
    step(what);
    requestAnimationFrame(() => {
      const [u, r] = [...(box.current?.querySelectorAll('button') ?? [])];
      // A disabled button keeps the focus in some browsers and drops it to the page in others.
      const lost = (b: Element | undefined) => document.activeElement === b || document.activeElement === document.body;
      if (what === 'undo' && !canUndo.value && canRedo.value && lost(u)) r?.focus();
      if (what === 'redo' && !canRedo.value && canUndo.value && lost(r)) u?.focus();
    });
  };
  return (
    <div ref={box} class="undo-redo" role="group" aria-label={tr('history.title')}>
      <button type="button" class="icon-btn" disabled={!canUndo.value} onClick={() => click('undo')} aria-label={tr('undo')} aria-keyshortcuts="Control+Z Meta+Z" title={`${tr('undo')} (Ctrl+Z)`}>
        <Icon name="undo-2" size={17} />
      </button>
      <button type="button" class="icon-btn" disabled={!canRedo.value} onClick={() => click('redo')} aria-label={tr('redo')} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" title={`${tr('redo')} (Ctrl+Shift+Z)`}>
        <Icon name="redo-2" size={17} />
      </button>
      <span class="sr-only" role="status">
        {said.value}
      </span>
    </div>
  );
}
