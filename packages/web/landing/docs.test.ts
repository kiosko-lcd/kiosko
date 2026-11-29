import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error: a plain ES module of the site's build
import { guidePath, renderMarkdown, slug } from './docs.mjs';
// @ts-expect-error: a plain ES module of the release workflows
import { releaseNotes } from '../../../scripts/release-notes.mjs';

const docs = fileURLToPath(new URL('../../../docs/', import.meta.url));

test('guides: the Markdown they use, Chinese lines joined without a space', () => {
  const { title, html } = renderMarkdown(
    '# 快速入门\n\n第一行，\n第二行。Kiosko\nis here.\n\n- a `<b>` **b**\n- [usb](usb.md#x) <https://x.dev/>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```sh\nnpm i -g kiosko\n```\n\n> 想先看看？\n',
    (h: string) => (h.startsWith('usb.md') ? '../usb/#x' : h),
  );
  assert.equal(title, '快速入门');
  assert.match(html, /<h1 id="快速入门">快速入门<\/h1>/);
  assert.match(html, /<p>第一行，第二行。Kiosko is here\.<\/p>/);
  assert.match(html, /<li>a <code>&lt;b&gt;<\/code> <strong>b<\/strong><\/li>/);
  assert.match(html, /<a href="\.\.\/usb\/#x">usb<\/a> <a href="https:\/\/x\.dev\/">/);
  assert.match(html, /<th>a<\/th><th>b<\/th>.*<td>1<\/td><td>2<\/td>/);
  assert.match(html, /<pre><code class="language-sh">npm i -g kiosko<\/code><\/pre>/);
  assert.match(html, /<blockquote><p>想先看看？<\/p><\/blockquote>/);
});

test('guides: anchors as GitHub makes them, so the guides\' own links land', () => {
  assert.equal(slug('国内网络'), '国内网络');
  assert.equal(slug('Windows：使用安装程序'), 'windows使用安装程序');
  assert.equal(slug('Linux 和 macOS：使用 npm'), 'linux-和-macos使用-npm');
});

test('guides: each language links to its own guides on the site, where they exist', () => {
  assert.equal(guidePath(docs, 'zh-Hans', 'install'), 'zh-Hans/docs/install/');
  assert.equal(guidePath(docs, 'zh-Hant', 'usb'), 'zh-Hant/docs/usb/');
  // The USB guide in every language: English from docs/usb.md, at /docs/usb/.
  assert.equal(guidePath(docs, 'en', 'usb'), 'docs/usb/');
  assert.equal(guidePath(docs, 'es', 'usb'), 'es/docs/usb/');
  assert.equal(guidePath(docs, 'de', 'usb'), 'de/docs/usb/');
  // The Wi-Fi screens guide in every language.
  for (const [l, path] of [['en', 'docs/remote-screens/'], ['es', 'es/docs/remote-screens/'], ['de', 'de/docs/remote-screens/'], ['zh-Hant', 'zh-Hant/docs/remote-screens/'], ['zh-Hans', 'zh-Hans/docs/remote-screens/']]) assert.equal(guidePath(docs, l!, 'remote-screens'), path);
  // The browser screens guide too.
  for (const [l, path] of [['en', 'docs/browser-screens/'], ['es', 'es/docs/browser-screens/'], ['de', 'de/docs/browser-screens/'], ['zh-Hant', 'zh-Hant/docs/browser-screens/'], ['zh-Hans', 'zh-Hans/docs/browser-screens/']]) assert.equal(guidePath(docs, l!, 'browser-screens'), path);
  // Pages, turns and context pages, in every language.
  for (const [l, path] of [['en', 'docs/pages/'], ['es', 'es/docs/pages/'], ['de', 'de/docs/pages/'], ['zh-Hant', 'zh-Hant/docs/pages/'], ['zh-Hans', 'zh-Hans/docs/pages/']]) assert.equal(guidePath(docs, l!, 'pages'), path);
  // What's new, in every language.
  for (const [l, path] of [['en', 'docs/whats-new/'], ['es', 'es/docs/whats-new/'], ['de', 'de/docs/whats-new/'], ['zh-Hant', 'zh-Hant/docs/whats-new/'], ['zh-Hans', 'zh-Hans/docs/whats-new/']]) assert.equal(guidePath(docs, l!, 'whats-new'), path);
  // The install guide is the README in English (and not translated yet into Spanish or German).
  assert.equal(guidePath(docs, 'en', 'install'), null);
  assert.equal(guidePath(docs, 'es', 'install'), null);
});

test("what's new: CHANGELOG.md has the version being released, and every language's page names it", () => {
  const root = new URL('../../../', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const changelog = readFileSync(new URL('CHANGELOG.md', root), 'utf8');
  // The release workflows take the GitHub release's notes from here.
  assert.ok(releaseNotes(changelog, version), `CHANGELOG.md: add a "## [${version}]" section`);
  for (const l of ['', 'es/', 'de/', 'zh-Hans/', 'zh-Hant/']) {
    const md = readFileSync(new URL(`docs/${l}whats-new.md`, root), 'utf8');
    assert.match(md, new RegExp(`^## ${version.replace(/\./g, '\\.')}\\b`, 'm'), `docs/${l}whats-new.md: add ${version}`);
  }
});

test('release notes: a version\'s section, one line per paragraph, links at its tag', () => {
  const md = '# Changelog\n\n## [1.2.0] - 2026-01-02\n\n### Added\n\n- **A thing.** It is\n  wrapped. See [Pages](docs/pages.md).\n\nA paragraph\non two lines.\n\n## [1.1.0] - 2026-01-01\n\n- old\n\n[1.2.0]: https://github.com/kiosko-lcd/kiosko/compare/v1.1.0...v1.2.0\n';
  assert.equal(
    releaseNotes(md, '1.2.0'),
    '### Added\n\n- **A thing.** It is wrapped. See [Pages](https://github.com/kiosko-lcd/kiosko/blob/v1.2.0/docs/pages.md).\n\nA paragraph on two lines.\n\n**Full list of changes**: https://github.com/kiosko-lcd/kiosko/compare/v1.1.0...v1.2.0\n',
  );
  assert.equal(releaseNotes(md, '1.1.0'), '- old\n');
  assert.equal(releaseNotes(md, '1.3.0'), null);
});
