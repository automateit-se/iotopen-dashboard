import { test } from 'node:test';
import assert from 'node:assert/strict';

// dashboard.js reads the page address through the API client when loaded
globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const { toRange, fromRange, rangeProblems, toStates, fromStates, describeLimits, limitsKind, limitPeers, historyStats, scaleSpan } = await import('../src/lib/limitsForm.js');

const temp = (id, name, extra = {}) => ({ id, meta: { name, topic_read: `obj/t/${id}`, format: '%.1f °C', ...extra } });
const door = (id, name, extra = {}) => ({ id, meta: { name, topic_read: `obj/d/${id}`, state_closed: '0', text_closed: 'Stängd', state_open: '1', text_open: 'Öppen', ...extra } });

test('the range fields and the stored string, both ways', () => {
  assert.deepEqual(toRange('-w<18,>21 -c<16,>22'), { critLow: '16', warnLow: '18', warnHigh: '21', critHigh: '22' });
  assert.equal(fromRange({ critLow: '16', warnLow: '18', warnHigh: '21', critHigh: '22' }), '-w<18,>21 -c<16,>22');
  // only some bounds, decimals with comma or point
  assert.deepEqual(toRange('-c>8.5'), { critLow: '', warnLow: '', warnHigh: '', critHigh: '8,5' });
  assert.equal(fromRange({ critLow: '', warnLow: '', warnHigh: '7,5', critHigh: '8.5' }), '-w>7.5 -c>8.5');
  assert.deepEqual(toRange(''), { critLow: '', warnLow: '', warnHigh: '', critHigh: '' });
  assert.equal(fromRange({ critLow: '', warnLow: '', warnHigh: '', critHigh: '' }), '');
  // what the four fields cannot say: two bounds on one side, <=, =, !=, or a broken string
  for (const s of ['-w<18,<17', '-w<=18', '-w=1', '-c!=0', '-x<1', '-w<abc']) assert.equal(toRange(s), null, s);
});

test('plain-language problems with the fields', () => {
  assert.deepEqual(rangeProblems({ critLow: '16', warnLow: '18', warnHigh: '21', critHigh: '22' }), []);
  assert.match(rangeProblems({ critLow: '18', warnLow: '16', warnHigh: '', critHigh: '' })[0], /Varning under bör vara högre/);
  assert.match(rangeProblems({ critLow: '', warnLow: '', warnHigh: '25', critHigh: '22' })[0], /Varning över bör vara lägre/);
  assert.match(rangeProblems({ critLow: '', warnLow: '30', warnHigh: '20', critHigh: '' })[0], /överlappar/);
  assert.match(rangeProblems({ critLow: 'x', warnLow: '', warnHigh: '', critHigh: '' })[0], /Kritiskt under är inget tal/);
});

test('a status per state, both ways', () => {
  const states = [{ key: 'closed', value: '0' }, { key: 'open', value: '1' }];
  assert.deepEqual(toStates('', states), { 0: 0, 1: 0 });
  assert.deepEqual(toStates('-w=1', states), { 0: 0, 1: 1 });
  assert.deepEqual(toStates('-w=1 -c=1', states), { 0: 0, 1: 2 });
  assert.equal(fromStates({ 0: 0, 1: 1 }), '-w=1');
  assert.equal(fromStates({ 0: 2, 1: 1 }), '-w=1 -c=0');
  assert.equal(fromStates({ 0: 0, 1: 0 }), '');
  // anything but = on the function's own values stays in Avancerat
  assert.equal(toStates('-w>0', states), null);
  assert.equal(toStates('-w=5', states), null);
});

test('limits in plain words', () => {
  assert.equal(describeLimits('-w<18,>21 -c<16,>22', temp(1, 'Kök')), 'Varning under 18 °C och över 21 °C · Kritiskt under 16 °C och över 22 °C');
  assert.equal(describeLimits('-w=1', door(2, 'Dörr')), 'Varning Öppen');
  assert.equal(describeLimits('', temp(1, 'Kök')), 'Inga gränsvärden');
  assert.equal(describeLimits('-x', temp(1, 'Kök')), 'Ogiltiga gränsvärden');
});

