import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centreOf, fmtAmount, level, metresOf, outline, parseCells, parseGeometry, sumCells, zoneCells } from '../src/lib/heatmap.js';

const m = (c, g = [4, 3]) => JSON.stringify({ v: 1, g, c });

test('cells: a message with its grid, only valid cells', () => {
  const p = parseCells(m({ 0: 5, 5: 2.5, 99: 1, x: 3, 3: -1, 4: 0 }));
  assert.deepEqual(p.grid, [4, 3]);
  assert.deepEqual([...p.cells], [[0, 5], [5, 2.5]]);
  for (const bad of ['', 'abc', '{', '{"v":2,"g":[4,3],"c":{}}', '{"v":1,"g":[0,3],"c":{}}', '{"v":1,"g":[4,3]}', '{"v":1,"g":[100,100],"c":{}}', null, 7]) assert.equal(parseCells(bad), null);
});

test('geometry: zones clipped to the grid, corners in any order, defaults', () => {
  const g = parseGeometry(JSON.stringify({ v: 1, g: [4, 3], cell: 0.5, origin: [2, 0], zones: [{ name: 'Kök', color: '#F5C400', rects: [[3, 0, 1, 2], [3, 2, 9, 9]] }, { name: 'Tom', rects: [[1, 1, 1, 2]] }, { name: 'Färglös', color: 'red', rects: [[0, 0, 1, 1]] }] }));
  assert.equal(g.cell, 0.5);
  assert.equal(g.unit, 's');
  assert.deepEqual(g.origin, [2, 0]);
  assert.deepEqual(g.zones.map((z) => z.name), ['Kök', 'Färglös']);
  assert.deepEqual(g.zones[0].rects, [[1, 0, 3, 2], [3, 2, 4, 3]]);
  assert.equal(g.zones[1].color, '');
  assert.equal(parseGeometry('{"v":1,"g":[4,3]}').zones.length, 0);
  assert.equal(parseGeometry('{"v":1,"g":[4,3],"unit":"st"}').unit, 'st');
  assert.equal(parseGeometry('nope'), null);
});

test('sum over a window, on the newest grid', () => {
  const e = [
    { ts: 100, msg: m({ 0: 10 }) },
    { ts: 200, msg: m({ 0: 5, 11: 20 }) },
    { ts: 250, msg: 'not a heat map' },
    { ts: 300, msg: m({ 1: 7 }, [2, 2]) }, // older grid? no: newer, so it wins below when in the window
    { ts: 400, msg: m({ 2: 1 }) },
  ];
  const a = sumCells(e, 0, 250);
  assert.deepEqual(a.grid, [4, 3]);
  assert.equal(a.sums[0], 15);
  assert.equal(a.sums[11], 20);
  assert.deepEqual([a.total, a.max, a.periods, a.skipped], [35, 20, 2, 0]);
  const b = sumCells(e, 0, 999);
  assert.deepEqual(b.grid, [4, 3]); // the newest (ts 400) is on 4 × 3
  assert.equal(b.skipped, 1);
  assert.equal(sumCells(e, 500, 600), null);
});

test('zones: cells, outline and centre', () => {
  // an L of three cells in a 4-wide grid: (0,0), (1,0), (0,1)
  const z = zoneCells({ rects: [[0, 0, 2, 1], [0, 1, 1, 2]] }, 4);
  assert.deepEqual([...z].sort((a, b) => a - b), [0, 1, 4]);
  const o = outline(z, 4);
  assert.equal(o.length, 8); // an L-shape has 8 unit edges on its border
  assert.ok(o.some((s) => s.join() === '1,1,2,1')); // under (1,0)
  assert.ok(!o.some((s) => s.join() === '1,0,1,1')); // between (0,0) and (1,0): inside
  assert.deepEqual(centreOf(z, 4).map((v) => +v.toFixed(3)), [0.833, 0.833]);
});

