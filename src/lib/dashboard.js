// The dashboard model. Nothing is stored by the dashboard itself – everything lives in IoT Open:
//
//   Installation meta   dashboard.title      title shown above the dashboard (default: installation name)
//                       dashboard.admins     comma separated user ids or e-mails that may edit
//                                            (empty = anyone; IoT Open still rejects writes without permission)
//   Function/device     dashboard.widget     widget type – the object is shown only when this is set; several
//                                            types comma separated (e.g. "switch,button") give one widget each
//   meta                dashboard.nickname   display name (default: meta.name)
//                       dashboard.color      any CSS colour
//                       dashboard.icon       icon name, see components/icons.jsx
//                       dashboard.color_<x>  colour for the state state_<x> (value/status widgets, e.g. a banner)
//                       dashboard.press / dashboard.release  values a push button sends (release optional)
//                       dashboard.press_delay / release_delay  on and off delay of a push button, in seconds
//                       dashboard.press_msg / release_msg / on_msg / off_msg  optional "msg" sent with the value
//                       dashboard.topic      where switch/button publish: a topic_* key of the function or a topic
//   Installation file   dashboard-layout.json  order, size and technical parameters per widget
//                       dashboard-logo.png     logo in the header instead of IoT Open's (no file = default)
//                       dashboard-bg-<page>.jpg  background image of a page, see lib/background.js
//
// Widget keys are "f:<function id>" and "d:<device id>" for the first type in dashboard.widget and
// "f:<id>:<type>" for the others; link buttons (www) live only in the layout file as "u:<id>".
//
// Extra widgets ("x:<n>") also live only in the layout file: { type, ref: "f:<id>" | "d:<id>", label, icon,
// press, … }. They let one function have several widgets of the same type, e.g. four push buttons that send
// 10, 20, 73 and 94. Their name, icon, colour and control settings are their own; limits, states and visible
// stay on the function.
//
// MQTT widgets ("m:<n>") also live only in the layout file: { type: "mqtt", topic, mode, path, … } - they show
// what arrives on any topic of the installation, see lib/mqttWidget.js.
//
// Text widgets ("n:<n>") also live only in the layout file: { type: "text", text, size, bold, italic, label, … } -
// a note about the dashboard, e.g. what is relevant right now. Shown as plain text.
//
// Consumption widgets can show more functions in the same diagram: layout "more" = [function id, …] after the
// widget's own function, "series" = { function id: colour }. Their bars stand side by side per period.
//
// The energy flow ("e:flow") is one widget per installation: its functions have dashboard.energy = <role> (solar,
// wind, backup, grid, battery, soc, load) and dashboard.energy_sign, see lib/energy.js; label and colour are in its
// layout entry (older layouts also "invert" per role).
// The key figures ("e:kpi", Nyckeltal energi) are one widget per installation too: meter readings with dashboard.energy =
// bought, sold, produced, charged or discharged, see lib/kpi.js; label, spot function and period in its layout entry.
// Removing either widget only sets "removed": true in its layout entry: the roles and signs stay on the functions
// (an integration may have set them, and other widgets use them), and a new widget starts from them.
//
// Pages: layout.pages = [{ id, title, icon, theme: { "dashboard.color_*": colour }, background: { … } }]; a widget's
// layout entry says which page it is on ("page", default the first). No pages = one page without tabs.

import { lynx } from '../api/lynx.js';
import { stateMap, stateFor } from './format.js';
import { MQTT_PREFIX } from './mqttWidget.js';
import { backgroundFile } from './background.js';
import { assertStorable } from './metaValue.js';
import { isMode } from './mode.js';
import { LayoutConflict } from './layoutStore.js';
import { roleOf } from './energy.js';
import { counterOf, KPI_KEY } from './kpi.js';

/** A colour from metadata or the layout file, or '' – anything that is not a valid CSS colour is ignored. */
export const safeColor = (v) => {
  const s = String(v ?? '').trim();
  return s && typeof CSS !== 'undefined' && CSS.supports('color', s) ? s : '';
};

// icon names the dashboard can draw (components/icons.jsx); IoT Open's meta "icon" is used when it matches
const ICON_SET = new Set(['bolt', 'thermometer', 'droplet', 'power', 'lightbulb', 'gauge', 'door', 'lift', 'wind', 'home', 'chart', 'alert', 'sun', 'fan', 'lock', 'signal', 'battery', 'device', 'bell', 'link', 'map', 'music']);

export const INST_META = {
  title: 'dashboard.title',
  admins: 'dashboard.admins',
};

export const OBJ_META = {
  widget: 'dashboard.widget',
  nickname: 'dashboard.nickname',
  color: 'dashboard.color',
  icon: 'dashboard.icon',
  // group widgets: functions with the same name form one widget
  timeline: 'dashboard.timeline', // discrete functions as state bars
  chart: 'dashboard.chart', // analog functions as lines in one graph
  tracker: 'dashboard.tracker', // latitude/longitude or geohash functions as positions on a map
  // push button: value sent while pressed, and (optional) when released
  press: 'dashboard.press',
  release: 'dashboard.release',
  // push button time relays (seconds): hold this long before the press value is sent (on delay), and send the
  // release value this long after the button is let go (off delay)
  press_delay: 'dashboard.press_delay',
  release_delay: 'dashboard.release_delay',
  // advanced control: a message ("msg") sent with the value, and another topic to publish to
  press_msg: 'dashboard.press_msg',
  release_msg: 'dashboard.release_msg',
  on_msg: 'dashboard.on_msg',
  off_msg: 'dashboard.off_msg',
  topic: 'dashboard.topic',
};

/** Meta key for the colour of state_<x>. */
export const stateColorKey = (key) => `dashboard.color_${key}`;

/** Colour for the function's current value (dashboard.color_<x> of the matching state_<x>), or ''. */
export function stateColor(fn, value) {
  const st = stateFor(fn, value);
  return st ? safeColor(fn.meta?.[stateColorKey(st.key)]) : '';
}

/**
 * Group widgets. Membership = meta on each function, size/hours/colour in the layout file under "<prefix>:<name>".
 */
