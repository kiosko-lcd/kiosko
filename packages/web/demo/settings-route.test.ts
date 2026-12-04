import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_SECTION, SETTINGS_HASH, SETTINGS_SECTIONS, failingFirst, failingSources, isSettingsSection, parseSettingsRoute, pickSection, sectionsFor, settingsHash, sourceMatches, sourceState } from '../src/views/settings-route.ts';

/** The route as the store has it: the address after `#/`. */
const at = (hash: string) => parseSettingsRoute(hash.replace(/^#\/?/, ''));

test('settings route: a section, none, one it does not know, another view', () => {
  assert.equal(at('#/settings/sources'), 'sources');
  assert.equal(at('#/settings/advanced'), 'advanced');
  assert.equal(at('#/settings'), null);
  assert.equal(at('#/settings/'), null);
  // A section the view doesn't have (a typo, a translated word, an old link): the view picks.
  assert.equal(at('#/settings/fuentes'), null);
  assert.equal(at('#/settings/Sources'), null);
  // Other views, and a query after the path.
  assert.equal(at('#/screens/sources/connection'), null);
  assert.equal(at('#/plugins/store'), null);
  assert.equal(at('#/settings/place?x=1'), 'place');
  assert.equal(at('#/settings/place/more'), 'place');
});

test('settings route: what settingsHash writes reads back, for every section', () => {
  for (const s of SETTINGS_SECTIONS) {
    assert.equal(at(settingsHash(s)), s);
    assert.ok(isSettingsSection(s));
  }
  assert.equal(settingsHash('panels'), '#/settings/panels');
  assert.equal(at(SETTINGS_HASH), null);
  assert.ok(!isSettingsSection(undefined));
  assert.ok(!isSettingsSection('toString'));
});

test('settings sections: all six in the editor, no Integrations in the browser demo, Panels first', () => {
  assert.deepEqual(sectionsFor({ demo: false }), ['panels', 'place', 'sources', 'integrations', 'general', 'advanced']);
  assert.deepEqual(sectionsFor({ demo: true }), ['panels', 'place', 'sources', 'general', 'advanced']);
  assert.equal(FIRST_SECTION, 'panels');
  assert.equal(sectionsFor({ demo: false })[0], FIRST_SECTION);
});

test('settings sections: the one asked for when it is there, else the first', () => {
  const all = sectionsFor({ demo: false });
  const demo = sectionsFor({ demo: true });
  assert.equal(pickSection('sources', all), 'sources');
  assert.equal(pickSection(null, all), 'panels');
  assert.equal(pickSection(undefined, all), 'panels');
  // A link to Integrations opened in the demo.
  assert.equal(pickSection('integrations', demo), 'panels');
  assert.equal(pickSection('integrations', all), 'integrations');
  assert.equal(pickSection('advanced', []), FIRST_SECTION);
});

test('data sources filter: every word, in name, type or description, without case or accents', () => {
  const weather = { name: 'Tiempo actual', type: 'weather/current', description: 'Ahora, las próximas 48 horas y los próximos 7 días, de Open-Meteo' };
  const photos = { name: 'Fototeca', type: 'photos/library', description: 'Las fotos de una carpeta' };
  assert.ok(sourceMatches(weather, ''));
  assert.ok(sourceMatches(weather, '   '));
  assert.ok(sourceMatches(weather, 'tiempo'));
  assert.ok(sourceMatches(weather, 'TIEMPO'));
  assert.ok(sourceMatches(weather, 'weather/'));
  assert.ok(sourceMatches(weather, 'proximas'));
  assert.ok(sourceMatches(weather, 'próximas'));
  assert.ok(sourceMatches(weather, 'open-meteo 48'));
  assert.ok(!sourceMatches(weather, 'tiempo fotos'));
  assert.ok(sourceMatches(photos, 'foto'));
  assert.ok(!sourceMatches(photos, 'meteo'));
  // No description.
  assert.ok(sourceMatches({ name: 'Git', type: 'github/activity' }, 'github'));
  assert.ok(sourceMatches({ name: '日历', type: 'calendar/events' }, '日历'));
});

test("data sources: a source's state is its default profile's, and how many are failing", () => {
  const states = [
    { type: 'weather/current', ok: true },
    { type: 'calendar/events', key: 'calendar/events#work', ok: false },
    { type: 'calendar/events', key: 'calendar/events', ok: true },
    { type: 'gitlab/merge-requests', ok: false },
    // An older server: no key.
    { type: 'usage/ccusage', ok: false },
  ];
  assert.equal(sourceState('calendar/events', states)?.ok, true);
  assert.equal(sourceState('gitlab/merge-requests', states)?.ok, false);
  assert.equal(sourceState('news/deck', states), undefined);
  assert.equal(sourceState('news/deck', undefined), undefined);
  // Only a profile's state: it is the one there is.
  assert.equal(sourceState('board/kanban', [{ type: 'board/kanban', key: 'board/kanban#team', ok: false }])?.ok, false);
  assert.equal(failingSources(['weather/current', 'calendar/events', 'gitlab/merge-requests', 'usage/ccusage', 'news/deck'], states), 2);
  assert.equal(failingSources([], states), 0);
  assert.equal(failingSources(['weather/current'], undefined), 0);
});

test('data sources: the failing ones first, the rest in the order they came', () => {
  const list = ['weather/current', 'calendar/events', 'gitlab/merge-requests', 'news/deck', 'usage/ccusage'].map((type) => ({ type }));
  const states = [
    { type: 'gitlab/merge-requests', ok: false },
    { type: 'weather/current', ok: true },
    { type: 'usage/ccusage', ok: false },
  ];
  assert.deepEqual(failingFirst(list, states).map((s) => s.type), ['gitlab/merge-requests', 'usage/ccusage', 'weather/current', 'calendar/events', 'news/deck']);
  assert.deepEqual(failingFirst(list, undefined), list);
  assert.deepEqual(failingFirst([], states), []);
  // A copy: the catalog's own list is left as it was.
  assert.notEqual(failingFirst(list, []), list);
});
