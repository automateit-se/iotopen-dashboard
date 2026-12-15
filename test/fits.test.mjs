import { test } from 'node:test';
import assert from 'node:assert/strict';
// lib/dashboard.js reads the page address when loaded
globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const { fitsType, isPrice, isConsumption } = await import('../src/lib/dashboard.js');

const fn = (type, meta = {}) => ({ id: 1, type, meta });

test('Elpris: only spot prices and prices per kWh', () => {
  assert.equal(isPrice(fn('spot price', { unit: 'SEK/kWh' })), true);
  assert.equal(isPrice(fn('spot price')), true);
  assert.equal(isPrice(fn('spot price now', { unit: 'SEK/kWh' })), false);
  assert.equal(isPrice(fn('price', { unit: 'öre/kWh' })), true);
  assert.equal(isPrice(fn('price', { format: '%.2f EUR/MWh' })), true);
  for (const [type, unit] of [['temperature', '°C'], ['battery_level', '%'], ['active_power', 'kW'], ['energy', 'kWh']]) assert.equal(isPrice(fn(type, { unit })), false, type);
  assert.equal(fitsType('spotprice', 'function', fn('temperature', { unit: '°C' })), false);
});

test('Förbrukning and Summa per period: meter readings and counters only', () => {
  for (const [type, unit] of [['energy', 'kWh'], ['x', 'Wh'], ['water_meter', 'l'], ['volume', 'm³'], ['counter', ''], ['gas_meter', '']]) assert.equal(isConsumption(fn(type, { unit })), true, type);
  for (const [type, unit] of [['temperature', '°C'], ['battery_level', '%'], ['active_power', 'kW'], ['voltage', 'V'], ['count', 'st'], ['alarm', 'st']]) assert.equal(isConsumption(fn(type, { unit })), false, type);
  assert.equal(fitsType('sum', 'function', fn('energy', { unit: 'kWh' })), true);
  assert.equal(fitsType('consumption', 'function', fn('battery_health', { unit: '%' })), false);
});