export const GROUPS = {
  timeline: { metaKey: 'dashboard.timeline', prefix: 't', type: 'timeline', icon: 'chart', label: 'tidslinje' },
  chart: { metaKey: 'dashboard.chart', prefix: 'c', type: 'multichart', icon: 'chart', label: 'graf' },
  tracker: { metaKey: 'dashboard.tracker', prefix: 'k', type: 'tracker', icon: 'map', label: 'karta' },
};

// ---- discrete functions (timeline) --------------------------------------------------------------

/** functionx types that report states rather than measurements. */
export const DISCRETE_TYPES = ['switch', 'door', 'window', 'movement', 'motion', 'presence', 'occupancy', 'boolean_text', 'binary', 'leak', 'water_leak', 'alarm', 'lock', 'contact', 'smoke', 'tamper', 'button'];

/** Default texts for 0/1 per type when the function has no text_on/text_off. */
const STATE_TEXT = {
  door: ['Stängd', 'Öppen'],
  window: ['Stängt', 'Öppet'],
  contact: ['Stängd', 'Öppen'],
  movement: ['Ingen rörelse', 'Rörelse'],
  motion: ['Ingen rörelse', 'Rörelse'],
  presence: ['Borta', 'Närvaro'],
  occupancy: ['Ledigt', 'Upptaget'],
  leak: ['Torrt', 'Läckage'],
  water_leak: ['Torrt', 'Läckage'],
  smoke: ['OK', 'Rök'],
  alarm: ['OK', 'Larm'],
  lock: ['Olåst', 'Låst'],
};

export const isDiscrete = (fn) => isBinary(fn) || DISCRETE_TYPES.includes(String(fn?.type || '').toLowerCase());

/**
 * Text for a discrete value: the matching state_<x>/text_<x> pair (e.g. state_closed=0, text_closed=Closed),
 * else a per-type default for 0/1, else the raw value.
 */
export function stateText(fn, value) {
  if (value === undefined || value === null || value === '') return 'Okänt';
  const st = stateFor(fn, value);
  if (st?.text) return st.text;
  const t = STATE_TEXT[String(fn?.type || '').toLowerCase()] || ['Av', 'På'];
  if (st) return st.active ? t[1] : t[0];
  if (stateMap(fn).length) return String(value);
  if (Number(value) === 1) return t[1];
  if (Number(value) === 0) return t[0];
  return String(value);
}

/** 'on' | 'off' | 'other' | 'none' for colouring. */
export function stateKind(fn, value) {
  if (value === undefined || value === null || value === '') return 'none';
  const st = stateFor(fn, value);
  if (st) return st.active ? 'on' : 'off';
  if (stateMap(fn).length) return 'other';
  const n = Number(value);
  return n === 0 ? 'off' : n === 1 ? 'on' : 'other';
}

export const LAYOUT_FILE = 'dashboard-layout.json';
export const LOGO_FILE = 'dashboard-logo.png';
export const LOGO_MAX_BYTES = 1024 * 1024;

export const FUNCTION_WIDGETS = [
  { id: 'value', label: 'Värde', help: 'Senaste värdet, formaterat enligt funktionens format/unit.' },
  { id: 'chart', label: 'Graf', help: 'Kurva över historiken (antal timmar sätts i layouten).' },
  { id: 'gauge', label: 'Mätare', help: 'Halvcirkel mellan min och max.' },
  { id: 'switch', label: 'Brytare', help: 'Skickar state_on/state_off till topic_write (eller topic_write_onoff) via MQTT.' },
  { id: 'status', label: 'Status', help: 'Av/på-indikator med text_on/text_off.' },
  { id: 'number', label: 'Börvärde / nivå', help: 'Skickar ett tal till topic_write via MQTT. Med min/max i meta blir det ett reglage (t.ex. dimmer).' },
  { id: 'consumption', label: 'Förbrukning', help: 'Staplar per timme, dygn, vecka eller månad från en mätarställning (el, vatten, besökare…). Använder sammanställd data från IoT Open.' },
  { id: 'sum', label: 'Summa per period', help: 'Förbrukningen idag, denna vecka, denna månad … som stora tal, från en mätarställning eller förbrukning per värde.' },
  { id: 'button', label: 'Tryckknapp', help: 'Fjädrande knapp, t.ex. dörrklocka: skickar ett värde när den trycks ned och (valfritt) ett när den släpps.' },
  { id: 'mode', label: 'Läge', help: 'Installationens läge från appen Läge (Hemma, Borta, Semester …): en knapp per läge, det aktuella markerat. Byter läge via topic_write.' },
  { id: 'heatmap', label: 'Värmekarta', help: 'Hur mycket varje ruta av en yta har använts under vald period, t.ex. vistelsetid per ruta på ett golv, en plan eller ett torg. Funktionens meddelanden innehåller rutorna; en annan funktion beskriver ytan (rutnät, rutstorlek, zoner). Passar data från t.ex. radar, lidar eller kamera.' },
  { id: 'spotprice', label: 'Elpris', help: 'Spotpriset idag och imorgon per kvart eller timme, lägre / normalt / högre pris och de billigaste timmarna framåt. För en funktion med priserna sparade i förväg, t.ex. från edge-appen Spot price fetcher (typ spot price).' },
  { id: 'schedule', label: 'Schema', help: 'Veckoschema: vilka dagar och tider funktionen får vilket värde, och nästa ändring. Kräver edge-appen Schemaläggare på installationens gateway: den kör schemat i lokal tid och även utan internet.' },
];
export const DEVICE_WIDGETS = [
  { id: 'card', label: 'Enhetskort', help: 'Alla funktioner som hör till enheten i ett kort.' },
  { id: 'media', label: 'Media', help: 'Mediaspelare: aktuell låt, status, spela/pausa, volym, mute och på/av från enhetens funktioner (…/playing, …/volume, …/mute, …/state, …/power).' },
  { id: 'thermostat', label: 'Termostat', help: 'Termostat: aktuell temperatur, börvärde med − / +, läge och drift från enhetens funktioner (…/current, …/target, …/mode, …/action).' },
];
export const WIDGET_LABEL = { ...Object.fromEntries([...FUNCTION_WIDGETS, ...DEVICE_WIDGETS].map((w) => [w.id, w.label])), timeline: 'Tidslinje', multichart: 'Graf (flera)', tracker: 'Karta (Tracker)', energyflow: 'Energiflöde', energykpi: 'Nyckeltal energi', www: 'Länkknapp (www)', mqtt: 'MQTT', text: 'Text', image: 'Bild', missing: 'Saknas' };

