/**
 * The editor's saving (src/store.ts) against a server of its own, the way a
 * tab talks to Kiosko: each save carries the revision it edited, and the
 * server answers a stale one with 409, which the tab shows as "changed in
 * another tab". These are the cases where nothing else changed the config,
 * and so that must not show.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '@kiosko/core';
import type { Config } from '@kiosko/core/model';

// What the store reads from the browser when it loads.
Object.assign(globalThis, { location: { hash: '' }, matchMedia: () => ({ matches: false }) });
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem: () => undefined }, configurable: true });

/** Kiosko's config API, as the server keeps it (server.ts): one config, its revision, a 409 for a stale one. */
const server = {
  rev: 1,
  config: normalize({ locale: 'en', screens: [{ id: 's', name: 'Desk', width: 1920, height: 462, device: { driver: 'virtual' }, pages: [{ id: 'p', name: 'Home', tiles: [] }] }] }) as Config,
  /** Each save's base revision, and whether it was refused. */
  puts: [] as { baseRev: number; conflict: boolean }[],
  /** How long a save takes. */
  slowMs: 0,
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const state = () => ({ rev: server.rev, config: structuredClone(server.config), status: { screens: [], sources: [], problems: [] }, catalog: [] });
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, any>) : {};
  if (url === '/api/state') return reply(state());
  if (url === '/api/config' && init?.method === 'PUT') {
    if (server.slowMs) await new Promise((r) => setTimeout(r, server.slowMs));
    const conflict = body.baseRev !== server.rev;
    server.puts.push({ baseRev: body.baseRev, conflict });
    if (conflict) return reply({ rev: server.rev, config: server.config }, 409);
    server.config = body.config as Config;
    return reply({ ok: true, rev: ++server.rev });
  }
  const enabled = /^\/api\/plugins\/([^/]+)\/enabled$/.exec(url);
  if (enabled) {
    const off = new Set(server.config.plugins.disabled);
    if (body.enabled) off.delete(enabled[1]!);
    else off.add(enabled[1]!);
    server.config = { ...server.config, plugins: { ...server.config.plugins, disabled: [...off] } };
    server.rev++;
    return reply(state());
  }
  return reply({ error: `not in this test: ${url}` }, 404);
}) as typeof fetch;

const { api } = await import('../src/api.ts');
const store = await import('../src/store.ts');

/** A fresh start: the tab follows the server, with nothing to save nor shown. */
async function fresh(): Promise<void> {
  await store.saveNow();
  await store.followServerConfig();
  server.puts.length = 0;
  server.slowMs = 0;
  store.toast.value = null;
}

test('an edit waiting to be saved goes before a plugin switched off: both kept, and no "another tab"', async () => {
  await fresh();
  // Spanish chosen in Settings, and a plugin switched off before its save left (half a second).
  store.edit((d) => void (d.locale = 'es'));
  assert.equal(store.saving.value, 'pending');
  await store.serverChange(() => api.setPluginEnabled('cats', false));
  assert.equal(server.config.locale, 'es', 'the edit reached the server before the plugin change');
  assert.deepEqual(server.config.plugins.disabled, ['cats']);
  assert.equal(store.config.value?.locale, 'es', 'the editor kept the edit');
  assert.deepEqual(store.config.value?.plugins.disabled, ['cats']);
  // The next edit saves on the plugin change's revision.
  store.edit((d) => void (d.theme = 'paper'));
  await store.saveNow();
  assert.deepEqual(server.puts.map((p) => p.conflict), [false, false]);
  assert.equal(store.saving.value, 'saved');
  assert.equal(store.toast.value, null);
});

test('a save sent while another is under way waits for its revision', async () => {
  await fresh();
  // A slow machine, or a big config: the next save is due before this one is back.
  server.slowMs = 50;
  const rename = (name: string) => store.edit((d) => void (d.screens[0]!.name = name));
  rename('Desk 1');
  const first = store.saveNow();
  rename('Desk 2');
  await Promise.all([first, store.saveNow()]);
  assert.deepEqual(server.puts, [{ baseRev: server.rev - 2, conflict: false }, { baseRev: server.rev - 1, conflict: false }]);
  assert.equal(server.config.screens[0]?.name, 'Desk 2');
  // And an edit made while a save is out is still to be saved when that save is back.
  rename('Desk 3');
  const third = store.saveNow();
  rename('Desk 4');
  await third;
  assert.equal(store.saving.value, 'pending');
  await store.saveNow();
  assert.equal(server.config.screens[0]?.name, 'Desk 4');
  assert.equal(store.saving.value, 'saved');
  assert.ok(server.puts.every((p) => !p.conflict));
  assert.equal(store.toast.value, null);
});

test('a change saved by another tab still comes back as one, with its config taken', async () => {
  await fresh();
  // Another tab saved meanwhile.
  server.config = { ...server.config, theme: 'mono' };
  server.rev++;
  store.edit((d) => void (d.locale = 'de'));
  await store.saveNow();
  assert.deepEqual(server.puts.map((p) => p.conflict), [true]);
  assert.equal(store.config.value?.theme, 'mono');
  assert.equal(store.toast.value?.kind, 'error');
  assert.match(store.toast.value?.text ?? '', /another tab|anderen Tab|otra pestaña/);
});
