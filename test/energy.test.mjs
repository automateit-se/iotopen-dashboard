import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleOf, energyFunctions, toKw, flowNow, flowRows, lineWidth, formatPower } from '../src/lib/energy.js';

const fn = (id, role, unit = 'kW', extra = {}) => ({ id, meta: { 'dashboard.energy': role, unit, ...extra } });
const unitOf = (f) => f.meta.unit;

test('roles from metadata', () => {
  assert.equal(roleOf(fn(1, 'Solar')), 'solar');
  assert.equal(roleOf(fn(1, 'sun')), '');
  assert.equal(roleOf({}), '');
  const by = energyFunctions([fn(1, 'solar'), fn(2, 'solar', 'W', { visible: 'false' }), fn(3, 'grid'), fn(4, '')], (f) => f.meta.visible === 'false');
  assert.deepEqual(by.solar.map((f) => f.id), [1]);
  assert.deepEqual(by.grid.map((f) => f.id), [3]);
  assert.deepEqual(by.wind, []);
});

test('power in kW from W, kW and MW', () => {
  assert.equal(toKw('W', 2500), 2.5);
  assert.equal(toKw('kW', '3.5'), 3.5);
  assert.equal(toKw('MW', 1.2), 1200);
  assert.equal(toKw('', 4), 4);
  assert.equal(toKw('W', 'x'), null);
});

test('the flow: sun and battery cover the load, the rest is sold', () => {
  const vals = { 1: 6000, 2: -1.5, 3: 2, 4: 64 };
  const by = energyFunctions([fn(1, 'solar', 'W'), fn(2, 'grid'), fn(3, 'battery'), fn(4, 'soc', '%')]);
  const f = flowNow(by, (x) => vals[x.id], unitOf);
  assert.equal(f.solar, 6);
  assert.equal(f.grid, -1.5);
  assert.equal(f.battery, 2);
  assert.equal(f.soc, 64);
  assert.equal(f.wind, null);
  assert.equal(f.loadMeasured, false);
  assert.equal(f.load, 2.5); // 6 - 1.5 sold - 2 into the battery
  assert.equal(f.ownShare, 1); // (6 - 1.5 sold) / 2.5, at most 100 %
});

test('the flow: a measured load, buying, and a meter counted the other way', () => {
  const vals = { 1: 3, 2: -1, 3: 5 };
  const by = energyFunctions([fn(1, 'grid'), fn(2, 'battery'), fn(3, 'load')]);
  const f = flowNow(by, (x) => vals[x.id], unitOf, { battery: true });
  assert.equal(f.battery, 1); // inverted: charging
  assert.equal(f.load, 5);
  assert.equal(f.loadMeasured, true);
  assert.equal(f.ownShare, null); // no source: the battery only moves energy in time
});

test('several functions of a role are added; several batteries give the mean level', () => {
  const vals = { 1: 2, 2: 3, 3: 40, 4: 60 };
  const by = energyFunctions([fn(1, 'solar'), fn(2, 'solar'), fn(3, 'soc', '%'), fn(4, 'soc', '%')]);
  const f = flowNow(by, (x) => vals[x.id], unitOf);
  assert.equal(f.solar, 5);
  assert.equal(f.soc, 50);
  assert.equal(f.load, 5);
});

test('nothing known: no load', () => {
  const f = flowNow(energyFunctions([fn(1, 'soc', '%')]), () => 50, unitOf);
  assert.equal(f.load, null);
  assert.equal(f.ownShare, null);
});

