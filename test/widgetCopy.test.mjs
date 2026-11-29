import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const { copySeed, duplicateEntry, copyName, swipeDirection, pageAfter } = await import('../src/lib/widgetCopy.js');

test('a copy takes the look and control settings, not the name, topics or limits', () => {
  const w = {
    color: '#2a9d8f',
    icon: 'lightbulb',
    obj: { id: 1, meta: { name: 'Lampa kök', 'dashboard.nickname': 'Kök', 'dashboard.press': '1', 'dashboard.on_msg': 'on', 'dashboard.topic': 'obj/x/set', 'dashboard.limits': '-w>1', topic_read: 'obj/x' } },
    layout: { w: 2, h: 1, order: 4, page: 'p2', spark: true, label: 'x' },
  };
  const { seed, layout } = copySeed(w);
  assert.deepEqual(seed, { 'dashboard.press': '1', 'dashboard.on_msg': 'on', 'dashboard.color': '#2a9d8f', 'dashboard.icon': 'lightbulb' });
  assert.deepEqual(layout, { w: 2, h: 1, spark: true, color: '#2a9d8f' });
});

test('an extra widget is seeded from its base object and its own layout colour', () => {
  const w = { color: '#e76f51', baseObj: { id: 2, meta: { 'dashboard.press': '5' } }, obj: { id: 2, meta: {} }, layout: { color: '#e76f51', w: 1 } };
  const { seed, layout } = copySeed(w);
  assert.equal(seed['dashboard.press'], '5');
  assert.equal(layout.color, '#e76f51');
});

test('a layout-only widget is duplicated right after the original', () => {
  const lay = { version: 2, widgets: { 'n:1': { label: 'Info', order: 0, page: 'p2', text: 'Hej' }, 'l:1': { order: 1 } } };
  const out = duplicateEntry(lay, ['n:1', 'l:1'], 'n:1', 'n:2');
  assert.deepEqual(out.widgets['n:2'], { label: 'Info (kopia)', order: 1, page: 'p2', text: 'Hej' });
  assert.equal(out.widgets['l:1'].order, 2);
  assert.equal(out.widgets['n:1'].label, 'Info');
  assert.equal(lay.widgets['l:1'].order, 1, 'the input is not changed');
  // without a label nothing is added
  assert.equal(duplicateEntry(lay, ['n:1', 'l:1'], 'l:1', 'l:2').widgets['l:2'].label, undefined);
});

test('a free name for a copy', () => {
  assert.equal(copyName('Temperaturer', ['Temperaturer']), 'Temperaturer (kopia)');
  assert.equal(copyName('Temperaturer', ['Temperaturer', 'Temperaturer (kopia)']), 'Temperaturer (kopia 2)');
  assert.equal(copyName('T', ['T (kopia)', 'T (kopia 2)']), 'T (kopia 3)');
});

test('a swipe sideways changes page, scrolling and short or slow moves do not', () => {
  const s = { x: 300, y: 200, t: 0 };
  assert.equal(swipeDirection(s, { x: 150, y: 210, t: 300 }), 1);
  assert.equal(swipeDirection(s, { x: 420, y: 190, t: 300 }), -1);
  assert.equal(swipeDirection(s, { x: 280, y: 200, t: 100 }), 0, 'too short');
  assert.equal(swipeDirection(s, { x: 150, y: 330, t: 300 }), 0, 'mostly up and down');
  assert.equal(swipeDirection(s, { x: 100, y: 200, t: 2000 }), 0, 'too slow');
  assert.equal(swipeDirection(null, { x: 0, y: 0, t: 0 }), 0);
});

test('the next and previous page, without wrapping around', () => {
  const pages = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(pageAfter(pages, 'a', 1), 'b');
  assert.equal(pageAfter(pages, 'b', -1), 'a');
  assert.equal(pageAfter(pages, 'c', 1), null);
  assert.equal(pageAfter(pages, 'a', -1), null);
  assert.equal(pageAfter(pages, 'x', 1), null);
});
