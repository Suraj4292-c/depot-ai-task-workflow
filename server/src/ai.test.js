import test from 'node:test';
import assert from 'node:assert/strict';
import { localParse, localBreakdown } from './ai.js';

test('parses priority and relative date', () => {
  const r = localParse('Send invoice to Mia tomorrow, urgent', new Date('2026-03-10T10:00:00Z'));
  assert.equal(r.priority, 'high');
  assert.equal(r.due, '2026-03-11');
  assert.equal(r.title, 'Send invoice to Mia');
});
test('breakdown returns steps', () => assert.ok(localBreakdown('Ship v2').length >= 3));
