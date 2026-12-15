import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOlder } from '../src/lib/latest.js';

test('an imported old value is not the latest; the same time or newer is', () => {
  const known = { value: 529.5, timestamp: 1797350000 };
  assert.equal(isOlder(known, { value: 12, timestamp: 1797350000 - 40 * 86400 }), true);
  assert.equal(isOlder(known, { value: 530, timestamp: 1797350000 }), false);
  assert.equal(isOlder(known, { value: 531, timestamp: 1797350060 }), false);
  assert.equal(isOlder(undefined, { value: 1, timestamp: 1 }), false);
  assert.equal(isOlder({ value: 1 }, { value: 2, timestamp: 5 }), false);
});