/** Widget types that can be half a row high, e.g. a banner across the top of the dashboard. */
export const HALF_HEIGHT_TYPES = ['value', 'status', 'switch', 'button', 'mode', 'www', 'mqtt', 'text'];
export const heightOptions = (type) => [...(HALF_HEIGHT_TYPES.includes(type) ? [[0.5, '0,5 (banner)']] : []), [1, '1'], [2, '2'], [3, '3'], [4, '4']];

/**
 * Which functions/devices fit a widget type – used by the miniatures in "Lägg till widget" to narrow the list.
 * Value, graph, gauge and status take any function.
 */
export function fitsType(type, kind, obj) {
  if (type === 'card' || type === 'media' || type === 'thermostat') return kind === 'device';
  if (kind !== 'function') return false;
  if (type === 'switch') return !!controlTopic(obj, writeTopic(obj)) && isBinary(obj);
  if (type === 'button') return !!controlTopic(obj, writeTopic(obj));
  if (type === 'mode') return isMode(obj) && !!writeTopic(obj);
  if (type === 'number') return !!writeTopic(obj);
  // a schedule sends a number (IoT Open schedules have numeric values) to the write topic
  if (type === 'schedule') return !!writeTopic(obj);
  if (type === 'status') return isDiscrete(obj);
  if (type === 'consumption' || type === 'sum') return isConsumption(obj);
  if (type === 'spotprice') return isPrice(obj);
  return true;
}

/**
 * A price per kWh that can be an Elpris widget: type "spot price", or a unit such as SEK/kWh, öre/kWh or EUR/kWh.
 * "spot price now" has only the price right now, not the coming hours.
 */
export function isPrice(fn) {
  const t = String(fn?.type || '').trim().toLowerCase();
  if (t === 'spot price now') return false;
  return t === 'spot price' || /^(sek|kr|öre|eur|nok|dkk)\s*\/\s*[km]?wh$/i.test(unitOf(fn));
}

// what a meter reading or a count can be: energy, water, gas, people …
const CONSUMPTION_TYPE = /(^|_)(energy|volume|counter|meter|consumption)($|_)/;
const CONSUMPTION_UNIT = /^([kKmM]?Wh|m³|m3|l|liter)$/;

/** A meter reading or count for Förbrukning and Summa per period: type energy, volume, counter, …_meter or Wh, m³, l. */
export function isConsumption(fn) {
  if (isDiscrete(fn)) return false;
  return CONSUMPTION_TYPE.test(String(fn?.type || '').trim().toLowerCase()) || CONSUMPTION_UNIT.test(unitOf(fn));
}

/** What a widget type needs, for the hint in "Lägg till widget" when only what fits is shown. */
export const FITS_TEXT = {
  spotprice: 'funktioner av typen spot price eller med ett pris per kWh som enhet (t.ex. SEK/kWh)',
  consumption: 'mätarställningar och räknare: el (Wh, kWh), vatten (m³, l), antal och liknande',
  sum: 'mätarställningar och räknare: el (Wh, kWh), vatten (m³, l), antal och liknande',
};

/** Default size and parameters per widget type (columns × rows in the grid). */
// Grid: 8 columns on wide screens, 6 / 4 / 2 on smaller ones (layout version 2). w is in those columns,
// so w = 1 is a half of the old column – e.g. two switches side by side on a phone.
export const GRID_COLUMNS = 8;
export const WIDTH_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, n === 1 ? '1 (halv)' : n === 8 ? '8 (hela bredden)' : String(n)]);
export const DEFAULT_LAYOUT = {
  value: { w: 2, h: 1 },
  status: { w: 2, h: 1 },
  switch: { w: 2, h: 1 },
  number: { w: 2, h: 1 },
  button: { w: 2, h: 1 },
  mode: { w: 4, h: 1 },
  www: { w: 2, h: 1 },
  mqtt: { w: 2, h: 1, mode: 'value' },
  text: { w: 4, h: 1, size: 'm' },
  image: { w: 4, h: 2, fit: 'contain' },
  gauge: { w: 2, h: 2, min: 0, max: '' }, // empty max: automatic
  chart: { w: 4, h: 2, hours: 24 },
  card: { w: 4, h: 2 },
  media: { w: 4, h: 2 },
  thermostat: { w: 4, h: 2 },
  schedule: { w: 4, h: 2 },
  heatmap: { w: 4, h: 4, hours: 24 },
  timeline: { w: 8, h: 2, hours: 24 },
  multichart: { w: 4, h: 2, hours: 24 },
  tracker: { w: 4, h: 3, hours: 24, points: 200, pair: 5, fade: true },
  consumption: { w: 4, h: 2, period: 'day', count: 7, mode: 'counter' },
  sum: { w: 4, h: 1, periods: ['month', 'week', 'today'], mode: 'counter' },
  spotprice: { w: 4, h: 2 },
  energyflow: { w: 4, h: 3 },
  energykpi: { w: 8, h: 3, period: 'month' },
};

/** Series colours for multi-line graphs: profile colours first, then distinct hues. */
export const SERIES_COLORS = ['#0d3e53', '#1bb2bc', '#f6a53e', '#7c3aed', '#dc2626', '#16a34a', '#db2777', '#2563eb', '#ca8a04', '#475569'];
export const SERIES_COLORS_DARK = ['#b4dbea', '#1bb2bc', '#f6a53e', '#a78bfa', '#f87171', '#4ade80', '#f472b6', '#60a5fa', '#facc15', '#94a3b8'];

