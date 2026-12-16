import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleOf } from '../src/lib/energy.js';
import {
  counterOf,
  counterFunctions,
  toKwh,
  spotFunction,
  priceUnit,
  batteries,
  kpiRange,
  kpiBuckets,
  energyPer,
  sumSeries,
  pricesPer,
  topHours,
  computeKpi,
  formatEnergy,
  formatShare,
  formatHour,
} from '../src/lib/kpi.js';

const fn = (id, role, extra = {}) => ({ id, meta: { 'dashboard.energy': role, unit: 'kWh', ...extra } });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('counter roles are separate from the flow roles', () => {
  assert.equal(counterOf(fn(1, 'Bought')), 'bought');
  assert.equal(counterOf(fn(1, 'grid')), '');
  assert.equal(roleOf(fn(1, 'bought')), '');
  const by = counterFunctions([fn(1, 'produced'), fn(2, 'produced'), fn(3, 'sold', { visible: 'false' }), fn(4, 'solar')], (f) => f.meta.visible === 'false');
  assert.deepEqual(by.produced.map((f) => f.id), [1, 2]);
  assert.deepEqual(by.sold, []);
});

test('energy units', () => {
  assert.equal(toKwh('kWh', 5), 5);
  assert.equal(toKwh('MWh', 2), 2000);
  assert.equal(toKwh('Wh', 1500), 1.5);
  assert.equal(toKwh('', '3'), 3);
  assert.equal(toKwh('kWh', 'x'), null);
});

test('spot function and price unit', () => {
  const fns = [{ id: 1, type: 'spot price now' }, { id: 2, type: 'spot price' }, { id: 3, type: 'spot price' }];
  assert.equal(spotFunction(fns).id, 2);
  assert.equal(spotFunction(fns, 3).id, 3);
  assert.equal(spotFunction(fns, 9), null);
  assert.equal(spotFunction([]), null);
  assert.deepEqual(priceUnit('SEK/kWh'), { factor: 1, currency: 'kr' });
  assert.deepEqual(priceUnit('öre/kWh'), { factor: 0.01, currency: 'kr' });
  assert.deepEqual(priceUnit('EUR/kWh'), { factor: 1, currency: '€' });
  assert.deepEqual(priceUnit(''), { factor: 1, currency: 'kr' });
});

test('batteries from device metadata', () => {
  const dev = (id, cap, power, min, max) => ({ id, meta: { 'battery.capacity_kwh': cap, 'battery.power_kw': power, 'battery.soc_min': min, 'battery.soc_max': max } });
  assert.equal(batteries([{ id: 1, meta: {} }]), null);
  const b = batteries([dev(1, '100', '50', '20', '100'), dev(2, '100', '50', '20', '100'), { id: 3, meta: {} }]);
  assert.equal(b.list.length, 2);
  assert.equal(b.capacity, 200);
  near(b.usable, 160);
  assert.equal(b.power, 100);
  assert.equal(b.min, 20);
  // defaults, decimal comma, a missing power, a min above max
  const c = batteries([dev(1, '10,5', '', '', ''), dev(2, '10', '5', '90', '10')]);
  assert.equal(c.capacity, 20.5);
  near(c.usable, 20.5);
  assert.equal(c.power, null);
});

test('ranges and buckets', () => {
  const now = new Date(2026, 2, 11, 14, 30); // Wednesday
  const day = kpiRange('day', now);
  assert.equal(day.from, new Date(2026, 2, 11).getTime() / 1000);
  assert.equal(day.hourly, true);
  assert.equal(kpiBuckets(day).length, 15); // 00-01 … 14-15
  const week = kpiRange('week', now);
  assert.equal(week.from, new Date(2026, 2, 9).getTime() / 1000);
  const year = kpiRange('year', now);
  assert.equal(year.hourly, false);
  assert.equal(year.interval, '1d');
  const days = kpiBuckets(year);
  assert.equal(days.length, 31 + 28 + 11);
  assert.equal(days[0].from, new Date(2026, 0, 1).getTime() / 1000);
  assert.equal(kpiRange('nonsense', now).period, 'day');
});

test('energy per hour from meter readings, summed and priced', () => {
  const b = [0, 1, 2, 3].map((i) => ({ from: i * 3600, to: (i + 1) * 3600 }));
  // a reading before the range, then the last reading of each hour
  const e = energyPer(b, [{ ts: -100, value: 10 }, { ts: 0, value: 12 }, { ts: 3600, value: 15 }, { ts: 10800, value: 16 }]);
  assert.deepEqual(e, [2, 3, null, 1]);
  assert.deepEqual(sumSeries([e, [1, null, null, 1]]), [3, 3, null, 2]);
  assert.equal(sumSeries([]), null);
  const p = pricesPer(b, [{ ts: 0, value: 1 }, { ts: 900, value: 3 }, { ts: 7200, value: 50 }], 0.01);
  assert.deepEqual(p, [0.02, null, 0.5, null]);
});

