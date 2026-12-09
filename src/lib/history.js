// History from IoT Open's log API (GET /api/v3beta/log/{iid}), shared by graphs and timelines.
//
// Graphs (numeric): IoT Open aggregates server side with aggr_method (avg, min, max, median, last, sum …)
// and aggr_interval (10m, 1h, 1d …). The interval is chosen from the window so a series has a few hundred
// points at most: 24 h -> 5 min, 7 d -> 30 min, 30 d -> 3 h, 1 year -> 1 day. Short windows (≤ 6 h) and
// zoomed-in short ranges are read raw. If aggregation is not available, raw values are read up to a cap.
//
// Timelines (discrete): read raw – averaging on/off states would hide events. Capped at the newest events.

import { lynx } from '../api/lynx.js';
import { intervalSeconds, withBand } from './buckets.js';

const PAGE = 2000;
const CAP = { numeric: 30000, discrete: 60000 };
const PARALLEL = 6;
const DAY = 86400;
const RAW_MAX_SPAN = 6 * 3600;
const TARGET_POINTS = 400;
const INTERVALS = [
  [60, '1m'],
  [300, '5m'],
  [600, '10m'],
  [1800, '30m'],
  [3600, '1h'],
  [3 * 3600, '3h'],
  [6 * 3600, '6h'],
  [12 * 3600, '12h'],
  [DAY, '1d'],
  [7 * DAY, '7d'],
];

export const AGGR_METHODS = [
  ['avg', 'Medelvärde'],
  ['median', 'Median'],
  ['min', 'Minimum'],
  ['max', 'Maximum'],
  ['last', 'Senaste värdet'],
  ['sum', 'Summa'],
];
const INTERVAL_TEXT = { '1m': 'minut', '5m': '5 min', '10m': '10 min', '30m': '30 min', '1h': 'timme', '3h': '3 h', '6h': '6 h', '12h': '12 h', '1d': 'dygn', '7d': 'vecka' };
export const aggrLabel = (method, interval) => `${(AGGR_METHODS.find(([m]) => m === method)?.[1] || method).toLowerCase()} per ${INTERVAL_TEXT[interval] || interval}`;

/** Aggregation interval for a window, or null for raw data. */
export function intervalFor(span) {
  if (span <= RAW_MAX_SPAN) return null;
  const want = span / TARGET_POINTS;
  return (INTERVALS.find(([s]) => s >= want) || INTERVALS[INTERVALS.length - 1])[1];
}

async function inBatches(tasks, n) {
  const out = [];
  for (let i = 0; i < tasks.length; i += n) out.push(...(await Promise.all(tasks.slice(i, i + n).map((t) => t()))));
  return out;
}

/** Reads every page of a query (up to cap). */
async function readAll(iid, q, cap) {
  const first = await lynx.log(iid, { ...q, limit: PAGE, offset: 0, order: 'asc' });
  const total = Number(first?.total ?? first?.data?.length ?? 0);
  const data = [...(first?.data || [])];
  const pages = [];
  for (let offset = PAGE; offset < Math.min(total, cap); offset += PAGE) pages.push(() => lynx.log(iid, { ...q, limit: PAGE, offset, order: 'asc' }));
  (await inBatches(pages, PARALLEL)).forEach((r) => data.push(...(r?.data || [])));
  return { data, total, capped: total > cap };
}

/**
 * band: with averages, also IoT Open's min and max per interval, as min / max on each point (two more reads).
 * @returns {Promise<{ byTopic: Map<string, {ts:number, value:any, min?:number, max?:number}[]>,
 *                     aggr: {method, interval, seconds, band}|null, capped: boolean, truncatedFrom: number|null, total: number }>}
 */