/**
 * Colours for several series in one chart, in order: a colour chosen for the widget (`own` = layout "series",
 * { function id: colour }) is kept as it is; otherwise the function's dashboard.color, unless an earlier series
 * already has that colour (functions of the same kind often share one, e.g. all producers orange); otherwise the
 * palette colour for its place, or the next one no series has yet.
 */
export function seriesColors(fns, own = {}, palette = SERIES_COLORS) {
  const key = (c) => String(c || '').toLowerCase();
  const chosen = (f) => safeColor(own?.[f.id]);
  const used = new Set(fns.map(chosen).filter(Boolean).map(key));
  return fns.map((f, i) => {
    const mine = chosen(f);
    if (mine) return mine;
    const meta = safeColor(f.meta?.[OBJ_META.color]);
    let c = meta && !used.has(key(meta)) ? meta : '';
    for (let n = 0; !c && n < palette.length; n++) {
      const p = palette[(i + n) % palette.length];
      if (!used.has(key(p))) c = p;
    }
    c ||= palette[i % palette.length];
    used.add(key(c));
    return c;
  });
}

/** Unit of a function (meta.unit, or what follows the number in meta.format). */
export function unitOf(fn) {
  const m = fn?.meta || {};
  if (m.unit) return String(m.unit).trim();
  const f = String(m.format || '').replace(/%%/g, '%');
  const u = f.replace(/%[\d.]*[dfis]/, '').trim();
  return u;
}

export const keyOf = (kind, id) => `${kind === 'device' ? 'd' : 'f'}:${id}`;

