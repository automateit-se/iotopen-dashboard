import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// a WebSocket that the test drives: open, answer CONNACK / PINGRESP, or go silent
const sockets = [];
class FakeWs {
  constructor() {
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    sockets.push(this);
  }
  send(b) {
    this.sent.push(b[0]);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  rx(bytes) {
    this.onmessage?.({ data: new Uint8Array(bytes).buffer });
  }
}
globalThis.WebSocket = FakeWs;
globalThis.window ??= { location: { href: 'http://localhost/' } }; // config.js reads it on import
const { createMqtt } = await import('../src/api/mqtt.js');

const PINGREQ = 0xc0;
const connack = [0x20, 2, 0, 0];
const pingresp = [0xd0, 0];

function start() {
  sockets.length = 0;
  const states = [];
  const c = createMqtt({ url: 'ws://x/mqtt', token: 't', onMessage: () => {}, onState: (s) => states.push(s), keepAlive: 60 });
  sockets[0].open();
  sockets[0].rx(connack);
  return { c, states };
}

test('mqtt: a healthy connection stays, pinged every half keep-alive', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const { c, states } = start();
  for (let i = 0; i < 6; i++) {
    mock.timers.tick(30000);
    sockets[0].rx(pingresp);
  }
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].sent.filter((b) => b === PINGREQ).length, 6);
  assert.deepEqual(states, ['connecting', 'live']);
  c.close();
  mock.timers.reset();
});

test('mqtt: no answer for a keep-alive (a dead socket that never closes) -> a new connection', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const { c, states } = start();
  mock.timers.tick(30000); // ping, no answer
  mock.timers.tick(30000); // 60 s silent: not yet more than a keep-alive
  assert.equal(sockets.length, 1);
  mock.timers.tick(30000); // 90 s: dropped
  assert.equal(sockets[0].closed, true);
  assert.equal(states.at(-1), 'connecting');
  mock.timers.tick(1000); // reconnect after the first back-off
  assert.equal(sockets.length, 2);
  sockets[1].open();
  sockets[1].rx(connack);
  assert.equal(states.at(-1), 'live');
  c.close();
  mock.timers.reset();
});

test('mqtt: a check (back from sleep) pings, and reconnects at once without an answer', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const { c } = start();
  // answered: nothing happens
  c.check();
  sockets[0].rx(pingresp);
  mock.timers.tick(5000);
  assert.equal(sockets.length, 1);
  // silent: dropped after 5 s and connected again
  c.check();
  mock.timers.tick(5000);
  assert.equal(sockets[0].closed, true);
  mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  c.close();
  mock.timers.reset();
});
