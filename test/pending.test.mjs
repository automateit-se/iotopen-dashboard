import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const P = await import('../src/lib/pending.js');
const { controlTopic } = await import('../src/lib/dashboard.js');

const temp = { meta: { format: '%.1f °C', topic_read: 'obj/lora/x/target', topic_write: 'set/obj/lora/x/target' } };
const sw = { meta: { state_on: '1', state_off: '0', topic_read: 'obj/sw', topic_write: 'set/obj/sw' } };

test('how long to wait: dashboard.pending, LoRa, else 10 s', () => {
  assert.equal(P.pendingTimeout(sw), 10);
  assert.equal(P.pendingTimeout(temp), P.PENDING_LORA);
  assert.equal(P.pendingTimeout({ meta: { ...sw.meta, 'dashboard.pending': '90' } }), 90);
  assert.equal(P.pendingTimeout({ meta: { ...sw.meta, 'dashboard.pending': '0' } }), 0);
  assert.equal(P.pendingTimeout({ meta: { ...sw.meta, 'dashboard.pending': 'x' } }), 10);
  assert.equal(P.pendingTimeout({ meta: { topic_read: 'obj/floral/1' } }), 10, 'not LoRa because a word contains lora');
});

test('the same value: within what the function shows, states, on/off', () => {
  assert.equal(P.sameValue(temp, 23, 22.96), true);
  assert.equal(P.sameValue(temp, 23, 22.9), false);
  assert.equal(P.sameValue({ meta: { format: '%d %%' } }, 40, 40.4), true);
  assert.equal(P.sameValue({ meta: {} }, 40, 40.4), false);
  assert.equal(P.sameValue(sw, 1, '1'), true);
  assert.equal(P.sameValue(sw, 1, 0), false);
  assert.equal(P.sameValue({ meta: {} }, 'heat', 'heat'), true);
  // a dimmer's on/off pair whose read topic gives the level
  assert.equal(P.sameValue({ meta: {} }, 1, 80, 'onoff'), true);
  assert.equal(P.sameValue({ meta: {} }, 0, 80, 'onoff'), false);
  assert.equal(P.sameValue(sw, undefined, 1), false);
});

test('pending: a quick confirmation never shows, then waiting, then unconfirmed for a while', () => {
  const write = { value: 23, timestamp: 1000 };
  const read = { value: 21, timestamp: 900 };
  const at = (now, extra = {}) => P.pendingState(temp, { read, write, timeout: 60, now, ...extra })?.state ?? null;
  assert.equal(at(1000.5), 'grace');
  assert.equal(at(1030), 'waiting');
  assert.equal(at(1061), 'unconfirmed');
  assert.equal(at(1060 + P.UNCONFIRMED_KEEP + 1), null, 'forgotten after a while');
  // confirmed: the read shows it
  assert.equal(P.pendingState(temp, { read: { value: 23, timestamp: 1004 }, write, timeout: 60, now: 1030 }), null);
  // confirmed earlier, changed again later (e.g. by hand): not unconfirmed
  assert.equal(at(1100, { acked: 1000 }), null);
  // an older confirmation does not count for a newer write
  assert.equal(at(1030, { acked: 900 }), 'waiting');
  // 0 = the function does not report back; nothing written = nothing pending
  assert.equal(P.pendingState(temp, { read, write, timeout: 0, now: 1030 }), null);
  assert.equal(P.pendingState(temp, { read, write: null, timeout: 60, now: 1030 }), null);
  const p = P.pendingState(temp, { read, write, timeout: 60, now: 1030 });
  assert.deepEqual({ target: p.target, reported: p.reported, until: p.until }, { target: 23, reported: 21, until: 1060 });
});

test('the topic pairs: usual, dashboard.topic, and a dimmer on/off', () => {
  assert.deepEqual(P.topicPairs(sw, controlTopic), [{ kind: 'main', read: 'obj/sw', write: 'set/obj/sw' }]);
  assert.deepEqual(P.topicPairs({ meta: { ...sw.meta, topic_write_2: 'set/other', 'dashboard.topic': 'topic_write_2' } }, controlTopic)[0].write, 'set/other');
  const dim = { meta: { topic_read: 'obj/d', topic_write: 'set/obj/d', topic_read_onoff: 'obj/d/onoff', topic_write_onoff: 'set/obj/d/onoff' } };
  assert.deepEqual(P.topicPairs(dim, controlTopic), [
    { kind: 'main', read: 'obj/d', write: 'set/obj/d' },
    { kind: 'onoff', read: 'obj/d/onoff', write: 'set/obj/d/onoff' },
  ]);
  assert.deepEqual(P.topicPairs({ meta: { topic_read: 'obj/r' } }, controlTopic), [], 'read only');
});
