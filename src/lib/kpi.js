// Nyckeltal (energy KPIs) per period: energy bought, sold and produced, self-sufficiency, the highest hours of
// power from the grid, what the energy cost at the spot price, and the battery's cycles and energy. No imports
// from React, so it can be tested without a browser.
//
// The meter readings are functions with dashboard.energy = bought, sold, produced, charged or discharged (kWh
// counters; several with the same role are added up). A function whose dashboard.energy is a role in the energy flow
// (e.g. a wind turbine's power, wind) has its role here in dashboard.kpi instead. The battery's size is metadata on its device(s):
// battery.capacity_kwh, battery.power_kw, battery.soc_min and battery.soc_max (%), summed over all devices that have
// battery.capacity_kwh. A producer's rated power is producer.power_kw on its device.
//
// A producer without a meter reading can have a power function (W, kW, MW) as produced: its energy is estimated from
// IoT Open's averages per hour (per day for a year), the mean kW times the hours.

import { ENERGY_META, PRODUCER_META, suggestByTopic, isPowerUnit, toKw, ratedPower } from './energy.js';
import { periodStart, consumptionPer } from './periods.js';

export { PRODUCER_META, ratedPower };
export const KPI_KEY = 'e:kpi';
export const KPI_META = 'dashboard.kpi';
const HOUR = 3600;

export const COUNTERS = [
  { id: 'bought', label: 'Köpt från nätet', help: 'Mätarställning i kWh för el köpt från nätet, t.ex. Köpt el (grid/bought)' },
  { id: 'sold', label: 'Sålt till nätet', help: 'Mätarställning i kWh för el såld till nätet, t.ex. Såld el (grid/sold)' },
  { id: 'produced', label: 'Egen produktion', help: 'Mätarställning i kWh för egen produktion, t.ex. Solproduktion (pv/energy) och Total produktion (production/energy). Saknas en mätarställning går det att välja effekten (W eller kW): energin uppskattas då från medeleffekten per timme. Flera summeras' },
  { id: 'charged', label: 'Laddat in i batteriet', help: 'Mätarställning i kWh för energi in i batteriet, t.ex. Laddat i batterierna (battery/charged). Välj anläggningens, inte varje växelriktares, annars räknas batteriet dubbelt' },
  { id: 'discharged', label: 'Urladdat ur batteriet', help: 'Mätarställning i kWh för energi ut ur batteriet, t.ex. Urladdat ur batterierna (battery/discharged)' },
];
export const COUNTER_IDS = COUNTERS.map((c) => c.id);

const counterIn = (fn, key) => {
  const r = String(fn?.meta?.[key] || '').trim().toLowerCase();
  return COUNTER_IDS.includes(r) ? r : '';
};

/** The counter role of a function: its dashboard.energy, else its dashboard.kpi; or ''. */
export const counterOf = (fn) => counterIn(fn, ENERGY_META) || counterIn(fn, KPI_META);

/**
 * The metadata that gives a function the counter role `want` ('' = none): dashboard.kpi when its dashboard.energy is a
 * role in the energy flow (left alone), else dashboard.energy (any other value kept when it gets no role). Only
 * the keys that change: { key: value, '' deletes }.
 */
export function counterMeta(fn, want, flowRole) {
  const out = {};
  const energy = String(fn?.meta?.[ENERGY_META] || '');
  const kpi = String(fn?.meta?.[KPI_META] || '');
  if (flowRole) {
    if (kpi !== want) out[KPI_META] = want;
    return out;
  }
  const next = want || (counterIn(fn, ENERGY_META) ? '' : energy);
  if (next !== energy) out[ENERGY_META] = next;
  if (kpi) out[KPI_META] = '';
  return out;
}

/** Functions per counter role (visible ones only when `isHidden` is given). */
export function counterFunctions(functions, isHidden = () => false) {
  const out = Object.fromEntries(COUNTER_IDS.map((r) => [r, []]));
  for (const f of functions || []) {
    const r = counterOf(f);
    if (r && !isHidden(f)) out[r].push(f);
  }
  return out;
}

