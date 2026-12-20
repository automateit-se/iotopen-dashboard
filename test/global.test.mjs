import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGlobal, parseGroups, groupsOf, globalOf, sourcesOf, globalKey, parseGlobalKey, globalEntries, neededSources, summaryOf, moveEntry, MAX_SOURCES } from '../src/lib/global.js';

const insts = [
  { id: 1, name: 'Kontoret', meta: { 'dashboard.group': 'Kontor, Energi' } },
  { id: 2, name: 'Lagret', meta: {} },
  { id: 3, name: 'Gården', meta: { 'dashboard.group': 'energi' } },
  { id: 9, name: 'Översikt', meta: { 'dashboard.global': '1', 'dashboard.group': 'Energi' } },
  { id: 4, name: 'Butiken' }, // metadata not known
];

test('global marker and groups', () => {
  assert.equal(isGlobal({ 'dashboard.global': '1' }), true);
  assert.equal(isGlobal({ 'dashboard.global': 'true' }), true);
  assert.equal(isGlobal({ 'dashboard.global': '0' }), false);
  assert.equal(isGlobal(undefined), false);
  assert.deepEqual(parseGroups(' Energi, kontor ,energi,, '), ['Energi', 'kontor']);
  assert.deepEqual(groupsOf(insts[0]), ['Kontor', 'Energi']);
  assert.deepEqual(groupsOf(insts[4]), []);
});

test('the settings in the layout', () => {
  assert.deepEqual(globalOf({ global: { ids: ['3', 1, 1, 'x', -2], groups: ['Energi', 'energi'] } }), { ids: [3, 1], groups: ['Energi'] });
  assert.deepEqual(globalOf({}), { ids: [], groups: [] });
});

test('sources by id and group, never a global dashboard or itself', () => {
  const s = sourcesOf(insts, { ids: [2, 77], groups: ['ENERGI'] }, 9);
  assert.deepEqual(s.list.map((i) => i.id), [3, 1, 2]); // by name: Gården, Kontoret, Lagret
  assert.deepEqual(s.missing, [77]); // chosen but not visible to the viewer
  assert.deepEqual(sourcesOf(insts, { ids: [9, 2], groups: [] }, 9).list.map((i) => i.id), [2]);
});

test('keys and entries', () => {
  assert.equal(globalKey('3', 'f:108'), 'g:3:f:108');
  assert.deepEqual(parseGlobalKey('g:3:f:108:button'), { iid: 3, key: 'f:108:button' });
  assert.equal(parseGlobalKey('f:108'), null);
  const layout = { widgets: { 'g:3:f:1': { order: 2 }, overview: { order: 0 }, 'f:5': { order: 1 }, 'g:1:c:Temp': { order: 1 }, 'g:2:f:9': { order: 3, removed: true } } };
  const e = globalEntries(layout);
  assert.deepEqual(e.map((x) => x.key), ['overview', 'g:1:c:Temp', 'g:3:f:1']); // own widgets and removed ones are left out
  assert.equal(e[0].source, null);
  assert.deepEqual(neededSources(e, [{ id: 1 }, { id: 2 }]), { ids: [1, 2, 3], capped: false });
  assert.deepEqual(neededSources(e.slice(1), [{ id: 2 }]), { ids: [1, 3], capped: false }); // no overview: only the widgets'
  const many = Array.from({ length: MAX_SOURCES + 3 }, (_, i) => ({ id: i + 1 }));
  const n = neededSources([{ key: 'overview' }], many);
  assert.equal(n.ids.length, MAX_SOURCES);
  assert.equal(n.capped, true);
});

test('summary and moving', () => {
  const fns = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  const level = { 1: 2, 2: 1, 3: 2 };
  const s = summaryOf(fns, (f) => (level[f.id] ? { level: level[f.id] } : null), (f) => f.id === 3);
  assert.deepEqual(s, { warning: 1, critical: 1, silent: 1, functions: 4 }); // a silent function's status does not count
  const e = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  assert.deepEqual(moveEntry(e, 'c', -1), { a: 0, c: 1, b: 2 });
  assert.deepEqual(moveEntry(e, 'a', -1), { a: 0, b: 1, c: 2 });
});
