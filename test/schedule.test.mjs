import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const S = await import('../src/lib/schedule.js');

const T = 'set/obj/test/target';
const sched = (id, f) => ({ id, active: true, executor: 'automateit', topic: T, value: 21, minute: '30', hour: '6', day_of_month: '*', month: '*', day_of_week: '1,2,3,4,5', ...f });

test('days: cron field to a list (Monday first) and back, in words', () => {
  assert.deepEqual(S.parseDays('*'), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(S.parseDays('1-5'), [1, 2, 3, 4, 5]);
  assert.deepEqual(S.parseDays('0,6'), [6, 0]);
  assert.deepEqual(S.parseDays('7'), [0], 'Sunday is 7 too');
  assert.equal(S.parseDays('*/2'), null);
  assert.equal(S.parseDays('8'), null);
  assert.equal(S.daysField([1, 2, 3, 4, 5, 6, 0]), '*');
  assert.equal(S.daysField([0, 6]), '0,6');
  assert.equal(S.daysText([1, 2, 3, 4, 5]), 'Vardagar');
  assert.equal(S.daysText([6, 0]), 'Helg');
  assert.equal(S.daysText(S.ALL_DAYS), 'Alla dagar');
  assert.equal(S.daysText([1, 2, 3, 5]), 'Mån-Ons, Fre');
  assert.equal(S.daysText([1, 3]), 'Mån, Ons');
  assert.equal(S.daysText([6]), 'Lör');
  assert.equal(S.daysText([]), 'Inga dagar');
});

test('rows: the function topic and the edge app executor only, simple ones editable, sorted by time', () => {
  const list = [
    sched(1, { minute: '0', hour: '22', day_of_week: '*', value: 18 }),
    sched(2, {}),
    sched(3, { executor: 'server' }),
    sched(4, { topic: 'set/obj/other' }),
    sched(5, { topic: `5001/${T}`, minute: '*/15', hour: '*' }),
  ];
  const rows = S.scheduleRows(list, T);
  assert.deepEqual(rows.map((r) => r.id), [2, 1, 5]);
  assert.equal(rows[0].time, '06:30');
  assert.deepEqual(rows[0].days, [1, 2, 3, 4, 5]);
  assert.equal(rows[2].simple, false, 'every 15 minutes is shown as cron');
  assert.equal(rows[2].cron, '*/15 * * * 1,2,3,4,5');
});

test('an edited row becomes an IoT Open schedule for the edge app', () => {
  const s = S.rowSchedule({ time: '07:05', days: [6, 0], value: '19.5', active: true }, `5001/${T}`);
  assert.deepEqual({ ...s }, { active: true, executor: 'automateit', topic: T, value: 19.5, minute: '5', hour: '7', day_of_week: '0,6', day_of_month: '*', month: '*' });
});

test('problems with a row, in words', () => {
  assert.equal(S.rowProblem({ simple: true, time: '25:00', days: [1], value: 1 }), 'Ange en tid med 24 timmar, t.ex. 06:30 eller 18:00.');
  assert.equal(S.rowProblem({ simple: true, time: '06:30', days: [], value: 1 }), 'Välj minst en dag.');
  assert.equal(S.rowProblem({ simple: true, time: '06:30', days: [1], value: 'varmt' }), 'Ange ett värde.');
  assert.equal(S.rowProblem({ simple: true, time: '06:30', days: [1], value: '19,5' }), '');
  assert.equal(S.rowProblem({ simple: false }), '', 'advanced rows are not edited here');
});

test('saving: new rows are created, changed ones updated, missing ones removed, untouched ones left', () => {
  const before = S.scheduleRows([sched(1, {}), sched(2, { minute: '0', hour: '22', day_of_week: '*', value: 18 }), sched(3, { minute: '0', hour: '12' })], T);
  const after = [
    { ...before[0] }, // 06:30 untouched
    { ...before[2], value: 17 }, // 22:00 changed
    { id: undefined, simple: true, active: true, time: '08:00', days: [6, 0], value: 21 },
  ];
  const c = S.scheduleChanges(before, after, T);
  assert.deepEqual(c.remove, [3]);
  assert.deepEqual(c.update.map((s) => [s.id, s.value]), [[2, 17]]);
  assert.deepEqual(c.create.map((s) => [s.hour, s.minute, s.day_of_week, s.value]), [['8', '0', '0,6', 21]]);
  // an advanced row: only active can change
  const adv = S.scheduleRows([sched(9, { minute: '*/15' })], T);
  const c2 = S.scheduleChanges(adv, [{ ...adv[0], active: false }], T);
  assert.equal(c2.update[0].minute, '*/15');
  assert.equal(c2.update[0].active, false);
});

test('the next change: soonest active row after now', () => {
  const rows = S.scheduleRows([sched(1, {}), sched(2, { minute: '0', hour: '22', day_of_week: '*', value: 18 }), sched(3, { minute: '0', hour: '23', active: false })], T);
  const wed = new Date(2026, 11, 2, 12, 0); // a Wednesday
  const n = S.nextRun(rows, wed);
  assert.equal(n.row.id, 2);
  assert.equal(S.whenText(n.at, wed), 'i dag 22:00');
  const late = new Date(2026, 11, 4, 23, 0); // Friday 23:00: Saturday 22:00 before Monday 06:30
  assert.equal(S.whenText(S.nextRun(rows, late).at, late), 'i morgon 22:00');
  const weekdaysOnly = S.scheduleRows([sched(1, {})], T);
  assert.equal(S.whenText(S.nextRun(weekdaysOnly, late).at, late), 'mån 06:30');
  assert.equal(S.nextRun([], late), null);
});

test('the scheduler status', () => {
  assert.equal(S.schedulerState(null).level, 'missing');
  assert.equal(S.schedulerState({}, null).level, 'warn');
  assert.equal(S.schedulerState({}, { value: 0, msg: 'x' }).text, 'Schemaläggaren igång');
  assert.equal(S.schedulerState({}, { value: 1 }).text, 'Pausad: tiden är inte känd');
  assert.equal(S.schedulerState({}, { value: 2 }).level, 'warn');
});

test("the gateway's time: the answer read, its wall clock, zone and difference", () => {
  const a = S.parseTimeAnswer({ value: Date.UTC(2026, 11, 2, 17, 42, 7) / 1000 + 0.5, msg: 'q1;Europe/Stockholm;60;0;1;synced;Tiden är synkad (NTP)' });
  assert.deepEqual({ ...a, gateway: undefined }, { id: 'q1', gateway: undefined, zone: 'Europe/Stockholm', offset: 60, summer: false, trusted: true, state: 'synced', text: 'Tiden är synkad (NTP)' });
  const sent = a.gateway * 1000 - 1500 - 200; // the device is 1.5 s behind the gateway, and the answer took 400 ms
  const v = S.timeView(a, sent, sent + 400);
  assert.equal(v.time, '18:42:07');
  assert.equal(v.zone, 'vintertid, UTC+1');
  assert.equal(v.diff, 1500);
  assert.equal(v.diffText, '+2 s');
  assert.equal(S.timeView({ ...a, summer: true, offset: 120 }, a.gateway * 1000, a.gateway * 1000).zone, 'sommartid, UTC+2');
  assert.equal(S.timeView(a, a.gateway * 1000 + 300, a.gateway * 1000 + 300).diffText, 'mindre än 1 s');
  assert.equal(S.timeView(a, a.gateway * 1000 + 3600000, a.gateway * 1000 + 3600000).diffText, '−60 min');
  assert.equal(S.parseTimeAnswer({ value: 'x', msg: 'a;b;c;d;e;f;g' }), null);
  assert.equal(S.parseTimeAnswer({ value: 1, msg: 'too;few' }), null);
});

test("the gateway's time: seconds/1000 or milliseconds read right, a clock that is not set shown as it is", () => {
  const now = Date.UTC(2026, 11, 2, 18, 54, 21);
  const msg = 'q;Europe/Stockholm;60;0;1;continuing;x';
  // Schemaläggare 0.2.0 on a gateway whose edge:time() gives seconds
  const bug = S.timeView(S.parseTimeAnswer({ value: now / 1e6, msg }), now, now);
  assert.equal(bug.time, '19:54:21');
  assert.equal(bug.diffText, 'mindre än 1 s');
  const ms = S.timeView(S.parseTimeAnswer({ value: now + 2000, msg }), now, now);
  assert.equal(ms.diffText, '+2 s');
  // a clock that is not set: 1970, with the date and the difference in years
  const unset = S.timeView(S.parseTimeAnswer({ value: 86400 * 20 + 3600, msg }), now, now);
  assert.equal(unset.time, '1970-01-21 02:00:00');
  assert.equal(unset.diffText, '−57 år');
  const days = S.timeView(S.parseTimeAnswer({ value: now / 1000 - 3 * 86400, msg }), now, now);
  assert.equal(days.diffText, '−3 dygn');
});

test('times are typed in 24 hours, in a few ways', () => {
  for (const [typed, time] of [['06:30', '06:30'], ['6:30', '06:30'], ['6.30', '06:30'], ['630', '06:30'], ['0630', '06:30'], ['18', '18:00'], [' 7 ', '07:00'], ['23:59', '23:59'], ['0', '00:00'], ['18h30', '18:30']]) {
    assert.equal(S.normalizeTime(typed), time, typed);
  }
  for (const bad of ['24:00', '12:60', '6:3', '6:30 PM', 'abc', '', '12345', '18,5']) assert.equal(S.normalizeTime(bad), null, bad);
  // a row with a time typed short is saved in full
  const s = S.rowSchedule({ time: '630', days: [1], value: 21, active: true }, 'set/x');
  assert.deepEqual([s.hour, s.minute], ['6', '30']);
});
