/**
 * The Settings view's sections and address (views/Settings.tsx), pure so they are tested without a
 * page (demo/settings-route.test.ts):
 * - `#/settings`: the section shown last (Panels, the first time);
 * - `#/settings/<section>`: that section.
 * As with the Screens view's tabs, changing section replaces the address: Back leaves Settings
 * instead of going through its sections. Sections go by how often they are used: the panels' look
 * first, what is set once and left (language, setup) and what is technical (threads) last.
 */
export const SETTINGS_SECTIONS = ['panels', 'place', 'sources', 'integrations', 'general', 'advanced'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
/** The first section, and where a section the address doesn't know goes. */
export const FIRST_SECTION: SettingsSection = 'panels';
export const SETTINGS_HASH = '#/settings';

export function isSettingsSection(x: string | undefined): x is SettingsSection {
  return (SETTINGS_SECTIONS as readonly string[]).includes(x ?? '');
}

/** The section in `route` (the address after `#/`, as the store's `route` has it), or null: none, another view, one it doesn't know. */
export function parseSettingsRoute(route: string): SettingsSection | null {
  const parts = (route.split('?')[0] ?? '').split('/').filter(Boolean);
  return parts[0] === 'settings' && isSettingsSection(parts[1]) ? parts[1] : null;
}

/** The address of a section. */
export function settingsHash(section: SettingsSection): string {
  return `${SETTINGS_HASH}/${section}`;
}

/**
 * The sections this editor has, in order. The browser demo has no server to link to Home Assistant
 * or to push to: no Integrations there.
 */
export function sectionsFor(o: { demo: boolean }): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => !(o.demo && s === 'integrations'));
}

/** The section to show: the one asked for when there is such a section here, else the first. */
export function pickSection(want: SettingsSection | null | undefined, available: readonly SettingsSection[]): SettingsSection {
  return want && available.includes(want) ? want : (available[0] ?? FIRST_SECTION);
}

/** Lower case without accents, so "Fotos" finds "fotos" and "tiempo" finds "Tiempo". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Whether a data source is one the filter asks for: every word typed is somewhere in its name, its
 * type (`weather/current`) or its description, whatever the case and accents. Nothing typed: all.
 */
export function sourceMatches(s: { name: string; type: string; description?: string }, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fold(`${s.name} ${s.type} ${s.description ?? ''}`);
  return words.every((w) => text.includes(w));
}

/** A source's state as the server tells it (the parts of `Status['sources'][number]` used here). */
export interface SourceState {
  type: string;
  key?: string;
  ok: boolean;
}

/** The state of source `type` read with its default profile (`key` is the profile's; older servers send none). */
export function sourceState<S extends SourceState>(type: string, states: readonly S[] | undefined): S | undefined {
  return states?.find((x) => (x.key ?? x.type) === type) ?? states?.find((x) => x.type === type);
}

/** How many of these sources are failing now (their default profile's state): the Data sources tab says so. */
export function failingSources(types: readonly string[], states: readonly SourceState[] | undefined): number {
  return types.filter((t) => sourceState(t, states)?.ok === false).length;
}

/**
 * The sources in the order Data sources lists them: the failing ones first (they open by
 * themselves, and the tab's "!" sends you to them), the rest as they came.
 */
export function failingFirst<T extends { type: string }>(list: readonly T[], states: readonly SourceState[] | undefined): T[] {
  const bad = (s: T) => sourceState(s.type, states)?.ok === false;
  return [...list.filter(bad), ...list.filter((s) => !bad(s))];
}
