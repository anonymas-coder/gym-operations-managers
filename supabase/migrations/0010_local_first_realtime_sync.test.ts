import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { ALL_SYNC_TABLES } from '../../src/database/databaseSchema';

describe('Migration 0010_local_first_realtime_sync.sql Integrity Checks', () => {
  const sql = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/0010_local_first_realtime_sync.sql'),
    'utf8'
  );

  it('adds version triggers, replica identity full, and Realtime publication entries for all 14 domain tables', () => {
    assert.match(sql, /create or replace function public\.bump_sync_version_and_updated_at\(\)/i);
    assert.match(sql, /new\.version\s*=\s*coalesce\(old\.version,\s*1\)\s*\+\s*1/i);

    for (const tableName of ALL_SYNC_TABLES) {
      assert.match(
        sql,
        new RegExp(`alter table public\\.${tableName} replica identity full;`, 'i'),
        `Missing REPLICA IDENTITY FULL for ${tableName}`
      );
      assert.ok(
        sql.includes(`'${tableName}'`),
        `Missing ${tableName} in supabase_realtime publication table array`
      );
    }
  });

  it('supports idempotent client-generated offline UUIDs across financial and operational RPCs', () => {
    assert.match(sql, /create or replace function public\.create_or_renew_membership\([\s\S]*p_id uuid default null/i);
    assert.match(sql, /create or replace function public\.record_membership_payment\([\s\S]*p_id uuid default null[\s\S]*p_created_by_device text default null/i);
    assert.match(sql, /create or replace function public\.check_in_member\([\s\S]*p_id uuid default null[\s\S]*p_check_in_time timestamptz default null/i);
    assert.match(sql, /create or replace function public\.check_in_trainer\([\s\S]*p_id uuid default null/i);
    assert.match(sql, /create or replace function public\.record_trainer_salary_payment\([\s\S]*p_id uuid default null[\s\S]*p_expense_id uuid default null/i);
  });

  it('preserves strict payment immutability and never disables RLS', () => {
    assert.match(sql, /create or replace function public\.guard_payments_immutability\(\)/i);
    assert.doesNotMatch(sql, /disable row level security/i);
    assert.match(sql, /revoke all on function .* from public, anon/i);
  });
});
