/**
 * Radio groups as WAI-ARIA describes them (https://www.w3.org/WAI/ARIA/apg/patterns/radio/): the
 * group is one stop for the Tab key, on its chosen radio (on the first while none is chosen), and
 * ← → ↑ ↓ move along it choosing as they go, from the last on to the first as the pattern has it
 * (as a browser's own radios do); Home and End go to the first and the last. The radios are
 * `<button role="radio">`, so Space and a click choose as before.
 *
 *     const radios = radioGroup(options.map(isChosen));
 *     <div role="radiogroup" aria-label={…} onKeyDown={radios.onKeyDown}>
 *       {options.map((o, i) => <button role="radio" aria-checked={…} tabIndex={radios.tabIndex(i)} onClick={…}>)}
 *
 * The arithmetic is pure (`radioStep`, `tabStop`: tested in demo/radio.test.ts); the handler finds
 * the group's radios in the page when a key is pressed.
 */

/**
 * Where a key takes the focus from radio `at`, given which radios can be chosen (`enabled`, in
 * order): the arrows go to the next or the previous one that can be, round from one end to the
 * other; Home and End to the first and the last that can be. `rtl`: ← and → swap. Null: not a key
 * of the group's.
 */
export function radioStep(key: string, at: number, enabled: readonly boolean[], rtl = false): number | null {
  const n = enabled.length;
  if (!n) return null;
  const next = rtl ? 'ArrowLeft' : 'ArrowRight';
  const prev = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === 'Home' || key === 'End') {
    const order = [...enabled.keys()];
    if (key === 'End') order.reverse();
    return order.find((i) => enabled[i]) ?? null;
  }
  const dir = key === 'ArrowDown' || key === next ? 1 : key === 'ArrowUp' || key === prev ? -1 : 0;
  if (!dir) return null;
  for (let k = 1; k <= n; k++) {
    const i = (((at + dir * k) % n) + n) % n;
    if (enabled[i]) return i;
  }
  return null;
}

/** The radio the Tab key stops at: the chosen one, else the first. */
export function tabStop(checked: number, n: number): number {
  return checked >= 0 && checked < n ? checked : 0;
}

/** The radios of `group`, its own (not those of a group inside it). */
function radiosOf(group: HTMLElement): HTMLElement[] {
  return [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter((r) => r.closest('[role="radiogroup"]') === group);
}

const unavailable = (r: HTMLElement) => r.hasAttribute('disabled') || r.getAttribute('aria-disabled') === 'true';

/** The keys, on the `role="radiogroup"` element: they move the focus and choose the radio they reach (by clicking it). */
export function onRadioKeys(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
  const group = e.currentTarget as HTMLElement;
  const radios = radiosOf(group);
  const at = radios.findIndex((r) => r.contains(e.target as Node));
  if (at < 0) return;
  const to = radioStep(e.key, at, radios.map((r) => !unavailable(r)), getComputedStyle(group).direction === 'rtl');
  if (to === null) return;
  // Also keeps the arrows from scrolling the page, and from what the page does with them (the editor's stage moves its tile).
  e.preventDefault();
  const r = radios[to]!;
  r.focus();
  if (r.getAttribute('aria-checked') !== 'true') r.click();
}

/** A group's keys and its radios' `tabIndex`, given whether each radio is the chosen one. */
export function radioGroup(chosen: readonly boolean[]): { onKeyDown: (e: KeyboardEvent) => void; tabIndex: (i: number) => 0 | -1 } {
  const stop = tabStop(chosen.indexOf(true), chosen.length);
  return { onKeyDown: onRadioKeys, tabIndex: (i) => (i === stop ? 0 : -1) };
}