/** The widget types of a function or device: dashboard.widget split on commas ("switch,button"). */
export const widgetTypes = (obj) => [
  ...new Set(
    String(obj?.meta?.[OBJ_META.widget] || '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t && t !== 'none'),
  ),
];

/** Layout key of one widget: the first type keeps "f:<id>" (as before), the others get "f:<id>:<type>". */
export const widgetKey = (kind, id, type, index) => (index === 0 ? keyOf(kind, id) : `${keyOf(kind, id)}:${type}`);

// ---- control conventions in IoT Open function meta --------------------------------------------
//   topic_write        "set/obj/…" – where values are published to control the function
//   topic_write_onoff  + topic_read_onoff – separate on/off channel (e.g. dimmers)
//   min / max (/ step) – a level (dimmer 0–100) rather than an on/off state

/** Topic to publish control values to (topic_set is accepted as a legacy alias). */
export const writeTopic = (fn) => fn?.meta?.topic_write || fn?.meta?.topic_set || '';

/** The function's topic_* keys with a value, for choosing where to publish. */
export const topicKeys = (fn) => Object.keys(fn?.meta || {}).filter((k) => /^topic_/.test(k) && String(fn.meta[k] || '').trim());

/**
 * Where a switch or push button publishes: dashboard.topic names one of the function's topic_* keys (e.g.
 * "topic_write_2") or is a topic itself; empty = the usual topic (fallback).
 */
export function controlTopic(fn, fallback) {
  const t = String(fn?.meta?.[OBJ_META.topic] || '').trim();
  if (!t) return fallback;
  return /^topic_/.test(t) ? String(fn.meta?.[t] || '').trim() || fallback : t;
}

/** Range for level-type functions, or null. */
export function rangeOf(fn) {
  const m = fn?.meta || {};
  const min = Number(m.min);
  const max = Number(m.max);
  if (m.min === undefined || m.max === undefined || m.min === '' || m.max === '' || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  const step = Number(m.step);
  return { min, max, step: Number.isFinite(step) && step > 0 ? step : 1 };
}

/** On/off = state_on defined and not a level (dimmers also carry state_on/off for their on/off channel). */
export const isBinary = (fn) => stateMap(fn).length >= 2 && !rangeOf(fn);

/** Topics for the on/off channel: the dedicated *_onoff pair when present, otherwise the main topics. */
export function onOffTopics(fn) {
  const m = fn?.meta || {};
  if (m.topic_write_onoff) return { read: m.topic_read_onoff || m.topic_read, write: m.topic_write_onoff };
  return { read: m.topic_read, write: writeTopic(fn) };
}

/** Suggested widget type for an object that has none yet. */
export function suggestType(kind, obj) {
  if (kind === 'device') return 'card';
  if (isMode(obj) && writeTopic(obj)) return 'mode';
  if (String(obj?.type || '').toLowerCase() === 'spot price') return 'spotprice';
  if (writeTopic(obj)) return isBinary(obj) ? 'switch' : 'number';
  if (isBinary(obj)) return 'status';
  return 'value';
}

export const fnName = (f) => f.meta?.[OBJ_META.nickname] || f.meta?.name || f.type || `Funktion ${f.id}`;
export const devName = (d) => d.meta?.[OBJ_META.nickname] || d.meta?.name || d.type || `Enhet ${d.id}`;

/** Builds the list of widgets from the raw installation snapshot and the layout file. */
export function buildWidgets(raw, layout) {
  const out = [];
  const add = (kind, obj) => {
    const types = widgetTypes(obj);
    types.forEach((type, i) => {
      const key = widgetKey(kind, obj.id, type, i);
      const l = { ...(DEFAULT_LAYOUT[type] || { w: 1, h: 1 }), ...(layout.widgets?.[key] || {}) };
      out.push({
        key,
        kind,
        obj,
        type,
        types,
        name: kind === 'device' ? devName(obj) : fnName(obj),
        // an object with several widgets can give each its own colour in the layout file, else dashboard.color
        color: safeColor(l.color) || safeColor(obj.meta?.[OBJ_META.color]),
        // dashboard.icon, else IoT Open's standard meta "icon" when it is a name we can draw
        icon: obj.meta?.[OBJ_META.icon] || (ICON_SET.has(obj.meta?.icon) ? obj.meta.icon : ''),
        layout: l,
        // IoT Open is master: visible = "false" hides the widget (still listed, dimmed, in edit mode)
        hidden: isHidden(obj),
      });
    });
  };
  raw.devices.forEach((d) => add('device', d));
  raw.functions.forEach((f) => add('function', f));
  // group widgets: functions sharing the same dashboard.timeline / dashboard.chart name form one widget
  for (const [kind, g] of Object.entries(GROUPS)) {
    const groups = new Map();
    for (const f of raw.functions) {
      const name = String(f.meta?.[g.metaKey] || '').trim();
      if (!name) continue;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(f);
    }
    // a map also takes devices: their fixed position from metadata (latitude / longitude), as a pin
    const devGroups = new Map();
    if (kind === 'tracker')
      for (const d of raw.devices) {
        const name = String(d.meta?.[g.metaKey] || '').trim();
        if (!name) continue;
        if (!devGroups.has(name)) devGroups.set(name, []);
        devGroups.get(name).push(d);
        if (!groups.has(name)) groups.set(name, []);
      }
    for (const [name, fns] of groups) {
      const key = `${g.prefix}:${name}`;
      const devs = devGroups.get(name) || [];
      out.push({
        key,
        kind,
        type: g.type,
        name,
        functions: fns.filter((f) => !isHidden(f)),
        hiddenFunctions: fns.filter(isHidden),
        ...(kind === 'tracker' ? { devices: devs.filter((d) => !isHidden(d)) } : {}),
        color: safeColor(layout.widgets?.[key]?.color),
        icon: g.icon,
        layout: { ...DEFAULT_LAYOUT[g.type], ...(layout.widgets?.[key] || {}) },
        hidden: [...fns, ...devs].every(isHidden),
      });
    }
  }
  // the energy flow: one per installation, from the functions' dashboard.energy roles
  const energy = raw.functions.filter((f) => roleOf(f));
  const flowEntry = layout.widgets?.[ENERGY_KEY] || {};
  if (energy.length && !flowEntry.removed) {
    const l = flowEntry;
    out.push({
      key: ENERGY_KEY,
      kind: 'energy',
      type: 'energyflow',
      name: String(l.label || '').trim() || 'Energiflöde',
      functions: energy.filter((f) => !isHidden(f)),
      hiddenFunctions: energy.filter(isHidden),
      color: safeColor(l.color),
      icon: ICON_SET.has(l.icon) ? l.icon : 'bolt',
      layout: { ...DEFAULT_LAYOUT.energyflow, ...l },
      hidden: energy.every(isHidden),
    });
  }
  // the key figures: one per installation, from the meter readings' dashboard.energy roles
  const meters = raw.functions.filter((f) => counterOf(f));
  const kpiEntry = layout.widgets?.[KPI_KEY] || {};
  if (meters.length && !kpiEntry.removed) {
    const l = kpiEntry;
    out.push({
      key: KPI_KEY,
      kind: 'kpi',
      type: 'energykpi',
      name: String(l.label || '').trim() || 'Nyckeltal energi',
      functions: meters.filter((f) => !isHidden(f)),
      hiddenFunctions: meters.filter(isHidden),
      color: safeColor(l.color),
      icon: ICON_SET.has(l.icon) ? l.icon : 'chart',
      layout: { ...DEFAULT_LAYOUT.energykpi, ...l },
      hidden: meters.every(isHidden),
    });
  }
  // extra widgets: only in the layout file, pointing at a function or device
  const fnById = new Map(raw.functions.map((f) => [String(f.id), f]));
  const devById = new Map(raw.devices.map((d) => [String(d.id), d]));
  for (const [key, l] of Object.entries(layout.widgets || {})) {
    if (!key.startsWith(`${EXTRA_PREFIX}:`)) continue;
    const [refKind, refId] = String(l.ref || '').split(':');
    const kind = refKind === 'd' ? 'device' : 'function';
    const base = (kind === 'device' ? devById : fnById).get(String(refId));
    const lay = { ...(DEFAULT_LAYOUT[l.type] || { w: 1, h: 1 }), ...l };
    if (!base || !l.type) {
      out.push({ key, kind: 'missing', type: 'missing', name: String(l.label || '').trim() || 'Widget utan funktion', color: '', icon: '', layout: lay, hidden: false });
      continue;
    }
    const obj = extraObject(base, l);
    out.push({
      key,
      kind,
      extra: true,
      obj,
      baseObj: base,
      type: l.type,
      types: [l.type],
      name: kind === 'device' ? devName(obj) : fnName(obj),
      color: safeColor(l.color) || safeColor(base.meta?.[OBJ_META.color]),
      icon: obj.meta?.[OBJ_META.icon] || (ICON_SET.has(obj.meta?.icon) ? obj.meta.icon : ''),
      layout: lay,
      hidden: isHidden(base),
    });
  }
  // link buttons (www): only in the layout file, no IoT Open object behind them
  for (const [key, l] of Object.entries(layout.widgets || {})) {
    if (!key.startsWith(`${LINK_PREFIX}:`)) continue;
    const target = l.target_page ? (layout.pages || []).find((p) => p.id === l.target_page) : null;
    out.push({
      key,
      kind: 'link',
      type: 'www',
      name: String(l.label || '').trim() || target?.title || hostOf(l.url) || 'Länk',
      color: safeColor(l.color),
      icon: ICON_SET.has(l.icon) ? l.icon : l.target_page ? 'home' : 'link',
      layout: { ...DEFAULT_LAYOUT.www, ...l },
      hidden: false,
    });
  }
  // MQTT widgets: only in the layout file, a topic filter instead of an IoT Open object
  for (const [key, l] of Object.entries(layout.widgets || {})) {
    if (!key.startsWith(`${MQTT_PREFIX}:`)) continue;
    out.push({
      key,
      kind: 'mqtt',
      type: 'mqtt',
      name: String(l.label || '').trim() || String(l.topic || '').trim() || 'MQTT',
      color: safeColor(l.color),
      icon: ICON_SET.has(l.icon) ? l.icon : 'signal',
      layout: { ...DEFAULT_LAYOUT.mqtt, ...l },
      hidden: false,
    });
  }
  // text widgets: only in the layout file, a note with no IoT Open object behind it
  for (const [key, l] of Object.entries(layout.widgets || {})) {
    if (!key.startsWith(`${TEXT_PREFIX}:`)) continue;
    out.push({
      key,
      kind: 'text',
      type: 'text',
      name: String(l.label || '').trim() || 'Text',
      color: safeColor(l.color),
      icon: ICON_SET.has(l.icon) ? l.icon : '',
      layout: { ...DEFAULT_LAYOUT.text, ...l },
      hidden: false,
    });
  }
  // image widgets: only in the layout file, one of the installation's image files
  for (const [key, l] of Object.entries(layout.widgets || {})) {
    if (!key.startsWith(`${IMAGE_PREFIX}:`)) continue;
    out.push({
      key,
      kind: 'image',
      type: 'image',
      name: String(l.label || '').trim(),
      color: safeColor(l.color),
      icon: '',
      layout: { ...DEFAULT_LAYOUT.image, ...l },
      hidden: false,
    });
  }
  // explicit order from the layout file first, then the rest by name
  return out.sort((a, b) => (a.layout.order ?? 1e9) - (b.layout.order ?? 1e9) || a.name.localeCompare(b.name, 'sv'));
}

export const ENERGY_KEY = 'e:flow';

// ---- extra widgets (layout file only) ----------------------------------------------------------------
export const EXTRA_PREFIX = 'x';

/** Settings an extra widget keeps for itself: editor field -> layout entry key (and the meta key it overlays). */
export const EXTRA_FIELDS = {
  nickname: 'label',
  icon: 'icon',
  press: 'press',
  release: 'release',
  press_delay: 'press_delay',
  release_delay: 'release_delay',
  press_msg: 'press_msg',
  release_msg: 'release_msg',
  on_msg: 'on_msg',
  off_msg: 'off_msg',
  topic: 'topic',
};

/**
 * The function/device as an extra widget sees it: its own label, icon and control settings laid over the
 * object's metadata (control settings never fall back to the object's, so two buttons stay independent).
 */
export function extraObject(base, l) {
  const meta = { ...(base.meta || {}) };
  for (const [field, key] of Object.entries(EXTRA_FIELDS)) {
    const v = String(l[key] ?? '').trim();
    const metaKey = OBJ_META[field];
    if (v) meta[metaKey] = v;
    else if (field !== 'nickname' && field !== 'icon') delete meta[metaKey];
  }
  return { ...base, meta };
}

/** A new, unused key for an extra widget. */
export const newExtraKey = (layout) => {
  let n = 1;
  while (layout.widgets?.[`${EXTRA_PREFIX}:${n}`]) n++;
  return `${EXTRA_PREFIX}:${n}`;
};

// ---- pages ---------------------------------------------------------------------------------------------
export const DEFAULT_PAGE = { id: 'start', title: 'Start' };

/** The pages of the dashboard; at least one. */
export const pagesOf = (layout) => (Array.isArray(layout?.pages) && layout.pages.length ? layout.pages : [DEFAULT_PAGE]);

/** The page a widget is on: its layout entry's page when that page exists, else the first page. */
export function pageOfWidget(w, pages) {
  const p = w.layout?.page;
  return p && pages.some((x) => x.id === p) ? p : pages[0].id;
}

/** A page id from a title: a-z, 0-9 and "-", unique among the pages. */
export function newPageId(title, pages) {
  const base =
    String(title || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sida';
  let id = base;
  for (let n = 2; pages.some((p) => p.id === id); n++) id = `${base}-${n}`;
  return id;
}

// ---- link buttons (www) ---------------------------------------------------------------------------
export const LINK_PREFIX = 'u';

/** The URL when it is a plain http(s) address, else '' – nothing else (javascript: etc.) is ever opened. */
export function safeUrl(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

const hostOf = (v) => {
  const u = safeUrl(v);
  return u ? new URL(u).host : '';
};

/** A new, unused key for a link button. */
export const newLinkKey = (layout) => {
  let n = 1;
  while (layout.widgets?.[`${LINK_PREFIX}:${n}`]) n++;
  return `${LINK_PREFIX}:${n}`;
};

// ---- text widgets ----------------------------------------------------------------------------------
export const TEXT_PREFIX = 'n';
export const MAX_NOTE = 2000; // longest text stored in a text widget
export const TEXT_SIZES = [
  ['s', 'Liten'],
  ['m', 'Normal'],
  ['l', 'Stor'],
  ['xl', 'Mycket stor'],
];

// ---- image widgets ----------------------------------------------------------------------------------
export const IMAGE_PREFIX = 'b';

/** A new, unused key for an image widget. */
export const newImageKey = (layout) => {
  let n = 1;
  while (layout.widgets?.[`${IMAGE_PREFIX}:${n}`]) n++;
  return `${IMAGE_PREFIX}:${n}`;
};

/** A new, unused key for a text widget. */
export const newTextKey = (layout) => {
  let n = 1;
  while (layout.widgets?.[`${TEXT_PREFIX}:${n}`]) n++;
  return `${TEXT_PREFIX}:${n}`;
};

/** The functions a widget shows (for status): its own function, a device's functions, or a group's members. */
export function widgetFunctions(w, raw) {
  if (w.functions) return w.functions;
  if (w.kind === 'link' || w.kind === 'mqtt' || w.kind === 'text' || w.kind === 'image') return [];
  if (w.kind === 'device') return (raw?.functions || []).filter((f) => String(f.meta?.device_id) === String(w.obj.id) && !isHidden(f));
  if (w.type === 'consumption') return consumptionFunctions(w.obj, w.layout, raw);
  return w.obj ? [w.obj] : [];
}

/** A consumption widget's functions: its own, then those in layout "more" that exist and are not hidden. */
export function consumptionFunctions(obj, layout, raw) {
  const ids = Array.isArray(layout?.more) ? [...new Set(layout.more.map(String))] : [];
  const more = ids.map((id) => (raw?.functions || []).find((f) => String(f.id) === id)).filter((f) => f && f.id !== obj?.id && !isHidden(f));
  return obj ? [obj, ...more] : more;
}

/** IoT Open meta "visible" = "false" hides an object everywhere in the dashboard (missing or "true" = shown). */
// IoT Open documents visible = "0"/"1" (tech/docs/platform/devxfuncx/meta-keys); "false"/"true" is also in use.
export const isHidden = (o) => ['0', 'false', 'no'].includes(String(o?.meta?.visible ?? '').trim().toLowerCase());

/**
 * Objects that can get a (another) widget, with the types they already have: every function (one function
 * can have several widgets), and every device (as a card, a media player and/or a thermostat).
 */
export function candidates(raw) {
  return [
    ...raw.devices.map((o) => ({ kind: 'device', obj: o, name: devName(o), used: widgetTypes(o) })),
    ...raw.functions.map((o) => ({ kind: 'function', obj: o, name: fnName(o), used: widgetTypes(o) })),
  ];
}

/** Admin = listed in dashboard.admins (id or e-mail). No list = anyone (IoT Open still decides on writes). */
export function isAdmin(user, installation) {
  const list = String(installation?.meta?.[INST_META.admins] || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return true;
  return list.includes(String(user?.id)) || list.includes(String(user?.email || '').toLowerCase());
}

// ---- layout file (File API) -------------------------------------------------------------

async function findFile(iid, name) {
  const files = (await lynx.files(iid)) || [];
  return files.filter((f) => f.name === name).sort((a, b) => (b.updated || b.created) - (a.updated || a.created))[0];
}

/** Version 1 files used a 4-column grid; their widths are doubled for the 8-column grid of version 2. */
function upgradeLayout(data) {
  if (Number(data.version) >= 2) return data;
  const widgets = Object.fromEntries(Object.entries(data.widgets || {}).map(([k, v]) => [k, v.w ? { ...v, w: Math.min(GRID_COLUMNS, v.w * 2) } : v]));
  return { ...data, version: 2, widgets };
}

/**
 * The layout file and its hash: { layout, hash }. A missing file is an empty layout (hash null); a failed read
 * (network, access, download, a damaged file) throws, so it is never mistaken for an empty layout.
 */
export async function readLayout(iid) {
  const empty = { version: 2, widgets: {} };
  const f = await findFile(iid, LAYOUT_FILE);
  if (!f) return { layout: empty, hash: null };
  const data = JSON.parse(await (await lynx.downloadFile(f.hash)).text());
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Layoutfilen är skadad');
  return { layout: upgradeLayout({ ...empty, ...data, widgets: data.widgets || {} }), hash: f.hash };
}

/**
 * Writes the layout file and resolves to its new hash. With expectHash (null = no file), the write stops with a
 * LayoutConflict when the file is not the one last read or written.
 */
export async function writeLayout(iid, layout, expectHash) {
  const body = { ...layout, version: 2, updated: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' });
  const f = await findFile(iid, LAYOUT_FILE);
  if (expectHash !== undefined && (f?.hash ?? null) !== expectHash) throw new LayoutConflict();
  const res = f ? await lynx.replaceFile(iid, f.id, blob, LAYOUT_FILE) : await lynx.uploadFile(iid, blob, LAYOUT_FILE);
  return res?.hash || (await findFile(iid, LAYOUT_FILE))?.hash || null;
}

// ---- logo file (File API) -------------------------------------------------------------
// Any size works: the header scales it to a fixed height with the aspect ratio kept.

/** { hash, blob } of the installation's logo, or null when it has none (= IoT Open default). */
export async function readLogo(iid, knownHash) {
  const f = await findFile(iid, LOGO_FILE).catch(() => null);
  if (!f) return null;
  if (f.hash === knownHash) return { hash: f.hash, blob: null }; // unchanged – keep the one already shown
  const blob = await (await lynx.downloadFile(f.hash)).blob();
  return { hash: f.hash, blob: new Blob([blob], { type: 'image/png' }) };
}

/** Uploads (or replaces) the logo; a null file removes it so the default logo is shown again. */
export async function writeLogo(iid, file) {
  const f = await findFile(iid, LOGO_FILE);
  if (!file) return f ? lynx.deleteFile(iid, f.id) : null;
  const blob = new Blob([file], { type: 'image/png' });
  return f ? lynx.replaceFile(iid, f.id, blob, LOGO_FILE) : lynx.uploadFile(iid, blob, LOGO_FILE);
}

/** Checks that a picked file is a PNG within the size limit; resolves to its pixel size. */
export async function checkLogo(file) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b);
  if (!png) throw new Error('Filen är ingen PNG-bild.');
  if (file.size > LOGO_MAX_BYTES) throw new Error(`Filen är ${Math.round(file.size / 1024)} kB, max är ${LOGO_MAX_BYTES / 1024} kB.`);
  const bmp = await createImageBitmap(file);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

// ---- background images (File API), one per page -------------------------------------------------------------

/** { hash, blob } of a page's background image, null when there is none; blob null when knownHash is current. */
export async function readBackground(iid, pageId, knownHash) {
  const f = await findFile(iid, backgroundFile(pageId)).catch(() => null);
  if (!f) return null;
  if (f.hash === knownHash) return { hash: f.hash, blob: null };
  const blob = await (await lynx.downloadFile(f.hash)).blob();
  return { hash: f.hash, blob: new Blob([blob], { type: 'image/jpeg' }) };
}

/** Uploads (or replaces) a page's background image; null removes it. */
export async function writeBackground(iid, pageId, blob) {
  const name = backgroundFile(pageId);
  const f = await findFile(iid, name);
  if (!blob) return f ? lynx.deleteFile(iid, f.id) : null;
  return f ? lynx.replaceFile(iid, f.id, blob, name) : lynx.uploadFile(iid, blob, name);
}

/** Writes widget metadata on a function or device. Only changed keys are written; an empty value deletes the key. */
export async function writeObjectMeta(iid, kind, obj, values) {
  const put = kind === 'device' ? lynx.putDeviceMeta : lynx.putFunctionMeta;
  const del = kind === 'device' ? lynx.deleteDeviceMeta : lynx.deleteFunctionMeta;
  // checked before anything is written: IoT Open stores at most 1024 Windows-1252 characters per value
  assertStorable(Object.entries(values).map(([k, v]) => [OBJ_META[k] || k, String(v ?? '').trim()]));
  for (const [k, v] of Object.entries(values)) {
    const key = OBJ_META[k] || k;
    const next = String(v ?? '').trim();
    if (String(obj.meta?.[key] ?? '') === next) continue;
    if (next) await put(iid, obj.id, key, next);
    else if (obj.meta && key in obj.meta) await del(iid, obj.id, key);
  }
}

/** Same rule for installation metadata. */
export async function writeInstallationMeta(inst, values) {
  assertStorable(Object.entries(values).map(([k, v]) => [k, String(v ?? '').trim()]));
  for (const [key, v] of Object.entries(values)) {
    const next = String(v ?? '').trim();
    if (String(inst.meta?.[key] ?? '') === next) continue;
    if (next) await lynx.putInstallationMeta(inst.id, key, next);
    else if (inst.meta && key in inst.meta) await lynx.deleteInstallationMeta(inst.id, key);
  }
}

// ---- colours (installation metadata) -------------------------------------------------------------
// Each key overrides one CSS variable while the installation's dashboard is open. Empty = graphic profile default.
export const THEME_GROUPS = ['Grundfärger', 'Status', 'Informationsruta', 'Tidsintervall'];
export const THEME_META = [
  { group: 'Grundfärger', key: 'dashboard.color_primary', css: '--brand-primary', label: 'Primärfärg', help: 'Header, rubriker och valda knappar', def: '#0d3e53' },
  { group: 'Grundfärger', key: 'dashboard.color_widget', css: '--data', label: 'Widgetfärg', help: 'Standardfärg för widgets och på-läge i tidslinjer. Standard = primärfärgen', def: '#0d3e53', follows: 'dashboard.color_primary' },
  { group: 'Grundfärger', key: 'dashboard.color_accent', css: '--cta', label: 'Accentfärg', help: 'Primärknappar (Spara, Klar, Logga in)', def: '#f6a53e' },
  { group: 'Grundfärger', key: 'dashboard.color_header', css: '--topbar', label: 'Headerfärg', help: 'Bakgrund i headern. Standard = primärfärgen', def: '#0d3e53', follows: 'dashboard.color_primary' },
  { group: 'Grundfärger', key: 'dashboard.color_title', css: '--title-color', label: 'Titel', help: 'Installationens namn överst på dashboarden (bara i ljust läge). Standard = primärfärgen', def: '#0d3e53', follows: 'dashboard.color_primary', lightOnly: true },
  { group: 'Grundfärger', key: 'dashboard.color_background', css: '--bg', label: 'Bakgrund', help: 'Sidans bakgrund (bara i ljust läge)', def: '#edf6fa', lightOnly: true },
  { group: 'Status', key: 'dashboard.color_warning', css: '--status-warn', label: 'Warning', help: 'Widgetens färg vid status 1 (Warning)', def: '#f6a53e' },
  { group: 'Status', key: 'dashboard.color_critical', css: '--status-crit', label: 'Critical', help: 'Widgetens färg vid status 2 (Critical)', def: '#d32f2f' },
  // the info box, e.g. "Redigeringsläge. Dra i en widget …"
  { group: 'Informationsruta', key: 'dashboard.color_info_background', css: '--info-bg', label: 'Bakgrund', help: 'Rutan "Redigeringsläge …" (bara i ljust läge)', def: '#edf6fa', lightOnly: true },
  { group: 'Informationsruta', key: 'dashboard.color_info_text', css: '--info-text', label: 'Text', help: 'Text i rutan (bara i ljust läge). Standard = primärfärgen', def: '#0d3e53', follows: 'dashboard.color_primary', lightOnly: true },
  // the 1 h / 24 h / 7 d / 30 d / 1 år buttons in graphs and timelines
  { group: 'Tidsintervall', key: 'dashboard.color_range_background', css: '--range-bg', label: 'Bakgrund', help: 'Ramen runt knapparna 1 h, 24 h …', def: '#e2eff5', lightOnly: true },
  { group: 'Tidsintervall', key: 'dashboard.color_range_text', css: '--range-text', label: 'Text', help: 'Knappar som inte är valda', def: '#4f6b78', lightOnly: true },
  { group: 'Tidsintervall', key: 'dashboard.color_range_selected', css: '--range-on-bg', label: 'Valt intervall', help: 'Bakgrund på det valda intervallet', def: '#ffffff', lightOnly: true },
  { group: 'Tidsintervall', key: 'dashboard.color_range_selected_text', css: '--range-on-text', label: 'Valt intervall, text', help: 'Text på det valda intervallet', def: '#0d2e3d', lightOnly: true },
];

/** Applies the installation's colours to the page; returns a function that restores the defaults. */
export function applyTheme(inst) {
  const root = document.documentElement;
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const set = [];
  const put = (prop, v) => (root.style.setProperty(prop, v), set.push(prop));
  for (const t of THEME_META) {
    const v = String(inst?.meta?.[t.key] || '').trim();
    if (!v || (t.lightOnly && dark) || !CSS.supports('color', v)) continue;
    put(t.css, v);
  }
  // text on the header and on primary buttons follows their background: dark on light colours, white on dark
  const header = root.style.getPropertyValue('--topbar') || (set.includes('--brand-primary') ? root.style.getPropertyValue('--brand-primary') : '');
  if (header && isLight(header)) {
    put('--topbar-text', '#0d2e3d');
    put('--topbar-muted', 'rgba(13, 46, 61, 0.7)');
    put('--topbar-line', 'rgba(13, 46, 61, 0.2)');
    put('--topbar-hover', 'rgba(13, 46, 61, 0.08)');
    put('--topbar-shadow', '0 1px 0 rgba(13, 46, 61, 0.12)');
  }
  const cta = root.style.getPropertyValue('--cta');
  if (cta) put('--cta-text', isLight(cta) ? '#0d2e3d' : '#ffffff');
  return () => set.forEach((p) => root.style.removeProperty(p));
}

/** True for colours where dark text reads better than white (relative luminance above ~0.45). */
export function isLight(color) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) > 0.45;
}
