// Schedules: IoT Open's own (/api/v2/schedule/<installation>), run by the edge app Schemaläggare
// (github.com/automateit-se/edge-app-scheduler) with the executor "automateit": in the installation's local time,
// summer and winter time included, and also without internet. One IoT Open schedule is one value to one topic at one
// time (cron fields); the widget shows a function's schedules as rows "days, time -> value".

/** The executor the edge app Schemaläggare runs. */
export const EXECUTOR = 'automateit';
/** The edge app's status function (0 running, 1 paused: time not known, 2 running from its saved copy). */
export const SCHEDULER_TYPE = 'scheduler_status';
export const SCHEDULER_URL = 'https://github.com/automateit-se/edge-app-scheduler#readme';

/** Days in the order they are shown (Monday first), cron numbers (0 = Sunday). */
export const DAYS = [
  [1, 'Mån'],
  [2, 'Tis'],
  [3, 'Ons'],
  [4, 'Tor'],
  [5, 'Fre'],
  [6, 'Lör'],
  [0, 'Sön'],
];
export const WEEKDAYS = [1, 2, 3, 4, 5];
export const WEEKEND = [6, 0];
export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 0];

const bare = (t) => String(t || '').replace(/^\d+\//, '');
const num = (s) => (/^\d+$/.test(String(s ?? '').trim()) ? Number(s) : null);

/**
 * Days of week from a cron field as a sorted list (Monday first), or null when it is more than a plain list or range
 * (steps, out of range). '*' and '' = every day.
 */
export function parseDays(field) {
  const s = String(field ?? '*').replace(/\s/g, '');
  if (s === '' || s === '*') return [...ALL_DAYS];
  const set = new Set();
  for (const part of s.split(',')) {
    const m = /^(\d)(?:-(\d))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a > 7 || b > 7 || a > b) return null;
    for (let d = a; d <= b; d++) set.add(d % 7);
  }
  return ALL_DAYS.filter((d) => set.has(d));
}

/** The cron field for a list of days: '*' for all, else a comma list (0 = Sunday). */
export function daysField(days) {
  const set = new Set(days);
  if (ALL_DAYS.every((d) => set.has(d))) return '*';
  return [...set].sort((a, b) => a - b).join(',');
}