test('rows: sources and bought on the left, use, sold and battery on the right', () => {
  const vals = { 1: 6, 2: -1.5, 3: 2, 4: 64 };
  const by = energyFunctions([fn(1, 'solar'), fn(2, 'grid'), fn(3, 'battery'), fn(4, 'soc', '%')]);
  const f = flowNow(by, (x) => vals[x.id], unitOf);
  const { left, right } = flowRows(by, f);
  assert.deepEqual(left.map((r) => [r.key, r.kw]), [['solar', 6], ['bought', 0], ['fromBattery', 0]]);
  assert.deepEqual(right.map((r) => [r.key, r.kw]), [['load', 2.5], ['sold', 1.5], ['toBattery', 2]]);
  assert.equal(right[0].label, 'Förbrukning (beräknad)');
  // no grid or battery: no rows for them; a missing value stays unknown
  const only = energyFunctions([fn(5, 'wind')]);
  const r2 = flowRows(only, flowNow(only, () => undefined, unitOf));
  assert.deepEqual(r2.left.map((r) => [r.key, r.kw]), [['wind', null]]);
  assert.deepEqual(r2.right.map((r) => r.key), ['load']);
});

test('widths and texts', () => {
  assert.equal(lineWidth(0, 10), 1.5);
  assert.equal(lineWidth(10, 10), 7);
  assert.equal(lineWidth(20, 10), 7);
  assert.equal(formatPower(3.24), '3,2 kW');
  assert.equal(formatPower(0.85), '850 W');
  assert.equal(formatPower(-1.5), '−1,5 kW');
  assert.equal(formatPower(1500), '1,5 MW');
  assert.equal(formatPower(null), '–');
});

test('power units and the flow suggestion', async () => {
  const { isPowerUnit, fitsRole, suggestFlow } = await import('../src/lib/energy.js');
  assert.equal(isPowerUnit('kW'), true);
  assert.equal(isPowerUnit('W'), true);
  assert.equal(isPowerUnit('kWh'), false);
  assert.equal(fitsRole('soc', '%'), true);
  assert.equal(fitsRole('soc', 'kW'), false);
  assert.equal(fitsRole('grid', 'MW'), true);
  const devices = [{ id: 1, type: 'energy_storage' }, { id: 2, type: 'inverter' }];
  const f = (id, dev, topic) => ({ id, meta: { device_id: dev, topic_read: topic } });
  const s = suggestFlow([f(1, 1, 'obj/site/plant/grid/power'), f(2, 1, 'obj/site/plant/battery/power'), f(3, 2, 'obj/site/inv1/battery/power'), f(4, 1, 'obj/site/plant/battery/soc'), f(5, 9, 'obj/other/a/pv/power'), f(6, 8, 'obj/other/b/pv/power')], devices);
  // several of a role are all suggested; the whole plant's before its parts'
  assert.deepEqual(s, { solar: [5, 6], grid: [1], battery: [2], soc: [4] });
});

test('the sign per function: its metadata before the layout', async () => {
  const { isInverted } = await import('../src/lib/energy.js');
  const sign = (id, role, v) => fn(id, role, 'kW', v ? { 'dashboard.energy_sign': v } : {});
  assert.equal(isInverted(sign(1, 'grid', 'export_positive'), 'grid'), true);
  assert.equal(isInverted(sign(1, 'grid', 'Export_Positive'), 'grid'), true);
  assert.equal(isInverted(sign(1, 'grid', ''), 'grid'), false);
  assert.equal(isInverted(sign(1, 'grid', ''), 'grid', { grid: true }), true); // older layout
  assert.equal(isInverted(sign(1, 'grid', 'import_positive'), 'grid', { grid: true }), false); // metadata wins
  assert.equal(isInverted(sign(1, 'solar', 'export_positive'), 'solar'), false); // only grid and battery
  // two batteries of different makes: one counts discharging as plus
  const vals = { 1: 2, 2: -3 };
  const by = energyFunctions([sign(1, 'battery', 'export_positive'), sign(2, 'battery', '')]);
  assert.equal(flowNow(by, (x) => vals[x.id], unitOf).battery, -5); // both discharging
});

