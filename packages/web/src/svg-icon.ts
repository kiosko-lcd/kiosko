/**
 * A plugin's own icon, given as an inline SVG string (the SDK allows it next
 * to a Lucide name), drawn as a picture: an <img> whose address holds the SVG.
 * An SVG drawn as a picture runs no script, fires no event handler and loads
 * nothing else, so a plugin's icon can't act in the editor's page. Put in the
 * page as HTML, `<image href="x" onerror="…">` would run there, with all the
 * editor can do. Drawn apart from the page, it doesn't take the text's colour:
 * `currentColor` is black in it.
 */
import { h } from 'preact';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** Whether an icon is an inline SVG string rather than a Lucide name. */
export const isInlineSvg = (name: string | undefined): name is string => !!name && name.trim().startsWith('<svg');

/**
 * The SVG as an image's address. A picture's SVG is read as XML, where the root
 * needs its namespace (inline in HTML it could do without): added when missing,
 * and xlink's when it uses `xlink:` without declaring it.
 */
export function svgSrc(svg: string): string {
  let s = svg.trim();
  if (s.startsWith('<svg')) {
    const open = /^<svg\b[^>]*>/.exec(s)?.[0] ?? '';
    let ns = '';
    if (!/\sxmlns\s*=/.test(open)) ns += ` xmlns="${SVG_NS}"`;
    if (/\bxlink:/.test(s) && !/\sxmlns:xlink\s*=/.test(open)) ns += ` xmlns:xlink="${XLINK_NS}"`;
    if (ns) s = `<svg${ns}${s.slice(4)}`;
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;
}

/** An inline SVG icon as an <img>, the size and class of the editor's other icons. */
export function svgIcon(svg: string, size: number, cls?: string) {
  return h('img', { class: `icon ${cls ?? ''}`, src: svgSrc(svg), width: size, height: size, alt: '', 'aria-hidden': 'true', draggable: false });
}
