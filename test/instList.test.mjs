import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeOf, hasDashboard, dashTitle, matches, filterInstallations, filterCounts, pushRecent, toggleFavourite, pick } from '../src/lib/instList.js';

const list = [
  { id: 3, name: 'Gården', client_id: 13, meta: { 'dashboard.title': 'Gårdens energi' } },
  { id: 1, name: 'Kontoret', client_id: 11, meta: { 'dashboard.admins': '7' } },
  { id: 2, name: 'Lagret', client_id: 12, meta: {} },
  { id: 4, name: 'Butiken', client_id: 14 }, // metadata not known
];
const presence = { 11: 'online', 12: 'offline' };

test('edge state, dashboard and title', () => {
  assert.equal(edgeOf(presence, list[1]), 'online');
  assert.equal(edgeOf(presence, list[0]), 'none');
  assert.equal(hasDashboard(list[0]), true);
  assert.equal(hasDashboard(list[1]), true); // any dashboard.* key
  assert.equal(hasDashboard(list[2]), false);
  assert.equal(hasDashboard(list[3]), null);
  assert.equal(dashTitle(list[0]), 'Gårdens energi');
  assert.equal(dashTitle(list[2]), '');
});

test('search on name, dashboard title and id', () => {
  assert.equal(matches(list[0], 'energi'), true);
  assert.equal(matches(list[0], 'GÅRD'), true);
  assert.equal(matches(list[1], '1'), true);
  assert.equal(matches(list[1], 'lager'), false);
  assert.equal(matches(list[1], '  '), true);
});

test('filters and sorting', () => {
  const ids = (o) => filterInstallations(list, o, presence).map((i) => i.id);
  assert.deepEqual(ids({}), [4, 3, 1, 2]); // by name
  assert.deepEqual(ids({ edge: 'online' }), [1]);
  assert.deepEqual(ids({ edge: 'none' }), [4, 3]);
  assert.deepEqual(ids({ dash: 'yes' }), [3, 1]);
  assert.deepEqual(ids({ dash: 'no' }), [2]); // unknown metadata is in neither
  assert.deepEqual(ids({ sort: 'offline' }), [2, 1, 4, 3]);
  assert.deepEqual(ids({ q: 'gård', dash: 'yes', edge: 'none' }), [3]);
});

test('counts per filter, given the search and the other filter', () => {
  const c = filterCounts(list, { dash: 'yes' }, presence);
  assert.deepEqual(c.edge, { all: 2, online: 1, offline: 0, none: 1 });
  assert.deepEqual(c.dash, { all: 4, yes: 2, no: 1 });
  const d = filterCounts(list, { edge: 'offline', q: 'lag' }, presence);
  assert.deepEqual(d.dash, { all: 1, yes: 0, no: 1 });
});

test('recently opened and favourites', () => {
  assert.deepEqual(pushRecent([2, 3, 1], '1'), [1, 2, 3]);
  assert.deepEqual(pushRecent([1, 2, 3, 4, 5], 6), [6, 1, 2, 3, 4]);
  assert.deepEqual(toggleFavourite([1, 2], 2), [1]);
  assert.deepEqual(toggleFavourite([1], '3'), [1, 3]);
  assert.deepEqual(pick(list, [2, 9, 3]).map((i) => i.id), [2, 3]); // a removed installation is skipped
});
