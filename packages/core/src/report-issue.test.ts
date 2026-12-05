import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueBody, issueTitle, issueUrl, ISSUES_NEW } from './report-issue.ts';

const parts = (over = {}) => ({
  description: 'The clock screen stays black\nAfter updating it shows nothing.',
  text: '- **Kiosko** 0.2.29 · linux x64',
  logs: Array.from({ length: 80 }, (_, n) => `08:00:${String(n % 60).padStart(2, '0')} kiosko: line ${n} ${'x'.repeat(60)}`),
  includeLog: true,
  ...over,
});

test('the title is the first line, cut short; the body has the words, the report and the log folded away', () => {
  assert.equal(issueTitle('  The clock screen stays black \nmore'), 'The clock screen stays black');
  assert.equal(issueTitle('a'.repeat(200)).length, 90);
  const body = issueBody(parts());
  assert.match(body, /^\*\*What happened\*\*\n\nThe clock screen stays black\nAfter updating it shows nothing\.\n\n\*\*Kiosko and this computer\*\*\n\n- \*\*Kiosko\*\* 0\.2\.29/);
  assert.match(body, /<details><summary>Activity log \(last 80 lines, UTC\)<\/summary>\n\n```\n08:00:00 kiosko: line 0/);
  assert.doesNotMatch(issueBody(parts({ includeLog: false })), /details/);
  // A fence inside a log line can't close the block early.
  assert.doesNotMatch(issueBody(parts({ logs: ['a ``` b'] })), /a ``` b/);
});

test('the address: everything when it fits, else the newest log lines that do, else a note to paste', () => {
  const small = issueUrl(parts({ logs: ['08:00:00 kiosko: one'] }));
  assert.equal(small.logsKept, 1);
  assert.ok(small.whole);
  assert.ok(small.url.startsWith(`${ISSUES_NEW}?template=bug_report.md&labels=bug&title=The%20clock%20screen%20stays%20black&body=`));
  assert.match(decodeURIComponent(small.url), /line|one/);

  const big = issueUrl(parts());
  assert.ok(big.whole);
  assert.ok(big.logsKept > 0 && big.logsKept < 80, String(big.logsKept));
  assert.ok(big.url.length <= 7500);
  // The newest lines stay: the last one is in, the first is out.
  assert.match(decodeURIComponent(big.url), /line 79 /);
  assert.doesNotMatch(decodeURIComponent(big.url), /line 0 /);
  // One more line would not have fitted.
  assert.ok(`${ISSUES_NEW}?template=bug_report.md&labels=bug&title=${encodeURIComponent(issueTitle(parts().description))}&body=${encodeURIComponent(issueBody(parts(), big.logsKept + 1))}`.length > 7500);

  const huge = issueUrl(parts({ description: 'Too much\n' + 'y'.repeat(9000) }));
  assert.equal(huge.whole, false);
  assert.match(decodeURIComponent(huge.url), /Paste here/);
  assert.equal(issueUrl(parts({ description: '' })).url.includes('title=Problem%20report'), true);
});
