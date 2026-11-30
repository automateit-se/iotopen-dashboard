// Pending ("väntande"): the time from a value being sent to a function's write topic until the function reports
// it on its read topic. Slow dimmers, gates, blinds and LoRa devices that only listen when they send take a while;
// a device that never answers should be visible.

import { isOn, stateFor } from './format.js';
//
// It is worked out from the latest value of both topics (IoT Open keeps both, and MQTT brings both), so every
// viewer sees the same, also for commands from schedules, rules or other systems:
//   - the same value on both                  -> nothing to wait for
//   - a write the read has confirmed since    -> nothing (it may have changed again later, e.g. by hand)
//   - otherwise, within the function's time   -> waiting (shown after a short grace, so a fast switch shows nothing)
//   - after it, for a while                   -> unconfirmed: ordered one value, reports another

/** Function metadata: seconds to wait for the confirmation; 0 = the function does not report back. */
export const PENDING_META = 'dashboard.pending';
/** Default wait, and the one for LoRa devices (they only take commands when they send themselves). */
export const PENDING_DEFAULT = 10;
export const PENDING_LORA = 1200;
/** Nothing is shown before this many seconds, so a quick confirmation never flickers. */
export const PENDING_GRACE = 1.5;
/** How long an unconfirmed command stays visible after its time ran out. */
export const UNCONFIRMED_KEEP = 3600;

/** Seconds to wait for a function's confirmation: dashboard.pending, else LoRa or the default. */
export function pendingTimeout(fn) {
  const raw = String(fn?.meta?.[PENDING_META] ?? '').trim().replace(',', '.');
  if (raw !== '' && Number.isFinite(Number(raw)) && Number(raw) >= 0) return Number(raw);
  const topics = `${fn?.meta?.topic_read || ''} ${fn?.meta?.topic_write || ''}`;
  return /(^|\/)lora(\/|$)/i.test(topics) || /lora/i.test(String(fn?.type || '')) ? PENDING_LORA : PENDING_DEFAULT;
}

/** Decimals the function shows (format "%.1f" -> 1), or null when it has none. */
export function decimalsOf(fn) {
  const m = /%[-+ 0#]*\d*\.(\d+)[fe]/i.exec(String(fn?.meta?.format || ''));
  if (m) return Number(m[1]);
  return /%[-+ 0#]*\d*[di]/.test(String(fn?.meta?.format || '')) ? 0 : null;
}

/**
 * Whether two values are the same for the function: on/off for a dimmer's on/off pair (its read topic may give the
 * level), the same state_<x> for a function with states, numbers within what it shows, else exactly.
 */
export function sameValue(fn, a, b, kind = 'main') {
  if (a === undefined || a === null || b === undefined || b === null) return false;
  if (kind === 'onoff') return isOn(fn, a) === isOn(fn, b);
  const sa = stateFor(fn, a);
  const sb = stateFor(fn, b);
  if (sa && sb) return sa.key === sb.key;
  const x = Number(a);
  const y = Number(b);
  if (Number.isFinite(x) && Number.isFinite(y) && String(a).trim() !== '' && String(b).trim() !== '') {
    const d = decimalsOf(fn);
    return d === null ? Math.abs(x - y) < 1e-9 : Math.abs(x - y) < 0.5 * 10 ** -d + 1e-9;
  }
  return String(a).trim() === String(b).trim();
}

/**
 * The pending state of one read/write pair, or null when nothing is pending:
 * { state: 'grace' | 'waiting' | 'unconfirmed', target, sentAt, reported, until } (until = when the state ends by
 * itself). 'grace' is not shown.
 * read, write: the latest { value, timestamp } of each topic (timestamp in seconds); acked: the time of a write the
 * read has confirmed since (or null).
 */
export function pendingState(fn, { read, write, kind = 'main', acked = null, timeout = pendingTimeout(fn), now = Date.now() / 1000 }) {
  if (!write || write.value === undefined || !(timeout > 0)) return null;
  const sent = Number(write.timestamp) || 0;
  if (acked !== null && acked >= sent) return null;
  if (read && sameValue(fn, read.value, write.value, kind)) return null;
  const age = now - sent;
  if (age > timeout + UNCONFIRMED_KEEP) return null;
  // 'grace': just sent, not shown yet (a quick confirmation never flickers); 'waiting' until the time runs out
  const state = age < PENDING_GRACE ? 'grace' : age < timeout ? 'waiting' : 'unconfirmed';
  const until = state === 'grace' ? sent + PENDING_GRACE : state === 'waiting' ? sent + timeout : sent + timeout + UNCONFIRMED_KEEP;
  return { state, target: write.value, sentAt: sent, reported: read ? read.value : undefined, until };
}

/** The read/write topic pairs of a function: the usual one, and the on/off pair of a dimmer. */
export function topicPairs(fn, controlTopic) {
  const m = fn?.meta || {};
  const pairs = [];
  const usual = m.topic_write || m.topic_set || '';
  // dashboard.topic redirects the switch: the level of a dimmer, or the function's own write topic otherwise
  const write = m.topic_write_onoff ? usual : controlTopic(fn, usual);
  if (m.topic_read && write) pairs.push({ kind: 'main', read: m.topic_read, write });
  if (m.topic_write_onoff) pairs.push({ kind: 'onoff', read: m.topic_read_onoff || m.topic_read, write: controlTopic(fn, m.topic_write_onoff) });
  return pairs;
}

/** "13:43" for today, else "30 nov 13:43". */
export function sentText(ts, now = Date.now() / 1000) {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  return new Date(now * 1000).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })} ${time}`;
}
