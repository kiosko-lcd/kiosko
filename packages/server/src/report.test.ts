import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, redact, REPORT_LOG_LINES, type ReportInput } from './report.ts';

const WHO = { home: '/home/marta', user: 'marta', hostname: 'salon-pc' };

test('redact: the home folder, the user and the machine, e-mails, keys in addresses and headers, IP and MAC addresses, long tokens', () => {
  const cases: [string, string][] = [
    ['loading /home/marta/.config/kiosko/config.json', 'loading ~/.config/kiosko/config.json'],
    ['C:\\Users\\marta\\AppData failed', 'C:\\Users\\<user>\\AppData failed'],
    ['GET https://api.example.com/v1?city=Murcia&apiKey=abc123&token=zz9 failed', 'GET https://api.example.com/v1?city=Murcia&apiKey=<hidden>&token=<hidden> failed'],
    ['https://x.test/cb?code=4/0AY0e&state=ok', 'https://x.test/cb?code=<hidden>&state=ok'],
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc', 'Authorization: <hidden> <hidden>'],
    ['{"password":"hunter2","user":"x"}', '{"password":"<hidden>","user":"x"}'],
    ['mail from ana.perez@example.org bounced', 'mail from <email> bounced'],
    ['https://bob:s3cret@nas.local/share', 'https://<hidden>@nas.local/share'],
    ['screen at 192.168.50.168 not answering', 'screen at 192.168.x.x not answering'],
    ['proxy 85.12.34.56 refused, local 127.0.0.1 fine', 'proxy x.x.x.x refused, local 127.0.0.1 fine'],
    ['meter C7:6B:06:06:2C:25 silent', 'meter C7:6B:06:xx:xx:xx silent'],
    ['session 3f9a1c0e8b7d6a5f4e3d2c1b0a998877 expired', 'session <hidden> expired'],
    ['salon-pc is up', '<host> is up'],
  ];
  for (const [input, want] of cases) assert.equal(redact(input, WHO), want, input);
});

test('redact keeps what helps: words that only look like secret names, HTTP codes, versions, plain words, short names', () => {
  const keep = ['HTTP code: 503 from api.met.no', 'tap: pass to the next widget', 'invalid token for this channel', 'Kiosko 0.2.29 on linux', 'kiosko-plugin-telegram/0.1.1', 'a-very-long-hyphenated-plugin-name-that-is-just-words'];
  for (const s of keep) assert.equal(redact(s, WHO), s, s);
  // A user named like a common word ("root", or 2 letters) is not hunted through the text.
  assert.equal(redact('root of the tree, ab', { home: '/root', user: 'root', hostname: 'ab' }), 'root of the tree, ab');
});

const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  version: '0.2.29',
  platform: 'linux',
  arch: 'x64',
  osRelease: '7.0.0-44-generic',
  node: 'v26.13.0',
  locale: 'es-ES',
  install: { kind: 'npm', service: 'systemd' },
  sandbox: false,
  demo: false,
  plugins: [
    { id: 'core', version: '0.2.29', official: true, origin: 'builtin', enabled: true },
    { id: 'news', version: '0.3.2', official: true, origin: 'npm:kiosko-plugin-news', enabled: true },
    { id: 'disks', version: '0.1.1', official: false, origin: '/home/marta/.config/kiosko/plugins/disks', enabled: true, isolation: { state: 'failed', lastError: 'cannot read /home/marta/secret' } },
  ],
  refused: [{ id: 'old', why: 'needs Kiosko 0.3' }],
  loadProblems: [],
  screens: [
    { driver: 'file', width: 1920, height: 462, rotate: 180, enabled: true, presence: 'present', deviceOk: true, deviceCode: 'fileWriting', fps: 0.8, thread: true },
    { driver: 'remote', width: 172, height: 320, enabled: true, presence: 'absent', deviceOk: false, deviceMessage: 'not answering at 192.168.50.168', paused: true },
  ],
  problems: ['weather: https://api.example.com/?key=abc failed'],
  alerts: [{ plugin: 'disks' }, { plugin: 'disks' }, { plugin: 'telegram' }],
  logs: Array.from({ length: 120 }, (_, n) => ({ at: Date.UTC(2026, 11, 5, 8, 0, n), scope: 'kiosko', message: `line ${n} from /home/marta/x` })),
  ...WHO,
  ...over,
});

test('the report: versions, install, screens by kind and size (never their names), plugins, failures, alerts by plugin; all hidden what must be', () => {
  const r = buildReport(input());
  assert.match(r.text, /\*\*Kiosko\*\* 0\.2\.29 · linux x64 \(7\.0\.0-44-generic\) · Node v26\.13\.0/);
  assert.match(r.text, /\*\*Installed\*\* npm \(systemd\) · \*\*language\*\* es-ES/);
  assert.match(r.text, /\| file \| 1920×462 ↻180 \| yes \| present \| ok \(fileWriting\) \| 0\.8 \| own \|/);
  assert.match(r.text, /\| remote \| 172×320 \| paused \| absent \| ✗ not answering at 192\.168\.x\.x \|/);
  assert.match(r.text, /Official: core 0\.2\.29, news 0\.3\.2/);
  assert.match(r.text, /- disks 0\.1\.1, isolated: failed \(cannot read ~\/secret\) · folder/);
  assert.match(r.text, /✗ old didn't load: needs Kiosko 0\.3/);
  assert.match(r.text, /weather: https:\/\/api\.example\.com\/\?key=<hidden> failed/);
  assert.match(r.text, /\*\*Alerts showing\*\* \(3\): disks ×2, telegram ×1/);
  assert.doesNotMatch(r.text + r.logs.join('\n'), /marta|salon-pc|abc/);
  // The log: the last lines, oldest first, UTC, hidden too.
  assert.equal(r.logs.length, REPORT_LOG_LINES);
  assert.equal(r.logs.at(-1), '08:01:59 kiosko: line 119 from ~/x');
  assert.equal(buildReport(input(), { logLines: 0 }).logs.length, 0);
});

test('the report with nothing set up: no screens, no problems', () => {
  const r = buildReport(input({ screens: [], problems: [], alerts: [], refused: [], plugins: [], logs: [], install: null, sandbox: true }));
  assert.match(r.text, /\*\*Installed\*\* unknown · \*\*language\*\* es-ES · \*\*sandbox\*\*/);
  assert.match(r.text, /\*\*Screens\*\* \(0\)\n\nNone\./);
  assert.match(r.text, /\*\*Problems now\*\*\n\nNone\./);
});
