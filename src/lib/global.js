// Global dashboard: one installation (metadata dashboard.global = 1) whose layout shows widgets from other
// installations in the same IoT Open instance. Its sources are chosen by hand (ids) and by group: every
// installation with the group in its metadata dashboard.group. All data is read with the viewer's own token, so
// a source the viewer may not see shows "Ingen åtkomst". No imports, so it can be tested without a browser.
//
// Layout file of the global installation (dashboard-layout.json):
//   global: { ids: [installation id, …], groups: ['Energi', …] }
//   widgets: { 'overview': { order, w, h }, 'g:<installation id>:<widget key>': { order, w, h }, … }
// where <widget key> is the key of the widget on the source's own dashboard (f:<id>, d:<id>, c:<name> …), so the
// widget looks as it does there.

export const GLOBAL_META = 'dashboard.global';
export const GROUP_META = 'dashboard.group';
export const OVERVIEW_KEY = 'overview';
export const MAX_SOURCES = 25;

const yes = (v) => ['1', 'true', 'yes', 'ja'].includes(String(v ?? '').trim().toLowerCase());

/** Whether an installation (its metadata) is a global dashboard. */
export const isGlobal = (meta) => yes(meta?.[GLOBAL_META]);

/** The groups in a comma separated text (dashboard.group or the editor's field), trimmed, without duplicates. */
export function parseGroups(text) {
  const seen = new Set();
  const out = [];
  for (const g of String(text ?? '').split(',')) {
    const t = g.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

/** The groups an installation is in (dashboard.group). */
export const groupsOf = (inst) => parseGroups(inst?.meta?.[GROUP_META]);

/** The global settings of a layout: { ids, groups }. */
export function globalOf(layout) {
  const g = layout?.global || {};
  return {
    ids: [...new Set((Array.isArray(g.ids) ? g.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))],
    groups: parseGroups(Array.isArray(g.groups) ? g.groups.join(',') : g.groups),
  };
}

/**
 * The sources of a global dashboard, from the installations the viewer can see: those chosen by id and those in a
 * chosen group, never a global dashboard itself, sorted by name. `missing` lists chosen ids the viewer cannot see.
 */
export function sourcesOf(installations, settings, selfId) {
  const { ids, groups } = settings;
  const want = new Set(groups.map((g) => g.toLowerCase()));
  const list = (installations || []).filter((i) => i.id !== Number(selfId) && !isGlobal(i.meta) && (ids.includes(i.id) || groupsOf(i).some((g) => want.has(g.toLowerCase()))));
  list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'sv') || a.id - b.id);
  const seen = new Set((installations || []).map((i) => i.id));
  return { list, missing: ids.filter((id) => !seen.has(id)) };
}

/** The key of a widget from another installation. */
export const globalKey = (iid, key) => `g:${Number(iid)}:${key}`;

/** { iid, key } of a widget from another installation, or null. */
export function parseGlobalKey(k) {
  const m = /^g:(\d+):(.+)$/.exec(String(k || ''));
  return m ? { iid: Number(m[1]), key: m[2] } : null;
}

/** The widgets of a global layout in order: [{ key, layout, source: { iid, key } | null }] (overview: source null). */
export function globalEntries(layout) {
  return Object.entries(layout?.widgets || {})
    .filter(([k, l]) => l && !l.removed && (k === OVERVIEW_KEY || parseGlobalKey(k)))
    .map(([key, l]) => ({ key, layout: l, source: parseGlobalKey(key) }))
    .sort((a, b) => (Number(a.layout.order) || 0) - (Number(b.layout.order) || 0) || a.key.localeCompare(b.key));
}

/** The installations a global layout needs live: the overview's sources and those of the widgets, at most MAX_SOURCES. */
export function neededSources(entries, sources) {
  const ids = new Set();
  if (entries.some((e) => e.key === OVERVIEW_KEY)) for (const s of sources) ids.add(s.id);
  for (const e of entries) if (e.source) ids.add(e.source.iid);
  const all = [...ids];
  return { ids: all.slice(0, MAX_SOURCES), capped: all.length > MAX_SOURCES };
}

/**
 * One installation's summary for the overview: { warning, critical, silent, functions } from its functions, the
 * status of each (status(fn) -> { level } | null, see lib/status.js) and whether it is silent (silent(fn)).
 */
export function summaryOf(functions, status, silent) {
  const out = { warning: 0, critical: 0, silent: 0, functions: 0 };
  for (const f of functions || []) {
    out.functions += 1;
    if (silent(f)) {
      out.silent += 1;
      continue;
    }
    const s = status(f);
    if (s?.level === 2) out.critical += 1;
    else if (s?.level === 1) out.warning += 1;
  }
  return out;
}

/** Moves a widget one step earlier (-1) or later (+1); returns { key: order } for all. */
export function moveEntry(entries, key, step) {
  const keys = entries.map((e) => e.key);
  const i = keys.indexOf(key);
  const j = i + step;
  if (i < 0 || j < 0 || j >= keys.length) return Object.fromEntries(keys.map((k, n) => [k, n]));
  [keys[i], keys[j]] = [keys[j], keys[i]];
  return Object.fromEntries(keys.map((k, n) => [k, n]));
}