test('flowNow leaves out stale functions and marks the worked-out load incomplete', () => {
  const by = energyFunctions([fn(1, 'wind', 'kW'), fn(2, 'grid', 'kW'), fn(3, 'battery', 'kW'), fn(4, 'battery', 'kW')]);
  const vals = { 1: 22, 2: 400, 3: 10, 4: 5 };
  const f = flowNow(by, (x) => vals[x.id], unitOf, {}, (x) => (x.id === 1 || x.id === 4 ? 'offline' : null));
  assert.equal(f.wind, null); // its only function is stale
  assert.equal(f.battery, 10); // the stale one is left out
  assert.equal(f.load, 390);
  assert.equal(f.incomplete, true);
  assert.equal(f.ownShare, null);
  assert.deepEqual(f.stale.wind.map((x) => x.id), [1]);
  const { left, right } = flowRows(by, f);
  assert.equal(left.find((r) => r.key === 'wind').kw, null);
  assert.deepEqual(left.find((r) => r.key === 'wind').stale.map((x) => x.id), [1]);
  assert.equal(right.find((r) => r.key === 'load').label, 'Förbrukning (ofullständig)');
  assert.equal(left.find((r) => r.key === 'bought').stale.length, 0);
});

test('flowNow without stale functions is complete', () => {
  const by = energyFunctions([fn(1, 'grid', 'kW')]);
  const f = flowNow(by, () => 3, unitOf);
  assert.equal(f.incomplete, false);
  assert.deepEqual(f.stale, {});
  assert.equal(flowRows(by, f).right[0].label, 'Förbrukning (beräknad)');
});

test('a source drawing power counts as load; the own share leaves out the battery and what is sold', () => {
  const by = energyFunctions([fn(1, 'wind', 'kW'), fn(2, 'solar', 'kW'), fn(3, 'grid', 'kW'), fn(4, 'battery', 'kW')]);
  // the turbine draws 5 kW, the sun gives 4, 20 is bought and the battery gives 10
  const f = flowNow(by, (x) => ({ 1: -5, 2: 4, 3: 20, 4: -10 })[x.id], unitOf);
  assert.equal(f.load, 34); // 4 + 20 + 10 (the turbine's 5 kW is part of the load, bought with the rest)
  assert.equal(f.ownShare, 4 / 34);
  assert.equal(f.produced, 14);
  // selling: what goes out is not own use
  const g = flowNow(by, (x) => ({ 1: 30, 2: 0, 3: -10, 4: 0 })[x.id], unitOf);
  assert.equal(g.load, 20);
  assert.equal(g.ownShare, 1);
  const h = flowNow(by, (x) => ({ 1: 6, 2: 0, 3: 14, 4: 0 })[x.id], unitOf);
  assert.equal(h.ownShare, 0.3);
});

test('rated power per source row, from producer.power_kw on the devices', async () => {
  const { ratedPower, ratedOf } = await import('../src/lib/energy.js');
  const rated = ratedPower([{ id: 7, meta: { 'producer.power_kw': '150' } }, { id: 8, meta: { 'producer.power_kw': '2,5' } }, { id: 9, meta: { 'producer.power_kw': '0' } }, { id: 10, meta: {} }]);
  assert.deepEqual([...rated], [['7', 150], ['8', 2.5]]);
  const on = (id, role, dev) => fn(id, role, 'kW', { device_id: dev });
  // two functions on one device count once; a device without rated power adds nothing
  assert.equal(ratedOf([on(1, 'wind', 7), on(2, 'wind', 7), on(3, 'wind', 8), on(4, 'wind', 10)], rated), 152.5);
  assert.equal(ratedOf([on(4, 'wind', 10)], rated), null);
  const by = energyFunctions([on(1, 'wind', 7), on(5, 'solar', 10)]);
  const { left } = flowRows(by, flowNow(by, () => 6, unitOf), rated);
  assert.deepEqual(left.map((r) => [r.key, r.rated]), [['solar', null], ['wind', 150]]);
});
