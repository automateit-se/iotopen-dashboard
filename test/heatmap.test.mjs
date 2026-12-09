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
