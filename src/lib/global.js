// Global dashboard: one installation (metadata dashboard.global = 1) whose layout shows widgets from other
// installations in the same IoT Open instance. Its sources are chosen by hand (ids) and by group: every
// installation with the group in its metadata dashboard.group. All data is read with the viewer's own token, so
// a source the viewer may not see shows "Ingen åtkomst". No imports, so it can be tested without a browser.
//
// Layout file of the global installation (dashboard-layout.json):
//   global: { ids: [installation id, …], groups: ['Energi', …] }
//   widgets: { 'overview': { order, w, h }, 'g:<installation id>:<widget key>': { order, w, h }, … }
// where <widget key> is the key of the widget on the source's own dashboard (f:<id>, d:<id>, c:<name> …), so the
// widget looks as it does there, and
//   'x:<n>': { order, w, h, type, name, icon, color, hours, spark, items: [{ iid, fid, label }, …] }
// for a widget of its own built from functions in any installations (nothing is written to those functions).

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

/** Whether a layout key is a global widget of its own (x:<n>). */
export const isCustomKey = (k) => /^x:\d+$/.test(String(k || ''));

/** A free key for a new widget of its own. */
export function nextCustomKey(widgets) {
  const n = Object.keys(widgets || {}).filter(isCustomKey).map((k) => Number(k.slice(2)));
  return `x:${Math.max(0, ...n) + 1}`;
}

/** The kinds of widget of its own: id (the widget component), label, one function only, default size. */
export const CUSTOM_TYPES = [
  { id: 'multichart', label: 'Graf', help: 'Linjer från en eller flera installationer i samma graf.', single: false, w: 4, h: 2 },
  { id: 'compare', label: 'Jämförelse', help: 'En rad per funktion: installation, värde, status och en minigraf.', single: false, w: 4, h: 2 },
  { id: 'value', label: 'Värde', help: 'Ett värde från en installation.', single: true, w: 2, h: 1 },
  { id: 'gauge', label: 'Mätare', help: 'Ett värde som en mätare.', single: true, w: 2, h: 2 },
];
export const customType = (id) => CUSTOM_TYPES.find((t) => t.id === id) || CUSTOM_TYPES[0];

/** The functions of a widget of its own: [{ iid, fid, label }], invalid and repeated ones left out. */
export function itemsOf(l) {
  const seen = new Set();
  const out = [];
  for (const it of Array.isArray(l?.items) ? l.items : []) {
    const iid = Number(it?.iid);
    const fid = Number(it?.fid);
    if (!Number.isInteger(iid) || iid <= 0 || !Number.isInteger(fid) || fid <= 0 || seen.has(`${iid}:${fid}`)) continue;
    seen.add(`${iid}:${fid}`);
    out.push({ iid, fid, label: String(it.label ?? '').trim() });
  }
  return out;
}

/** The widgets of a global layout in order: [{ key, layout, source: { iid, key } | null, items }] (overview: source null). */
export function globalEntries(layout) {
  return Object.entries(layout?.widgets || {})
    .filter(([k, l]) => l && !l.removed && (k === OVERVIEW_KEY || parseGlobalKey(k) || isCustomKey(k)))
    .map(([key, l]) => ({ key, layout: l, source: parseGlobalKey(key), items: isCustomKey(key) ? itemsOf(l) : null }))
    .sort((a, b) => (Number(a.layout.order) || 0) - (Number(b.layout.order) || 0) || a.key.localeCompare(b.key));
}

