/**
 * Changes to the list of screens the Screens view makes (views/Screens.tsx): putting a screen in
 * another place, a copy of one, a screen from another Kiosko with ids of its own. Pure, so they are
 * tested without a page (demo/screens-edit.test.ts).
 *
 * The order of the screens is the one the editor's pills, the Screens list, Home Assistant and the
 * Play page show them in, and the first is the one the editor opens on. Nothing else depends on it:
 * the server finds each screen, its thread and its panel by id.
 */
import type { DeviceConfig, Screen } from '@kiosko/core/model';

/** `screens` with screen `id` at position `to` (clamped to the list), or null when that moves nothing. */
export function moveScreen<T extends { id: string }>(screens: readonly T[], id: string, to: number): T[] | null {
  const from = screens.findIndex((s) => s.id === id);
  if (from < 0) return null;
  const at = Math.max(0, Math.min(screens.length - 1, Math.trunc(to)));
  if (at === from) return null;
  const out = [...screens];
  const [s] = out.splice(from, 1);
  out.splice(at, 0, s!);
  return out;
}

/**
 * A deep copy of `s` with ids of its own: the screen, its pages (and the pinned one with them), their
 * tiles and widgets, its interludes. Nothing else in a screen has an id, and nothing in it points at
 * another screen.
 */
export function freshIds(s: Screen, newId: (prefix: string) => string): Screen {
  const copy = structuredClone(s);
  copy.id = newId('screen');
  for (const p of copy.pages) {
    const old = p.id;
    p.id = newId('page');
    if (copy.pinnedPage === old) copy.pinnedPage = p.id;
    for (const t of p.tiles) {
      t.id = newId('tile');
      for (const w of t.widgets) w.id = newId('w');
    }
  }
  for (const i of copy.interludes ?? []) i.id = newId('interlude');
  return copy;
}

/**
 * A copy of `s` to sit next to it, named `name`: the same pages, look and settings, with ids of its
 * own (freshIds). It is a virtual screen (seen in the editor only) whatever `s` is: two screens
 * can't paint the same panel, and a Wi-Fi or browser screen's key and uid belong to the device it
 * was paired with. `connection` says whether `s` had one to leave behind, for the editor to say so.
 */
export function duplicateScreen(s: Screen, name: string, newId: (prefix: string) => string): { screen: Screen; connection: DeviceConfig['driver'] | null } {
  const screen = freshIds(s, newId);
  screen.name = name;
  screen.device = { driver: 'virtual' };
  return { screen, connection: s.device.driver === 'virtual' ? null : s.device.driver };
}

/**
 * A name for a copy that no screen has: `copy(name, 1)`, then `copy(name, 2)`… (the words are the
 * editor's language's: "ESP32 (copy)", "ESP32 (copy 2)"). A copy of a copy starts from its original's
 * name, so copying "ESP32 (copy)" gives "ESP32 (copy 2)", not "ESP32 (copy) (copy)".
 */
export function copyName(name: string, taken: readonly string[], copy: (name: string, n: number) => string): string {
  const isCopyOf = (original: string) => {
    if (original === name) return false;
    for (let n = 1; n < 100; n++) if (copy(original, n) === name) return true;
    return false;
  };
  const base = taken.find(isCopyOf) ?? name;
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const c = copy(base, n);
    if (!used.has(c)) return c;
  }
}