/** An energy value in kWh, from the function's unit (Wh, kWh or MWh; no unit = kWh). */
export function toKwh(unit, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const u = String(unit || '').trim();
  if (/^MWh/.test(u)) return n * 1000;
  if (/^kwh/i.test(u)) return n;
  if (/^wh/i.test(u)) return n / 1000;
  return n;
}

/** Whether a unit is energy (Wh, kWh, MWh). */
export const isEnergyUnit = (unit) => /^[kKmM]?Wh$/.test(String(unit || '').trim());

/** Whether a function is a meter reading: of type energy, or in Wh, kWh or MWh. */
export const isMeter = (fn, unit) => String(fn?.type || '').trim().toLowerCase() === 'energy' || isEnergyUnit(unit);

/** Whether a function can be produced: a meter reading, or power that the energy is estimated from. */
export const isProducedOption = (fn, unit) => isMeter(fn, unit) || isPowerUnit(unit);

/** Whether a produced function is power (the energy is estimated), not a meter reading. */
export const isPowerProduced = (fn, unit) => !isMeter(fn, unit) && isPowerUnit(unit);

// Common topic ends for the meters' roles, for "Föreslå".
export const KPI_TOPICS = { bought: ['/grid/bought'], sold: ['/grid/sold'], produced: ['/pv/energy', '/production/energy'], charged: ['/battery/charged'], discharged: ['/battery/discharged'] };

/** Suggested meters per role ({ role: [function id, …] }), the whole plant's (energy_storage) rather than its parts'. */
export const suggestKpi = (functions, devices) => suggestByTopic(functions, devices, KPI_TOPICS);

/** The spot price function: the chosen one (layout "spot"), else the first of type "spot price". */
export function spotFunction(functions, id) {
  const fns = functions || [];
  if (id !== undefined && id !== null && id !== '') return fns.find((f) => String(f.id) === String(id)) || null;
  return fns.find((f) => String(f.type || '').trim().toLowerCase() === 'spot price') || null;
}

/** Factor to kr (or the unit's currency) per kWh, and the currency's short name, from a price unit. */
export function priceUnit(unit) {
  const u = String(unit || '').trim();
  if (/^öre/i.test(u)) return { factor: 0.01, currency: 'kr' };
  const cur = u.split('/')[0].trim();
  if (!cur || /^(sek|kr)$/i.test(cur)) return { factor: 1, currency: 'kr' };
  if (/^eur$/i.test(cur)) return { factor: 1, currency: '€' };
  return { factor: 1, currency: cur };
}

// ---- the battery -------------------------------------------------------------------------------------
export const BATTERY_META = { capacity: 'battery.capacity_kwh', power: 'battery.power_kw', min: 'battery.soc_min', max: 'battery.soc_max' };

const num = (v) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/**
 * The batteries: each device with battery.capacity_kwh > 0 ({ device, capacity, power, min, max }) and the sums:
 * capacity, usable (between soc_min and soc_max), power (null unless every battery has it). null without any.
 * soc_min defaults to 0 % and soc_max to 100 %.
 */
export function batteries(devices) {
  const list = [];
  for (const d of devices || []) {
    const capacity = num(d.meta?.[BATTERY_META.capacity]);
    if (!(capacity > 0)) continue;
    const power = num(d.meta?.[BATTERY_META.power]);
    let min = Math.max(0, Math.min(100, num(d.meta?.[BATTERY_META.min]) ?? 0));
    let max = Math.max(0, Math.min(100, num(d.meta?.[BATTERY_META.max]) ?? 100));
    if (max <= min) [min, max] = [0, 100];
    list.push({ device: d, capacity, power: power > 0 ? power : null, min, max });
  }
  if (!list.length) return null;
  const capacity = list.reduce((a, b) => a + b.capacity, 0);
  return {
    list,
    capacity,
    usable: list.reduce((a, b) => a + (b.capacity * (b.max - b.min)) / 100, 0),
    power: list.every((b) => b.power) ? list.reduce((a, b) => a + b.power, 0) : null,
    min: list.reduce((a, b) => a + b.capacity * b.min, 0) / capacity,
    max: list.reduce((a, b) => a + b.capacity * b.max, 0) / capacity,
  };
}

// ---- periods and buckets -----------------------------------------------------------------------------
export const KPI_PERIODS = [
  ['day', 'Idag'],
  ['week', 'Vecka'],
  ['month', 'Månad'],
  ['year', 'År'],
];

