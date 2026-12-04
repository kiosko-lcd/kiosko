/**
 * A help text folded to one line, with a "?" that unfolds the rest. Help is read once and then
 * only takes room; what warns of something that can go wrong is not folded (it isn't help).
 * The "?" shows only when there is more than a line to unfold.
 */
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { tr } from '../i18n.ts';

export function Help({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const body = useRef<HTMLSpanElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    // Clamped to a line: anything that doesn't fit makes it taller inside than out.
    const measure = () => setMore(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <p class={`help muted small ${open ? 'open' : ''}`}>
      <span ref={body} id={id} class="help-text">
        {text}
      </span>
      {(more || open) && (
        <button type="button" class="help-more" aria-expanded={open} aria-controls={id} aria-label={tr('common.moreHelp')} title={tr('common.moreHelp')} onClick={() => setOpen(!open)}>
          ?
        </button>
      )}
    </p>
  );
}
