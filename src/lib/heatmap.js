// Heat map: how much each cell of an area was used over a period, from any sensor that can place people or
// objects on a grid (radar, lidar or a camera). The values arrive on one function, a message per
// period; the shape of the area (grid, cell size, the sensor's place and named zones) on another, as JSON in "msg".
//
//   cells    {"v":1,"g":[cols,rows],"c":{"<index>":<value>,…}}     index = row × cols + col, row 0 at the top,
//            value e.g. seconds spent in the cell during the period;   only cells with a value are listed.
//            The function's value is the total (e.g. seconds) for the period.
//   geometry {"v":1,"g":[cols,rows],"cell":0.5,"unit":"s","origin":[col,row],
//             "zones":[{"name":"Kök","color":"#f5c400","rects":[[c0,r0,c1,r1],…]}]}
//            cell = metres per cell; unit "s" = seconds (shown as time), else a unit for counts; origin = the
//            sensor's place in grid lines; a rect covers cols c0…c1-1 and rows r0…r1-1 (corners in any order).
//            Optional "live": "live/<path>" and "live_mode": "auto" | "on" | "off": the sensor's positions in real time
//            on "<live>/positions" as {"v":1,"p":[[col,row],…]} (grid units, fractions allowed), sent on request
//            ("auto": a message on "<live>/want" asks for a minute), always ("on") or never ("off").

export const HEATMAP_DEFAULTS = { hours: 24, shape: '', image: '', imageOpacity: 60, trail: '', liveColor: '' };
/** How long the live positions stay as fading dots: the widget's choice, else the shape's "trail_s", else 15 s. */
export const TRAIL_DEFAULT_S = 15;
export const TRAIL_MAX_S = 600;
const trailOk = (v) => (v === '' || v === null || v === undefined ? null : Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= TRAIL_MAX_S ? Number(v) : null);
export const trailSeconds = (layout, geom) => trailOk(layout?.trail) ?? geom?.trail ?? TRAIL_DEFAULT_S;
const MAX_CELLS = 4096;

const okGrid = (g) => Array.isArray(g) && g.length === 2 && g.every((n) => Number.isInteger(n) && n > 0) && g[0] * g[1] <= MAX_CELLS;

function json(msg) {
  if (typeof msg !== 'string' || !msg.trim().startsWith('{')) return null;
  try {
    return JSON.parse(msg);
  } catch {
    return null;
  }
}

/** One period's cells from a message: { grid: [cols, rows], cells: Map(index -> value) }, or null. */
export function parseCells(msg) {
  const d = json(msg);
  if (!d || d.v !== 1 || !okGrid(d.g) || !d.c || typeof d.c !== 'object') return null;
  const n = d.g[0] * d.g[1];
  const cells = new Map();
  for (const [k, v] of Object.entries(d.c)) {
    const i = Number(k);
    const x = Number(v);
    if (Number.isInteger(i) && i >= 0 && i < n && Number.isFinite(x) && x > 0) cells.set(i, x);
  }
  return { grid: d.g, cells };
}

const safeHex = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : '');

/** The area's shape from a message, or null. Zones without a valid rect are left out. */
export function parseGeometry(msg) {
  const d = json(msg);
  if (!d || d.v !== 1 || !okGrid(d.g)) return null;
  const [cols, rows] = d.g;
  const cell = Number(d.cell) > 0 ? Number(d.cell) : null;
  const origin = Array.isArray(d.origin) && d.origin.length === 2 && d.origin.every(Number.isFinite) ? d.origin.map(Number) : null;
  const zones = (Array.isArray(d.zones) ? d.zones : [])
    .map((z) => {
      const rects = (Array.isArray(z?.rects) ? z.rects : [])
        .filter((r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite))
        .map(([a, b, c, e]) => [Math.max(0, Math.min(a, c)), Math.max(0, Math.min(b, e)), Math.min(cols, Math.max(a, c)), Math.min(rows, Math.max(b, e))])
        .filter(([a, b, c, e]) => c > a && e > b);
      return { name: String(z?.name || '').slice(0, 60), color: safeHex(z?.color), rects };
    })
    .filter((z) => z.rects.length);
  // positions in real time: "<live>/positions" (not stored by IoT Open: live/…), asked for on "<live>/want"
  const live = typeof d.live === 'string' && /^live\/[\w./-]+$/.test(d.live) ? d.live.replace(/\/$/, '') : '';
  const liveMode = !live ? 'off' : ['auto', 'on', 'off'].includes(d.live_mode) ? d.live_mode : 'auto';
  return { grid: [cols, rows], cell, unit: typeof d.unit === 'string' ? d.unit.slice(0, 12) : 's', origin, zones, live, liveMode, trail: trailOk(d.trail_s) };
}

