import { test } from 'node:test';
import assert from 'node:assert/strict';
// lib/dashboard.js reads the page address when loaded
globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
// safeColor asks the browser; here hex colours are enough
globalThis.CSS ??= { supports: (_p, v) => /^#[0-9a-f]{3,8}$/i.test(v) };
const { seriesColors, SERIES_COLORS } = await import('../src/lib/dashboard.js');

const fn = (id, color) => ({ id, meta: color ? { 'dashboard.color': color } : {} });

test('functions sharing a dashboard.color get different colours', () => {
  const c = seriesColors([fn(1, '#f59e0b'), fn(2, '#f59e0b'), fn(3, '#F59E0B'), fn(4, '#f59e0b')]);
  assert.equal(c[0], '#f59e0b'); // the first keeps its own
  assert.equal(new Set(c.map((x) => x.toLowerCase())).size, 4);
});

test('without a colour: the palette by place, skipping colours already taken', () => {
  assert.deepEqual(seriesColors([fn(1), fn(2), fn(3)]), SERIES_COLORS.slice(0, 3));
  const c = seriesColors([fn(1, SERIES_COLORS[1]), fn(2)]);
  assert.equal(c[0], SERIES_COLORS[1]);
  assert.notEqual(c[1], SERIES_COLORS[1]);
});

test("a colour chosen for the widget is kept and taken into account", () => {
  const c = seriesColors([fn(1, '#f59e0b'), fn(2, '#f59e0b')], { 2: '#f59e0b' });
  assert.equal(c[1], '#f59e0b'); // chosen: kept even if the same
  assert.notEqual(c[0], '#f59e0b'); // so the first moves on
  assert.deepEqual(seriesColors([fn(1, '#f59e0b')], { 1: 'not a colour' }), ['#f59e0b']);
});

test('more series than colours still gives a colour to each', () => {
  const c = seriesColors(Array.from({ length: 12 }, (_, i) => fn(i)));
  assert.equal(c.length, 12);
  assert.ok(c.every(Boolean));
});
