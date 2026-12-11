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

test('local-first updateGymInformation updates all organization fields, uploads/removes logos without sending created_by_device, persists across refresh, and enforces RLS', async () => {
  const { IDBKeyRange, indexedDB } = await import('fake-indexeddb');
  const { createLocalDatabase } = await import('../../../database/localDatabase');
  const { resetCachedDeviceIdForTests } = await import('../../../database/deviceIdentity');

  resetCachedDeviceIdForTests();
  const db = createLocalDatabase(
    `test_org_update_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    { indexedDB, IDBKeyRange }
  );
  await db.open();

  const DEPLOYED_ORG_COLUMNS = new Set([
    'id',
    'name',
    'slug',
    'industry_type',
    'contact_number',
    'email',
    'address',
    'logo_url',
    'currency',
    'timezone',
    'created_at',
    'updated_at',
    'version',
  ]);

  let remoteOrg: Record<string, unknown> = {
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
    version: 1,
  };
  let remoteSettings: Array<Record<string, unknown>> = [];
  const remoteLogs: Array<Record<string, unknown>> = [];
  const orgUpdatePayloads: Array<Record<string, unknown>> = [];
  const uploadedLogos: string[] = [];
  const removedLogos: string[] = [];
  let rlsRejectNextOrgUpdate = false;

  const fakeClient = {
    storage: {
      from: (bucket: string) => {
        assert.equal(bucket, 'organization-logos');
        return {
          upload: async (path: string) => {
            uploadedLogos.push(path);
            return { data: { path }, error: null };
          },
          remove: async (paths: string[]) => {
            removedLogos.push(...paths);
            return { data: paths, error: null };
          },
          createSignedUrl: async (path: string) => ({
            data: { signedUrl: `https://example.supabase.co/signed/${path}` },
            error: null,
          }),
        };
      },
    },
    from: (table: string) => {
      const filters: Array<{ col: string; val: unknown }> = [];
      let mode: 'select' | 'update' | 'upsert' | 'delete' = 'select';
      let patch: Record<string, unknown> | null = null;
      let upsertRow: Record<string, unknown> | null = null;

      const exec = async () => {
        if (table === 'organizations') {
          if (mode === 'update' && patch) {
            orgUpdatePayloads.push({ ...patch });
            if (rlsRejectNextOrgUpdate) {
              return {
                data: null,
                error: {
                  code: '42501',
                  message:
                    'new row violates row-level security policy for table "organizations"',
                  details: 'Only organization owners can update organizations',
                  hint: null,
                },
              };
            }
            for (const key of Object.keys(patch)) {
              if (!DEPLOYED_ORG_COLUMNS.has(key)) {
                return {
                  data: null,
                  error: {
                    code: 'PGRST204',
                    message: `Could not find the '${key}' column of 'organizations' in the schema cache`,
                    details: null,
                    hint: null,
                  },
                };
              }
            }
            remoteOrg = {
              ...remoteOrg,
              ...patch,
              updated_at: new Date().toISOString(),
              version: Number(remoteOrg.version ?? 1) + 1,
            };
            return { data: remoteOrg, error: null };
          }
          const matches = filters.every((f) => {
            if (f.val && typeof f.val === 'object' && '__gte' in f.val) {
              return String(remoteOrg[f.col] ?? '') >= String((f.val as { __gte: unknown }).__gte);
            }
            return remoteOrg[f.col] === f.val;
          });
          return { data: matches ? [remoteOrg] : [], error: null };
        }

        if (table === 'organization_settings') {
          if (mode === 'upsert' && upsertRow) {
            const idx = remoteSettings.findIndex(
              (s) =>
                s.organization_id === upsertRow?.organization_id &&
                s.setting_key === upsertRow?.setting_key
            );
            const saved = {
              id: upsertRow.id ?? `setting-${remoteSettings.length + 1}`,
              ...upsertRow,
              updated_at: new Date().toISOString(),
              version: idx >= 0 ? Number(remoteSettings[idx].version ?? 1) + 1 : 1,
            };
            if (idx >= 0) remoteSettings[idx] = saved;
            else remoteSettings.push(saved);
            return { data: saved, error: null };
          }
          return { data: remoteSettings, error: null };
        }

        if (table === 'activity_logs') {
          if (mode === 'upsert' && upsertRow) {
            const nowIso = new Date().toISOString();
            const savedLog = {
              created_at: nowIso,
              updated_at: nowIso,
              version: 1,
              ...upsertRow,
            };
            remoteLogs.push(savedLog);
            return { data: savedLog, error: null };
          }
          return { data: remoteLogs, error: null };
        }

        if (table === 'profiles') {
          return {
            data: {
              id: USER_ID,
              full_name: 'Owner User',
              phone: '+92 300 0000001',
              avatar_url: null,
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            },
            error: null,
          };
        }

        return { data: [], error: null };
      };

      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          filters.push({ col, val });
          return chain;
        },
        is: () => chain,
        gte: (col: string, val: unknown) => {
          filters.push({ col, val: { __gte: val } });
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        update: (p: Record<string, unknown>) => {
          mode = 'update';
          patch = p;
          return chain;
        },
        upsert: (r: Record<string, unknown>) => {
          mode = 'upsert';
          upsertRow = r;
          return chain;
        },
        delete: () => {
          mode = 'delete';
          return chain;
        },
        single: async () => {
          const res = await exec();
          if (Array.isArray(res.data)) {
            return { data: res.data[0] ?? null, error: res.error };
          }
          return res;
        },
        maybeSingle: async () => {
          const res = await exec();
          if (Array.isArray(res.data)) {
            return { data: res.data[0] ?? null, error: res.error };
          }
          return res;
        },
        then: (resolve: (val: unknown) => void, reject?: (err: unknown) => void) =>
          exec().then(resolve, reject),
      };
      return chain;
    },
  } as unknown as SupabaseClient;

  try {
    const service = createSettingsService(() => fakeClient, { db });
    const defaults = createDefaultApplicationSettings();

    // 1. Hydrate workspace and update all organization fields + upload logo
    const initialLoad = await service.getSettingsWorkspaceData(ORG_ID, USER_ID);
    assert.equal(initialLoad.ok, true);

    const fakeLogoFile = new File(['png-bytes'], 'atlas-logo.png', {
      type: 'image/png',
    });

    const fullUpdateRes = await service.updateGymInformation(
      ORG_ID,
      USER_ID,
      {
        name: 'Titan Peak Fitness',
        address: '101 Commercial Ave, Islamabad',
        contact_number: '+92 333 9876543',
        email: 'desk@titanpeak.pk',
        currency: 'USD',
        timezone: 'America/New_York',
        businessProfile: {
          ...defaults.businessProfile,
          registrationNumber: 'REG-9001',
          taxId: 'TAX-7788',
          website: 'https://titanpeak.pk',
          operatingHours: 'Mon-Sun 5AM-11PM',
          tagline: 'Train Harder',
          businessNotes: 'Bring clean indoor shoes.',
        },
      },
      { logoFile: fakeLogoFile, removeLogo: false, currentLogoPath: null }
    );

    assert.equal(fullUpdateRes.ok, true);
    assert.equal(orgUpdatePayloads.length, 1);
    assert.equal('created_by_device' in orgUpdatePayloads[0], false);
    assert.equal(orgUpdatePayloads[0].name, 'Titan Peak Fitness');
    assert.equal(orgUpdatePayloads[0].address, '101 Commercial Ave, Islamabad');
    assert.equal(orgUpdatePayloads[0].contact_number, '+92 333 9876543');
    assert.equal(orgUpdatePayloads[0].email, 'desk@titanpeak.pk');
    assert.equal(orgUpdatePayloads[0].currency, 'USD');
    assert.equal(orgUpdatePayloads[0].timezone, 'America/New_York');
    assert.equal(uploadedLogos.length, 1);
    assert.equal(orgUpdatePayloads[0].logo_url, uploadedLogos[0]);
    assert.match(fullUpdateRes.data?.logoSignedUrl ?? '', /https:\/\/example\.supabase\.co\/signed\//);

    // Queue drained cleanly
    const pendingAfterSave = await db.sync_queue
      .where('organization_id')
      .equals(ORG_ID)
      .toArray();
    assert.equal(pendingAfterSave.length, 0);

    // 2. Simulate page refresh / re-read using fresh service instance
    const refreshedService = createSettingsService(() => fakeClient, { db });
    const reloaded = await refreshedService.getSettingsWorkspaceData(ORG_ID, USER_ID);
    assert.equal(reloaded.ok, true);
    assert.equal(reloaded.data?.organization.name, 'Titan Peak Fitness');
    assert.equal(reloaded.data?.organization.address, '101 Commercial Ave, Islamabad');
    assert.equal(reloaded.data?.organization.contact_number, '+92 333 9876543');
    assert.equal(reloaded.data?.organization.email, 'desk@titanpeak.pk');
    assert.equal(reloaded.data?.organization.currency, 'USD');
    assert.equal(reloaded.data?.organization.timezone, 'America/New_York');
    assert.equal(reloaded.data?.organization.logo_url, uploadedLogos[0]);
    assert.equal(reloaded.data?.settings.businessProfile.taxId, 'TAX-7788');

    // 3. Remove logo without sending created_by_device & confirm old storage object deleted
    const removeLogoRes = await refreshedService.updateGymInformation(
      ORG_ID,
      USER_ID,
      {
        name: 'Titan Peak Fitness',
        address: '101 Commercial Ave, Islamabad',
        contact_number: '+92 333 9876543',
        email: 'desk@titanpeak.pk',
        currency: 'USD',
        timezone: 'America/New_York',
        businessProfile: defaults.businessProfile,
      },
      {
        logoFile: null,
        removeLogo: true,
        currentLogoPath: uploadedLogos[0],
      }
    );

    assert.equal(removeLogoRes.ok, true);
    assert.equal(removeLogoRes.data?.organization.logo_url, null);
    assert.equal(removeLogoRes.data?.logoSignedUrl, null);
    assert.equal(orgUpdatePayloads[1].logo_url, null);
    assert.equal('created_by_device' in orgUpdatePayloads[1], false);
    assert.deepEqual(removedLogos, [uploadedLogos[0]]);

    // 4. Verify RLS rejection surfaces UNAUTHORIZED + details and does not mark record synced
    rlsRejectNextOrgUpdate = true;
    const rlsRes = await refreshedService.updateGymInformation(ORG_ID, USER_ID, {
      name: 'Unauthorized Rename Attempt',
      address: '101 Commercial Ave, Islamabad',
      contact_number: '+92 333 9876543',
      email: 'desk@titanpeak.pk',
      currency: 'USD',
      timezone: 'America/New_York',
      businessProfile: defaults.businessProfile,
    });

    assert.equal(rlsRes.ok, false);
    assert.equal(rlsRes.error?.code, 'UNAUTHORIZED');
    assert.match(rlsRes.error?.details ?? '', /code=42501/);
    assert.equal(remoteOrg.name, 'Titan Peak Fitness');
    const localOrgAfterRls = await db.organizations.get(ORG_ID);
    assert.equal(localOrgAfterRls?.local_sync_status, 'failed');

    // Discard failed RLS queue item and verify individual field updates work cleanly
    const failedQueueRows = await db.sync_queue
      .where('organization_id')
      .equals(ORG_ID)
      .filter((q) => q.table_name === 'organizations' && q.status === 'failed')
      .toArray();
    assert.equal(failedQueueRows.length, 1);
    assert.equal(failedQueueRows[0].last_error_code, 'UNAUTHORIZED');
    await db.sync_queue.delete(failedQueueRows[0].id);
    await db.organizations.put({
      ...(remoteOrg as unknown as Record<string, unknown>),
      local_sync_status: 'synced',
      local_sync_error: null,
    } as never);
    rlsRejectNextOrgUpdate = false;

    const singleFieldUpdates: Array<Partial<Parameters<typeof refreshedService.updateGymInformation>[2]>> = [
      { name: 'Titan Peak V2' },
      { address: 'Suite 9, Blue Area' },
      { contact_number: '+92 301 2223344' },
      { email: 'hello@titanpeak.pk' },
      { currency: 'EUR' },
      { timezone: 'Europe/London' },
    ];
    for (const patch of singleFieldUpdates) {
      const current = (await refreshedService.getSettingsWorkspaceData(ORG_ID, USER_ID)).data!.organization;
      const singleRes = await refreshedService.updateGymInformation(ORG_ID, USER_ID, {
        name: patch.name ?? current.name,
        address: patch.address !== undefined ? patch.address : current.address ?? '',
        contact_number:
          patch.contact_number !== undefined ? patch.contact_number : current.contact_number ?? '',
        email: patch.email !== undefined ? patch.email : current.email ?? '',
        currency: patch.currency ?? current.currency,
        timezone: patch.timezone ?? current.timezone,
        businessProfile: defaults.businessProfile,
      });
      assert.equal(singleRes.ok, true);
    }
    const finalReload = await refreshedService.getSettingsWorkspaceData(ORG_ID, USER_ID);
    assert.equal(finalReload.data?.organization.name, 'Titan Peak V2');
    assert.equal(finalReload.data?.organization.address, 'Suite 9, Blue Area');
    assert.equal(finalReload.data?.organization.contact_number, '+92 301 2223344');
    assert.equal(finalReload.data?.organization.email, 'hello@titanpeak.pk');
    assert.equal(finalReload.data?.organization.currency, 'EUR');
    assert.equal(finalReload.data?.organization.timezone, 'Europe/London');

    // Offline logo upload queued, then removed before reconnect clears pending_blob cleanly
    const offlineSvc = createSettingsService(() => null, { db });
    const queuedLogoFile = new File(['abc'], 'temp-logo.png', { type: 'image/png' });
    await offlineSvc.updateGymInformation(
      ORG_ID,
      USER_ID,
      {
        name: 'Titan Peak V2',
        address: 'Suite 9, Blue Area',
        contact_number: '+92 301 2223344',
        email: 'hello@titanpeak.pk',
        currency: 'EUR',
        timezone: 'Europe/London',
        businessProfile: defaults.businessProfile,
      },
      { logoFile: queuedLogoFile, removeLogo: false, currentLogoPath: null }
    );
    await offlineSvc.updateGymInformation(
      ORG_ID,
      USER_ID,
      {
        name: 'Titan Peak V2',
        address: 'Suite 9, Blue Area',
        contact_number: '+92 301 2223344',
        email: 'hello@titanpeak.pk',
        currency: 'EUR',
        timezone: 'Europe/London',
        businessProfile: defaults.businessProfile,
      },
      { logoFile: null, removeLogo: true, currentLogoPath: null }
    );
    const coalescedOrgQueue = await db.sync_queue
      .where('[organization_id+table_name+record_id]')
      .equals([ORG_ID, 'organizations', ORG_ID])
      .first();
    assert.equal(coalescedOrgQueue?.pending_blob, null);
    assert.equal(coalescedOrgQueue?.payload.logo_url, null);
  } finally {
    resetCachedDeviceIdForTests();
    db.close();
  }
});

test('direct updateGymInformation preserves PGRST204 column/table error instead of misclassifying as undeployed schema', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'organizations') {
        return createQueryChain({
          data: null,
          error: {
            code: 'PGRST204',
            message: "Could not find the 'bogus_col' column of 'organizations' in the schema cache",
            details: 'Schema mismatch detail',
            hint: 'Check column name',
          },
        });
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createSettingsService(() => fakeClient, { db: null });
  const defaults = createDefaultApplicationSettings();

  const res = await service.updateGymInformation(ORG_ID, USER_ID, {
    name: 'Atlas Gym',
    currency: 'USD',
    timezone: 'UTC',
    businessProfile: defaults.businessProfile,
  });

  assert.equal(res.ok, false);
  assert.equal(res.error?.code, 'PGRST204');
  assert.match(res.error?.message ?? '', /bogus_col/);
  assert.match(res.error?.message ?? '', /organizations/);
  assert.match(res.error?.details ?? '', /Schema mismatch detail/);
  assert.match(res.error?.details ?? '', /Check column name/);
});