/**
 * The sum per cell of the messages in [from, to] (entries { ts, msg }), on the newest grid seen; messages on
 * another grid (the sensor was reconfigured) are left out and counted in `skipped`.
 */
export function sumCells(entries, from = -Infinity, to = Infinity) {
  const parsed = entries.filter((e) => e.ts >= from && e.ts <= to).map((e) => ({ ts: e.ts, p: parseCells(e.msg) })).filter((e) => e.p);
  if (!parsed.length) return null;
  const grid = parsed.reduce((a, b) => (b.ts >= a.ts ? b : a)).p.grid;
  const sums = new Float64Array(grid[0] * grid[1]);
  let periods = 0;
  let skipped = 0;
  for (const { p } of parsed) {
    if (p.grid[0] !== grid[0] || p.grid[1] !== grid[1]) {
      skipped++;
      continue;
    }
    periods++;
    for (const [i, v] of p.cells) sums[i] += v;
  }
  let total = 0;
  let max = 0;
  for (const v of sums) {
    total += v;
    if (v > max) max = v;
  }
  return { grid, sums, total, max, periods, skipped };
}

/** The cells of a zone as a Set of indexes. */
export function zoneCells(zone, cols) {
  const s = new Set();
  for (const [c0, r0, c1, r1] of zone.rects) for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) s.add(r * cols + c);
  return s;
}

/** The outline of a set of cells: the cell edges that border a cell outside it, as [x1, y1, x2, y2] in cells. */
export function outline(cells, cols) {
  const has = (c, r) => c >= 0 && c < cols && cells.has(r * cols + c);
  const out = [];
  for (const i of cells) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    if (!has(c, r - 1)) out.push([c, r, c + 1, r]);
    if (!has(c, r + 1)) out.push([c, r + 1, c + 1, r + 1]);
    if (!has(c - 1, r)) out.push([c, r, c, r + 1]);
    if (!has(c + 1, r)) out.push([c + 1, r, c + 1, r + 1]);
  }
  return out;
}

/** Where to put a zone's name: the middle of its cells (in cells). */
export function centreOf(cells, cols) {
  let x = 0;
  let y = 0;
  for (const i of cells) {
    x += (i % cols) + 0.5;
    y += Math.floor(i / cols) + 0.5;
  }
  return cells.size ? [x / cells.size, y / cells.size] : [0, 0];
}

