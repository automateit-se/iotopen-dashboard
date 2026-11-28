// The simple view of dashboard.limits ("-w<18,>21 -c<16,>22"): the string stays what is stored in IoT Open, these
// helpers turn it into the fields of the simple editor and back, describe it in plain words, and find the functions
// it can be copied from or to. Anything the simple editor cannot show exactly is left to the text field.

import { parseLimits } from './status.js';
import { stateMap } from './format.js';
import { unitOf } from './dashboard.js';

const EMPTY_RANGE = { critLow: '', warnLow: '', warnHigh: '', critHigh: '' };
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')));
const fmt = (v) => String(v).replace('.', ',');

/**
 * The limits as the four range fields: { critLow, warnLow, warnHigh, critHigh } (text, '' = not used), or null when
 * the string says more than they can: two bounds on the same side, <=, >=, = or != on a measured value.
 */
export function toRange(src) {
  const { limits, error } = parseLimits(src);
  if (error) return null;
  if (!limits) return { ...EMPTY_RANGE };
  const side = (list) => {
    const lo = list.filter((c) => c.op === '<');
    const hi = list.filter((c) => c.op === '>');
    if (lo.length > 1 || hi.length > 1 || lo.length + hi.length !== list.length) return null;
    return { lo: lo[0] ? fmt(lo[0].v) : '', hi: hi[0] ? fmt(hi[0].v) : '' };
  };
  const w = side(limits.warn);
  const c = side(limits.crit);
  if (!w || !c) return null;
  return { critLow: c.lo, warnLow: w.lo, warnHigh: w.hi, critHigh: c.hi };
}

/** The string for the four range fields ('' when none is used). */
export function fromRange(r) {
  const part = (flag, lo, hi) => {
    const conds = [num(lo) !== null ? `<${num(lo)}` : '', num(hi) !== null ? `>${num(hi)}` : ''].filter(Boolean);
    return conds.length ? `-${flag}${conds.join(',')}` : '';
  };
  return [part('w', r.warnLow, r.warnHigh), part('c', r.critLow, r.critHigh)].filter(Boolean).join(' ');
}

/** Plain-language problems with the range fields, e.g. a warning below a critical bound on the same side. */
export function rangeProblems(r) {
  const out = [];
  const [cl, wl, wh, ch] = [num(r.critLow), num(r.warnLow), num(r.warnHigh), num(r.critHigh)];
  for (const [k, v] of Object.entries(r)) if (v !== '' && !Number.isFinite(num(v))) out.push(`${LABELS[k]} är inget tal.`);
  if (out.length) return out;
  if (cl !== null && wl !== null && wl <= cl) out.push('Varning under bör vara högre än Kritiskt under, annars blir det aldrig varning på väg ned.');
  if (ch !== null && wh !== null && wh >= ch) out.push('Varning över bör vara lägre än Kritiskt över, annars blir det aldrig varning på väg upp.');
  const low = wl ?? cl;
  const high = wh ?? ch;
  if (low !== null && high !== null && low >= high) out.push('Gränserna nedåt och uppåt överlappar: inget värde blir OK.');
  return out;
}

export const LABELS = { critLow: 'Kritiskt under', warnLow: 'Varning under', warnHigh: 'Varning över', critHigh: 'Kritiskt över' };

/**
 * The limits per state, for functions with states (state_*): { "<value>": 0|1|2 }, or null when the string uses
 * anything but = on the function's own state values.
 */
export function toStates(src, states) {
  const { limits, error } = parseLimits(src);
  if (error) return null;
  const out = Object.fromEntries(states.map((s) => [s.value, 0]));
  if (!limits) return out;
  const values = new Set(states.map((s) => String(s.value)));
  for (const [list, level] of [[limits.warn, 1], [limits.crit, 2]]) {
    for (const c of list) {
      const key = states.find((s) => Number(s.value) === c.v)?.value;
      if (c.op !== '=' || key === undefined || !values.has(String(key))) return null;
      out[key] = Math.max(out[key], level);
    }
  }
  return out;
}

/** The string for a status per state value. */
export function fromStates(map) {
  const of = (level) => Object.entries(map).filter(([, l]) => l === level).map(([v]) => `=${v}`);
  const w = of(1);
  const c = of(2);
  return [w.length ? `-w${w.join(',')}` : '', c.length ? `-c${c.join(',')}` : ''].filter(Boolean).join(' ');
}

