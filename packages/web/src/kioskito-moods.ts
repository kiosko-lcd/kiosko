/**
 * Kioskito in the editor, at the moments that matter: asleep while there is
 * no panel, surprised by news or an empty search, in love with a new plugin.
 * The flat drawings live in public/kioskito (copies of brand/mascot), so they
 * cost nothing until a page shows one. Plain TypeScript, so the store can
 * name a mood; the component is in kioskito.tsx.
 */
export type Mood = 'hello' | 'sleep' | 'wow' | 'love';

/** The drawings are 340 × 440: a height in CSS pixels gives the width. */
export const moodWidth = (height: number): number => Math.round((height * 340) / 440);

/** Kioskito as HTML text, for the places that build pages as text (the start-up error page). */
export function kioskitoHtml(mood: Mood, size = 96, cls = ''): string {
  return `<img class="kioskito-mood${cls ? ` ${cls}` : ''}" src="kioskito/${mood}.svg" width="${moodWidth(size)}" height="${size}" alt="" />`;
}