/** The current day, week, month or year up to now (seconds). Hourly values, except for a year (daily). */
export function kpiRange(period, now = new Date()) {
  const p = KPI_PERIODS.some(([id]) => id === period) ? period : 'day';
  const from = periodStart(p, now).getTime() / 1000;
  return { period: p, from, to: now.getTime() / 1000, hourly: p !== 'year', interval: p === 'year' ? '1d' : '1h' };
}

/** The buckets of a range: hours (whole hours, the last one is the current hour) or local days. */
export function kpiBuckets(range) {
  const out = [];
  if (range.hourly) {
    for (let t = Math.floor(range.from / HOUR) * HOUR; t < range.to; t += HOUR) out.push({ from: t, to: t + HOUR });
  } else {
    for (let d = new Date(range.from * 1000); d.getTime() / 1000 < range.to; d = periodStart('day', d, 1)) out.push({ from: d.getTime() / 1000, to: periodStart('day', d, 1).getTime() / 1000 });
  }
  return out;
}

/** Energy per bucket (kWh, null = no reading) from meter readings already in kWh. */
export const energyPer = (buckets, points) => consumptionPer(buckets, points, 'counter');

/** A bucket's hours up to now (the current one is not over). */
const hoursOf = (b, now) => Math.max(0, Math.min(b.to, now) - b.from) / HOUR;

/**
 * Energy per bucket (kWh, null = no average) from a power function's averages per bucket (avg per hour or day in its
 * unit): the mean kW times the bucket's hours up to now. Below 0 when the producer drew power; see checkProducer.
 */
export function powerEnergyPer(buckets, points, unit, now) {
  const sums = buckets.map(() => [0, 0]);
  for (const p of points || []) {
    const kw = toKw(unit, p.value);
    if (kw === null) continue;
    const i = buckets.findIndex((b) => p.ts >= b.from && p.ts < b.to);
    if (i < 0) continue;
    sums[i][0] += kw;
    sums[i][1] += 1;
  }
  return buckets.map((b, i) => (sums[i][1] ? (sums[i][0] / sums[i][1]) * hoursOf(b, now) : null));
}

const MARGIN = 1.05; // a producer may give a little more than its rated power

/**
 * A producer's energy per bucket made plausible: a bucket with more than the rated power on average, or drawing more
 * than it, is left out (null) and counted in `bad`. What the producer drew is load, not negative production: 0.
 */
export function checkProducer(series, buckets, rated, now) {
  let bad = 0;
  const out = (series || []).map((v, i) => {
    if (v === null || v === undefined) return null;
    const max = rated > 0 ? rated * hoursOf(buckets[i], now) * MARGIN : Infinity;
    if (v > max || v < -max) {
      bad += 1;
      return null;
    }
    return Math.max(0, v);
  });
  return { series: out, bad };
}

/** The buckets that are over but have no value: hours (days for a year) without data. */
export const missingOf = (series, buckets, now) => (series || []).filter((v, i) => (v === null || v === undefined) && buckets[i].to <= now).length;

/**
 * A producer's key figures: energy, kapacitetsfaktor (the energy compared with the rated power over the hours with
 * data) and the highest hour compared with the rated power (hourly only). null without any value.
 */
export function producerKpi({ series, buckets, rated, now, hourly = true }) {
  let energy = 0;
  let hours = 0;
  let peak = null;
  (series || []).forEach((v, i) => {
    if (v === null || v === undefined) return;
    const h = hoursOf(buckets[i], now);
    energy += v;
    hours += h;
    if (hourly && h > 0 && (!peak || v / h > peak.kw)) peak = { kw: v / h, at: buckets[i].from };
  });
  if (!hours) return null;
  return { energy, hours, factor: rated > 0 ? energy / (rated * hours) : null, peak, peakShare: peak && rated > 0 ? peak.kw / rated : null };
}

/** Several series added up per bucket (null where all are null); null for no series. */
export function sumSeries(list) {
  if (!list?.length) return null;
  return list[0].map((_, i) => {
    let any = false;
    let s = 0;
    for (const a of list) {
      if (a[i] === null || a[i] === undefined) continue;
      any = true;
      s += a[i];
    }
    return any ? s : null;
  });
}

