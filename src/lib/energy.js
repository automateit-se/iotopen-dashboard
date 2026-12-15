// The energy flow (Energiflöde): power right now between the sources (sun, wind, backup), the grid, a battery and
// the property. Each function's part is its metadata dashboard.energy = <role>. No imports, so it can be tested
// without a browser.
//
// Signs: grid positive = bought (import), negative = sold (export); battery positive = charging, negative =
// discharging. A function that counts the other way has dashboard.energy_sign = export_positive (plus = sold or
// discharged), set by whoever creates it or with "Omvänt tecken" in the editor. Older layouts have "invert" per role.

export const ENERGY_META = 'dashboard.energy';
export const SIGN_META = 'dashboard.energy_sign';
export const EXPORT_POSITIVE = 'export_positive';

export const ROLES = [
  { id: 'solar', label: 'Sol', icon: 'sun', color: '#f59e0b', help: 'Effekt från solceller' },
  { id: 'wind', label: 'Vind', icon: 'wind', color: '#0ea5e9', help: 'Effekt från vindkraftverk' },
  { id: 'backup', label: 'Reservkraft', icon: 'power', color: '#a855f7', help: 'Effekt från reservaggregat' },
  { id: 'grid', label: 'Nät', icon: 'bolt', color: '#6d7fe8', help: 'Effekt mot elnätet: plus = köper, minus = säljer', signed: true },
  { id: 'battery', label: 'Batteri', icon: 'battery', color: '#16a34a', help: 'Batteriets effekt: plus = laddar, minus = laddar ur', signed: true },
  { id: 'soc', label: 'Laddnivå', icon: 'battery', color: '#16a34a', help: 'Batteriets laddnivå i %', percent: true },
  { id: 'load', label: 'Fastigheten', icon: 'home', color: '', help: 'Total förbrukning. Finns inte = räknas ut från produktion, nät och batteri' },
];
export const ROLE_IDS = ROLES.map((r) => r.id);
export const SOURCES = ['solar', 'wind', 'backup'];

/** The role of a function, or ''. */
export const roleOf = (fn) => {
  const r = String(fn?.meta?.[ENERGY_META] || '').trim().toLowerCase();
  return ROLE_IDS.includes(r) ? r : '';
};

/**
 * Whether a function of the grid or battery role counts the other way: its dashboard.energy_sign, else the
 * layout's older "invert" for the role.
 */
export function isInverted(fn, role, legacy = {}) {
  if (!ROLES.find((r) => r.id === role)?.signed) return false;
  const s = String(fn?.meta?.[SIGN_META] || '').trim().toLowerCase();
  return s ? s === EXPORT_POSITIVE : !!legacy?.[role];
}

/** Functions per role (visible ones only when `isHidden` is given). */
export function energyFunctions(functions, isHidden = () => false) {
  const out = Object.fromEntries(ROLE_IDS.map((r) => [r, []]));
  for (const f of functions || []) {
    const r = roleOf(f);
    if (r && !isHidden(f)) out[r].push(f);
  }
  return out;
}

/** Whether a unit is power (W, kW, MW). */
export const isPowerUnit = (unit) => /^[kKmM]?W$/.test(String(unit || '').trim());

/** Whether a unit fits a role in the energy flow: % for the battery level, power for the rest. */
export const fitsRole = (role, unit) => (role === 'soc' ? String(unit || '').trim() === '%' : isPowerUnit(unit));