/** The days in words: "Alla dagar", "Vardagar", "Helg", "Mån-Ons, Fre". */
export function daysText(days) {
  const set = new Set(days || []);
  if (!set.size) return 'Inga dagar';
  if (ALL_DAYS.every((d) => set.has(d))) return 'Alla dagar';
  if (set.size === 5 && WEEKDAYS.every((d) => set.has(d))) return 'Vardagar';
  if (set.size === 2 && WEEKEND.every((d) => set.has(d))) return 'Helg';
  // runs of consecutive days in the order Monday to Sunday
  const order = DAYS.map(([d]) => d);
  const parts = [];
  let i = 0;
  while (i < order.length) {
    if (!set.has(order[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < order.length && set.has(order[j + 1])) j++;
    const name = (k) => DAYS[k][1];
    parts.push(j - i >= 2 ? `${name(i)}-${name(j)}` : j > i ? `${name(i)}, ${name(j)}` : name(i));
    i = j + 1;
  }
  return parts.join(', ');
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * A function's schedules as rows: { id, days, time "06:30", value, active, simple, raw }. simple = the widget can
 * edit it (one minute, one hour, every day of month and month, days as a list); others are shown as their cron fields.
 * Only the given executor's schedules on the function's write topic, sorted by time.
 */
export function scheduleRows(schedules, topic, executor = EXECUTOR) {
  const t = bare(topic);
  return (schedules || [])
    .filter((s) => (s.executor || '') === executor && bare(s.topic) === t && t)
    .map((s) => {
      const minute = num(s.minute);
      const hour = num(s.hour);
      const days = parseDays(s.day_of_week);
      const simple = minute !== null && minute < 60 && hour !== null && hour < 24 && days !== null && ['*', ''].includes(String(s.day_of_month ?? '*').trim()) && ['*', ''].includes(String(s.month ?? '*').trim());
      return {
        id: s.id,
        days: days || [],
        time: simple ? `${pad(hour)}:${pad(minute)}` : '',
        value: s.value,
        active: s.active !== false,
        simple,
        cron: `${s.minute ?? '*'} ${s.hour ?? '*'} ${s.day_of_month ?? '*'} ${s.month ?? '*'} ${s.day_of_week ?? '*'}`,
        raw: s,
      };
    })
    .sort((a, b) => (a.simple === b.simple ? a.time.localeCompare(b.time) || daysField(a.days).localeCompare(daysField(b.days)) : a.simple ? -1 : 1));
}

/** The IoT Open schedule for an edited row. */
export function rowSchedule(row, topic, executor = EXECUTOR) {
  const [h, m] = String(normalizeTime(row.time) ?? row.time).split(':').map(Number);
  return {
    ...(row.raw || {}),
    active: row.active !== false,
    executor,
    topic: bare(topic),
    value: Number(row.value),
    minute: String(m),
    hour: String(h),
    day_of_week: daysField(row.days),
    day_of_month: '*',
    month: '*',
  };
}

/**
 * A time as typed, in 24-hour form "HH:MM", or null: "6:30", "6.30", "630", "0630", "18" (18:00), "18,5" is not a
 * time. The browser's own time field follows its language (AM/PM in English), so the editor has a text field.
 */
export function normalizeTime(text) {
  const s = String(text ?? '')
    .trim()
    .replace(/[.,;h ]/gi, ':');
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** What is wrong with an edited row, in words, or ''. */
export function rowProblem(row) {
  if (!row.simple) return '';
  if (!normalizeTime(row.time)) return 'Ange en tid med 24 timmar, t.ex. 06:30 eller 18:00.';
  if (!row.days?.length) return 'Välj minst en dag.';
  if (row.value === '' || row.value === null || row.value === undefined || !Number.isFinite(Number(String(row.value).replace(',', '.')))) return 'Ange ett värde.';
  return '';
}

/**
 * What saving the edited rows means for IoT Open: { create: [schedule], update: [schedule], remove: [id] }.
 * Rows without an id are new; rows that disappeared are removed; rows whose schedule differs are updated.
 */
export function scheduleChanges(before, after, topic, executor = EXECUTOR) {
  const key = (s) => JSON.stringify([s.active !== false, Number(s.value), String(s.minute), String(s.hour), String(s.day_of_week), String(s.day_of_month ?? '*'), String(s.month ?? '*'), bare(s.topic)]);
  const old = new Map(before.map((r) => [r.id, r]));
  const kept = new Set();
  const create = [];
  const update = [];
  for (const row of after) {
    if (row.id === undefined || row.id === null || !old.has(row.id)) {
      create.push(rowSchedule({ ...row, raw: undefined }, topic, executor));
      continue;
    }
    kept.add(row.id);
    const next = row.simple ? rowSchedule(row, topic, executor) : { ...row.raw, active: row.active !== false };
    if (key(next) !== key(old.get(row.id).raw)) update.push(next);
  }
  const remove = before.filter((r) => !kept.has(r.id)).map((r) => r.id);
  return { create, update, remove };
}

/**
 * The next time a row runs after `now` (a Date, the installation's local time is assumed to be the browser's):
 * { row, at: Date } for the soonest active simple row, or null.
 */
export function nextRun(rows, now = new Date()) {
  let best = null;
  for (const row of rows) {
    if (!row.simple || !row.active || !row.days.length) continue;
    const [h, m] = row.time.split(':').map(Number);
    for (let add = 0; add <= 7; add++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + add, h, m, 0, 0);
      if (d <= now || !row.days.includes(d.getDay())) continue;
      if (!best || d < best.at) best = { row, at: d };
      break;
    }
  }
  return best;
}

/** "i dag 22:00", "i morgon 06:30", "fre 06:30". */
export function whenText(at, now = new Date()) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(at) - day(now)) / 86400000);
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  if (diff === 0) return `i dag ${time}`;
  if (diff === 1) return `i morgon ${time}`;
  return `${DAYS.find(([d]) => d === at.getDay())[1].toLowerCase()} ${time}`;
}