test('functions that can share limits: the same unit or the same states', () => {
  const fns = [temp(1, 'Kök'), temp(2, 'Hall'), { id: 3, meta: { name: 'Fukt', topic_read: 'obj/h', format: '%d %' } }, door(4, 'Entré'), door(5, 'Garage'), { id: 6, meta: { name: 'Utan topic', format: '%.1f °C' } }];
  assert.equal(limitsKind(fns[0]), 'unit:°c');
  assert.equal(limitsKind(fns[3]), 'states:0|1');
  const name = (f) => f.meta.name;
  const t = limitPeers(fns[0], fns, name);
  assert.deepEqual(t.same.map((f) => f.id), [2]);
  assert.deepEqual(t.rest.map((f) => f.id), [4, 3, 5]);
  assert.deepEqual(limitPeers(fns[3], fns, name).same.map((f) => f.id), [5]);
  // no unit and no states: nothing counts as the same
  assert.deepEqual(limitPeers({ id: 9, meta: { name: 'x', topic_read: 'obj/x' } }, fns, name).same, []);
});

test('a week of history on the scale', () => {
  const pts = Array.from({ length: 100 }, (_, i) => ({ value: 19 + (i % 10) * 0.2, min: 18.5, max: 22 + (i === 50 ? 8 : 0) }));
  const h = historyStats(pts);
  assert.equal(h.min, 18.5);
  assert.equal(h.max, 30);
  assert.ok(h.p10 >= 19 && h.p90 <= 20.8);
  assert.equal(historyStats([]), null);
  const span = scaleSpan({ critLow: '16', warnLow: '18', warnHigh: '21', critHigh: '22' }, 20.5, h);
  assert.ok(span.lo < 16 && span.hi > 30);
  assert.equal(scaleSpan({ critLow: '', warnLow: '', warnHigh: '', critHigh: '' }, null, null), null);
});

test('setpoints are told apart, a device lists the measured value and the setpoint first', async () => {
  const { isSetpoint, limitsOrder, changedLimits } = await import('../src/lib/limitsForm.js');
  const cur = { id: 1, type: 'temperature', meta: { name: 'Hall Temperatur', topic_read: 'obj/ha/climate/hall/current' } };
  const tgt = { id: 2, type: 'temperature', meta: { name: 'Hall Börvärde', topic_read: 'obj/ha/climate/hall/target' } };
  const mode = { id: 3, type: 'mode', meta: { name: 'Hall Läge', topic_read: 'obj/ha/climate/hall/mode' } };
  const level = { id: 4, type: 'dimmer', meta: { name: 'Nivå', topic_read: 'obj/x', 'dashboard.widget': 'number' } };
  const sp = { id: 5, type: 'setpoint_temperature', meta: { name: 'X', topic_read: 'obj/y' } };
  assert.equal(isSetpoint(cur), false);
  assert.equal(isSetpoint(mode), false);
  for (const f of [tgt, level, sp, { id: 6, meta: { name: 'Börvärde kök', topic_read: 'obj/z' } }]) assert.equal(isSetpoint(f), true, f.meta.name);
  assert.deepEqual(limitsOrder([mode, tgt, cur]).map((f) => f.id), [1, 2, 3]);
  // only what changed is written; an emptied field removes the limits
  const withLimits = { ...tgt, meta: { ...tgt.meta, 'dashboard.limits': '-w<18' } };
  assert.deepEqual(changedLimits([cur, withLimits, mode], { 1: '-w<18 ', 2: '', 3: '' }).map(([f, s]) => [f.id, s]), [[1, '-w<18'], [2, '']]);
  assert.deepEqual(changedLimits([cur], {}), []);
});
