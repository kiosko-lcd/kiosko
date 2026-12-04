/**
 * A button that opens a menu of things to add (WAI-ARIA's menu button): ↓ ↑ Home End move in it,
 * Enter picks, Esc closes it back to the button, a click elsewhere closes it. Unlike a `<select>`
 * that acts on change, nothing happens until an item is picked.
 */
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.tsx';

export interface MenuItem {
  id: string;
  label: string;
  icon?: string;
}

export function MenuButton({ label, icon = 'plus', items, onPick }: { label: string; icon?: string; items: MenuItem[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const entries = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    entries()[0]?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    // Captured: a press that something stops on its way (the stage's tiles) is still elsewhere.
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    const all = entries();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? (i + 1) % all.length : e.key === 'ArrowUp' ? (i - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (to >= 0) {
      e.preventDefault();
      all[to]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') close(false);
  };
  return (
    <div ref={box} class="menu-button">
      <button ref={button} type="button" class="btn ghost small" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} onKeyDown={(e) => {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
          e.preventDefault();
          setOpen(true);
        }
      }}>
        <Icon name={icon} size={14} /> {label}
      </button>
      {open && (
        <div id={id} class="popover" role="menu" aria-label={label} onKeyDown={keys}>
          {items.map((it) => (
            <button type="button" role="menuitem" tabIndex={-1} class="menu-item" onClick={() => {
              onPick(it.id);
              close(true);
            }}>
              <Icon name={it.icon ?? 'film'} size={15} /> <span>{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