test('top hours on different days', () => {
  const day = 86400;
  const t0 = new Date(2026, 0, 5).getTime() / 1000;
  const b = [0, 3600, day, day + 3600, 2 * day, 3 * day].map((o) => ({ from: t0 + o, to: t0 + o + 3600 }));
  const t = topHours([10, 9, 4, 6, 2, null], b, 3);
  assert.deepEqual(t.hours.map((h) => h.kw), [10, 6, 2]);
  near(t.kw, 6);
  assert.equal(topHours([null, 0], b.slice(0, 2)), null);
});

test('key figures of a period', () => {
  const b = [0, 1, 2].map((i) => ({ from: i * 3600, to: (i + 1) * 3600 }));
  const battery = batteries([{ id: 1, meta: { 'battery.capacity_kwh': '100', 'battery.power_kw': '50', 'battery.soc_min': '20', 'battery.soc_max': '100' } }]);
  const k = computeKpi({
    buckets: b,
    series: { bought: [10, 0, 5], sold: [0, 8, 0], produced: [2, 20, 0], charged: [0, 10, 0], discharged: [4, 0, 0] },
    prices: [1, 0.5, null],
    battery,
    soc: 50,
  });
  // load = 22 + 15 - 8 - (10 - 4) = 23
  assert.equal(k.energy.load, 23);
  near(k.energy.selfSufficiency, (22 - 8) / 23); // own production not sold, of the load; not the battery
  near(k.energy.selfUse, (22 - 8) / 22);
  assert.equal(k.peaks.bought.kw, 10);
  assert.equal(k.peaks.bought.at, 0);
  assert.equal(k.peaks.sold.kw, 8);
  // money: the third hour has no price
  assert.equal(k.money.cost, 10);
  assert.equal(k.money.income, 4);
  assert.equal(k.money.net, -6);
  assert.equal(k.money.avgBought, 1);
  assert.equal(k.money.avgSold, 0.5);
  near(k.money.meanPrice, 0.75);
  assert.equal(k.money.batteryValue, 4 - 5);
  near(k.money.missing, 5 / 23);
  // battery: usable 80 kWh
  near(k.battery.cycles, 4 / 80);
  near(k.battery.ratio, 0.4);
  near(k.battery.net, -6); // 4 out, 10 in
  assert.equal(k.battery.energyNow, 50);
  assert.equal(k.battery.usableNow, 30);
  assert.equal(k.battery.peakKw, 10);
  near(k.battery.peakShare, 0.2);
});

test('key figures without some meters, and for a year', () => {
  const b = [{ from: 0, to: 86400 }];
  const k = computeKpi({ buckets: b, hourly: false, series: { bought: [12] }, prices: [1] });
  assert.equal(k.energy.load, 12);
  assert.equal(k.energy.selfSufficiency, null); // no production chosen
  assert.equal(k.energy.selfUse, null);
  assert.equal(k.peaks, null);
  assert.equal(k.money, null);
  assert.equal(k.battery, null);
  const none = computeKpi({ buckets: b, series: {} });
  assert.equal(none.energy.load, null);
});

test('formatting', () => {
  assert.equal(formatEnergy(12.345), '12,3 kWh');
  assert.equal(formatEnergy(1234.5).replace(/\s/g, ' '), '1 235 kWh');
  assert.equal(formatEnergy(23456), '23,5 MWh');
  assert.equal(formatEnergy(null), '-');
  assert.equal(formatShare(0.456), '46 %');
  assert.equal(formatHour(new Date(2026, 2, 10, 23).getTime() / 1000), 'tis 10/3 23-00');
});

test('energy units and suggestions from common topic names', async () => {
  const { isEnergyUnit, isMeter, suggestKpi } = await import('../src/lib/kpi.js');
  assert.equal(isMeter({ type: 'energy' }, ''), true);
  assert.equal(isMeter({ type: 'voltage' }, 'V'), false);
  assert.equal(isMeter({ type: 'x' }, 'kWh'), true);
  assert.equal(isEnergyUnit('kWh'), true);
  assert.equal(isEnergyUnit('MWh'), true);
  assert.equal(isEnergyUnit('kW'), false);
  assert.equal(isEnergyUnit('V'), false);
  const devices = [{ id: 1, type: 'energy_storage' }, { id: 2, type: 'inverter' }, { id: 3, type: 'inverter' }];
  const f = (id, dev, topic) => ({ id, meta: { device_id: dev, topic_read: topic } });
  const fns = [
    f(10, 1, 'obj/site/plant/grid/bought'),
    f(11, 1, 'obj/site/plant/grid/sold'),
    f(12, 1, 'obj/site/plant/pv/energy'),
    f(13, 1, 'obj/site/plant/production/energy'),
    f(14, 1, 'obj/site/plant/battery/charged'),
    f(15, 2, 'obj/site/a/battery/charged'),
    f(16, 3, 'obj/site/b/battery/charged'),
    f(17, 2, 'obj/site/a/battery/discharged'),
    f(18, 3, 'obj/site/b/battery/discharged'),
    f(19, 1, 'obj/site/plant/grid/voltage'),
  ];
  assert.deepEqual(suggestKpi(fns, devices), { bought: [10], sold: [11], produced: [12, 13], charged: [14], discharged: [17, 18] });
  assert.deepEqual(suggestKpi([], devices), {});
});

