// The tracks of a map (Tracker widget) and what the card over a marker shows.
import { normTopic } from '../api/lynx.js';
import { devName, fnName, isHidden } from './dashboard.js';
import { formatValue } from './format.js';
import { geoRole, metaPosition } from './geo.js';

/**
 * Tracks of a tracker widget: its functions grouped per device. A track has a latitude + longitude pair or a
 * geohash function (by function type). Devices of the widget (`devs`) with a fixed position in their metadata are
 * pins: one position, no trail; a device that also has position functions on the map is drawn from those.
 */
export function tracksOf(fns, raw, devs = []) {
  const byDev = new Map();
  for (const f of fns) {
    const role = geoRole(f);
    if (!role) continue;
    const key = f.meta?.device_id ? `d${f.meta.device_id}` : `f${f.id}`;
    if (!byDev.has(key)) byDev.set(key, { key, fns: [] });
    byDev.get(key).fns.push({ f, role, topic: normTopic(f.meta?.topic_read) });
  }
  const tracks = [...byDev.values()].map((t) => {
    const dev = raw?.devices?.find((d) => `d${d.id}` === t.key);
    const lat = t.fns.find((x) => x.role === 'lat');
    const lon = t.fns.find((x) => x.role === 'lon');
    const gh = t.fns.find((x) => x.role === 'geohash');
    return { key: t.key, devId: dev?.id, name: dev ? devName(dev) : fnName(t.fns[0].f), lat, lon, gh, ok: !!(gh || (lat && lon)), topics: t.fns.map((x) => x.topic).filter(Boolean) };
  });
  const pins = devs
    .filter((d) => !byDev.has(`d${d.id}`))
    .map((d) => ({ key: `d${d.id}`, devId: d.id, name: devName(d), pin: metaPosition(d), ok: !!metaPosition(d), topics: [] }));
  return [...tracks, ...pins];
}

/**
 * What the card over a map marker shows: the latest values of the device's other functions (not its positions,
 * not hidden ones), formatted as the value widgets do. At most `max` rows.
 */
export function deviceRows(devId, raw, valueOf, max = 8) {
  if (devId === undefined || devId === null) return [];
  // the card already names the device: "Avfuktare Power" on the card of Avfuktare reads "Power"
  const dev = (raw?.devices || []).find((d) => String(d.id) === String(devId));
  const prefix = dev ? `${devName(dev)} `.toLowerCase() : '';
  const short = (name) => {
    if (!prefix || !name.toLowerCase().startsWith(prefix) || name.length <= prefix.length) return name;
    const rest = name.slice(prefix.length).trim();
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  };
  return (raw?.functions || [])
    .filter((f) => String(f.meta?.device_id) === String(devId) && !geoRole(f) && !isHidden(f))
    .map((f) => ({ f, name: short(fnName(f)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'sv'))
    .slice(0, max)
    .map(({ f, name }) => {
      const v = valueOf?.(f);
      return { id: f.id, name, text: v && v.value !== undefined && v.value !== null ? formatValue(f, v.value) : '–', ts: v?.timestamp };
    });
}


/**
 * Markers that lie on top of each other on screen: marks within `r` px of each other (and so on, transitively) form
 * one stack. `marks` are `{ key, x, y }` in drawing order; returns a Map from each key to its stack's keys, in
 * drawing order (the last one is drawn on top). A mark on its own is a stack of one.
 */
export function stacksOf(marks, r = 12) {
  const parent = marks.map((_, i) => i);
  const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < marks.length; i++)
    for (let j = i + 1; j < marks.length; j++)
      if (Math.hypot(marks[i].x - marks[j].x, marks[i].y - marks[j].y) <= r) parent[root(j)] = root(i);
  const groups = new Map();
  marks.forEach((m, i) => {
    const g = root(i);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(m.key);
  });
  const out = new Map();
  for (const keys of groups.values()) for (const k of keys) out.set(k, keys);
  return out;
}

/**
 * The order of a stack on the card: moving things first (newest position first), then fixed places by name.
 * `tracks` are the map's tracks ({ key, name, pin, points }).
 */
export function stackOrder(tracks) {
  const last = (t) => t.points?.[t.points.length - 1]?.ts || 0;
  return [...tracks].sort((a, b) => !!a.pin - !!b.pin || (a.pin ? a.name.localeCompare(b.name, 'sv') : last(b) - last(a)));
}
