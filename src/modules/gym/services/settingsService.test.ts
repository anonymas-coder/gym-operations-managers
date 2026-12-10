import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createDefaultApplicationSettings } from '../utils/settingsCalculations';
import { createSettingsService } from './settingsService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    upsert: () => chain,
    eq: () => chain,
    is: () => chain,
    order: () => chain,
    limit: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (val: unknown) => void) => resolve(result),
  };
  return chain;
}

test('settingsService guards invalid UUIDs and unconfigured Supabase client', async () => {
  const nullService = createSettingsService(() => null);

  const badOrg = await nullService.getSettingsWorkspaceData('bad-id', USER_ID);
  assert.equal(badOrg.ok, false);
  assert.equal(badOrg.error?.code, 'INVALID_ORGANIZATION');

  const noClient = await nullService.getSettingsWorkspaceData(ORG_ID, USER_ID);
  assert.equal(noClient.ok, false);
  assert.equal(noClient.error?.code, 'SUPABASE_NOT_CONFIGURED');
});

test('getSettingsWorkspaceData loads organization, settings, owner profile, and activity logs', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'organizations') {
        return createQueryChain({
          data: {
            id: ORG_ID,
            name: 'Atlas Iron Club',
            slug: 'atlas-iron-club',
            industry_type: 'gym',
            contact_number: '+92 300 0000001',
            email: 'owner@atlas.pk',
            address: 'Gulberg III',
            logo_url: null,
            currency: 'PKR',
            timezone: 'Asia/Karachi',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
          error: null,
        });
      }
      if (table === 'organization_settings') {
        return createQueryChain({
          data: [
            {
              id: 's1',
              organization_id: ORG_ID,
              setting_key: 'membership_expiry_alert_days',
              setting_value: { days: 10, secondary_days: 21 },
              updated_at: '2026-01-01T00:00:00Z',
            },
          ],
          error: null,
        });
      }
      if (table === 'profiles') {
        return createQueryChain({
          data: {
            id: USER_ID,
            full_name: 'Tariq Mahmood',
            phone: '+92 300 1234567',
            avatar_url: null,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
          error: null,
        });
      }
      if (table === 'activity_logs') {
        return createQueryChain({
          data: [
            {
              id: 'log1',
              organization_id: ORG_ID,
              user_id: USER_ID,
              action: 'gym_info_updated',
              entity_type: 'organization',
              entity_id: ORG_ID,
              description: 'Initial setup',
              metadata: {},
              created_at: '2026-12-01T00:00:00Z',
            },
          ],
          error: null,
        });
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createSettingsService(() => fakeClient);
  const res = await service.getSettingsWorkspaceData(ORG_ID, USER_ID);

  assert.equal(res.ok, true);
  assert.equal(res.data?.organization.name, 'Atlas Iron Club');
  assert.equal(res.data?.settings.expiryReminderPeriods.primaryDays, 10);
  assert.equal(res.data?.settings.expiryReminderPeriods.secondaryDays, 21);
  assert.equal(res.data?.ownerProfile?.full_name, 'Tariq Mahmood');
  assert.equal(res.data?.activityLogs.length, 1);
});

test('updateGymInformation validates input, updates organization and business_profile, and records audit log', async () => {
  const auditInserts: Array<Record<string, unknown>> = [];
  const orgSettingUpserts: Array<Record<string, unknown>> = [];

  const fakeClient = {
    from: (table: string) => {
      if (table === 'organizations') {
        return createQueryChain({
          data: {
            id: ORG_ID,
            name: 'Iron Forge Karachi',
            slug: 'iron-forge',
            industry_type: 'gym',
            contact_number: '+92 321 5550000',
            email: 'hello@ironforge.pk',
            address: 'DHA Phase 6',
            logo_url: null,
            currency: 'PKR',
            timezone: 'Asia/Karachi',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-12-10T00:00:00Z',
          },
          error: null,
        });
      }
      if (table === 'organization_settings') {
        return {
          upsert: (row: Record<string, unknown>) => {
            orgSettingUpserts.push(row);
            return createQueryChain({ data: row, error: null });
          },
        };
      }
      if (table === 'activity_logs') {
        return {
          insert: (row: Record<string, unknown>) => {
            auditInserts.push(row);
            return createQueryChain({ data: row, error: null });
          },
        };
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createSettingsService(() => fakeClient);
  const defaults = createDefaultApplicationSettings();

  const invalid = await service.updateGymInformation(ORG_ID, USER_ID, {
    name: '',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    businessProfile: defaults.businessProfile,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error?.code, 'VALIDATION_ERROR');

  const valid = await service.updateGymInformation(ORG_ID, USER_ID, {
    name: 'Iron Forge Karachi',
    contact_number: '+92 321 5550000',
    email: 'hello@ironforge.pk',
    address: 'DHA Phase 6',
    currency: 'pkr',
    timezone: 'Asia/Karachi',
    businessProfile: {
      ...defaults.businessProfile,
      taxId: 'NTN-123456',
    },
  });

  assert.equal(valid.ok, true);
  assert.equal(valid.data?.organization.currency, 'PKR');
  assert.equal(orgSettingUpserts.length, 1);
  assert.equal(orgSettingUpserts[0]?.setting_key, 'business_profile');
  assert.equal(auditInserts.length, 1);
  assert.equal(auditInserts[0]?.action, 'gym_info_updated');
});

test('updateApplicationSettings persists expiry reminders, billing rules, and logs audit entry', async () => {
  let savedRows: Array<Record<string, unknown>> = [];
  const auditInserts: Array<Record<string, unknown>> = [];

  const fakeClient = {
    from: (table: string) => {
      if (table === 'organization_settings') {
        return {
          upsert: (rows: Array<Record<string, unknown>>) => {
            savedRows = rows;
            return createQueryChain({ data: rows, error: null });
          },
        };
      }
      if (table === 'activity_logs') {
        return {
          insert: (row: Record<string, unknown>) => {
            auditInserts.push(row);
            return createQueryChain({ data: row, error: null });
          },
        };
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createSettingsService(() => fakeClient);
  const nextSettings = createDefaultApplicationSettings();
  nextSettings.expiryReminderPeriods = { primaryDays: 5, secondaryDays: 14 };
  nextSettings.defaultMembershipSettings.allowPartialPayments = false;

  const res = await service.updateApplicationSettings(
    ORG_ID,
    USER_ID,
    nextSettings,
    'Membership & Expiry Reminders'
  );

  assert.equal(res.ok, true);
  const expiryRow = savedRows.find((r) => r.setting_key === 'membership_expiry_alert_days');
  assert.deepEqual(expiryRow?.setting_value, { days: 5, secondary_days: 14 });
  const billingRow = savedRows.find((r) => r.setting_key === 'billing_rules');
  assert.deepEqual(billingRow?.setting_value, { allow_partial_payments: false });
  assert.equal(auditInserts.length, 1);
  assert.equal(auditInserts[0]?.action, 'app_settings_updated');
});

test('updateOwnerProfile and changeOwnerPassword sync Supabase Auth and record activity logs', async () => {
  const authUpdateCalls: Array<Record<string, unknown>> = [];
  const auditInserts: Array<Record<string, unknown>> = [];

  const fakeClient = {
    auth: {
      updateUser: async (attrs: Record<string, unknown>) => {
        authUpdateCalls.push(attrs);
        return { data: { user: { id: USER_ID } }, error: null };
      },
    },
    from: (table: string) => {
      if (table === 'profiles') {
        return createQueryChain({
          data: {
            id: USER_ID,
            full_name: 'Bilal Ahmed',
            phone: '+92 333 4445566',
            avatar_url: null,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-12-10T00:00:00Z',
          },
          error: null,
        });
      }
      if (table === 'activity_logs') {
        return {
          insert: (row: Record<string, unknown>) => {
            auditInserts.push(row);
            return createQueryChain({ data: row, error: null });
          },
        };
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createSettingsService(() => fakeClient);

  const profileRes = await service.updateOwnerProfile(ORG_ID, USER_ID, {
    full_name: 'Bilal Ahmed',
    phone: '+92 333 4445566',
  });
  assert.equal(profileRes.ok, true);
  assert.equal(authUpdateCalls.length, 1);

  const passRes = await service.changeOwnerPassword(ORG_ID, USER_ID, {
    newPassword: 'NewStrongPassword123',
    confirmPassword: 'NewStrongPassword123',
  });
  assert.equal(passRes.ok, true);
  assert.equal(authUpdateCalls.length, 2);
  assert.equal(auditInserts.length, 2);
  assert.equal(auditInserts[1]?.action, 'owner_password_changed');
});

test('exportDatasetCsv generates members CSV and logs data_exported_csv audit event', async () => {
  const auditInserts: Array<Record<string, unknown>> = [];

  const fakeClient = {
    from: (table: string) => {
      if (table === 'organizations') {
        return createQueryChain({
          data: { id: ORG_ID, name: 'Iron Forge', currency: 'PKR' },
          error: null,
        });
      }
      if (table === 'gym_members') {
        return createQueryChain({
          data: [
            {
              id: 'm1',
              organization_id: ORG_ID,
              member_code: 'GYM-010',
              full_name: 'Hamza Khan',
              phone: '+92 300 1122334',
              email: 'hamza@example.com',
              gender: 'male',
              date_of_birth: null,
              address: 'Lahore',
              photo_url: null,
              emergency_contact: null,
              joining_date: '2026-06-01',
              status: 'active',
              notes: null,
              created_at: '2026-06-01T00:00:00Z',
              updated_at: '2026-06-01T00:00:00Z',
              deleted_at: null,
            },
          ],
          error: null,
        });
      }
      if (table === 'memberships') {
        return createQueryChain({
          data: [{ member_id: 'm1', status: 'active', expiry_date: '2027-01-01' }],
          error: null,
        });
      }
      if (table === 'activity_logs') {
        return {
          insert: (row: Record<string, unknown>) => {
            auditInserts.push(row);
            return createQueryChain({ data: row, error: null });
          },
        };
      }
      return createQueryChain({ data: [], error: null });
    },
  } as unknown as SupabaseClient;

  const service = createSettingsService(() => fakeClient);
  const res = await service.exportDatasetCsv(ORG_ID, USER_ID, 'members');

  assert.equal(res.ok, true);
  assert.equal(res.data?.rowCount, 1);
  assert.match(res.data?.filename ?? '', /^iron-forge-members-/);
  assert.match(res.data?.csvContent ?? '', /Hamza Khan/);
  assert.equal(auditInserts.length, 1);
  assert.equal(auditInserts[0]?.action, 'data_exported_csv');
});
