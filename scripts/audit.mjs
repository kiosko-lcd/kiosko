#!/usr/bin/env node
// The dependency audit: what a release must pass, and what CI runs on every
// pull request, every week and on every `v*` tag (.github/workflows/audit.yml).
//
//   node scripts/audit.mjs            audit the installed tree (run `npm install` first)
//   node scripts/audit.mjs --fresh    the same, unless it passed in the last hour with
//                                     the same package-lock.json (prepublishOnly: one
//                                     audit for all the packages of a release)
//
// It fails on:
//   - a known vulnerability, moderate or worse, in what Kiosko ships (dependencies);
//   - a high or critical one anywhere, the build and test tools included;
//   - a package whose registry signature or attestation does not check out;
//   - an entry of .github/audit-allow.json past its date.
// An advisory that cannot be fixed yet (no patched version, or it does not reach
// Kiosko) goes into .github/audit-allow.json with the reason and a date to look at
// it again: {"id": "GHSA-xxxx-xxxx-xxxx", "reason": "...", "until": "2027-03-01"}.
//
// In GitHub Actions it also writes a summary: the findings, and the dependencies
// with a newer major version (not a failure: a reminder).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const SHIPPED_MIN = RANK.moderate;
const ANY_MIN = RANK.high;
const summary = [];
const say = (line = '') => { console.log(line); summary.push(line); };

const lock = join(root, 'package-lock.json');
const lockHash = existsSync(lock) ? createHash('sha256').update(readFileSync(lock)).digest('hex') : '';
const stamp = join(root, 'node_modules', '.cache', 'kiosko-audit.json');
if (process.argv.includes('--fresh') && existsSync(stamp)) {
  try {
    const s = JSON.parse(readFileSync(stamp, 'utf8'));
    if (s.lockHash === lockHash && Date.now() - s.at < 3600_000) {
      console.log(`audit: passed ${Math.round((Date.now() - s.at) / 60000)} min ago with this package-lock.json`);
      process.exit(0);
    }
  } catch { /* a broken stamp: audit again */ }
}

const run = (args) => spawnSync(npm, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, shell: process.platform === 'win32' });
/** npm audit --json, read even when it exits 1 (it does when it finds something). */
function audit(extra) {
  const r = run(['audit', '--json', ...extra]);
  let j;
  try { j = JSON.parse(r.stdout); } catch { throw new Error(`npm audit ${extra.join(' ')}: no answer (${(r.stderr || '').trim().split('\n').pop()})`); }
  if (j.error) throw new Error(`npm audit ${extra.join(' ')}: ${j.error.summary ?? j.error.code}`);
  return j;
}
/** The advisories behind an audit report, one per advisory and package. */
function advisories(report) {
  const out = new Map();
  for (const v of Object.values(report.vulnerabilities ?? {})) {
    for (const via of v.via ?? []) {
      if (typeof via !== 'object') continue;
      const id = String(via.url ?? '').split('/').pop() || String(via.source);
      out.set(`${id} ${via.name}`, { id, name: via.name, severity: via.severity, title: via.title, url: via.url, range: via.range, fix: v.fixAvailable });
    }
  }
  return [...out.values()];
}

const allowFile = join(root, '.github', 'audit-allow.json');
const allow = existsSync(allowFile) ? JSON.parse(readFileSync(allowFile, 'utf8')) : [];
const today = new Date().toISOString().slice(0, 10);
const problems = [];
for (const a of allow) {
  if (!a.id || !a.reason || !/^\d{4}-\d{2}-\d{2}$/.test(a.until ?? '')) problems.push(`audit-allow.json: an entry needs id, reason and until (YYYY-MM-DD): ${JSON.stringify(a)}`);
  else if (a.until < today) problems.push(`audit-allow.json: ${a.id} was allowed until ${a.until}: look at it again (fix it, or give it a new date and the reason)`);
}
// The Docker image scan's allow list (.grype.yaml) has a review date too.
const grype = join(root, '.grype.yaml');
const reviewBy = existsSync(grype) ? /^# review-by: (\d{4}-\d{2}-\d{2})$/m.exec(readFileSync(grype, 'utf8'))?.[1] : undefined;
if (reviewBy && reviewBy < today) problems.push(`.grype.yaml: its allowed vulnerabilities were to be looked at again by ${reviewBy}: fix or drop them, or give a new date and the reason`);
const allowed = new Set(allow.filter((a) => a.until >= today).map((a) => a.id));
const used = new Set();

