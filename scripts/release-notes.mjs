// A version's notes from CHANGELOG.md, as the body of its GitHub release (one line per paragraph):
//
//   node scripts/release-notes.mjs 0.2.15 > notes.md
//
// Prints the section under `## [0.2.15]` (without its heading), with the links into the repository
// made absolute at that version's tag (a release body has no folder to be relative to), and a line
// to the full list of changes. Exits 1, printing nothing, when CHANGELOG.md has no such section, so
// the release workflows fall back to GitHub's generated notes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = 'https://github.com/kiosko-lcd/kiosko';

/**
 * Joins a paragraph's or a list item's wrapped lines into one: GitHub shows every newline of a
 * release body as a line break.
 */
function unwrap(out, line) {
  const prev = out.at(-1);
  const starts = /^\s*$|^#|^\s*(?:[-*]|\d+\.)\s|^\||^```|^>/;
  if (prev && prev.trim() && !/^#/.test(prev) && !starts.test(line)) out[out.length - 1] = `${prev} ${line.trim()}`;
  else out.push(line);
  return out;
}

/** The notes of `version` in the changelog's text, or null. */
export function releaseNotes(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n');
  const esc = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = lines.findIndex((l) => new RegExp(`^## \\[${esc}\\]`).test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && (/^## /.test(l) || /^\[[^\]]+\]:\s/.test(l)));
  if (end < 0) end = lines.length;
  const tag = `v${version}`;
  const body = lines
    .slice(start + 1, end)
    .reduce(unwrap, [])
    .join('\n')
    .trim()
    // [text](docs/x.md) → the file at this release's tag.
    .replace(/\]\((?!https?:|mailto:|#)\.?\/?([^)\s]+)\)/g, (_m, path) => `](${REPO}/blob/${tag}/${path})`);
  if (!body) return null;
  const prev = changelog.match(new RegExp(`^\\[${esc}\\]:\\s*\\S+?/compare/(\\S+?)\\.\\.\\.`, 'm'))?.[1];
  const full = prev ? `\n\n**Full list of changes**: ${REPO}/compare/${prev}...${tag}` : '';
  return `${body}${full}\n`;
}

if (process.argv[1]?.endsWith('release-notes.mjs')) {
  const version = (process.argv[2] ?? '').replace(/^v/, '');
  if (!version) {
    console.error('usage: node scripts/release-notes.mjs <version>');
    process.exit(2);
  }
  const notes = releaseNotes(readFileSync(resolve(import.meta.dirname, '..', 'CHANGELOG.md'), 'utf8'), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no section for ${version}`);
    process.exit(1);
  }
  process.stdout.write(notes);
}