/** The scheduler's status from its function's latest value: { level: 'ok' | 'warn' | 'missing', text, detail }. */
export function schedulerState(fn, v) {
  if (!fn) return { level: 'missing', text: 'Schemaläggaren saknas på installationen', detail: 'Scheman i den här widgeten körs av edge-appen Schemaläggare på installationens gateway. Installera den, så körs de i lokal tid och även utan internet.' };
  const detail = v?.msg || '';
  const n = Number(v?.value);
  if (!v) return { level: 'warn', text: 'Schemaläggaren har inte rapporterat', detail: 'Edge-appen finns men har inte skickat sin status. Är den igång?' };
  if (n === 1) return { level: 'warn', text: 'Pausad: tiden är inte känd', detail };
  if (n === 2) return { level: 'warn', text: 'Igång med sparade scheman', detail };
  return { level: 'ok', text: 'Schemaläggaren igång', detail };
}

// ---- the gateway's time, on request (edge app Schemaläggare 0.2.0) ---------------------------------------------

/** The question (any message, its msg an id the answer repeats) and the answer (not retained). */
export const TIME_ASK = 'cmd/automateit/scheduler/time';
export const TIME_REPLY = 'obj/automateit/scheduler/time';
/** How long to wait for the answer. */
export const TIME_WAIT_MS = 10000;

/**
 * The edge app's answer: { id, gateway (unix seconds with ms), zone, offset (minutes), summer, trusted, state, text },
 * or null when it is not one. msg = "<id>;<zone>;<offset>;<summer 1/0>;<trusted 1/0>;<state>;<text>".
 */
export function parseTimeAnswer(payload) {
  const value = Number(payload?.value);
  const parts = String(payload?.msg ?? '').split(';');
  if (!Number.isFinite(value) || parts.length < 7) return null;
  const [id, zone, offset, summer, trusted, state, ...text] = parts;
  return { id, gateway: value, zone, offset: Number(offset) || 0, summer: summer === '1', trusted: trusted === '1', state, text: text.join(';') };
}

/**
 * What to show: { time "18:42:07" (the gateway's wall clock), zone "vintertid, UTC+1", diff in ms (the gateway's
 * clock minus this device's, the round trip taken off: the answer was given halfway), diffText }.
 * sent, received: this device's clock (ms) when the question left and the answer came.
 */
export function timeView(a, sent, received) {
  // Schemaläggare 0.2.0 sent seconds / 1000 on gateways where edge:time() gives seconds: a value that is right when
  // scaled by 1000 (or one in milliseconds) is read so. A value far from this device's clock either way is shown as
  // it is: a clock that is not set (1970) is worth seeing.
  const mid = (sent + received) / 2;
  const gateway = [a.gateway, a.gateway * 1000, a.gateway / 1000].find((g) => Math.abs(g * 1000 - mid) < 86400000) ?? a.gateway;
  a = { ...a, gateway };
  const wall = new Date(a.gateway * 1000 + a.offset * 60000);
  const p = (n) => String(n).padStart(2, '0');
  const sign = a.offset < 0 ? '-' : '+';
  const h = Math.floor(Math.abs(a.offset) / 60);
  const m = Math.abs(a.offset) % 60;
  const utc = a.offset === 0 ? 'UTC' : `UTC${sign}${h}${m ? `:${p(m)}` : ''}`;
  const zone = a.zone === 'UTC' ? 'UTC' : `${a.summer ? 'sommartid' : 'vintertid'}, ${utc}`;
  const diff = Math.round(a.gateway * 1000 - mid);
  const abs = Math.abs(diff);
  const sg = diff > 0 ? '+' : '−';
  const diffText =
    abs < 1000
      ? 'mindre än 1 s'
      : abs < 120000
        ? `${sg}${Math.round(abs / 1000)} s`
        : abs < 7200000
          ? `${sg}${Math.round(abs / 60000)} min`
          : abs < 172800000
            ? `${sg}${Math.round(abs / 3600000)} h`
            : abs < 730 * 86400000
              ? `${sg}${Math.round(abs / 86400000)} dygn`
              : `${sg}${Math.round(abs / (365.25 * 86400000))} år`;
  // more than half a day apart: the date matters too
  const time = `${p(wall.getUTCHours())}:${p(wall.getUTCMinutes())}:${p(wall.getUTCSeconds())}`;
  return { time: abs > 43200000 ? `${wall.getUTCFullYear()}-${p(wall.getUTCMonth() + 1)}-${p(wall.getUTCDate())} ${time}` : time, date: `${wall.getUTCFullYear()}-${p(wall.getUTCMonth() + 1)}-${p(wall.getUTCDate())}`, zone, diff, diffText, roundTrip: received - sent };
}