test('the discharged / charged ratio needs something charged to compare with', () => {
  const k = (charged, discharged, battery = null) => computeKpi({ series: { charged: [charged], discharged: [discharged] }, buckets: [{ from: 0, to: 3600 }], hourly: false, prices: null, battery, soc: null }).battery;
  assert.equal(k(0.01, 0.02).ratio, null); // too little charged
  near(k(10, 11).ratio, 1.1);
  near(k(10, 11).net, 1);
  const bat = { capacity: 100, usable: 80, power: 10, min: 20, max: 100, list: [{ capacity: 100, min: 20, max: 100 }] };
  assert.equal(k(0.5, 0.4, bat).ratio, null); // under 1 % of 80 kWh
  near(k(1, 0.9, bat).ratio, 0.9);
});

test('energy estimated from power, made plausible with the rated power', async () => {
  const { powerEnergyPer, checkProducer, missingOf, producerKpi, isProducedOption, isPowerProduced } = await import('../src/lib/kpi.js');
  const b = [0, 1, 2, 3, 4].map((i) => ({ from: i * 3600, to: (i + 1) * 3600 }));
  const now = 4.5 * 3600; // half of the last hour has gone
  // averages in W: 60 kW, -5 kW (drew), no data, 400 kW (a bad value), 100 kW for half an hour
  const pts = [{ ts: 0, value: 60000 }, { ts: 3600, value: -5000 }, { ts: 3 * 3600, value: 400000 }, { ts: 4 * 3600, value: 100000 }];
  const raw = powerEnergyPer(b, pts, 'W', now);
  assert.deepEqual(raw, [60, -5, null, 400, 50]);
  const { series, bad } = checkProducer(raw, b, 150, now);
  assert.deepEqual(series, [60, 0, null, null, 50]);
  assert.equal(bad, 1);
  assert.equal(missingOf(series, b, now), 2); // the hour without data and the left-out one; not the current hour
  // without rated power only what was drawn becomes 0
  assert.deepEqual(checkProducer(raw, b, null, now).series, [60, 0, null, 400, 50]);
  const p = producerKpi({ series, buckets: b, rated: 150, now });
  assert.equal(p.energy, 110);
  assert.equal(p.hours, 2.5);
  assert.equal(p.factor, 110 / (150 * 2.5));
  assert.equal(p.peak.kw, 100);
  assert.equal(p.peak.at, 4 * 3600);
  assert.equal(p.peakShare, 100 / 150);
  assert.equal(producerKpi({ series: [null], buckets: b, rated: 150, now }), null);
  // the options under produced: meters and power, not other units
  assert.equal(isProducedOption({ type: 'energy' }, ''), true);
  assert.equal(isProducedOption({}, 'kW'), true);
  assert.equal(isProducedOption({}, '°C'), false);
  assert.equal(isPowerProduced({}, 'W'), true);
  assert.equal(isPowerProduced({}, 'kWh'), false);
});

test('the key figure role: dashboard.kpi when dashboard.energy is a role in the energy flow', async () => {
  const { counterOf, counterMeta } = await import('../src/lib/kpi.js');
  const wind = { id: 1, meta: { 'dashboard.energy': 'wind' } };
  assert.equal(counterOf(wind), '');
  assert.deepEqual(counterMeta(wind, 'produced', 'wind'), { 'dashboard.kpi': 'produced' });
  const both = { id: 1, meta: { 'dashboard.energy': 'wind', 'dashboard.kpi': 'produced' } };
  assert.equal(counterOf(both), 'produced');
  assert.deepEqual(counterMeta(both, 'produced', 'wind'), {});
  assert.deepEqual(counterMeta(both, '', 'wind'), { 'dashboard.kpi': '' });
  // without a flow role: dashboard.energy, and a stray dashboard.kpi goes
  const meter = { id: 2, meta: { 'dashboard.energy': 'bought' } };
  assert.deepEqual(counterMeta(meter, 'bought', ''), {});
  assert.deepEqual(counterMeta(meter, '', ''), { 'dashboard.energy': '' });
  assert.deepEqual(counterMeta({ id: 3, meta: { 'dashboard.kpi': 'sold' } }, 'sold', ''), { 'dashboard.energy': 'sold', 'dashboard.kpi': '' });
  assert.deepEqual(counterMeta({ id: 4, meta: { 'dashboard.energy': 'other' } }, '', ''), {});
});
