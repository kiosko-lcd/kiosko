/**
 * The screens in the top bar, one pill each, while the Editor is open. With more than fit, the strip
 * scrolls sideways and says so: its ends fade where there is more, and there (with a mouse) an arrow
 * scrolls to it, as does a wheel turned over the strip. Tab goes through every pill and brings each
 * into sight; a finger swipes the strip. The chosen screen's pill is always brought into sight, when
 * it changes and when the window does. The arrows only repeat what Tab and a swipe already do, so
 * they are left out of the Tab order and of what screen readers read.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../icons.tsx';
import { tr } from '../i18n.ts';
import { config, pageId, screen, screenId, selectedTile, status } from '../store.ts';


export function ScreenPills() {
  const screens = config.value?.screens ?? [];
  const strip = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const chosen = screen.value?.id ?? null;

  const measure = () => {
    const el = strip.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 };
    setMore((m) => (m.left === next.left && m.right === next.right ? m : next));
  };
  /** Scrolls the strip just enough to show `pill` whole, clear of the fades. */
  const reveal = (pill: HTMLElement | null | undefined, behavior: ScrollBehavior) => {
    const el = strip.current;
    if (!el || !pill) return;
    // Room kept at each end, clear of the fade and its arrow: the strip's scroll padding (styles.css).
    const end = parseFloat(getComputedStyle(el).scrollPaddingLeft) || 0;
    const from = pill.offsetLeft - end;
    const to = pill.offsetLeft + pill.offsetWidth + end - el.clientWidth;
    // Wider than the strip with its ends (a phone): in the middle.
    if (to > from) el.scrollTo({ left: pill.offsetLeft + pill.offsetWidth / 2 - el.clientWidth / 2, behavior });
    else if (from < el.scrollLeft) el.scrollTo({ left: from, behavior });
    else if (to > el.scrollLeft) el.scrollTo({ left: to, behavior });
  };
  const chosenPill = () => strip.current?.querySelector<HTMLElement>('[aria-current="true"]');

  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      reveal(chosenPill(), 'auto');
      measure();
    });
    ro.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, []);
  // Pills come and go, or change width (a name typed): measured again.
  const shape = screens.map((s) => `${s.id}:${s.name}:${s.width}x${s.height}`).join('|');
  useLayoutEffect(measure, [shape]);
  useEffect(() => reveal(chosenPill(), 'smooth'), [chosen, shape]);

  const page = (dir: -1 | 1) => strip.current?.scrollBy({ left: dir * Math.max(120, strip.current.clientWidth * 0.8), behavior: 'smooth' });
  // A plain wheel (most mice have no sideways one) scrolls the strip sideways.
  const wheel = (e: WheelEvent) => {
    const el = strip.current;
    if (!el || el.scrollWidth <= el.clientWidth || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY;
  };
  const arrow = (dir: -1 | 1) => (
    <button type="button" class={`pills-arrow ${dir < 0 ? 'left' : 'right'}`} tabIndex={-1} aria-hidden="true" title={tr(dir < 0 ? 'screens.pillsBack' : 'screens.pillsMore')} hidden={dir < 0 ? !more.left : !more.right} onMouseDown={(e) => e.preventDefault()} onClick={() => page(dir)}>
      <Icon name={dir < 0 ? 'chevron-left' : 'chevron-right'} size={16} />
    </button>
  );
  return (
    <nav class={`screen-pills${more.left ? ' more-left' : ''}${more.right ? ' more-right' : ''}`} aria-label={tr('screens.title')}>
      {arrow(-1)}
      <div ref={strip} class="screen-tabs" onWheel={wheel} onFocusIn={(e) => reveal((e.target as HTMLElement).closest<HTMLElement>('.screen-tab'), 'smooth')}>
        {screens.map((s) => {
          const st = status.value?.screens.find((x) => x.id === s.id);
          const on = s.id === chosen;
          return (
            <button key={s.id} class={`screen-tab ${on ? 'on' : ''}`} aria-current={on ? 'true' : undefined} onClick={() => {
              screenId.value = s.id;
              pageId.value = s.pages[0]?.id ?? null;
              selectedTile.value = null;
            }}>
              <span class={`dot ${!s.enabled || st?.paused ? 'off' : st?.device.ok ? 'ok' : 'bad'}`} title={st?.paused ? tr('screens.paused') : undefined} />
              <span class="pill-name">{s.name}</span>
              <small>
                {s.width}×{s.height}
              </small>
            </button>
          );
        })}
      </div>
      {arrow(1)}
    </nav>
  );
}