const topicOf = (fn) => String(fn?.meta?.topic_read || '').trim().replace(/^\d+\//, '');

/**
 * Suggested functions per role from the ends of their topics: rules = { role: [topic end, …] }. When a role is found
 * both on a device of type energy_storage (the whole plant) and elsewhere (e.g. each inverter), only the plant's
 * are suggested, so nothing is counted twice. Returns { role: [function id, …] } for the roles found.
 */
export function suggestByTopic(functions, devices, rules) {
  const devType = new Map((devices || []).map((d) => [String(d.id), String(d.type || '').trim().toLowerCase()]));
  const out = {};
  for (const [role, ends] of Object.entries(rules)) {
    const hits = (functions || []).filter((f) => ends.some((e) => topicOf(f).endsWith(e)));
    const plant = hits.filter((f) => devType.get(String(f.meta?.device_id)) === 'energy_storage');
    const list = plant.length ? plant : hits;
    if (list.length) out[role] = list.map((f) => f.id);
  }
  return out;
}

// Common topic ends for the energy flow's roles, for "Föreslå". The sign comes from each function's metadata.
export const FLOW_TOPICS = { solar: ['/pv/power'], grid: ['/grid/power'], battery: ['/battery/power'], soc: ['/battery/soc'] };

/** The energy flow's suggestion: { role: [function id, …] }; several are added up (several soc: the mean). */
export const suggestFlow = (functions, devices) => suggestByTopic(functions, devices, FLOW_TOPICS);

/** A power value in kW, from the function's unit (W, kW or MW; no unit = kW). */
export function toKw(unit, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const u = String(unit || '').trim();
  if (/^MW/.test(u)) return n * 1000;
  if (/^kw/i.test(u)) return n;
  if (/^w/i.test(u)) return n / 1000;
  return n;
}

/**
 * The flow right now. `byRole` from energyFunctions, `read(fn)` the function's latest value, `unitOf(fn)` its unit,
 * `invert` the layout's older roles counted the other way ({ grid: true }); a function's own dashboard.energy_sign
 * goes first. `stale(fn)` is a reason (e.g. 'offline') when the function's value cannot be trusted right now: it is
 * left out and listed in f.stale = { role: [fn, …] }. Each role is the sum of its functions, null when it has none
 * or none has a fresh value. Without a load function, the load is worked out: sources + grid - battery; it is
 * f.incomplete when a role it is worked out from has a stale function.
 */
export function flowNow(byRole, read, unitOf, invert = {}, stale = () => null) {
  const left = {};
  const sum = (role) => {
    let any = false;
    let s = 0;
    for (const f of byRole[role] || []) {
      if (stale(f)) {
        (left[role] ||= []).push(f);
        continue;
      }
      const kw = role === 'soc' ? Number(read(f)) : toKw(unitOf(f), read(f));
      if (!Number.isFinite(kw)) continue;
      any = true;
      s += isInverted(f, role, invert) ? -kw : kw;
    }
    if (!any) return null;
    return s;
  };
  const f = Object.fromEntries(ROLE_IDS.map((r) => [r, sum(r)]));
  const fresh = (r) => (byRole[r] || []).filter((x) => !stale(x));
  if (fresh('soc').length > 1 && f.soc !== null) f.soc /= fresh('soc').filter((x) => Number.isFinite(Number(read(x)))).length; // several batteries: the mean
  f.stale = left;
  f.loadMeasured = f.load !== null;
  if (!f.loadMeasured) {
    const known = f.grid !== null || SOURCES.some((r) => f[r] !== null);
    f.load = known ? SOURCES.reduce((a, r) => a + (f[r] || 0), 0) + (f.grid || 0) - (f.battery || 0) : null;
  }
  f.incomplete = !f.loadMeasured && [...SOURCES, 'grid', 'battery'].some((r) => left[r]);
  const produced = SOURCES.reduce((a, r) => a + Math.max(0, f[r] || 0), 0) + Math.max(0, -(f.battery || 0));
  // how much of the load is covered without buying: production and battery, at most 100 %; not when a part is stale
  f.selfShare = !f.incomplete && f.load > 0.001 ? Math.max(0, Math.min(1, (f.load - Math.max(0, f.grid || 0)) / f.load)) : null;
  f.produced = produced;
  return f;
}

/**
 * The rows of the flow: where power comes from (left) and where it goes (right), each { key, label, color, kw, stale }
 * with kw >= 0 and stale the functions left out (see flowNow). The grid and the battery are on both sides (bought / sold, from / to the battery), so the rows stay
 * in place while the power changes direction. Only roles in use get rows; the property is always on the right.
 */
export function flowRows(byRole, f) {
  const R = Object.fromEntries(ROLES.map((r) => [r.id, r]));
  const has = (r) => (byRole[r] || []).length > 0;
  const pos = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.max(0, v));
  const st = (r) => (f.stale?.[r] || []).slice();
  const left = SOURCES.filter(has).map((r) => ({ key: r, label: R[r].label, color: R[r].color, kw: pos(f[r]), stale: st(r) }));
  const loadLabel = f.loadMeasured ? 'Förbrukning' : f.incomplete ? 'Förbrukning (ofullständig)' : 'Förbrukning (beräknad)';
  const right = [{ key: 'load', label: loadLabel, color: '', kw: pos(f.load), stale: f.loadMeasured ? [] : st('load') }];
  if (has('grid')) {
    left.push({ key: 'bought', label: 'Köpt', color: R.grid.color, kw: pos(f.grid), stale: st('grid') });
    right.push({ key: 'sold', label: 'Sålt', color: R.grid.color, kw: f.grid === null ? null : pos(-f.grid), stale: st('grid') });
  }
  if (has('battery')) {
    left.push({ key: 'fromBattery', label: 'Från batteri', color: R.battery.color, kw: f.battery === null ? null : pos(-f.battery), stale: st('battery') });
    right.push({ key: 'toBattery', label: 'Till batteri', color: R.battery.color, kw: pos(f.battery), stale: st('battery') });
  }
  return { left, right };
}

/** Line width (1.5-7) for a power, compared with the largest on the widget. */
export const lineWidth = (kw, max) => (max > 0 && Number.isFinite(kw) ? 1.5 + 5.5 * Math.min(1, Math.abs(kw) / max) : 1.5);

/** "3,2 kW", "850 W", "12 MW" with Swedish decimals. */
export function formatPower(kw) {
  if (kw === null || kw === undefined || !Number.isFinite(kw)) return '–';
  const a = Math.abs(kw);
  const s = a >= 1000 ? `${(kw / 1000).toFixed(a >= 10000 ? 0 : 1)} MW` : a >= 1 ? `${kw.toFixed(a >= 100 ? 0 : 1)} kW` : `${Math.round(kw * 1000)} W`;
  return s.replace('.', ',').replace('-', '−');
}