test('amounts, places and levels', () => {
  assert.equal(fmtAmount(42), '42 s');
  assert.equal(fmtAmount(125), '2 min');
  assert.equal(fmtAmount(3600), '1 h');
  assert.equal(fmtAmount(3 * 3600 + 5 * 60), '3 h 5 min');
  assert.equal(fmtAmount(12, 'st'), '12 st');
  assert.equal(fmtAmount(1234.5, ''), '1 235');
  // 16 × 16 cells of 0.5 m, the sensor at the middle of the top edge
  const geom = { cell: 0.5, origin: [8, 0] };
  assert.deepEqual(metresOf(0, 16, geom), [-3.75, 0.25]);
  assert.deepEqual(metresOf(16 * 3 + 8, 16, geom), [0.25, 1.75]);
  assert.equal(metresOf(0, 16, { cell: 0.5 }), null);
  assert.deepEqual([level(0, 10), level(5, 10), level(20, 10), level(1, 0)], [0, 0.5, 1, 0]);
});

test('over time: buckets, windows and the fixed scale', async () => {
  const { parsePeriods, timeline, windowCells, windowAt, windowMax, bucketTotals, bucketFor, windowsFor } = await import('../src/lib/heatmap.js');
  assert.deepEqual([bucketFor(86400), bucketFor(7 * 86400), bucketFor(30 * 86400)], [300, 900, 3600]);
  assert.deepEqual(windowsFor(86400), [900, 1800, 3600, 10800]);
  // a 2 × 1 grid; one period every 5 minutes for an hour: cell 0 busy in the first quarter, cell 1 in the last
  const entries = [];
  for (let k = 0; k < 12; k++) entries.push({ ts: 1000 + k * 300, msg: m(k < 3 ? { 0: 60 } : k >= 9 ? { 1: 30 } : {}, [2, 1]) });
  entries.push({ ts: 1500, msg: m({ 0: 5 }, [3, 1]) }); // another grid: left out
  const p = parsePeriods(entries);
  assert.equal(p.skipped, 1);
  const t = timeline(p, 1000, 1000 + 3600, 300);
  assert.equal(t.count, 12);
  assert.deepEqual([...windowCells(t, 0, 12)], [180, 90]);
  assert.deepEqual([...windowCells(t, 0, 3)], [180, 0]);
  assert.deepEqual([...windowCells(t, 9, 12)], [0, 90]);
  // a 15-minute window (3 buckets) around bucket 0 is cut at the start; around 11 at the end
  assert.deepEqual(windowAt(t, 0, 3), [0, 3]);
  assert.deepEqual(windowAt(t, 11, 3), [9, 12]);
  assert.deepEqual(windowAt(t, 5, 3), [4, 7]);
  // the scale's top: the busiest 15 minutes of any cell
  assert.equal(windowMax(t, 3), 180);
  assert.equal(windowMax(t, 99), 180);
  // per bucket, and per zone
  const z = bucketTotals(t, [new Set([0]), new Set([1])]);
  assert.deepEqual([...z.total].slice(0, 4), [60, 60, 60, 0]);
  assert.deepEqual([...z.zones[1]].slice(8), [0, 30, 30, 30]);
});

test('a typical day: by local time of day, averaged over the days, over midnight', async () => {
  const { parsePeriods, dayProfile, windowCells, profileWindow, profileMax } = await import('../src/lib/heatmap.js');
  const day = 86400;
  // two days in UTC+1: 07:00 local (06:00 UTC) cell 0 has 60 s each day; 23:50 local on day 1 cell 1 has 120 s
  const t0 = 10 * day;
  const entries = [
    { ts: t0 + 6 * 3600, msg: m({ 0: 60 }, [2, 1]) },
    { ts: t0 + day + 6 * 3600, msg: m({ 0: 60 }, [2, 1]) },
    { ts: t0 + 22 * 3600 + 50 * 60, msg: m({ 1: 120 }, [2, 1]) },
  ];
  const t = dayProfile(parsePeriods(entries), t0, t0 + 2 * day, 3600, () => 3600);
  assert.equal(t.count, 24);
  assert.equal(t.days, 2);
  // 07:00-08:00: 60 s on an average day
  assert.deepEqual([...windowCells(t, 7, 8)], [60, 0]);
  // 23:00-24:00: 120 s once in two days, 60 on average
  assert.deepEqual([...windowCells(t, 23, 24)], [0, 60]);
  // a 3-hour window centred on midnight (hour 0) wraps: 23:00-02:00
  const [a, b] = profileWindow(t, 0, 3);
  assert.deepEqual([a, b], [23, 26]);
  assert.deepEqual([...windowCells(t, a, b)], [0, 60]);
  assert.equal(profileMax(t, 1), 60);
});

