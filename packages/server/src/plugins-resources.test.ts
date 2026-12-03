// `kiosko plugins check --resources`: each widget measured in a process of its own, all of them together,
// against what the plugin declares (core's plugin-resources.ts measures; this is the command).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

test('plugins check --resources --json: per widget and in all, the median of its runs, and what to declare', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kiosko-resources-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'kiosko-plugin-weight', version: '1.0.0', type: 'module', kiosko: { plugin: './index.js', id: 'weight' } }));
    // `heavy` keeps 30 MB once it has painted; it declares 5 for the plugin, so the check says to raise it.
    writeFileSync(join(dir, 'index.js'), `const kept = [];
export default { id: 'weight', name: 'Weight', version: '1.0.0', resources: { memoryMb: 5, cpu: 'low' }, widgets: [
  { id: 'heavy', name: 'Heavy', size: { preferred: { w: 200, h: 100 } }, render(g, { box }) { if (!kept.length) kept.push(Buffer.alloc(30 * 1048576, 1)); g.fillRect(box.x, box.y, box.w, box.h); } },
  { id: 'lean', name: 'Lean', size: { preferred: { w: 200, h: 100 } }, render(g, { box }) { g.fillRect(box.x, box.y, box.w, box.h); } },
] };
`);
    const r = spawnSync(process.execPath, ['--conditions=source', join(root, 'packages/server/src/cli.ts'), 'plugins', 'check', '--resources', dir, '--json', '--seconds', '5', '--runs', '1'], { encoding: 'utf8', env: { ...process.env, KIOSKO_HOME: join(dir, 'home'), NO_COLOR: '1' }, timeout: 120_000 });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout) as { seconds: number; runs: number; declared: unknown; widgets: { type: string; memoryMb: number; runsMb: number[]; paints: number; declaredMb: number | null }[]; plugin: { type: string; memoryMb: number }; suggested: { memoryMb: number; cpu: string }; notes: { level: string; where: string; message: string }[] };
    assert.deepEqual([out.seconds, out.runs], [5, 1]);
    assert.deepEqual(out.declared, { memoryMb: 5, cpu: 'low' });
    assert.deepEqual(out.widgets.map((w) => [w.type, w.paints, w.runsMb.length]), [['weight/heavy', 5, 1], ['weight/lean', 5, 1]]);
    const [heavy, lean] = out.widgets;
    assert.ok(heavy!.memoryMb >= 24 && heavy!.memoryMb <= 50, `heavy ${heavy!.memoryMb}`);
    assert.ok(lean!.memoryMb < 8, `lean ${lean!.memoryMb}`);
    assert.equal(out.plugin.type, 'weight');
    assert.ok(out.plugin.memoryMb >= 24, `all ${out.plugin.memoryMb}`);
    assert.ok(out.suggested.memoryMb >= 30);
    assert.equal(out.suggested.cpu, 'low');
    assert.ok(out.notes.some((n) => n.level === 'warn' && n.where === 'weight' && /declares 5 MB, measured .* raise it to/.test(n.message)), JSON.stringify(out.notes));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
