/**
 * Tabs as WAI-ARIA describes them (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/): the tab
 * strip is one stop for the Tab key, and ← → Home End move along it, showing each tab as they go
 * (its panel is cheap to show). The other panels stay in the page as `hidden="until-found"`: the
 * browser's Find looks in them too and opens the one where it found the text (`beforematch`).
 * A browser without that hides them as plain `hidden`.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** A short mark next to the name (a count, a "!"), and what it means, for screen readers and as a tooltip. */
  badge?: { text: string; label: string; warn?: boolean } | null;
  panel: ComponentChildren;
}

/** `idPrefix` makes the ids (`<prefix>-tab-<id>`, `<prefix>-panel-<id>`): links elsewhere can point at a tab with it. */
export function Tabs<T extends string>({ idPrefix, label, tabs, active, onSelect }: { idPrefix: string; label: string; tabs: TabItem<T>[]; active: T; onSelect: (id: T) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const keys = (e: KeyboardEvent, i: number) => {
    const n = tabs.length;
    const back = strip.current && getComputedStyle(strip.current).direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : e.key === back ? (i - 1 + n) % n : e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? (i + 1) % n : -1;
    if (j < 0) return;
    e.preventDefault();
    onSelect(tabs[j]!.id);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[j]?.focus();
  };
  // The chosen tab stays in sight when the strip scrolls sideways (a phone).
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const s = strip.current;
    if (el && s && s.scrollWidth > s.clientWidth) s.scrollTo({ left: el.offsetLeft - (s.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  }, [active]);
  return (
    <>
      <div ref={strip} role="tablist" aria-label={label} class="tabs">
        {tabs.map((t, i) => (
          <button type="button" role="tab" id={`${idPrefix}-tab-${t.id}`} aria-controls={`${idPrefix}-panel-${t.id}`} aria-selected={t.id === active} tabIndex={t.id === active ? 0 : -1} class={`tab ${t.id === active ? 'on' : ''}`} onClick={() => onSelect(t.id)} onKeyDown={(e) => keys(e, i)}>
            {t.label}
            {t.badge && (
              <span class={`tab-count ${t.badge.warn ? 'warn' : ''}`} title={t.badge.label}>
                <span aria-hidden="true">{t.badge.text}</span>
                <span class="sr-only">{t.badge.label}</span>
              </span>
            )}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <TabPanel id={`${idPrefix}-panel-${t.id}`} labelledby={`${idPrefix}-tab-${t.id}`} shown={t.id === active} onFound={() => onSelect(t.id)}>
          {t.panel}
        </TabPanel>
      ))}
    </>
  );
}

function TabPanel({ id, labelledby, shown, onFound, children }: { id: string; labelledby: string; shown: boolean; onFound: () => void; children: ComponentChildren }) {
  const el = useRef<HTMLDivElement>(null);
  // Set by hand: Preact would make `hidden` a plain true/false, and "until-found" is neither.
  useLayoutEffect(() => {
    if (shown) el.current?.removeAttribute('hidden');
    else el.current?.setAttribute('hidden', 'until-found');
  }, [shown]);
  const found = useRef(onFound);
  found.current = onFound;
  useEffect(() => {
    const node = el.current;
    const on = () => found.current();
    node?.addEventListener('beforematch', on);
    return () => node?.removeEventListener('beforematch', on);
  }, []);
  return (
    <div ref={el} role="tabpanel" id={id} aria-labelledby={labelledby} class="tab-panel">
      {children}
    </div>
  );
}
