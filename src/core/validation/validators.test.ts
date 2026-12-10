import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateConfirmPassword,
  validateEmail,
  validatePassword,
  validatePhone,
  validatePositiveAmountCents,
  validateRequiredText,
  validateSlug,
  validateUuid,
} from './validators';

test('validateEmail accepts valid addresses and rejects invalid ones', () => {
  assert.equal(validateEmail('owner@atlasgym.com').valid, true);
  assert.equal(validateEmail('').valid, false);
  assert.equal(validateEmail('owner@invalid').valid, false);
});

test('validatePassword enforces minimum length of 8 characters', () => {
  assert.equal(validatePassword('StrongPass123').valid, true);
  assert.equal(validatePassword('short').valid, false);
  assert.equal(validatePassword('').valid, false);
});

test('validateRequiredText trims whitespace before measuring length', () => {
  assert.equal(validateRequiredText('  Iron Peak  ', 'Gym Name').valid, true);
  assert.equal(validateRequiredText('   ', 'Gym Name').valid, false);
  assert.equal(validateRequiredText('A', 'Gym Name', 2).valid, false);
});

test('validateSlug enforces URL-safe lowercase hyphenated identifiers', () => {
  assert.equal(validateSlug('iron-peak-gym').valid, true);
  assert.equal(validateSlug('Iron Peak').valid, false);
  assert.equal(validateSlug('-leading-hyphen').valid, false);
});

test('validatePositiveAmountCents requires positive integers', () => {
  assert.equal(validatePositiveAmountCents(4999).valid, true);
  assert.equal(validatePositiveAmountCents(0).valid, false);
  assert.equal(validatePositiveAmountCents(-100).valid, false);
  assert.equal(validatePositiveAmountCents(12.5).valid, false);
});

test('validateUuid checks RFC 4122 UUID v1-v5 format', () => {
  assert.equal(
    validateUuid('550e8400-e29b-41d4-a716-446655440000').valid,
    true
  );
  assert.equal(validateUuid('not-a-uuid').valid, false);
});

test('validateConfirmPassword checks confirmation presence and exact match', () => {
  assert.equal(validateConfirmPassword('Secret123!', 'Secret123!').valid, true);
  assert.equal(validateConfirmPassword('Secret123!', '').valid, false);
  assert.equal(validateConfirmPassword('Secret123!', 'Mismatch123!').valid, false);
});

test('validatePhone checks required and well-formed phone numbers', () => {
  assert.equal(validatePhone('+1 (555) 234-5678').valid, true);
  assert.equal(validatePhone('').valid, false);
  assert.equal(validatePhone('12').valid, false);
});

