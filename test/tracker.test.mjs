import { test } from 'node:test';
import assert from 'node:assert/strict';

// lib/dashboard.js (names, visibility) reads the page address when loaded
globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const { metaPosition } = await import('../src/lib/geo.js');
const { tracksOf, deviceRows } = await import('../src/lib/tracker.js');
const { buildWidgets } = await import('../src/lib/dashboard.js');

const dev = (id, meta = {}) => ({ id, type: 'site', meta: { name: `Plats ${id}`, ...meta } });
const fn = (id, device, type, name, meta = {}) => ({ id, type, meta: { device_id: String(device), name, topic_read: `obj/x/${id}`, ...meta } });

test('fixed position from metadata: the common key names, comma decimals, nothing out of range', () => {
  assert.deepEqual(metaPosition(dev(1, { latitude: '59.244', longitude: '18.229' })), { lat: 59.244, lon: 18.229 });
  assert.deepEqual(metaPosition(dev(1, { lat: '57,78', lng: '14,16' })), { lat: 57.78, lon: 14.16 });
  assert.deepEqual(metaPosition(dev(1, { lat: '-33.9', long: '151.2' })), { lat: -33.9, lon: 151.2 });
  assert.deepEqual(metaPosition(dev(1, { latitude: '', lat: '58.1', lon: '11.3' })), { lat: 58.1, lon: 11.3 }); // an empty key does not hide the next
  for (const bad of [{ latitude: '59.2' }, { latitude: '91', longitude: '10' }, { latitude: '59', longitude: '181' }, { latitude: 'nära', longitude: '18' }, { latitude: '0', longitude: '0' }, {}])
    assert.equal(metaPosition(dev(1, bad)), null, JSON.stringify(bad));
});

test('a map: position functions are tracks, devices with a fixed position are pins', () => {
  const raw = { devices: [dev(1), dev(2, { latitude: '59.1', longitude: '18.1' }), dev(3, { latitude: '58', longitude: '11' })], functions: [] };
  const fns = [fn(10, 1, 'latitude', 'Lat'), fn(11, 1, 'longitude', 'Lon')];
  const t = tracksOf(fns, raw, [raw.devices[1], raw.devices[2]]);
  assert.deepEqual(t.map((x) => [x.key, x.ok, !!x.pin]), [['d1', true, false], ['d2', true, true], ['d3', true, true]]);
  assert.deepEqual(t[1].pin, { lat: 59.1, lon: 18.1 });
  assert.deepEqual(t[1].topics, []);
  // a device on the map by its functions is drawn from them, not also as a pin
  const both = tracksOf(fns, raw, [{ ...raw.devices[0], meta: { ...raw.devices[0].meta, latitude: '1', longitude: '1' } }]);
  assert.deepEqual(both.map((x) => x.key), ['d1']);
  // a device whose position went away is not drawn
  assert.equal(tracksOf([], raw, [dev(4)])[0].ok, false);
});

test('the card over a marker: the device values, without positions and hidden ones', () => {
  const raw = {
    functions: [
      fn(1, 7, 'temperature', 'Temperatur', { format: '%.1f', unit: '°C' }),
      fn(2, 7, 'latitude', 'Lat'),
      fn(3, 7, 'battery', 'Batteri', { visible: 'false' }),
      fn(4, 7, 'power', 'Effekt', { unit: 'W' }),
      fn(5, 8, 'power', 'Annan enhet'),
    ],
  };
  const values = { 1: { value: 21.46, timestamp: 100 }, 4: { value: 0, timestamp: 90 } };
  const rows = deviceRows(7, raw, (f) => values[f.id]);
  assert.deepEqual(rows.map((r) => r.name), ['Effekt', 'Temperatur']);
  assert.ok(rows[1].text.includes('21.5'), rows[1].text);
  assert.ok(rows[0].text.startsWith('0'), rows[0].text);
  assert.deepEqual(deviceRows(7, { functions: [fn(1, 7, 'power', 'Utan värde')] }, () => undefined)[0].text, '–');
  assert.deepEqual(deviceRows(undefined, raw, () => undefined), []);
});

test('a map widget holds the devices marked with its name, also a map of only pins', () => {
  const raw = {
    devices: [dev(1, { 'dashboard.tracker': 'Platser', latitude: '59', longitude: '18' }), dev(2, { 'dashboard.tracker': 'Platser', latitude: '58', longitude: '11', visible: 'false' }), dev(3)],
    functions: [],
  };
  const w = buildWidgets(raw, { widgets: {} }).find((x) => x.kind === 'tracker');
  assert.equal(w.name, 'Platser');
  assert.deepEqual(w.devices.map((d) => d.id), [1]);
  assert.deepEqual(w.functions, []);
  assert.equal(w.hidden, false);
});

test('the card leaves out the device name the functions start with', () => {
  const raw = {
    devices: [dev(9, { name: 'Avfuktare' })],
    functions: [fn(1, 9, 'power', 'Avfuktare Power'), fn(2, 9, 'energy', 'avfuktare electric consumption [kWh]'), fn(3, 9, 'switch', 'Avfuktaren'), fn(4, 9, 'x', 'Avfuktare')],
  };
  assert.deepEqual(deviceRows(9, raw, () => undefined).map((r) => r.name), ['Avfuktare', 'Avfuktaren', 'Electric consumption [kWh]', 'Power']);
});

test('markers on top of each other form one stack, the others stay alone', async () => {
  const { stacksOf } = await import('../src/lib/tracker.js');
  const s = stacksOf([
    { key: 'a', x: 100, y: 100 },
    { key: 'b', x: 300, y: 300 },
    { key: 'c', x: 108, y: 104 },
    { key: 'd', x: 118, y: 104 }, // near c, not a: still the same stack
  ]);
  assert.deepEqual(s.get('a'), ['a', 'c', 'd']);
  assert.deepEqual(s.get('d'), ['a', 'c', 'd']);
  assert.deepEqual(s.get('b'), ['b']);
  assert.equal(stacksOf([]).size, 0);
});

test('a stack lists moving things first, newest first, then fixed places by name', async () => {
  const { stackOrder } = await import('../src/lib/tracker.js');
  const t = (key, name, ts, pin) => ({ key, name, pin, points: [{ lat: 1, lon: 1, ts }] });
  const order = stackOrder([t('p2', 'Östra kajen', 0, { lat: 1, lon: 1 }), t('m1', 'Bil', 100), t('p1', 'Avfuktare', 0, { lat: 1, lon: 1 }), t('m2', 'Båt', 200)]);
  assert.deepEqual(order.map((x) => x.key), ['m2', 'm1', 'p1', 'p2']);
});
