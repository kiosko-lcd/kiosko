import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

// Browsers keep a page's icon apart from their HTTP cache, by its address: an icon redrawn at the same address
// stays as it was (Kiosko's blue one did, after the orange). So every icon link carries `?v=` and the start of
// the icon's SHA-256, and this test says when a new drawing needs a new one.
const web = join(import.meta.dirname, '..');
// Line ends as committed (LF): a Windows checkout may turn them into CRLF.
const version = createHash('sha256').update(readFileSync(join(web, 'public/icon.svg'), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 8);

const files = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return ['node_modules', 'dist', 'out'].includes(e.name) ? [] : files(join(d, e.name));
    return /\.(html|mjs|webmanifest)$/.test(e.name) ? [join(d, e.name)] : [];
  });

test("every icon link asks for this drawing of Kiosko's icon", () => {
  const links: string[] = [];
  for (const f of files(web)) {
    const text = readFileSync(f, 'utf8');
    // <link rel="icon">, <link rel="apple-touch-icon"> and a manifest's icons.
    for (const m of text.matchAll(/<link[^>]*rel="(?:icon|apple-touch-icon)"[^>]*>|"src":\s*"[^"]*icon\.svg[^"]*"/g)) {
      if (!m[0].includes('icon.svg')) continue;
      links.push(`${relative(web, f)}: ${m[0]}`);
      assert.match(m[0], new RegExp(`icon\\.svg\\?v=${version}"`), `${relative(web, f)}: icon.svg?v=${version} (the icon changed, or the link has no version)`);
    }
  }
  // The editor, its manifest, the screens' viewer (icon and home-screen shortcut), the site and the store, the 3D page.
  assert.ok(links.length >= 7, links.join('\n'));
});