/** A value in the geometry's unit: seconds as "45 s", "12 min", "3 h 5 min"; other units as "12 st". */
export function fmtAmount(v, unit = 's') {
  const n = Number(v) || 0;
  if (unit !== 's') return `${n.toLocaleString('sv-SE', { maximumFractionDigits: n >= 100 ? 0 : 1 })}${unit ? ` ${unit}` : ''}`;
  const s = Math.round(n);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** The cell's place in metres from the sensor (x across, y away from it), when cell size and origin are known. */
export function metresOf(i, cols, geom) {
  if (!geom?.cell || !geom.origin) return null;
  const c = i % cols;
  const r = Math.floor(i / cols);
  return [(c + 0.5 - geom.origin[0]) * geom.cell, (r + 0.5 - geom.origin[1]) * geom.cell];
}

/** How strongly a cell is coloured, 0-1: its share of the largest cell. */
export const level = (v, max) => (max > 0 && v > 0 ? Math.min(1, v / max) : 0);

// ---- over time: a slider along the window, or a typical day ------------------------------------------------
// The periods are put in buckets (5 min for a day, 15 min for a week, 1 h for longer); a running sum per cell over
// the buckets (prefix sums) gives any window's cells at once. The scale is the largest cell of any window of the
// chosen width, so a quiet moment looks quiet and the busiest one full.

/** Bucket length (s) for a window of `span` seconds. */
export const bucketFor = (span) => (span <= 2 * 86400 ? 300 : span <= 8 * 86400 ? 900 : 3600);

/** The slider's window lengths (s) for a span, shortest first. */
export function windowsFor(span) {
  if (span <= 2 * 86400) return [900, 1800, 3600, 3 * 3600];
  if (span <= 8 * 86400) return [3600, 3 * 3600, 6 * 3600, 86400];
  return [3 * 3600, 6 * 3600, 86400, 7 * 86400];
}

/** The periods on the newest grid, parsed once: [{ ts, cells: Map }], and that grid. */
export function parsePeriods(entries, from = -Infinity, to = Infinity) {
  const parsed = entries.filter((e) => e.ts >= from && e.ts <= to).map((e) => ({ ts: e.ts, p: parseCells(e.msg) })).filter((e) => e.p);
  if (!parsed.length) return null;
  const grid = parsed.reduce((a, b) => (b.ts >= a.ts ? b : a)).p.grid;
  const periods = parsed.filter((e) => e.p.grid[0] === grid[0] && e.p.grid[1] === grid[1]).map((e) => ({ ts: e.ts, cells: e.p.cells }));
  return { grid, periods, skipped: parsed.length - periods.length };
}

/**
 * Buckets from `from` to `to` with a running sum per cell: prefix[(b + 1) * n + i] = cell i's amount in buckets 0 … b.
 * A period counts in the bucket its time falls in.
 */
export function timeline({ grid, periods }, from, to, step) {
  const n = grid[0] * grid[1];
  const count = Math.max(1, Math.ceil((to - from) / step));
  const per = new Float64Array(count * n);
  for (const p of periods) {
    const b = Math.min(count - 1, Math.max(0, Math.floor((p.ts - from) / step)));
    for (const [i, v] of p.cells) per[b * n + i] += v;
  }
  const prefix = new Float64Array((count + 1) * n);
  for (let b = 0; b < count; b++) for (let i = 0; i < n; i++) prefix[(b + 1) * n + i] = prefix[b * n + i] + per[b * n + i];
  return { from, step, count, n, prefix };
}

/** The cells of buckets b0 … b1-1. */
export function windowCells(t, b0, b1) {
  const out = new Float64Array(t.n);
  const rows = t.prefix.length / t.n - 1; // a typical day's running sum goes twice round
  const a = Math.max(0, Math.min(rows, b0));
  const z = Math.max(a, Math.min(rows, b1));
  for (let i = 0; i < t.n; i++) out[i] = t.prefix[z * t.n + i] - t.prefix[a * t.n + i];
  return out;
}

/** The buckets of a window of `width` buckets centred on bucket `pos` (cut at the ends). */
export const windowAt = (t, pos, width) => {
  const b0 = Math.max(0, Math.min(t.count - width, pos - Math.floor(width / 2)));
  return [b0, Math.min(t.count, b0 + width)];
};

/** The largest cell of any window of `width` buckets: the fixed top of the scale while sliding. */
export function windowMax(t, width) {
  let max = 0;
  for (let b0 = 0; b0 + Math.min(width, t.count) <= t.count; b0++) {
    const b1 = Math.min(t.count, b0 + width);
    for (let i = 0; i < t.n; i++) {
      const v = t.prefix[b1 * t.n + i] - t.prefix[b0 * t.n + i];
      if (v > max) max = v;
    }
    if (width >= t.count) break;
  }
  return max;
}

/** Per bucket: the total, and each zone's total (zones as Sets of cell indexes). */
export function bucketTotals(t, zoneSets = []) {
  const total = new Float64Array(t.count);
  const zones = zoneSets.map(() => new Float64Array(t.count));
  for (let b = 0; b < t.count; b++) {
    for (let i = 0; i < t.n; i++) {
      const v = t.prefix[(b + 1) * t.n + i] - t.prefix[b * t.n + i];
      if (!v) continue;
      total[b] += v;
      zoneSets.forEach((z, k) => z.has(i) && (zones[k][b] += v));
    }
  }
  return { total, zones };
}

/**
 * A typical day: the periods put in buckets by local time of day (00:00 …), summed over the days and divided by the
 * number of days the window covers, so a bucket is an average day's amount at that time. `offset(ts)` gives the
 * local time's offset from UTC in seconds (summer and winter time).
 */
export function dayProfile({ grid, periods }, from, to, step, offset) {
  const n = grid[0] * grid[1];
  const count = Math.round(86400 / step);
  const per = new Float64Array(count * n);
  for (const p of periods) {
    const local = (((p.ts + offset(p.ts)) % 86400) + 86400) % 86400;
    const b = Math.min(count - 1, Math.floor(local / step));
    for (const [i, v] of p.cells) per[b * n + i] += v;
  }
  const days = Math.max(1, (to - from) / 86400);
  // twice round, so a window over midnight is one slice of the running sum (wrap-around)
  const prefix = new Float64Array((2 * count + 1) * n);
  for (let b = 0; b < 2 * count; b++) for (let i = 0; i < n; i++) prefix[(b + 1) * n + i] = prefix[b * n + i] + per[(b % count) * n + i] / days;
  return { from: 0, step, count, n, prefix, days, wrap: true };
}

/** A typical day's window of `width` buckets centred on `pos`, going over midnight. */
export const profileWindow = (t, pos, width) => {
  const b0 = (((pos - Math.floor(width / 2)) % t.count) + t.count) % t.count;
  return [b0, b0 + Math.min(width, t.count)];
};

/** The largest cell of any window of `width` buckets in a typical day (over midnight too). */
export function profileMax(t, width) {
  let max = 0;
  const w = Math.min(width, t.count);
  for (let b0 = 0; b0 < t.count; b0++) {
    for (let i = 0; i < t.n; i++) {
      const v = t.prefix[(b0 + w) * t.n + i] - t.prefix[b0 * t.n + i];
      if (v > max) max = v;
    }
  }
  return max;
}

/** Stockholm-style offset from the browser (the viewer's own time zone). */
export const localOffset = (ts) => -new Date(ts * 1000).getTimezoneOffset() * 60;

/** One live message's positions, [[col, row], …] in grid units inside the grid, or null when it is not one. */
export function parseLive(msg, grid) {
  const d = json(msg);
  if (!d || d.v !== 1 || !Array.isArray(d.p)) return null;
  const [cols, rows] = grid || [Infinity, Infinity];
  return d.p.filter((q) => Array.isArray(q) && q.length >= 2 && q.every(Number.isFinite) && q[0] >= 0 && q[0] <= cols && q[1] >= 0 && q[1] <= rows).map((q) => [q[0], q[1]]);
}

/** Relative luminance (0-1) of a #rrggbb colour. */
export function luminance(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if (!m) return null;
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = m.slice(1).map((x) => lin(parseInt(x, 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * A zone's colour to draw with, or '' for the text colour: a colour (e.g. white from the sensor's app) that would
 * all but vanish on the page's background, very light on a light page or very dark on a dark one, is not used.
 */
export function zoneInk(hex, dark) {
  const l = luminance(hex);
  if (l === null) return '';
  return (dark ? l < 0.03 : l > 0.7) ? '' : hex;
}

/**
 * The live trail as line segments: each position joined to the nearest one in the frame before (the same person,
 * as far as one can tell), when it is at most `jump` cells away. Frames are { t (ms), p: [[x, y], …] }, oldest first;
 * age 0 is now and 1 the end of the trail. An empty frame (nobody there) breaks the lines.
 */
export function trailSegments(frames, now, trailMs, jump = 3) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const age = (now - frames[i].t) / trailMs;
    if (age >= 1) continue;
    const before = frames[i - 1].p;
    for (const [x, y] of frames[i].p) {
      let best = null;
      let bd = jump * jump;
      for (const [a, b] of before) {
        const d = (a - x) ** 2 + (b - y) ** 2;
        if (d <= bd) [best, bd] = [[a, b], d];
      }
      if (best) out.push({ x1: best[0], y1: best[1], x2: x, y2: y, age: Math.max(0, age) });
    }
  }
  return out;
}
