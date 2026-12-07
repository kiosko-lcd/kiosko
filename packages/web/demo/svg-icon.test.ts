// A plugin's inline SVG icon (svg-icon.ts, icons.tsx): drawn as a picture, never put in the page as HTML.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { VNode } from 'preact';
import { isInlineSvg, svgIcon, svgSrc } from '../src/svg-icon.ts';

const here = dirname(fileURLToPath(import.meta.url));
const PREFIX = 'data:image/svg+xml;charset=utf-8,';
// What would run if it were the page's HTML: a failing image's handler, a script, a link to javascript:.
const HOSTILE = '<svg viewBox="0 0 24 24"><image href="x" onerror="fetch(\'/api/config\')"></image><script>alert(1)</script><a href="javascript:alert(2)"><rect width="9" height="9"/></a></svg>';

type Props = Record<string, unknown> & { children?: unknown };

/** Every element of a tree of vnodes, as [type, props]. */
function* elements(v: unknown): Generator<[unknown, Props]> {
  if (!v || typeof v !== 'object') return;
  if (Array.isArray(v)) {
    for (const x of v) yield* elements(x);
    return;
  }
  const n = v as VNode<Props>;
  yield [n.type, n.props];
  yield* elements(n.props?.children);
}

function assertPicture(v: unknown, svg: string): void {
  const all = [...elements(v)];
  assert.equal(all.length, 1, 'one element, nothing inside it');
  const [type, props] = all[0]!;
  assert.equal(type, 'img');
  assert.equal(props.dangerouslySetInnerHTML, undefined);
  assert.equal(props.children, undefined);
  assert.equal(props.alt, '');
  const src = String(props.src);
  assert.ok(src.startsWith(PREFIX), src);
  // The SVG only as the address's escaped text: no tag, no quote to leave the attribute by.
  assert.doesNotMatch(src.slice(PREFIX.length), /[<>"\s]/);
  assert.equal(decodeURIComponent(src.slice(PREFIX.length)), svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));
}

test('svg icon: an inline SVG with handlers and a script is an <img> whose address holds it, never HTML', () => {
  const v = svgIcon(HOSTILE, 18, 'big');
  assertPicture(v, HOSTILE);
  const [, props] = [...elements(v)][0]!;
  assert.equal(props.class, 'icon big');
  assert.equal(props.width, 18);
  assert.equal(props.height, 18);
});

test('svg icon: an inline SVG or a Lucide name', () => {
  assert.equal(isInlineSvg(HOSTILE), true);
  assert.equal(isInlineSvg(`  \n${HOSTILE}`), true);
  for (const name of ['hourglass', 'git-pull-request', '', undefined, 'svg', '<b>x</b>']) assert.equal(isInlineSvg(name), false, String(name));
});

test('svg icon: as a picture it is XML, so it gets the namespace it may lack inline (and xlink\'s when used)', () => {
  const plain = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
  assert.equal(decodeURIComponent(svgSrc(plain).slice(PREFIX.length)), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>');
  const own = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>';
  assert.equal(decodeURIComponent(svgSrc(` ${own} `).slice(PREFIX.length)), own);
  const xlink = '<svg viewBox="0 0 24 24"><use xlink:href="#a"/></svg>';
  assert.equal(decodeURIComponent(svgSrc(xlink).slice(PREFIX.length)), '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24"><use xlink:href="#a"/></svg>');
});

test('Icon (the editor\'s component): a plugin\'s inline SVG comes out as that <img>, a Lucide name as its own <svg>', async () => {
  // icons.tsx is JSX: bundled as the editor is, then called as Preact would.
  const out = await build({ entryPoints: [join(here, '../src/icons.tsx')], bundle: true, write: false, format: 'esm', platform: 'neutral', jsx: 'automatic', jsxImportSource: 'preact', conditions: ['source'], mainFields: ['module', 'main'], logLevel: 'silent' });
  const { Icon } = (await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0]!.text).toString('base64')}`)) as { Icon: (p: { name?: string; size?: number; class?: string }) => unknown };
  assertPicture(Icon({ name: HOSTILE, size: 22, class: 'x' }), HOSTILE);
  const lucide = [...elements(Icon({ name: 'hourglass' }))];
  assert.equal(lucide[0]![0], 'svg');
  assert.ok(lucide.length > 1, 'its paths inside');
  assert.ok(lucide.every(([, p]) => p.dangerouslySetInnerHTML === undefined));
});
