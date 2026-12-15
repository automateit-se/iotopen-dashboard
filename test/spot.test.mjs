import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'Europe/Stockholm';
const { hourTicks, dayStart, periodsOf, hourly, withCosts, periodAt, levels, cheapest, dayStats, formatPrice, clock } = await import('../src/lib/spot.js');

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime() / 1000;
// a made-up day of quarters: cheap at night, dear at 08 and 18
const quarters = (y, mo, d) => {
  const out = [];
  for (let t = at(y, mo, d); t < at(y, mo, d + 1); t += 900) {
    const h = new Date(t * 1000).getHours();
    out.push({ ts: t, value: h < 6 ? 0.2 + h * 0.01 : h === 8 || h === 18 ? 2.5 : 1 });
  }
  return out;
};

test('local days, also when summer time starts and ends', () => {
  assert.equal(dayStart(at(2026, 12, 16, 14, 5)), at(2026, 12, 16));
  assert.equal(dayStart(at(2026, 12, 16, 14), 1), at(2026, 12, 17));
  assert.equal(dayStart(at(2026, 3, 29, 12), 1) - dayStart(at(2026, 3, 29, 12)), 23 * 3600);
  assert.equal(dayStart(at(2026, 10, 25, 12), 1) - dayStart(at(2026, 10, 25, 12)), 25 * 3600);
});

test('periods: sorted, one per timestamp, as long as the step', () => {
  const p = periodsOf([{ ts: 1800, value: '2' }, { ts: 0, value: 1 }, { ts: 900, value: 5 }, { ts: 900, value: 1.5 }, { ts: 2700, value: 'x' }]);
  assert.deepEqual(p, [
    { ts: 0, len: 900, value: 1 },
    { ts: 900, len: 900, value: 1.5 },
    { ts: 1800, len: 900, value: 2 },
  ]);
  // hourly prices, with a gap of a day: the period before the gap keeps one hour
  const h = periodsOf([{ ts: 0, value: 1 }, { ts: 3600, value: 2 }, { ts: 90000, value: 3 }]);
  assert.deepEqual(h.map((x) => x.len), [3600, 3600, 3600]);
  assert.deepEqual(periodsOf([]), []);
});

test('hourly means of quarters', () => {
  const p = periodsOf([0, 1, 2, 3, 4].map((i) => ({ ts: i * 900, value: i })));
  assert.deepEqual(hourly(p), [
    { ts: 0, len: 3600, value: 1.5 },
    { ts: 3600, len: 3600, value: 4 },
  ]);
});

test('surcharge and VAT', () => {
  assert.equal(withCosts(1), 1);
  assert.ok(Math.abs(withCosts(1, { extra: 10, vat: true }) - 1.375) < 1e-12);
  assert.ok(Math.abs(withCosts(-0.2, { vat: true }) - -0.25) < 1e-12);
});

test('the period of a time', () => {
  const p = periodsOf(quarters(2026, 12, 16));
  assert.equal(p.length, 96);
  assert.equal(periodAt(p, at(2026, 12, 16, 8, 20)).ts, at(2026, 12, 16, 8, 15));
  assert.equal(periodAt(p, at(2026, 12, 17, 0, 0)), null);
});

test('levels: cheapest and dearest third of each day; a flat day is normal', () => {
  const p = periodsOf([...quarters(2026, 12, 16), ...[0, 1, 2, 3].map((i) => ({ ts: at(2026, 12, 17) + i * 900, value: 1 + i * 0.001 }))]);
  const l = levels(p);
  assert.equal(l[0], 'low'); // 00:00, 0.20
  assert.equal(l[8 * 4], 'high'); // 08:00
  assert.equal(l[12 * 4], 'mid'); // noon, 1.00
  assert.deepEqual(l.slice(96), ['mid', 'mid', 'mid', 'mid']);
});

test('the cheapest stretch from now on', () => {
  const p = periodsOf([...quarters(2026, 12, 16), ...quarters(2026, 12, 17)]);
  // from 14:05 today the cheapest 3 hours are tomorrow 00-03
  const b = cheapest(p, at(2026, 12, 16, 14, 5), 3);
  assert.equal(b.from, at(2026, 12, 17, 0));
  assert.equal(b.to, at(2026, 12, 17, 3));
  assert.ok(Math.abs(b.mean - 0.21) < 1e-9);
  // the period holding "now" may start the stretch
  assert.equal(cheapest(p, at(2026, 12, 17, 0, 10), 1).from, at(2026, 12, 17, 0));
  // not enough left
  assert.equal(cheapest(p, at(2026, 12, 17, 22), 3), null);
  assert.equal(cheapest(p, 0, 0), null);
});

test('a stretch does not jump over a gap', () => {
  const p = periodsOf([
    { ts: 0, value: 0 },
    { ts: 3600, value: 0 },
    { ts: 3 * 3600, value: 5 },
    { ts: 4 * 3600, value: 5 },
  ]);
  // 0-2 h is cheap; 1-2 h and 3-4 h are not neighbours
  assert.deepEqual(cheapest(p, 0, 2), { from: 0, to: 7200, mean: 0 });
  assert.equal(cheapest(p, 3600, 2).from, 3 * 3600);
});

test('day statistics', () => {
  const p = periodsOf(quarters(2026, 12, 16));
  const s = dayStats(p, at(2026, 12, 16), at(2026, 12, 17));
  assert.equal(s.min, 0.2);
  assert.equal(s.max, 2.5);
  assert.equal(dayStats(p, at(2026, 12, 18), at(2026, 12, 19)), null);
});

test('prices and times as text', () => {
  assert.equal(formatPrice(1.2345), '123 öre');
  assert.equal(formatPrice(0.0512), '5,1 öre');
  assert.equal(formatPrice(-0.0084), '−0,8 öre');
  assert.equal(formatPrice(1.2345, 'kr'), '1,23 kr');
  assert.equal(formatPrice(NaN), '–');
  assert.equal(clock(at(2026, 12, 16, 7, 5)), '07:05');
});

test('hours along the chart, tomorrow marked', () => {
  const two = hourTicks(at(2026, 12, 16), at(2026, 12, 18));
  assert.deepEqual(two.map((t) => t.label), ['06', '12', '18', 'imorgon', '06', '12', '18']);
  assert.equal(two[3].ts, at(2026, 12, 17));
  assert.deepEqual(hourTicks(at(2026, 12, 16), at(2026, 12, 18), true).map((t) => t.label), ['12', 'imorgon', '12']);
  assert.deepEqual(hourTicks(at(2026, 12, 16), at(2026, 12, 17)).map((t) => t.label), ['03', '06', '09', '12', '15', '18', '21']);
  // the night summer time starts: 06 is still 06 on the clock
  assert.equal(hourTicks(at(2026, 3, 29), at(2026, 3, 31))[0].ts, at(2026, 3, 29, 6));
});
