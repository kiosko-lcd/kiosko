/**
 * Changes to the list of screens the Screens view makes (views/Screens.tsx): putting a screen in
 * another place. Pure, so they are tested without a page (demo/screens-edit.test.ts).
 *
 * The order of the screens is the one the editor's pills, the Screens list, Home Assistant and the
 * Play page show them in, and the first is the one the editor opens on. Nothing else depends on it:
 * the server finds each screen, its thread and its panel by id.
 */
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