test('live: the topic and mode from the shape, positions from a message', async () => {
  const { parseGeometry, parseLive } = await import('../src/lib/heatmap.js');
  const g = (extra) => parseGeometry(JSON.stringify({ v: 1, g: [16, 16], ...extra }));
  assert.deepEqual([g({}).live, g({}).liveMode], ['', 'off']);
  assert.deepEqual([g({ live: 'live/obj/a/b' }).live, g({ live: 'live/obj/a/b' }).liveMode], ['live/obj/a/b', 'auto']);
  assert.equal(g({ live: 'live/obj/a/b', live_mode: 'on' }).liveMode, 'on');
  assert.equal(g({ live: 'live/obj/a/b', live_mode: 'nope' }).liveMode, 'auto');
  // only live/…, no wildcards or other prefixes
  assert.equal(g({ live: 'obj/a/b' }).live, '');
  assert.equal(g({ live: 'live/#' }).live, '');
  assert.deepEqual(parseLive('{"v":1,"p":[[1.5,2.25],[20,1],[3,"x"],[0,0]]}', [16, 16]), [[1.5, 2.25], [0, 0]]);
  assert.deepEqual(parseLive('{"v":1,"p":[]}', [16, 16]), []);
  assert.equal(parseLive('nope', [16, 16]), null);
});

test('zone colours that would vanish on the background give way to the text colour', async () => {
  const { zoneInk, luminance } = await import('../src/lib/heatmap.js');
  assert.equal(luminance('#ffffff'), 1);
  assert.equal(luminance('#000000'), 0);
  assert.equal(luminance('nope'), null);
  // light page: white and near-white go, the sensor's yellow and blue stay
  assert.equal(zoneInk('#ffffff', false), '');
  assert.equal(zoneInk('#f4f4f5', false), '');
  assert.equal(zoneInk('#ffc800', false), '#ffc800');
  assert.equal(zoneInk('#0078ff', false), '#0078ff');
  // dark page: white stays, black goes
  assert.equal(zoneInk('#ffffff', true), '#ffffff');
  assert.equal(zoneInk('#000000', true), '');
  assert.equal(zoneInk('#0078ff', true), '#0078ff');
  assert.equal(zoneInk('', false), '');
});

test('live trail: the widget choice, else trail_s from the shape, else 15 s', async () => {
  const { parseGeometry, trailSeconds } = await import('../src/lib/heatmap.js');
  const g = (extra) => parseGeometry(JSON.stringify({ v: 1, g: [16, 16], ...extra }));
  assert.equal(g({}).trail, null);
  assert.equal(g({ trail_s: 60 }).trail, 60);
  for (const bad of [0, -5, 601, 2.5, 'x']) assert.equal(g({ trail_s: bad }).trail, null);
  assert.equal(trailSeconds({}, g({})), 15);
  assert.equal(trailSeconds({ trail: '' }, g({ trail_s: 60 })), 60);
  assert.equal(trailSeconds({ trail: 120 }, g({ trail_s: 60 })), 120);
  assert.equal(trailSeconds({ trail: 9999 }, null), 15);
});

test('live trail as lines: joined to the nearest earlier position, faded by age, broken by a jump or an empty frame', async () => {
  const { trailSegments } = await import('../src/lib/heatmap.js');
  const f = [
    { t: 0, p: [[1, 1], [10, 10]] },
    { t: 1000, p: [[2, 1], [10, 11]] },
    { t: 2000, p: [[9, 9]] }, // 7 cells from [2,1]: not joined to it; 2 from [10,11]: joined
    { t: 3000, p: [] },
    { t: 4000, p: [[9, 8]] },
  ];
  const s = trailSegments(f, 4000, 4000);
  assert.deepEqual(s.map((g) => [g.x1, g.y1, g.x2, g.y2]), [[1, 1, 2, 1], [10, 10, 10, 11], [10, 11, 9, 9]]);
  assert.deepEqual(s.map((g) => g.age), [0.75, 0.75, 0.5]);
  assert.equal(trailSegments(f, 9000, 4000).length, 0);
});
