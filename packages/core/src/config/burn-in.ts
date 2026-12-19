/**
 * Burn-in risk: a screen whose tile edges, titles and chrome stay in the same
 * place for a long time. An OLED or AMOLED panel (most phones, some tablets
 * and TVs) burns that in for good; an LCD can keep a ghost of it for a while.
 * The widgets inside a tile change, but the frame around them doesn't: what
 * matters is how long one layout stays, and whether pixel shift moves it
 * enough.
 *
 * Kiosko can't know what panel a screen has, so the editor warns on the
 * layout and offers the two fixes here: a mirrored page that takes turns with
 * the still one, and a stronger pixel shift. Pure (no Node), shared by the
 * editor and its tests.
 */
import { newId, type Page, type Screen } from './model.ts';

export const BURN_IN = {
  /** A layout still for longer than this is a risk (an AMOLED starts to keep it after hours, but a screen on all day adds them up fast). */
  stillMs: 10 * 60_000,
  /** Pixel shift from this many pixels up blurs the edges enough. */
  shiftPx: 4,
  /** What the fixes set: each layout this long on screen… */
  turnMs: 25_000,
  /** …and this pixel shift. */
  shift: { enabled: true, amplitude: 6, periodMs: 2 * 60_000 },
} as const;

export interface BurnInRisk {
  /** The longest time one layout stays on screen; null = always the same one. */
  stillMs: number | null;
  /** Pixel shift: off, on but too small to blur edges, or enough. */
  shift: 'off' | 'weak';
  /** Which fixes apply: a mirrored page (not when the layout is the same mirrored), and a stronger shift. */
  fixes: ('mirror' | 'shift')[];
}

/** The pages that take turns on this screen (context pages only come up now and then). */
function rotation(s: Screen): Page[] {
  const pinned = s.pinnedPage ? s.pages.find((p) => p.id === s.pinnedPage) : undefined;
  if (pinned) return [pinned];
  return s.pages.filter((p) => p.enabled !== false && (!p.showWhen?.length || p.inRotation));
}

/** Where the tile edges are: the grid and every tile's box. Two pages with the same key look the same but for what is inside. */
function layoutKey(p: Page): string {
  const g = p.grid;
  const tiles = p.tiles.map((t) => `${t.x},${t.y},${t.w},${t.h}`).sort();
  return `${g.cols}x${g.rows}/${g.gap}/${g.padding}|${tiles.join(';')}`;
}

/** The page mirrored left to right, with new ids; durationMs as given. */
function mirrored(p: Page, durationMs: number): Page {
  const cols = p.grid.cols;
  return {
    ...structuredClone(p),
    id: newId('page'),
    name: `${p.name} ⇄`,
    durationMs,
    tiles: p.tiles.map((t) => ({ ...structuredClone(t), id: newId('tile'), x: cols - t.x - t.w, widgets: t.widgets.map((w) => ({ ...structuredClone(w), id: newId('w') })) })),
  };
}

/**
 * The risk on this screen, or null when there is none: off, a layout that
 * changes often enough, or a pixel shift big enough.
 */
export function burnInRisk(s: Screen): BurnInRisk | null {
  if (!s.enabled) return null;
  const pages = rotation(s);
  if (!pages.length || pages.every((p) => !p.tiles.length)) return null;
  const shiftOk = s.pixelShift.enabled && s.pixelShift.amplitude >= BURN_IN.shiftPx;
  if (shiftOk) return null;
  // The longest run of pages in a row with the same layout, the rotation being a loop.
  const keys = pages.map(layoutKey);
  let stillMs: number | null = null;
  if (new Set(keys).size > 1) {
    const ms = pages.map((p) => p.durationMs ?? 10 * 60_000);
    const start = keys.findIndex((k, i) => k !== keys[(i - 1 + keys.length) % keys.length]);
    let run = 0;
    let longest = 0;
    for (let n = 0; n < keys.length; n++) {
      const i = (start + n) % keys.length;
      run = n > 0 && keys[i] === keys[(i - 1 + keys.length) % keys.length] ? run + ms[i]! : ms[i]!;
      longest = Math.max(longest, run);
    }
    stillMs = longest;
  }
  if (stillMs !== null && stillMs <= BURN_IN.stillMs) return null;
  const first = pages[0]!;
  const fixes: BurnInRisk['fixes'] = [];
  if (pages.length === 1 && !s.pinnedPage && layoutKey(mirrored(first, 0)) !== layoutKey(first)) fixes.push('mirror');
  fixes.push('shift');
  return { stillMs, shift: s.pixelShift.enabled ? 'weak' : 'off', fixes };
}

/**
 * A fix applied to the screen, in place (the editor calls it inside its own
 * update): `mirror` adds a mirrored copy of the only page and makes both take
 * turns every BURN_IN.turnMs; `shift` sets a pixel shift that blurs the edges.
 */
export function fixBurnIn(s: Screen, fix: 'mirror' | 'shift'): void {
  if (fix === 'shift') {
    s.pixelShift = { ...BURN_IN.shift };
    return;
  }
  const page = rotation(s)[0];
  if (!page) return;
  page.durationMs = BURN_IN.turnMs;
  s.pages.splice(s.pages.indexOf(page) + 1, 0, mirrored(page, BURN_IN.turnMs));
}
