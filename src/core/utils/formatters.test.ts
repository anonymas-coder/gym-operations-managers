import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCurrencyAmount,
  formatCurrencyCents,
  formatDeltaPercent,
  formatIsoDate,
  slugifyName,
} from './formatters';

test('formatCurrencyCents and formatCurrencyAmount format monetary values accurately', () => {
  assert.equal(formatCurrencyCents(12500, 'USD'), '$125.00');
  assert.equal(formatCurrencyCents(0, 'USD'), '$0.00');
  assert.equal(formatCurrencyCents(995, 'USD'), '$9.95');
  assert.equal(formatCurrencyAmount(49, 'USD'), '$49.00');
  assert.equal(formatCurrencyAmount(129.5, 'USD'), '$129.50');
});

test('formatDeltaPercent computes signed percentage change', () => {
  assert.equal(formatDeltaPercent(120, 100), '+20.0%');
  assert.equal(formatDeltaPercent(80, 100), '-20.0%');
  assert.equal(formatDeltaPercent(0, 0), '0.0%');
});

test('formatIsoDate handles valid and invalid dates safely', () => {
  assert.equal(formatIsoDate(null), '—');
  assert.equal(formatIsoDate('invalid-date'), '—');
  assert.match(formatIsoDate('2026-03-15T12:00:00Z'), /Mar 15, 2026/);
  assert.match(formatIsoDate('2026-05-01'), /May 1, 2026/);
});

test('slugifyName normalizes gym names into URL-safe slugs', () => {
  assert.equal(slugifyName('  Atlas Athletic Club! '), 'atlas-athletic-club');
  assert.equal(slugifyName('Peak 24/7 Gym'), 'peak-24-7-gym');
});
