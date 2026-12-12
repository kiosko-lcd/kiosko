import { moodWidth, type Mood } from './kioskito-moods.ts';

export { kioskitoHtml, type Mood } from './kioskito-moods.ts';

/** Kioskito in a mood (see kioskito-moods.ts); `size` is the height in CSS pixels. */
export function Kioskito({ mood, size = 96, class: cls }: { mood: Mood; size?: number; class?: string }) {
  return <img class={`kioskito-mood${cls ? ` ${cls}` : ''}`} src={`kioskito/${mood}.svg`} width={moodWidth(size)} height={size} alt="" draggable={false} />;
}