export async function loadHistory(iid, clientId, topics, from, to, { mode = 'numeric', method = 'avg', band = false } = {}) {
  const full = topics.map((t) => (clientId ? `${clientId}/${t}` : t));
  const byTopic = new Map(topics.map((t) => [t, []]));
  const push = (e) => {
    if (mode === 'numeric' && !Number.isFinite(Number(e.value))) return;
    byTopic.get(e.topic)?.push({ ts: e.timestamp, value: mode === 'numeric' ? Number(e.value) : e.value });
  };
  from = Math.floor(from);
  to = Math.ceil(to);
  const base = { from, to, topics: full };
  let aggr = null;
  let capped = false;
  let truncatedFrom = null;
  let total = 0;

  if (mode === 'numeric') {
    const interval = intervalFor(to - from);
    let res = null;
    if (interval) {
      try {
        res = await readAll(iid, { ...base, aggr_method: method, aggr_interval: interval }, CAP.numeric);
        aggr = { method, interval };
      } catch {
        res = null; // older IoT Open without aggregation: fall back to raw values
      }
    }
    if (!res) res = await readAll(iid, base, CAP.numeric);
    res.data.forEach(push);
    capped = res.capped;
    total = res.total;
    if (aggr) {
      aggr.seconds = intervalSeconds(interval);
      aggr.band = false;
      // a band needs the same intervals' min and max; without them the line alone is shown
      if (band && method === 'avg') {
        const extra = (m) => readAll(iid, { ...base, aggr_method: m, aggr_interval: interval }, CAP.numeric).catch(() => null);
        const [lo, hi] = await Promise.all([extra('min'), extra('max')]);
        if (lo && hi) {
          const group = (r) => {
            const by = new Map(topics.map((t) => [t, []]));
            for (const e of r.data) if (Number.isFinite(Number(e.value))) by.get(e.topic)?.push({ ts: e.timestamp, value: Number(e.value) });
            return by;
          };
          const los = group(lo);
          const his = group(hi);
          for (const t of topics) byTopic.set(t, withBand(byTopic.get(t), los.get(t), his.get(t)));
          aggr.band = true;
        }
      }
    }
  } else {
    const first = await lynx.log(iid, { ...base, limit: PAGE, offset: 0, order: 'asc' });
    total = Number(first?.total ?? first?.data?.length ?? 0);
    if (total <= CAP.discrete) {
      (first?.data || []).forEach(push);
      const pages = [];
      for (let offset = PAGE; offset < total; offset += PAGE) pages.push(() => lynx.log(iid, { ...base, limit: PAGE, offset, order: 'asc' }));
      (await inBatches(pages, PARALLEL)).forEach((r) => (r?.data || []).forEach(push));
    } else {
      const pages = [];
      for (let offset = 0; offset < CAP.discrete; offset += PAGE) pages.push(() => lynx.log(iid, { ...base, limit: PAGE, offset, order: 'desc' }));
      const all = (await inBatches(pages, PARALLEL)).flatMap((r) => r?.data || []).reverse();
      all.forEach(push);
      truncatedFrom = all[0]?.timestamp ?? null;
    }
    // the state at the start of the window = the last logged value before it (up to 30 days back)
    const start = truncatedFrom ?? from;
    const before = await inBatches(
      full.map((t) => () =>
        lynx
          .log(iid, { from: start - 30 * DAY, to: start - 1, topics: [t], limit: 1, order: 'desc' })
          .then((r) => r?.data?.[0] || null)
          .catch(() => null),
      ),
      PARALLEL,
    );
    before.forEach((e) => e && byTopic.get(e.topic)?.unshift({ ts: start, value: e.value }));
  }
  for (const list of byTopic.values()) list.sort((a, b) => a.ts - b.ts);
  return { byTopic, aggr, capped, truncatedFrom, total };
}

/**
 * The newest raw values (at most `max` in total) of a few topics between from and to, oldest first.
 * Used by the Tracker, which needs exact positions rather than averages.
 * @returns {Promise<Map<string, {ts:number, value:any}[]>>}
 */
export async function loadRecent(iid, clientId, topics, from, to, max) {
  const full = topics.map((t) => (clientId ? `${clientId}/${t}` : t));
  const byTopic = new Map(topics.map((t) => [t, []]));
  const base = { from: Math.floor(from), to: Math.ceil(to), topics: full };
  const pages = [];
  for (let offset = 0; offset < Math.min(max, CAP.discrete); offset += PAGE) pages.push(() => lynx.log(iid, { ...base, limit: Math.min(PAGE, max - offset), offset, order: 'desc' }));
  // read page by page and stop at the first short one (no more data)
  const all = [];
  for (const p of pages) {
    const r = await p();
    all.push(...(r?.data || []));
    if ((r?.data || []).length < PAGE) break;
  }
  for (const e of all.reverse()) byTopic.get(e.topic)?.push({ ts: e.timestamp, value: e.value, msg: e.msg || '' });
  return byTopic;
}

/**
 * One topic aggregated server side with a fixed interval (e.g. "1h" or "1d") and method (e.g. "last" or
 * "sum"), for the consumption bars. Falls back to raw values (up to the cap) on IoT Open without aggregation.
 * With `before`, the last raw value before `from` (up to 400 days back) is put first, so a meter that reports
 * seldom still has a reading to count the first period from.
 * @returns {Promise<{ points: {ts:number, value:number}[], aggregated: boolean, capped: boolean }>}
 */
export async function loadBuckets(iid, clientId, topic, from, to, method, interval, { before = false } = {}) {
  const base = { from: Math.floor(from), to: Math.ceil(to), topics: [clientId ? `${clientId}/${topic}` : topic] };
  const prev = before
    ? lynx
        .log(iid, { from: base.from - 400 * DAY, to: base.from - 1, topics: base.topics, limit: 1, order: 'desc' })
        .then((r) => r?.data?.[0] || null)
        .catch(() => null)
    : null;
  let res = null;
  let aggregated = true;
  try {
    res = await readAll(iid, { ...base, aggr_method: method, aggr_interval: interval }, CAP.numeric);
  } catch {
    aggregated = false;
    res = await readAll(iid, base, CAP.numeric);
  }
  const first = await prev;
  const points = [...(first ? [first] : []), ...res.data]
    .map((e) => ({ ts: e.timestamp, value: Number(e.value) }))
    .filter((p) => Number.isFinite(p.value))
    .sort((a, b) => a.ts - b.ts);
  return { points, aggregated, capped: res.capped };
}