/** The mean price per bucket (bucket starts on whole hours) from averaged price points; null where none. */
export function pricesPer(buckets, points, factor = 1) {
  const sums = new Map();
  for (const p of points || []) {
    if (!Number.isFinite(p.value)) continue;
    const h = Math.floor(p.ts / HOUR) * HOUR;
    const s = sums.get(h) || [0, 0];
    s[0] += p.value;
    s[1] += 1;
    sums.set(h, s);
  }
  return buckets.map((b) => {
    const s = sums.get(b.from);
    return s ? (s[0] / s[1]) * factor : null;
  });
}

// ---- the key figures ---------------------------------------------------------------------------------
const total = (a) => (a && a.some((v) => v !== null) ? a.reduce((s, v) => s + (v || 0), 0) : null);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** The bucket with the highest value: { kw, at } (an hour's kWh is its mean kW), or null. */
function peakOf(series, buckets) {
  let best = null;
  (series || []).forEach((v, i) => {
    if (v !== null && v > 0 && (!best || v > best.kw)) best = { kw: v, at: buckets[i].from };
  });
  return best;
}

/** The mean of the `n` highest hours on different days (as many grid companies' power fee), or null. */
export function topHours(series, buckets, n = 3) {
  const perDay = new Map();
  (series || []).forEach((v, i) => {
    if (v === null || !(v > 0)) return;
    const d = new Date(buckets[i].from * 1000);
    const day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (!perDay.has(day) || perDay.get(day).kw < v) perDay.set(day, { kw: v, at: buckets[i].from });
  });
  const top = [...perDay.values()].sort((a, b) => b.kw - a.kw).slice(0, n);
  return top.length ? { kw: top.reduce((a, b) => a + b.kw, 0) / top.length, hours: top } : null;
}

/**
 * The key figures of a period. series: { bought, sold, produced, charged, discharged } per bucket (kWh, a missing
 * role = undefined), buckets, hourly (peaks and money need hours), prices per bucket (kr/kWh) or null, battery from
 * batteries() or null, soc (the battery level now in %) or null.
 */
export function computeKpi({ series = {}, buckets, hourly = true, prices = null, battery = null, soc = null }) {
  const t = Object.fromEntries(COUNTER_IDS.map((r) => [r, total(series[r])]));
  const energy = { ...t, load: null, selfSufficiency: null, selfUse: null };
  if (t.bought !== null || t.produced !== null) {
    energy.load = Math.max(0, (t.produced || 0) + (t.bought || 0) - (t.sold || 0) - ((t.charged || 0) - (t.discharged || 0)));
  }
  // the own production that is not sold, of the load. The battery only moves energy in time: what it gives counts
  // where it was charged from (production or bought), and is not own production in itself.
  if (energy.load > 0 && t.produced !== null) energy.selfSufficiency = clamp01((t.produced - (t.sold || 0)) / energy.load);
  if (t.produced > 0 && t.sold !== null) energy.selfUse = clamp01((t.produced - t.sold) / t.produced);

  const peaks = hourly && (series.bought || series.sold) ? { bought: peakOf(series.bought, buckets), top3: topHours(series.bought, buckets, 3), sold: peakOf(series.sold, buckets) } : null;

  let money = null;
  if (hourly && prices && prices.some((p) => p !== null) && (series.bought || series.sold)) {
    const m = { cost: null, income: null, net: null, avgBought: null, avgSold: null, meanPrice: null, batteryValue: null, missing: 0 };
    let kwhB = 0;
    let kwhS = 0;
    let priced = 0;
    let all = 0;
    const known = prices.filter((p) => p !== null);
    m.meanPrice = known.reduce((a, b) => a + b, 0) / known.length;
    buckets.forEach((_, i) => {
      const p = prices[i];
      const b = series.bought?.[i] ?? null;
      const s = series.sold?.[i] ?? null;
      all += (b || 0) + (s || 0);
      if (p === null) return;
      priced += (b || 0) + (s || 0);
      if (b !== null) {
        m.cost = (m.cost || 0) + b * p;
        kwhB += b;
      }
      if (s !== null) {
        m.income = (m.income || 0) + s * p;
        kwhS += s;
      }
      const ch = series.charged?.[i] ?? null;
      const dis = series.discharged?.[i] ?? null;
      if (ch !== null || dis !== null) m.batteryValue = (m.batteryValue || 0) + ((dis || 0) - (ch || 0)) * p;
    });
    if (m.cost !== null || m.income !== null) m.net = (m.income || 0) - (m.cost || 0);
    if (kwhB > 0) m.avgBought = m.cost / kwhB;
    if (kwhS > 0) m.avgSold = m.income / kwhS;
    m.missing = all > 0 ? clamp01(1 - priced / all) : 0; // the share of the energy without a price
    money = m;
  }

  let bat = null;
  if (battery || t.charged !== null || t.discharged !== null) {
    bat = { charged: t.charged, discharged: t.discharged, cycles: null, ratio: null, net: null, energyNow: null, usableNow: null, peakKw: null, peakShare: null, capacity: battery?.capacity ?? null, power: battery?.power ?? null };
    if (battery && t.discharged !== null && battery.usable > 0) bat.cycles = t.discharged / battery.usable;
    // not an efficiency: within a period it depends as much on the battery level at its start and end as on losses
    // only with something to compare: at least 1 % of the usable capacity charged (0.1 kWh without battery metadata)
    const enough = Math.max(0.1, battery?.usable > 0 ? battery.usable / 100 : 0);
    if (t.charged >= enough && t.discharged !== null) bat.ratio = t.discharged / t.charged;
    if (t.charged !== null && t.discharged !== null) bat.net = t.discharged - t.charged; // > 0: more out than in
    if (battery && Number.isFinite(soc)) {
      bat.energyNow = (battery.capacity * soc) / 100;
      bat.usableNow = Math.max(0, battery.list.reduce((a, b) => a + (b.capacity * (soc - b.min)) / 100, 0));
    }
    if (hourly) {
      const pc = peakOf(series.charged, buckets);
      const pd = peakOf(series.discharged, buckets);
      bat.peakKw = Math.max(pc?.kw || 0, pd?.kw || 0) || null;
      if (bat.peakKw && battery?.power) bat.peakShare = bat.peakKw / battery.power;
    }
  }
  return { energy, peaks, money, battery: bat };
}

// ---- formatting --------------------------------------------------------------------------------------
const nf = (d) => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: d, minimumFractionDigits: d });