/** The installations a global layout needs live: the overview's sources and those of the widgets, at most MAX_SOURCES. */
export function neededSources(entries, sources) {
  const ids = new Set();
  if (entries.some((e) => e.key === OVERVIEW_KEY)) for (const s of sources) ids.add(s.id);
  for (const e of entries) {
    if (e.source) ids.add(e.source.iid);
    for (const it of e.items || []) ids.add(it.iid);
  }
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

// ---- widgets of its own: functions from several installations in one widget -------------------------------------
// Two installations may use the same topic, so each function gets a topic of its own here: "@<iid>/<topic>". It is
// never sent anywhere; values, live messages and history are read from the function's own installation.

/** The topic a function from installation iid has inside a widget of its own. */
export const mixedTopic = (iid, topic) => `@${Number(iid)}/${topic}`;

/** { iid, topic } of a mixed topic, or null. */
export function parseMixedTopic(t) {
  const m = /^@(\d+)\/(.+)$/.exec(String(t || ''));
  return m ? { iid: Number(m[1]), topic: m[2] } : null;
}

/** IoT Open's topic without the client id in front (as the dashboard keeps it). */
const bare = (t) => (typeof t === 'string' ? t.replace(/^\d+\//, '') : '');

/**
 * The functions of a widget of its own, ready for the ordinary widget components: a copy of each function whose
 * topic_read is the mixed topic and whose name is the label (or "Installation · Funktion"), with __iid and __fn (the
 * function itself; the installation's name only when the widget has functions from more than one). rawOf(iid) is the installation's snapshot ({ functions }) or null, state(iid) is 'loading',
 * 'access' (no access) or 'ok', nameOf(iid) the installation's name. `missing` lists the others with a reason:
 * 'loading', 'access' or 'gone' (the function is no longer there or has no topic_read).
 */
export function mixFunctions(items, { rawOf, state, nameOf, nameOfFn }) {
  const fns = [];
  const missing = [];
  // the installation's name is only needed in front when the widget mixes installations
  const mixed = new Set(items.map((i) => i.iid)).size > 1;
  for (const it of items) {
    const st = state(it.iid);
    if (st !== 'ok') {
      missing.push({ ...it, reason: st });
      continue;
    }
    const f = (rawOf(it.iid)?.functions || []).find((x) => Number(x.id) === it.fid);
    const topic = bare(f?.meta?.topic_read);
    if (!f || !topic) {
      missing.push({ ...it, reason: 'gone' });
      continue;
    }
    const label = it.label || (mixed ? `${nameOf(it.iid)} · ${nameOfFn(f)}` : nameOfFn(f));
    fns.push({ ...f, meta: { ...f.meta, topic_read: mixedTopic(it.iid, topic), 'dashboard.nickname': label }, __iid: it.iid, __fn: f });
  }
  return { fns, missing };
}

/** The mixed topics in a list, per installation: Map(iid -> [original topic]) and the way back to the mixed one. */
export function topicsByInstallation(topics) {
  const by = new Map();
  for (const t of topics) {
    const m = parseMixedTopic(t);
    if (!m) continue;
    if (!by.has(m.iid)) by.set(m.iid, []);
    by.get(m.iid).push(m.topic);
  }
  return by;
}

/**
 * The history of several installations as one (lib/history.js loadHistory's shape): parts = [{ iid, res }] where
 * res is that installation's result, or { error } when it could not be read. Throws the first error when none
 * could be read. The interval only depends on the window, so all parts have the same one.
 */
export function mergeHistory(parts) {
  const ok = parts.filter((p) => p.res && !p.error);
  if (!ok.length && parts.length) throw parts[0].error || new Error('Kunde inte läsa historiken');
  const byTopic = new Map();
  let aggr = null;
  let capped = false;
  let truncatedFrom = null;
  let total = 0;
  for (const { iid, res } of ok) {
    for (const [t, points] of res.byTopic) byTopic.set(mixedTopic(iid, t), points);
    if (res.aggr && !aggr) aggr = res.aggr;
    else if (aggr && res.aggr && res.aggr.band === false) aggr = { ...aggr, band: false };
    capped = capped || !!res.capped;
    if (res.truncatedFrom != null) truncatedFrom = Math.max(truncatedFrom ?? 0, res.truncatedFrom);
    total += Number(res.total) || 0;
  }
  return { byTopic, aggr, capped, truncatedFrom, total, failed: parts.length - ok.length };
}

/**
 * A search in the function picker: words that must all match (AND). "key=value" matches a metadata key (exact,
 * case ignored) whose value contains value, "key=" a key that is there at all; any other word matches the
 * function's name or type, its device's name, or any metadata value on the function or its device.
 */
export function parseQuery(text) {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const m = /^([^=]+)=(.*)$/.exec(w);
      return m ? { key: m[1].toLowerCase(), value: m[2].toLowerCase() } : { key: null, value: w.toLowerCase() };
    });
}

/**
 * Whether a function matches a search (parseQuery): { ok, hits } where hits are the metadata that matched, as
 * "key: value" (function's first, at most 2, none that only repeats the name or type), so the picker can show why. names = { fn, dev } (display names).
 */
export function matchFunction(f, dev, terms, names = {}) {
  const metas = [f?.meta || {}, dev?.meta || {}];
  const hits = [];
  const hit = (k, v) => {
    const t = `${k}: ${v}`;
    if (!hits.includes(t)) hits.push(t);
  };
  for (const t of terms) {
    let found = false;
    for (const meta of metas) {
      for (const [k, v] of Object.entries(meta)) {
        const val = String(v ?? '');
        if (t.key !== null ? k.toLowerCase() === t.key && val.toLowerCase().includes(t.value) : k !== 'topic_read' && k !== 'topic_write' && val.toLowerCase().includes(t.value)) {
          found = true;
          // metadata that only repeats the function's name or type says nothing new
          const low = val.toLowerCase();
          const repeats = low === String(f?.type || '').toLowerCase() || String(names.fn || '').toLowerCase().includes(low);
          if (k !== 'name' && k !== 'dashboard.nickname' && !repeats) hit(k, val);
        }
      }
    }
    if (!found && t.key === null) found = [names.fn, f?.type, names.dev].some((x) => String(x || '').toLowerCase().includes(t.value));
    if (!found) return { ok: false, hits: [] };
  }
  // own tags (room, floor …) before technical keys with a namespace (ha.entity_id …)
  const plain = (h) => (h.slice(0, h.indexOf(':')).includes('.') ? 1 : 0);
  return { ok: true, hits: [...hits].sort((a, b) => plain(a) - plain(b)).slice(0, 2) };
}
