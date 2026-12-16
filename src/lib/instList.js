// The list of installations: filters (edge client online / offline / none, with or without a dashboard), search,
// sorting, favourites and the most recently opened. No imports, so it can be tested without a browser.

export const EDGE_FILTERS = [
  ['all', 'Alla'],
  ['online', 'Online'],
  ['offline', 'Offline'],
  ['none', 'Ingen edge-klient'],
];
export const DASH_FILTERS = [
  ['all', 'Alla'],
  ['yes', 'Har dashboard'],
  ['no', 'Utan dashboard'],
];
export const SORTS = [
  ['name', 'Namn'],
  ['offline', 'Offline först'],
];
export const RECENT_MAX = 5;

/** 'online', 'offline' or 'none' (no edge client has reported, e.g. a cloud integration only). */
export const edgeOf = (presence, inst) => presence?.[inst.client_id] || 'none';

/** Whether an installation has a dashboard: any dashboard.* key on it; null when its metadata is not known. */
export const hasDashboard = (inst) => (inst.meta ? Object.keys(inst.meta).some((k) => k.startsWith('dashboard.')) : null);

/** The dashboard's title (dashboard.title), '' without one. */
export const dashTitle = (inst) => String(inst.meta?.['dashboard.title'] ?? '').trim();

/** Whether an installation matches the search: name, dashboard title or id. */
export function matches(inst, q) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return true;
  return String(inst.name || '').toLowerCase().includes(needle) || dashTitle(inst).toLowerCase().includes(needle) || String(inst.id).includes(needle);
}

const edgeOk = (inst, edge, presence) => !edge || edge === 'all' || edgeOf(presence, inst) === edge;
const dashOk = (inst, dash) => !dash || dash === 'all' || hasDashboard(inst) === (dash === 'yes');

/** The installations shown with the search and filters, sorted by name or with the offline ones first. */
export function filterInstallations(list, { q = '', edge = 'all', dash = 'all', sort = 'name' } = {}, presence = {}) {
  const out = (list || []).filter((i) => matches(i, q) && edgeOk(i, edge, presence) && dashOk(i, dash));
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'sv') || a.id - b.id;
  const rank = { offline: 0, online: 1, none: 2 };
  return out.sort(sort === 'offline' ? (a, b) => rank[edgeOf(presence, a)] - rank[edgeOf(presence, b)] || byName(a, b) : byName);
}

/**
 * How many each filter would show, given the search and the other filter: { edge: { all, online, offline, none },
 * dash: { all, yes, no } }.
 */
export function filterCounts(list, { q = '', edge = 'all', dash = 'all' } = {}, presence = {}) {
  const found = (list || []).filter((i) => matches(i, q));
  const forEdge = found.filter((i) => dashOk(i, dash));
  const forDash = found.filter((i) => edgeOk(i, edge, presence));
  const e = { all: forEdge.length, online: 0, offline: 0, none: 0 };
  for (const i of forEdge) e[edgeOf(presence, i)] += 1;
  const d = { all: forDash.length, yes: 0, no: 0 };
  for (const i of forDash) {
    const h = hasDashboard(i);
    if (h !== null) d[h ? 'yes' : 'no'] += 1;
  }
  return { edge: e, dash: d };
}

/** The recently opened (ids, newest first) with `id` first, at most `max`. */
export const pushRecent = (ids, id, max = RECENT_MAX) => [Number(id), ...(ids || []).filter((x) => x !== Number(id))].slice(0, max);

/** The favourites with `id` added or removed. */
export const toggleFavourite = (ids, id) => ((ids || []).includes(Number(id)) ? ids.filter((x) => x !== Number(id)) : [...(ids || []), Number(id)]);

/** Installations in the order of `ids` that still exist. */
export const pick = (list, ids) => (ids || []).map((id) => (list || []).find((i) => i.id === id)).filter(Boolean);