/** kWh with a sensible number of decimals; MWh from 10 000 kWh. */
export function formatEnergy(kwh) {
  if (kwh === null || kwh === undefined || !Number.isFinite(kwh)) return '-';
  const a = Math.abs(kwh);
  if (a >= 10000) return `${nf(a >= 100000 ? 0 : 1).format(kwh / 1000)} MWh`;
  return `${nf(a >= 100 ? 0 : 1).format(kwh)} kWh`;
}

export const formatKw = (kw) => (kw === null || kw === undefined || !Number.isFinite(kw) ? '-' : `${nf(Math.abs(kw) >= 100 ? 0 : 1).format(kw)} kW`);
export const formatShare = (x) => (x === null || x === undefined || !Number.isFinite(x) ? '-' : `${Math.round(x * 100)} %`);
export const formatMoney = (v, cur = 'kr') => (v === null || v === undefined || !Number.isFinite(v) ? '-' : `${nf(Math.abs(v) >= 100 ? 0 : 2).format(v)} ${cur}`);
export const formatUnitPrice = (v, cur = 'kr') => (v === null || v === undefined || !Number.isFinite(v) ? '-' : `${nf(2).format(v)} ${cur}/kWh`);
export const formatCycles = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : nf(v >= 10 ? 0 : 1).format(v));

/** "tis 3/12 18-19" for an hour starting at ts (seconds). */
export function formatHour(ts) {
  const d = new Date(ts * 1000);
  const day = d.toLocaleDateString('sv-SE', { weekday: 'short' }).replace('.', '');
  const h = d.getHours();
  return `${day} ${d.getDate()}/${d.getMonth() + 1} ${String(h).padStart(2, '0')}-${String((h + 1) % 24).padStart(2, '0')}`;
}
