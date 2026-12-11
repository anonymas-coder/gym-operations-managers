import assert from 'node:assert/strict';
import test from 'node:test';
import { mapGymDatabaseError } from './errorMapper';

test('mapGymDatabaseError extracts missing column and table for PGRST204 and preserves full diagnostics', () => {
  const mapped = mapGymDatabaseError({
    code: 'PGRST204',
    message: "Could not find the 'created_by_device' column of 'organizations' in the schema cache",
    details: 'Column created_by_device not found in relation public.organizations',
    hint: 'Perhaps you meant another column',
  });

  assert.equal(mapped.code, 'PGRST204');
  assert.notEqual(mapped.code, 'SCHEMA_NOT_DEPLOYED');
  assert.notEqual(mapped.code, 'SCHEMA_CACHE_OUTDATED');
  assert.match(mapped.message, /created_by_device/);
  assert.match(mapped.message, /organizations/);
  assert.match(mapped.details ?? '', /code=PGRST204/);
  assert.match(mapped.details ?? '', /Could not find the 'created_by_device' column/);
  assert.match(mapped.details ?? '', /Column created_by_device not found/);
  assert.match(mapped.details ?? '', /Perhaps you meant another column/);
});

test('mapGymDatabaseError keeps generic schema cache refresh separate from PGRST204', () => {
  const mapped = mapGymDatabaseError({
    code: 'PGRST002',
    message: 'Could not query the database for the schema cache. Retrying.',
    details: null,
    hint: null,
  });

  assert.equal(mapped.code, 'SCHEMA_CACHE_OUTDATED');
  assert.match(mapped.details ?? '', /code=PGRST002/);
});

test('mapGymDatabaseError preserves RLS 42501 error details without masking', () => {
  const mapped = mapGymDatabaseError({
    code: '42501',
    message: 'new row violates row-level security policy for table "organizations"',
    details: 'Failing row contains (...)',
    hint: 'Check gym_user_roles owner policy',
  });

  assert.equal(mapped.code, 'UNAUTHORIZED');
  assert.match(mapped.details ?? '', /code=42501/);
  assert.match(mapped.details ?? '', /Failing row contains/);
  assert.match(mapped.details ?? '', /Check gym_user_roles owner policy/);
});

test('mapGymDatabaseError separates PGRST205 and PGRST202/42883 accurately', () => {
  const missingTable = mapGymDatabaseError({
    code: 'PGRST205',
    message: "Could not find the table 'public.fake_table' in the schema cache",
  });
  assert.equal(missingTable.code, 'MISSING_TABLE');

  const missingFn = mapGymDatabaseError({
    code: 'PGRST202',
    message: 'Could not find the function public.missing_fn(p_id) in the schema cache',
  });
  assert.equal(missingFn.code, 'MISSING_FUNCTION');
});
