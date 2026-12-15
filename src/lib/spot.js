// Spot prices (the Elpris widget): the prices of today and tomorrow from a function such as the one the edge app
// Spot price fetcher creates (type "spot price", obj/spot/<area>/sek, SEK/kWh). The app stores every period with its
// start as timestamp, tomorrow's ahead of time, so the log holds the future too. No imports, so it can be tested
// without a browser. Times are unix seconds; days are local days of the browser.

const HOUR = 3600;

/** Local midnight of the day of t, plus `days` days. */
export function dayStart(t, days = 0) {
  const d = new Date(t * 1000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime() / 1000;
}

/**
 * Periods from log points ({ ts, value }): sorted, one per timestamp (the last one read wins), each as long as the
 * step to the next one. The last period, and one before a gap, get the usual step (15 min or 1 h).
 * @returns {{ ts:number, len:number, value:number }[]}
 */
export function periodsOf(points) {
  const byTs = new Map();
  for (const p of points || []) {
    const v = Number(p?.value);
    if (Number.isFinite(p?.ts) && Number.isFinite(v)) byTs.set(p.ts, v);
  }
  const ts = [...byTs.keys()].sort((a, b) => a - b);
  const steps = ts.slice(1).map((t, i) => t - ts[i]);
  const usual = steps.length ? Math.min(HOUR, Math.min(...steps)) : HOUR;
  return ts.map((t, i) => {
    const step = i + 1 < ts.length ? ts[i + 1] - t : usual;
    return { ts: t, len: step > 0 && step <= HOUR ? step : usual, value: byTs.get(t) };
  });
}

/** Hourly averages of shorter periods (time weighted), for a calmer chart. Hours are whole UTC hours (= Swedish). */
export function hourly(periods) {
  const out = new Map();
  for (const p of periods) {
    const h = Math.floor(p.ts / HOUR) * HOUR;
    const o = out.get(h) || { ts: h, len: HOUR, sum: 0, span: 0 };
    o.sum += p.value * p.len;
    o.span += p.len;
    out.set(h, o);
  }
  return [...out.values()].map((o) => ({ ts: o.ts, len: HOUR, value: o.sum / o.span }));
}

/** The price with a surcharge (öre/kWh, before VAT) and VAT (25 %) when asked for. */
export const withCosts = (value, { extra = 0, vat = false } = {}) => (value + (Number(extra) || 0) / 100) * (vat ? 1.25 : 1);

/** The period that holds t, or null. */
export const periodAt = (periods, t) => periods.find((p) => p.ts <= t && t < p.ts + p.len) || null;

/**
 * Cheap, normal or expensive for each period, compared with the other periods of its own day: the cheapest third
 * is "low", the most expensive third "high" (a price equal to a third's edge is normal). A flat day (less than 5 öre between min and max) is all "mid".
 * @returns {('low'|'mid'|'high')[]}
 */
export function levels(periods) {
  const days = new Map();
  periods.forEach((p) => {
    const d = dayStart(p.ts);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(p.value);
  });
  const cut = new Map();
  for (const [d, vals] of days) {
    const s = [...vals].sort((a, b) => a - b);
    const q = (f) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    cut.set(d, s[s.length - 1] - s[0] < 0.05 ? null : { lo: q(1 / 3), hi: q(2 / 3) });
  }
  return periods.map((p) => {
    const c = cut.get(dayStart(p.ts));
    if (!c) return 'mid';
    return p.value < c.lo ? 'low' : p.value > c.hi ? 'high' : 'mid';
  });
}

export const LEVEL_TEXT = { low: 'Billigt', mid: 'Normalt', high: 'Dyrt' };

/**
 * The cheapest unbroken stretch of `hours` hours that starts with the period holding `from` or later: for a
 * dishwasher, a car or a water heater. Periods must follow each other without gaps.
 * @returns {{ from:number, to:number, mean:number } | null}
 */
export function cheapest(periods, from, hours) {
  const want = hours * HOUR;
  if (!(want > 0)) return null;
  const list = periods.filter((p) => p.ts + p.len > from);
  let best = null;
  for (let i = 0; i < list.length; i++) {
    let span = 0;
    let sum = 0;
    for (let j = i; j < list.length && span < want; j++) {
      if (j > i && list[j].ts !== list[j - 1].ts + list[j - 1].len) break;
      span += list[j].len;
      sum += list[j].value * list[j].len;
    }
    if (span < want) continue;
    const mean = sum / span;
    if (!best || mean < best.mean - 1e-12) best = { from: list[i].ts, to: list[i].ts + span, mean };
  }
  return best;
}

/** Min, time weighted mean and max of the periods within [from, to). */
export function dayStats(periods, from, to) {
  const p = periods.filter((x) => x.ts >= from && x.ts < to);
  if (!p.length) return null;
  const span = p.reduce((a, x) => a + x.len, 0);
  return { min: Math.min(...p.map((x) => x.value)), mean: p.reduce((a, x) => a + x.value * x.len, 0) / span, max: Math.max(...p.map((x) => x.value)) };
}

/** A price in SEK/kWh as "123 öre" / "1,23 kr" (unit "ore" or "kr"), with Swedish decimals. */
export function formatPrice(value, unit = 'ore') {
  if (!Number.isFinite(value)) return '–';
  if (unit === 'kr') return `${value.toFixed(2).replace('.', ',').replace('-', '−')} kr`;
  const ore = value * 100;
  const s = Math.abs(ore) < 10 ? ore.toFixed(1) : String(Math.round(ore));
  return `${s.replace('.', ',').replace('-', '−')} öre`;
}

/** "14:00" in local time. */
export const clock = (t) => {
  const d = new Date(t * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * Times along the bottom of the chart: every 6 hours (3 for one day), the next midnight as "imorgon". A narrow chart
 * (`narrow`) gets half as many.
 */
export function hourTicks(from, to, narrow = false) {
  const step = (to - from > 30 * HOUR ? 6 : 3) * (narrow ? 2 : 1);
  const out = [];
  for (let k = 0; ; k += step) {
    const d = new Date(from * 1000);
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), k).getTime() / 1000;
    if (t >= to) break;
    const h = new Date(t * 1000).getHours();
    if (k > 0 && h === 0) out.push({ ts: t, label: 'imorgon' });
    else if (k > 0) out.push({ ts: t, label: String(h).padStart(2, '0') });
  }
  return out;
}
