// Heat map: how much each cell of an area was used over a period, from any sensor that can place people or
// objects on a grid (lidar, radar, an optical sensor or camera). The values arrive on one function, a message per
// period; the shape of the area (grid, cell size, the sensor's place and named zones) on another, as JSON in "msg".
//
//   cells    {"v":1,"g":[cols,rows],"c":{"<index>":<value>,…}}     index = row × cols + col, row 0 at the top,
//            value e.g. seconds spent in the cell during the period;   only cells with a value are listed.
//            The function's value is the total (e.g. seconds) for the period.
//   geometry {"v":1,"g":[cols,rows],"cell":0.5,"unit":"s","origin":[col,row],
//             "zones":[{"name":"Kök","color":"#f5c400","rects":[[c0,r0,c1,r1],…]}]}
//            cell = metres per cell; unit "s" = seconds (shown as time), else a unit for counts; origin = the
//            sensor's place in grid lines; a rect covers cols c0…c1-1 and rows r0…r1-1 (corners in any order).

export const HEATMAP_DEFAULTS = { hours: 24, shape: '', image: '', imageOpacity: 60 };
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
  return { grid: [cols, rows], cell, unit: typeof d.unit === 'string' ? d.unit.slice(0, 12) : 's', origin, zones };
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
