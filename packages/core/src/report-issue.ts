/**
 * The issue a "Report a problem" makes: the person's words, then what Kiosko
 * says about itself (`/api/report`, already hidden what must be), then the
 * activity log folded away. And the github.com address that opens it filled
 * in: an address only takes so much, so the log loses its oldest lines until
 * it fits, and "Copy" keeps all of them.
 */

export const ISSUES_NEW = 'https://github.com/kiosko-lcd/kiosko/issues/new';
/** GitHub stops taking a new issue's address somewhere past 8 000 characters. */
export const MAX_URL = 7500;

export interface IssueParts {
  /** What the person wrote: the first line is the title. */
  description: string;
  /** The report's Markdown, from the server. */
  text: string;
  /** Log lines, oldest first. */
  logs: string[];
  includeLog: boolean;
}

/** The title: the description's first line, cut to fit a title. */
export function issueTitle(description: string): string {
  const first = description.trim().split(/\r?\n/, 1)[0]?.trim() ?? '';
  return first.length > 90 ? `${first.slice(0, 89).trimEnd()}…` : first;
}

/** The issue's text with the last `logLines` lines of the log (all of them by default). */
export function issueBody(p: IssueParts, logLines = p.logs.length): string {
  const words = p.description.trim() || '_(nothing written)_';
  const logs = p.includeLog ? p.logs.slice(p.logs.length - Math.min(logLines, p.logs.length)) : [];
  const out = ['**What happened**', '', words, '', '**Kiosko and this computer**', '', p.text];
  if (logs.length) {
    out.push('', `<details><summary>Activity log (last ${logs.length} lines, UTC)</summary>`, '', '```', ...logs.map((l) => l.replace(/```/g, "'''")), '```', '', '</details>');
  }
  out.push('', '<sub>Made with Kiosko\'s "Report a problem". Names, addresses and keys were hidden before it was shown to whoever sent it.</sub>');
  return out.join('\n');
}

const address = (title: string, body: string) => `${ISSUES_NEW}?template=bug_report.md&labels=bug&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;

/**
 * The address that opens the issue filled in, with as much of the log as
 * fits. `logsKept` says how many log lines made it; `whole` is false when
 * even the text without the log is too long (then the address carries a
 * note to paste what was copied instead).
 */
export function issueUrl(p: IssueParts, max = MAX_URL): { url: string; logsKept: number; whole: boolean } {
  const title = issueTitle(p.description) || 'Problem report';
  const all = p.includeLog ? p.logs.length : 0;
  // Fewer lines, shorter address: halve the step to find the most that fit.
  if (address(title, issueBody(p, all)).length <= max) return { url: address(title, issueBody(p, all)), logsKept: all, whole: true };
  let lo = 0;
  let hi = all;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (address(title, issueBody(p, mid)).length <= max) lo = mid;
    else hi = mid - 1;
  }
  const body = issueBody(p, lo);
  if (address(title, body).length <= max) return { url: address(title, body), logsKept: lo, whole: true };
  return { url: address(title, '**Paste here what Kiosko copied for you** (it was too long to fit in the link).'), logsKept: 0, whole: false };
}
