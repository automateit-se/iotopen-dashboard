import { test } from 'node:test';
import assert from 'node:assert/strict';
// lib/dashboard.js reads the page address when loaded
globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const { buildWidgets } = await import('../src/lib/dashboard.js');

const fn = (id, role) => ({ id, type: 'active_power', meta: { name: `F${id}`, unit: role === 'bought' ? 'kWh' : 'kW', 'dashboard.energy': role } });
const raw = { devices: [], functions: [fn(1, 'grid'), fn(2, 'bought')] };
const kinds = (layout) => buildWidgets(raw, layout).map((w) => w.kind).filter((k) => k === 'energy' || k === 'kpi');

test('the energy widgets come from the roles on the functions', () => {
  assert.deepEqual(kinds({ widgets: {} }), ['energy', 'kpi']);
});

test('a removed energy widget stays away while the roles stay on the functions', () => {
  assert.deepEqual(kinds({ widgets: { 'e:flow': { removed: true } } }), ['kpi']);
  assert.deepEqual(kinds({ widgets: { 'e:kpi': { removed: true } } }), ['energy']);
  assert.deepEqual(kinds({ widgets: { 'e:flow': { removed: true }, 'e:kpi': { removed: true } } }), []);
  assert.equal(raw.functions[0].meta['dashboard.energy'], 'grid');
});