/** The limits in plain words, e.g. "Varning under 18 och över 21 · Kritiskt under 16 och över 22". */
export function describeLimits(src, fn = null) {
  const { limits, error } = parseLimits(src);
  if (error || !limits) return error ? 'Ogiltiga gränsvärden' : 'Inga gränsvärden';
  const unit = fn ? unitOf(fn) : '';
  const states = fn ? stateMap(fn) : [];
  const OPS = { '<': 'under', '<=': 'högst', '>': 'över', '>=': 'minst', '=': 'lika med', '!=': 'inte' };
  const one = (c) => {
    const st = c.op === '=' || c.op === '!=' ? states.find((s) => Number(s.value) === c.v) : null;
    const what = st ? st.text || st.key : `${fmt(c.v)}${unit ? ` ${unit}` : ''}`;
    return `${st && c.op === '=' ? '' : `${OPS[c.op]} `}${what}`.trim();
  };
  const part = (label, list) => (list.length ? `${label} ${list.map(one).join(' och ')}` : '');
  return [part('Varning', limits.warn), part('Kritiskt', limits.crit)].filter(Boolean).join(' · ');
}

/** What makes two functions' limits interchangeable: the same unit, or the same state values. */
export function limitsKind(fn) {
  const states = stateMap(fn);
  if (states.length) return `states:${states.map((s) => s.value).sort().join('|')}`;
  const unit = unitOf(fn);
  return unit ? `unit:${unit.toLowerCase()}` : '';
}

/** Other functions that can share limits with `fn` (same kind), and the rest; each sorted by name. */
export function limitPeers(fn, functions, nameOf) {
  const kind = limitsKind(fn);
  const others = (functions || []).filter((f) => f.id !== fn.id && f.meta?.topic_read);
  const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), 'sv');
  const same = kind ? others.filter((f) => limitsKind(f) === kind).sort(byName) : [];
  return { same, rest: others.filter((f) => !same.includes(f)).sort(byName) };
}

/**
 * Lowest, highest and typical values (the 10th to 90th percentile of the averages) of a week's history, for the scale.
 * points: [{ value, min?, max? }]. null without values.
 */
export function historyStats(points) {
  const vals = (points || []).map((p) => p.value).filter(Number.isFinite);
  if (!vals.length) return null;
  const lows = (points || []).map((p) => (Number.isFinite(p.min) ? p.min : p.value)).filter(Number.isFinite);
  const highs = (points || []).map((p) => (Number.isFinite(p.max) ? p.max : p.value)).filter(Number.isFinite);
  const sorted = [...vals].sort((a, b) => a - b);
  const q = (f) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(f * (sorted.length - 1))))];
  return { min: Math.min(...lows), max: Math.max(...highs), p10: q(0.1), p90: q(0.9) };
}

/** The span the scale shows: the limits, the current value and the history, with some air around them. */
export function scaleSpan(r, current, hist) {
  const xs = [num(r.critLow), num(r.warnLow), num(r.warnHigh), num(r.critHigh), Number.isFinite(current) ? current : null, hist?.min ?? null, hist?.max ?? null].filter(
    (x) => x !== null && Number.isFinite(x),
  );
  if (!xs.length) return null;
  let lo = Math.min(...xs);
  let hi = Math.max(...xs);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.12;
  return { lo: lo - pad, hi: hi + pad };
}

/**
 * Whether a function is a setpoint (what something should be, not what it is): a thermostat's target, a function
 * of a type or topic with setpoint / target, a "Börvärde / nivå" widget, or a name with Börvärde / setpoint. Limits
 * on a setpoint are seldom meant, so it is kept apart when the same limits are spread.
 */
export function isSetpoint(f) {
  const m = f?.meta || {};
  if (/setpoint|target/i.test(`${f?.type || ''} ${m.topic_read || ''}`)) return true;
  if (String(m['dashboard.widget'] || '').split(',').map((s) => s.trim()).includes('number')) return true;
  return /börvärde|setpoint/i.test(`${m.name || ''} ${m['dashboard.nickname'] || ''}`);
}

/** A device's functions in the order their limits matter: the measured value (…/current) and the setpoint first. */
export function limitsOrder(fns) {
  const rank = (f) => {
    const t = String(f.meta?.topic_read || '');
    if (/\/current$/.test(t)) return 0;
    if (/\/target$/.test(t) || isSetpoint(f)) return 1;
    return 2;
  };
  return [...fns].sort((a, b) => rank(a) - rank(b));
}

/** The limits that changed ({ id: string } edits against the functions' stored ones): [[fn, string], …]. */
export function changedLimits(fns, edits) {
  return (fns || [])
    .filter((f) => edits && Object.hasOwn(edits, f.id))
    .map((f) => [f, String(edits[f.id] || '').trim()])
    .filter(([f, s]) => String(f.meta?.['dashboard.limits'] || '').trim() !== s);
}
