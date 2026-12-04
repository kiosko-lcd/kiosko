/**
 * Tabs as WAI-ARIA describes them (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/): the tab
 * strip is one stop for the Tab key, and ← → Home End move along it, showing each tab as they go
 * (its panel is cheap to show). The other panels stay in the page as `hidden="until-found"`: the
 * browser's Find looks in them too and opens the one where it found the text (`beforematch`).
 * A browser without that hides them as plain `hidden`.
 *
 * `TabLinks` looks the same but is navigation: links to pages of their own (`#/plugins/store`),
 * each with its address, history and Back, linked to from elsewhere. Those are not tabs (no arrow
 * keys, no panels): a `<nav>` whose current link says so (`aria-current="page"`).
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

/** A short mark next to a tab's name (a count, a "!"). `label`: what it means, for screen readers and as a tooltip; without it, the mark is read as it is. */
export interface TabBadge {
  text: string;
  label?: string;
  warn?: boolean;
}

export interface TabItem<T extends string> {
  id: T;
  label: string;
  badge?: TabBadge | null;
  /** A tooltip for the tab. */
  title?: string;
  panel: ComponentChildren;
}

function Badge({ b }: { b: TabBadge }) {
  return b.label ? (
    <span class={`tab-count ${b.warn ? 'warn' : ''}`} title={b.label}>
      <span aria-hidden="true">{b.text}</span>
      <span class="sr-only">{b.label}</span>
    </span>
  ) : (
    <span class={`tab-count ${b.warn ? 'warn' : ''}`}>{b.text}</span>
  );
}

/**
 * - `idPrefix` makes the ids (`<prefix>-tab-<id>`, `<prefix>-panel-<id>`): links elsewhere can point at a tab with it.
 * - `variant`: `compact` (smaller, wrapping: tabs inside a form) or `pills` (rounded, as in the setup).
 * - `lazy`: only the chosen panel is in the page, the others empty and plainly hidden. For panels
 *   that repeat the same form for different things (a source's profiles, a template per panel):
 *   Find would jump from one to the next, and each would be built for nothing.
 * - `aside`: controls after the strip, on its line but not tabs (a "+" that adds one).
 */
export function Tabs<T extends string>({ idPrefix, label, tabs, active, onSelect, variant, lazy, aside }: { idPrefix: string; label: string; tabs: TabItem<T>[]; active: T; onSelect: (id: T) => void; variant?: 'compact' | 'pills'; lazy?: boolean; aside?: ComponentChildren }) {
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
  const list = (
    <div ref={strip} role="tablist" aria-label={label} class={`tabs ${variant ?? ''}`}>
      {tabs.map((t, i) => (
        <button type="button" role="tab" id={`${idPrefix}-tab-${t.id}`} aria-controls={`${idPrefix}-panel-${t.id}`} aria-selected={t.id === active} tabIndex={t.id === active ? 0 : -1} class={`tab ${t.id === active ? 'on' : ''}`} title={t.title} onClick={() => onSelect(t.id)} onKeyDown={(e) => keys(e, i)}>
          {t.label}
          {t.badge && <Badge b={t.badge} />}
        </button>
      ))}
    </div>
  );
  return (
    <>
      {aside ? (
        <div class={`tabs-row ${variant ?? ''}`}>
          {list}
          {aside}
        </div>
      ) : (
        list
      )}
      {tabs.map((t) => (
        <TabPanel id={`${idPrefix}-panel-${t.id}`} labelledby={`${idPrefix}-tab-${t.id}`} shown={t.id === active} lazy={!!lazy} onFound={() => onSelect(t.id)}>
          {!lazy || t.id === active ? t.panel : null}
        </TabPanel>
      ))}
    </>
  );
}

function TabPanel({ id, labelledby, shown, lazy, onFound, children }: { id: string; labelledby: string; shown: boolean; lazy: boolean; onFound: () => void; children: ComponentChildren }) {
  const el = useRef<HTMLDivElement>(null);
  // Set by hand: Preact would make `hidden` a plain true/false, and "until-found" is neither.
  // An empty panel (lazy) has nothing to find: plainly hidden.
  useLayoutEffect(() => {
    if (shown) el.current?.removeAttribute('hidden');
    else el.current?.setAttribute('hidden', lazy ? '' : 'until-found');
  }, [shown, lazy]);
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

export interface TabLink {
  href: string;
  label: string;
  current: boolean;
  badge?: TabBadge | null;
}

/** Links that look like tabs, to pages with addresses of their own (see the top of this file). */
export function TabLinks({ label, links }: { label: string; links: TabLink[] }) {
  return (
    <nav class="tabs" aria-label={label}>
      {links.map((l) => (
        <a class={`tab ${l.current ? 'on' : ''}`} href={l.href} aria-current={l.current ? 'page' : undefined}>
          {l.label}
          {l.badge && <Badge b={l.badge} />}
        </a>
      ))}
    </nav>
  );
}
