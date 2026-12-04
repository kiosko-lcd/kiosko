// What a plugin says it costs to run (point 26), where people see it: the store's page (store-kit), and the
// editor's warning when a widget is added on a machine short of memory (src/resources-fit.ts).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildIndex, entryFrom, PANEL_PRESETS } from '@kiosko/core';
// @ts-expect-error plain JavaScript, run by the site build
import { loadTexts } from './pages.mjs';
// @ts-expect-error plain JavaScript, run by the site build
import { buildStorePages } from './store.mjs';
import { manifest, packument } from '../../core/src/store/fixtures/npm.ts';
import { ROOM, declaredMb, tightOn } from '../src/resources-fit.ts';

const MB = 1048576;

test('the editor\'s warning: only when the machine has less than four times what the widget declares free', () => {
  const plenty = { totalBytes: 64 * 1024 * MB, availableBytes: 30 * 1024 * MB };
  const short = { totalBytes: 2 * 1024 * MB, availableBytes: 900 * MB };
  assert.equal(ROOM, 4);
  assert.equal(tightOn(400, plenty), null, 'plenty: nothing said');
  assert.deepEqual(tightOn(400, short), { freeMb: 900 });
  assert.equal(tightOn(200, short), null, '200 × 4 = 800 MB, under the 900 free');
  // macOS can't tell what is free: half of all it has stands for it.
  assert.deepEqual(tightOn(400, { totalBytes: 2 * 1024 * MB, availableBytes: null }), { freeMb: 1024 });
  assert.equal(tightOn(400, { totalBytes: 16 * 1024 * MB, availableBytes: null }), null);
  // Nothing declared, or nothing known of the machine (an older server, the demo): nothing said.
  assert.equal(tightOn(null, short), null);
  assert.equal(tightOn(400, null), null);
  assert.equal(tightOn(400, undefined), null);
  // A widget's own figure, else its plugin's.
  assert.equal(declaredMb({ resources: { memoryMb: 380 }, plugin: { resources: { memoryMb: 400 } } }), 380);
  assert.equal(declaredMb({ plugin: { resources: { memoryMb: 400 } } }), 400);
  assert.equal(declaredMb({ resources: { cpu: 'high' }, plugin: {} }), null);
});

test('the store\'s page: what it costs to run among its facts, a widget\'s own figure by it, in every language', () => {
  const out = mkdtempSync(join(tmpdir(), 'kiosko-store-res-'));
  try {
    const texts = loadTexts(join(fileURLToPath(new URL('.', import.meta.url)), 'i18n'));
    const base = manifest('photos', '0.1.0');
    const m = { ...base, resources: { memoryMb: 1200, cpu: 'high', note: { en: 'Photos kept small', es: 'Fotos en pequeño' } }, widgets: [{ ...base.widgets[0]!, resources: { memoryMb: 1100 } }, base.widgets[1]!] } as never;
    const e = entryFrom({ packument: packument('kiosko-plugin-photos', ['0.1.0']), manifest: m, official: { bundled: false } })!;
    const plain = entryFrom({ packument: packument('kiosko-plugin-plain', ['0.1.0']), manifest: manifest('plain', '0.1.0'), official: { bundled: false } })!;
    const index = buildIndex([e.plugin, plain.plugin], { generatedAt: '2026-12-03T03:17:00Z' });
    buildStorePages({ out, index, details: { photos: { riskyOptions: e.file, sources: e.sources }, plain: { riskyOptions: plain.file, sources: plain.sources } }, texts, css: 'c.css', js: 'j.js', presets: PANEL_PRESETS });
    const en = readFileSync(join(out, 'store/photos/index.html'), 'utf8');
    assert.match(en, /<dt>Costs to run<\/dt><dd><span title="[^"]+">about 1,200 MB of memory and heavy on the processor<\/span><br \/><span class="ks-dim">Photos kept small<\/span><\/dd>/);
    assert.match(en, /<span>Memory<\/span> <span class="ks-mono">1,100 MB<\/span>/);
    const es = readFileSync(join(out, 'es/store/photos/index.html'), 'utf8');
    assert.match(es, /<dt>Consumo<\/dt><dd><span title="[^"]+">unos 1200 MB de memoria y mucho procesador<\/span><br \/><span class="ks-dim">Fotos en pequeño<\/span><\/dd>/);
    const hant = readFileSync(join(out, 'zh-Hant/store/photos/index.html'), 'utf8');
    assert.match(hant, /<dt>資源占用<\/dt><dd><span title="[^"]+">約 1,200 MB 記憶體.{0,2}處理器負擔重<\/span>/);
    // Nothing declared: no line for it.
    assert.doesNotMatch(readFileSync(join(out, 'store/plain/index.html'), 'utf8'), /Costs to run/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
