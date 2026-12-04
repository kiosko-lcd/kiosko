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

/**
 * - `iconOnly`: the button is its icon (an `icon-btn`), its label its name and tooltip.
 * - `up`: the menu opens upwards (a button at the bottom of the window).
 * - `heading`: a title over the items (what they are; the menu is still named by `label`).
 * - `class`: more classes for the box that holds both.
 */
export function MenuButton({ label, icon = 'plus', items, onPick, iconOnly, up, heading, class: cls }: { label: string; icon?: string; items: MenuItem[]; onPick: (id: string) => void; iconOnly?: boolean; up?: boolean; heading?: string; class?: string }) {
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
    <div ref={box} class={`menu-button${cls ? ` ${cls}` : ''}`}>
      <button ref={button} type="button" class={iconOnly ? 'icon-btn' : 'btn ghost small'} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined} onClick={() => setOpen(!open)} onKeyDown={(e) => {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
          e.preventDefault();
          setOpen(true);
        }
      }}>
        {iconOnly ? <Icon name={icon} size={15} /> : <><Icon name={icon} size={14} /> {label}</>}
      </button>
      {open && (
        <div id={id} class={`popover${up ? ' up' : ''}`} role="menu" aria-label={label} onKeyDown={keys}>
          {heading && (
            <div class="popover-title" aria-hidden="true">
              {heading}
            </div>
          )}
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
