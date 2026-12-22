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

import { isCustomKey, nextCustomKey, itemsOf, mixFunctions, mixedTopic, parseMixedTopic, topicsByInstallation, mergeHistory, parseQuery, matchFunction } from '../src/lib/global.js';

test('widgets of its own: keys, items and needed installations', () => {
  assert.equal(isCustomKey('x:3'), true);
  assert.equal(isCustomKey('x:a'), false);
  assert.equal(nextCustomKey({ 'x:1': {}, 'x:4': {}, overview: {} }), 'x:5');
  assert.equal(nextCustomKey({}), 'x:1');
  assert.deepEqual(itemsOf({ items: [{ iid: 1, fid: 10, label: ' Ute ' }, { iid: 1, fid: 10 }, { iid: 'x', fid: 2 }, { iid: 2, fid: 20 }] }), [
    { iid: 1, fid: 10, label: 'Ute' },
    { iid: 2, fid: 20, label: '' },
  ]);
  const layout = { widgets: { 'x:1': { order: 1, items: [{ iid: 7, fid: 1 }, { iid: 3, fid: 2 }] }, overview: { order: 0 } } };
  const entries = globalEntries(layout);
  assert.deepEqual(entries.map((e) => e.key), ['overview', 'x:1']);
  assert.deepEqual(neededSources(entries, [{ id: 3 }]).ids.sort(), [3, 7]);
});

test('mixed functions keep each installation apart', () => {
  const raw = {
    1: { functions: [{ id: 10, type: 'temperature', meta: { name: 'Temperatur', topic_read: '5001/obj/t' } }, { id: 11, meta: { name: 'Utan topic' } }] },
    2: { functions: [{ id: 20, type: 'temperature', meta: { name: 'Temperatur', topic_read: 'obj/t' } }] },
  };
  const { fns, missing } = mixFunctions(
    [{ iid: 1, fid: 10, label: '' }, { iid: 2, fid: 20, label: 'Lagret ute' }, { iid: 1, fid: 11, label: '' }, { iid: 1, fid: 99, label: '' }, { iid: 3, fid: 1, label: '' }, { iid: 4, fid: 1, label: '' }],
    { rawOf: (i) => raw[i] || null, state: (i) => (i === 3 ? 'access' : i === 4 ? 'loading' : 'ok'), nameOf: (i) => `I${i}`, nameOfFn: (f) => f.meta.name },
  );
  assert.deepEqual(fns.map((f) => f.meta.topic_read), ['@1/obj/t', '@2/obj/t']);
  assert.deepEqual(fns.map((f) => f.meta['dashboard.nickname']), ['I1 · Temperatur', 'Lagret ute']);
  assert.equal(fns[0].__fn, raw[1].functions[0]);
  assert.deepEqual(missing.map((m) => m.reason), ['gone', 'gone', 'access', 'loading']);
  // one installation only: no installation name in front
  const one = mixFunctions([{ iid: 1, fid: 10, label: '' }], { rawOf: (i) => raw[i], state: () => 'ok', nameOf: (i) => `I${i}`, nameOfFn: (f) => f.meta.name });
  assert.equal(one.fns[0].meta['dashboard.nickname'], 'Temperatur');
  assert.deepEqual(parseMixedTopic(mixedTopic(12, 'a/b')), { iid: 12, topic: 'a/b' });
  assert.equal(parseMixedTopic('a/b'), null);
  assert.deepEqual([...topicsByInstallation(['@1/a', '@2/a', '@1/b', 'c'])], [[1, ['a', 'b']], [2, ['a']]]);
});

test('history from several installations', () => {
  const aggr = { method: 'avg', interval: '10m', seconds: 600, band: false };
  const h = mergeHistory([
    { iid: 1, res: { byTopic: new Map([['obj/t', [{ ts: 1, value: 2 }]]]), aggr, capped: false, truncatedFrom: null, total: 1 } },
    { iid: 2, res: { byTopic: new Map([['obj/t', [{ ts: 1, value: 5 }]]]), aggr, capped: true, truncatedFrom: null, total: 3 } },
    { iid: 3, error: new Error('403') },
  ]);
  assert.deepEqual([...h.byTopic.keys()], ['@1/obj/t', '@2/obj/t']);
  assert.equal(h.aggr.seconds, 600);
  assert.equal(h.capped, true);
  assert.equal(h.total, 4);
  assert.equal(h.failed, 1);
  assert.throws(() => mergeHistory([{ iid: 1, error: new Error('nej') }]), /nej/);
});

test('searching functions by name, type, device and metadata', () => {
  const dev = { meta: { name: 'Givare 3', room: 'Konferensrum', floor: 'plan3' } };
  const f = { type: 'temperature', meta: { name: 'Temperatur', topic_read: 'obj/kök/temp', zone: 'Väst' } };
  const names = { fn: 'Temperatur', dev: 'Givare 3' };
  const m = (q) => matchFunction(f, dev, parseQuery(q), names);
  assert.deepEqual(parseQuery(' room=Kök  temp '), [{ key: 'room', value: 'kök' }, { key: null, value: 'temp' }]);
  assert.deepEqual(m('konferens'), { ok: true, hits: ['room: Konferensrum'] });
  assert.equal(m('floor=plan3 temperature').ok, true);
  assert.equal(m('floor=plan4').ok, false);
  assert.equal(m('room=').ok, true);
  assert.equal(m('kitchen=').ok, false);
  assert.equal(m('givare').ok, true);
  assert.equal(m('kök').ok, false); // topics are not metadata to search
  assert.deepEqual(m('väst plan3').hits, ['zone: Väst', 'floor: plan3']);
  const g = { type: 'temperature', meta: { name: 'Air temperature', 'ha.type': 'temperature', 'ha.device_class': 'Temperature', 'ha.entity_id': 'sensor.air_temperature', a: 'temperature x', b: 'temperature y', c: 'temperature z' } };
  assert.deepEqual(matchFunction(g, null, parseQuery('temperature'), { fn: 'Air temperature' }).hits, ['a: temperature x', 'b: temperature y']);
  assert.equal(m('').ok, true);
});
