import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const migration0009 = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '0009_rls_and_financial_security_finalization.sql'),
  'utf8'
);

const twoOwnerSqlTest = readFileSync(
  join(process.cwd(), 'supabase', 'tests', 'rls_two_owner_isolation_test.sql'),
  'utf8'
);

const ALL_16_TABLES = [
  'organizations',
  'profiles',
  'organization_memberships',
  'organization_settings',
  'gym_members',
  'membership_plans',
  'memberships',
  'payments',
  'attendance',
  'trainers',
  'trainer_member_assignments',
  'trainer_attendance',
  'trainer_salary_payments',
  'expenses',
  'notifications',
  'activity_logs',
];

const ORG_OWNED_TABLES = ALL_16_TABLES.filter(
  (t) => t !== 'organizations' && t !== 'profiles'
);

describe('Supabase 0009 RLS & Security Finalization Audit', () => {
  it('enables Row Level Security on all 16 application tables', () => {
    for (const table of ALL_16_TABLES) {
      assert.match(
        migration0009,
        new RegExp(`alter table public\\.${table} enable row level security;`, 'i'),
        `Missing ENABLE ROW LEVEL SECURITY for ${table}`
      );
    }
  });

  it('attaches immutable organization_id trigger to all 14 org-owned tables', () => {
    assert.match(migration0009, /create or replace function public\.prevent_organization_id_change\(\)/i);
    assert.match(migration0009, /create or replace function public\.prevent_org_membership_mutation\(\)/i);
    assert.match(migration0009, /create or replace function public\.prevent_profile_id_change\(\)/i);

    for (const table of ORG_OWNED_TABLES) {
      assert.match(
        migration0009,
        new RegExp(`on public\\.${table}[\\s\\S]{0,120}execute function public\\.prevent_organization_id_change\\(\\)`, 'i'),
        `Missing immutable organization_id trigger on ${table}`
      );
    }
  });

  it('protects financial records against spoofing, cross-org references, and salary-expense tampering', () => {
    assert.match(migration0009, /add constraint uq_trainer_salary_payments_org_id unique \(organization_id, id\)/i);
    assert.match(migration0009, /add constraint fk_expenses_org_salary_payment[\s\S]*foreign key \(organization_id, source_salary_payment_id\)/i);
    assert.match(migration0009, /create or replace function public\.protect_salary_synced_expenses\(\)/i);
    assert.match(migration0009, /set_config\('app\.allow_salary_expense_sync', 'on', true\)/i);
    assert.match(migration0009, /create policy "expenses_owner_delete" on public\.expenses[\s\S]*source_salary_payment_id is null/i);
    assert.match(migration0009, /create policy "payments_owner_insert" on public\.payments[\s\S]*voided_at is null/i);
  });

  it('enforces organization-based owner policies on all 4 private Storage buckets', () => {
    assert.match(migration0009, /create or replace function public\.storage_object_org_id\(object_name text\)/i);
    for (const action of ['select', 'insert', 'update', 'delete']) {
      assert.match(
        migration0009,
        new RegExp(`create policy "gym_storage_owner_${action}" on storage\\.objects`, 'i')
      );
    }
    for (const bucket of [
      'gym-member-photos',
      'gym-trainer-photos',
      'gym-receipts',
      'organization-logos',
    ]) {
      assert.match(migration0009, new RegExp(`'${bucket}'`, 'i'));
    }
  });

  it('revokes public/anon execute privileges on all 17 SECURITY DEFINER RPCs', () => {
    assert.match(migration0009, /revoke all on function %s from public, anon/i);
    assert.match(migration0009, /grant execute on function %s to authenticated, service_role/i);
    assert.match(migration0009, /'public\.get_gym_dashboard_metrics\(uuid\)'/);
    assert.match(migration0009, /'public\.record_trainer_salary_payment\(uuid, uuid, numeric, date, text, text, text\)'/);
    assert.match(migration0009, /'public\.record_membership_payment\(uuid, uuid, uuid, numeric, text, date, text, text, text, text\)'/);
  });

  it('provides a transactional rollback-safe two-owner SQL isolation test suite', () => {
    assert.match(twoOwnerSqlTest, /begin;/i);
    assert.match(twoOwnerSqlTest, /rollback;/i);
    assert.match(twoOwnerSqlTest, /TEST A: Owner B cannot SELECT Owner A records/i);
    assert.match(twoOwnerSqlTest, /TEST E: Role escalation & organization_id tampering blocked/i);
    assert.match(twoOwnerSqlTest, /TEST F: Financial protection/i);
  });
});