say('## Dependency audit');
say();
const shipped = advisories(audit(['--omit=dev']));
const all = advisories(audit([]));
const shippedKeys = new Set(shipped.map((a) => `${a.id} ${a.name}`));
for (const a of all) {
  const ships = shippedKeys.has(`${a.id} ${a.name}`);
  const min = ships ? SHIPPED_MIN : ANY_MIN;
  const tag = `${a.severity} ${a.name} ${a.range ?? ''} — ${a.title} (${a.url})${ships ? '' : ' [build/test only]'}`;
  if (allowed.has(a.id)) { used.add(a.id); say(`- allowed: ${tag}`); continue; }
  if ((RANK[a.severity] ?? 0) >= min) problems.push(`${tag}${a.fix ? ' — a fix is available: npm audit fix' : ' — no fix yet: see .github/audit-allow.json'}`);
  else say(`- below the bar: ${tag}`);
}
for (const id of allowed) if (!used.has(id)) say(`- audit-allow.json: ${id} no longer appears; its entry can go`);
say(`Known vulnerabilities: ${all.length} advisories (${shipped.length} in what Kiosko ships).`);

// A local checkout can hold old copies of Kiosko's own unpublished packages (@kiosko/web,
// @kiosko/server) in a plugin's node_modules, which npm then looks for on the registry: then
// only what ships is checked, and it says so. CI's clean install checks everything.
let sig = run(['audit', 'signatures']);
let sigText = `${sig.stdout}${sig.stderr}`.trim();
const ownMissing = sig.status !== 0 && /E404[\s\S]*'@(kiosko|loksly)\/[^@']+@[^']+' could not be found/.test(sigText);
if (ownMissing) {
  sig = run(['audit', 'signatures', '--omit=dev']);
  sigText = `${sig.stdout}${sig.stderr}`.trim();
  say("Registry signatures: dependencies only (this checkout keeps unpublished copies of Kiosko's own packages under a plugin)");
}
if (sig.status !== 0) problems.push(`npm audit signatures failed:\n${sigText}`);
else say(`Registry signatures: ${sigText.split('\n').filter((l) => /^\d+ packages? ha/.test(l.trim())).join('; ')}`);

// Not a failure: a newer major version is work to plan, not a vulnerability.
// Under 1.0 a minor version is a major one (0.170 → 0.188 breaks things too).
const major = (v) => { const [a, b] = v.split('.'); return a === '0' ? `0.${b}` : a; };
try {
  const o = run(['outdated', '--json']);
  const behind = Object.entries(JSON.parse(o.stdout || '{}'))
    .flatMap(([name, v]) => (Array.isArray(v) ? v : [v]).map((x) => ({ name, ...x })))
    .filter((x) => x.current && x.latest && major(x.current) !== major(x.latest));
  const names = [...new Set(behind.map((x) => `${x.name} ${x.current} → ${x.latest}`))].sort();
  if (names.length) { say(); say(`Behind by a major version (${names.length}): ${names.join(', ')}`); }
} catch { /* npm outdated is only a reminder */ }

say();
if (problems.length) {
  say(`**${problems.length} problem(s):**`);
  for (const p of problems) say(`- ${p}`);
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
if (problems.length) process.exit(1);

mkdirSync(dirname(stamp), { recursive: true });
writeFileSync(stamp, JSON.stringify({ lockHash, at: Date.now() }));
console.log('audit: passed');
