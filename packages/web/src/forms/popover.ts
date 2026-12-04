/**
 * A popover opened by a button, for one that is not a menu (what it holds is more than things to
 * pick: Add screen's pairing, the list of keys); `MenuButton` is the one for a menu. Esc closes it
 * and gives the focus back to its button, wherever the focus is (a click doesn't focus a button in
 * Safari); a click or a tap elsewhere closes it, and so does the focus going on past it (Tab).
 *
 *     const pop = usePopover();
 *     <div ref={pop.box} onKeyDown={pop.onKeyDown} onFocusOut={pop.onFocusOut}>
 *       <button ref={pop.button} aria-expanded={pop.open} onClick={pop.toggle}>…</button>
 *       {pop.open && <div class="popover">…</div>}
 *     </div>
 */
import { useEffect, useRef, useState } from 'preact/hooks';

export function usePopover() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  const esc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    // Not also what the page does with Esc (the editor's stage lets go of its tile).
    e.stopPropagation();
    close(true);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    // Captured: a press that something stops on its way (the stage's tiles) is still elsewhere.
    document.addEventListener('pointerdown', away, true);
    // Esc with the focus outside the box (inside, `onKeyDown` has it first).
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return {
    open,
    setOpen,
    toggle: () => setOpen(!open),
    close,
    box,
    button,
    onKeyDown: (e: KeyboardEvent) => open && esc(e),
    /** The focus gone to something else on the page (not to another window, nor nowhere: a closing part of it). */
    onFocusOut: (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (open && to && !box.current?.contains(to)) setOpen(false);
    },
  };
}
