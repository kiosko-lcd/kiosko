import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PluginAudits } from './plugin-audits.ts';

test('PluginAudits: one read per build, the editor\'s summary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-audits-'));
  try {
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'kiosko-plugin-z', kiosko: { plugin: './dist/index.js' } }));
    writeFileSync(join(dir, 'kiosko-manifest.json'), JSON.stringify({ id: 'z', permissions: { network: ['z.dev'] } }));
    writeFileSync(join(dir, 'dist/index.js'), '// src/index.ts\nfetch("https://z.dev");\n');
    let runs = 0;
    const audits = new PluginAudits();
    const counted = new PluginAudits((d) => {
      runs++;
      return { findings: [], undeclared: [d === dir ? 'exec' : 'network'] };
    });
    const a = audits.of(dir)!;
    assert.deepEqual(a.undeclared, []);
    assert.deepEqual(a.uses, ['network']);
    assert.equal(a.findings[0]!.status, 'declared');
    counted.of(dir);
    counted.of(dir);
    assert.equal(runs, 1);
    // Rebuilt: read again.
    writeFileSync(join(dir, 'dist/index.js'), '// src/index.ts\nimport "node:child_process";\n');
    utimesSync(join(dir, 'dist/index.js'), new Date(), new Date(Date.now() + 5000));
    assert.deepEqual(audits.of(dir)!.undeclared, ['exec']);
    counted.of(dir);
    assert.equal(runs, 2);
    assert.equal(audits.of(join(dir, 'missing')), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
