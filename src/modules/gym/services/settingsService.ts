import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import {
  getOrganizationLogoSignedUrl,
  removeOrganizationLogo,
  uploadOrganizationLogo,
} from '../../../core/services/storageService';
import type {
  ActivityLogRecord,
  AttendanceRecord,
  ExpenseRecord,
  GymMemberRecord,
  MembershipRecord,
  OrganizationRecord,
  OrganizationSettingRecord,
  PaymentRecord,
  ProfileRecord,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateEmail, validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import { mapAuthErrorMessage } from '../../../services/authService';
import { enqueueMutation } from '../../../services/sync/syncQueue';
import {
  buildAttendanceCsv,
  calculateSessionMinutes,
  formatDurationFromMinutes,
  type AttendanceItemWithMember,
} from '../utils/attendanceCalculations';
import { formatExpensesCsv } from '../utils/expenseCalculations';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import {
  buildPaymentsCsv,
  calculateReceiptBalances,
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  type PaymentCsvRow,
} from '../utils/paymentCalculations';
import {
  buildComprehensiveReportCsv,
  buildMembersCsv,
  normalizeOrganizationSettings,
  SETTING_KEYS,
  validateDefaultMembershipSettings,
  validateExpenseCategoriesSettings,
  validateExpiryAlertConfig,
  validateGymInfoPayload,
  validateOwnerProfilePayload,
  validatePasswordChangePayload,
  validatePaymentMethodsSettings,
  validateReceiptCustomization,
  type BusinessProfileSettings,
  type GymApplicationSettings,
  type GymInfoUpdatePayload,
  type OwnerProfileUpdatePayload,
  type PasswordChangePayload,
} from '../utils/settingsCalculations';
import { mapGymDatabaseError } from './errorMapper';
import {
  ensureHydratedTables,
  generateClientUuid,
  isOnlineNow,
  pushAndInspectMutationOutcome,
  resolveLocalContext,
  stampLocalPendingFields,
  type LocalServiceOptions,
} from './localFirstHelper';
import { createReportsService } from './reportsService';

export type ExportDatasetType =
  | 'members'
  | 'payments'
  | 'expenses'
  | 'attendance'
  | 'reports';

export interface SettingsWorkspaceData {
  organization: OrganizationRecord;
  logoSignedUrl: string | null;
  settings: GymApplicationSettings;
  ownerProfile: ProfileRecord | null;
  activityLogs: ActivityLogRecord[];
}

export interface CsvExportResult {
  dataset: ExportDatasetType;
  filename: string;
  csvContent: string;
  rowCount: number;
}

async function appendActivityLogDirect(
  client: SupabaseClient,
  entry: {
    organizationId: string;
    userId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    description: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  await client.from('activity_logs').insert({
    organization_id: entry.organizationId,
    user_id: entry.userId,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    description: entry.description,
    metadata: entry.metadata ?? {},
  });
}

export function createSettingsService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient,
  serviceOptions?: LocalServiceOptions
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        ),
      };
    }

    const client = resolveClient();
    if (!client) {
      return {
        error: errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase client is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.'
        ),
      };
    }

    return { client };
  }

  return {
    async getSettingsWorkspaceData(
      organizationId: string,
      userId?: string | null
    ): Promise<ServiceResult<SettingsWorkspaceData>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);
      const hasValidUserId = Boolean(userId && validateUuid(userId).valid);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'organizations',
          'organization_settings',
          'activity_logs',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [organization, settingsRows, activityLogs, profileRes] = await Promise.all([
          repo.getOrganization(organizationId),
          repo.listOrganizationSettings(organizationId),
          repo.listActivityLogs(organizationId, 200),
          hasValidUserId && userId && client && isOnlineNow()
            ? client.from('profiles').select('*').eq('id', userId).maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ]);

        if (!organization) {
          return errorResult('NOT_FOUND', 'Organization details not found locally or remotely.');
        }

        const logoSignedUrl =
          client && isOnlineNow()
            ? await getOrganizationLogoSignedUrl(client, organization.logo_url)
            : null;

        return okResult({
          organization,
          logoSignedUrl,
          settings: normalizeOrganizationSettings(settingsRows),
          ownerProfile: (profileRes.data as ProfileRecord | null) ?? null,
          activityLogs,
        });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [orgRes, settingsRes, profileRes, logsRes] = await Promise.all([
        directClient.from('organizations').select('*').eq('id', organizationId).single(),
        directClient
          .from('organization_settings')
          .select('*')
          .eq('organization_id', organizationId),
        hasValidUserId && userId
          ? directClient.from('profiles').select('*').eq('id', userId).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        directClient
          .from('activity_logs')
          .select('*')
          .eq('organization_id', organizationId)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      if (orgRes.error || !orgRes.data) {
        const mapped = mapGymDatabaseError(
          orgRes.error,
          'Failed to load organization details.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if (settingsRes.error) {
        const mapped = mapGymDatabaseError(
          settingsRes.error,
          'Failed to load organization settings.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if (profileRes.error) {
        const mapped = mapGymDatabaseError(
          profileRes.error,
          'Failed to load owner profile.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if (logsRes.error) {
        const mapped = mapGymDatabaseError(logsRes.error, 'Failed to load activity logs.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const organization = orgRes.data as OrganizationRecord;
      const logoSignedUrl = await getOrganizationLogoSignedUrl(
        directClient,
        organization.logo_url
      );

      return okResult({
        organization,
        logoSignedUrl,
        settings: normalizeOrganizationSettings(
          (settingsRes.data ?? []) as OrganizationSettingRecord[]
        ),
        ownerProfile: (profileRes.data as ProfileRecord | null) ?? null,
        activityLogs: (logsRes.data ?? []) as ActivityLogRecord[],
      });
    },

    async updateGymInformation(
      organizationId: string,
      userId: string | null,
      payload: GymInfoUpdatePayload,
      logoOptions?: {
        logoFile?: File | null;
        removeLogo?: boolean;
        currentLogoPath?: string | null;
      }
    ): Promise<
      ServiceResult<{
        organization: OrganizationRecord;
        logoSignedUrl: string | null;
        businessProfile: BusinessProfileSettings;
      }>
    > {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const validationError = validateGymInfoPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const cleanBusinessProfile: BusinessProfileSettings = {
        registrationNumber: payload.businessProfile.registrationNumber.trim(),
        taxId: payload.businessProfile.taxId.trim(),
        website: payload.businessProfile.website.trim(),
        operatingHours: payload.businessProfile.operatingHours.trim(),
        tagline: payload.businessProfile.tagline.trim(),
        businessNotes: payload.businessProfile.businessNotes.trim(),
      };

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const repo = createGymLocalRepository(db);
        let existingOrg = await repo.getOrganization(organizationId);
        if (!existingOrg) {
          const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
            'organizations',
            'organization_settings',
          ]);
          if (hydrateErr) return hydrateErr;
          existingOrg = await repo.getOrganization(organizationId);
        }
        if (!existingOrg) {
          return errorResult('NOT_FOUND', 'Organization record not found.');
        }

        const existingSettings = await repo.listOrganizationSettings(organizationId);
        const existingBp = existingSettings.find(
          (s) => s.setting_key === SETTING_KEYS.BUSINESS_PROFILE
        );
        const bpId = existingBp?.id ?? generateClientUuid();

        const orgBaseVersion = Number(existingOrg.version ?? 1);
        const bpBaseVersion = Number(existingBp?.version ?? 1);
        const pendingOrgMeta = await stampLocalPendingFields(db, orgBaseVersion);
        const pendingBpMeta = await stampLocalPendingFields(db, bpBaseVersion);

        const updateOrgFields: Record<string, unknown> = {
          name: payload.name.trim(),
          address: payload.address?.trim() || null,
          contact_number: payload.contact_number?.trim() || null,
          email: payload.email?.trim() || null,
          currency: payload.currency.trim().toUpperCase(),
          timezone: payload.timezone.trim(),
        };

        let logoAction: 'gym_logo_updated' | 'gym_logo_removed' | null = null;
        if (logoOptions?.logoFile) {
          logoAction = 'gym_logo_updated';
        } else if (logoOptions?.removeLogo) {
          updateOrgFields.logo_url = null;
          logoAction = 'gym_logo_removed';
        }

        const localOrg: OrganizationRecord = {
          ...existingOrg,
          ...(updateOrgFields as Partial<OrganizationRecord>),
          ...pendingOrgMeta,
        };

        const localBp: OrganizationSettingRecord = {
          id: bpId,
          organization_id: organizationId,
          setting_key: SETTING_KEYS.BUSINESS_PROFILE,
          setting_value: cleanBusinessProfile as unknown as Record<string, unknown>,
          ...pendingBpMeta,
        };

        const logId = generateClientUuid();
        const validUserId = userId && validateUuid(userId).valid ? userId : null;
        const logRecord: ActivityLogRecord = {
          id: logId,
          organization_id: organizationId,
          user_id: validUserId,
          action: logoAction ?? 'gym_info_updated',
          entity_type: 'organization',
          entity_id: organizationId,
          description: logoAction
            ? `Updated gym details and ${logoAction === 'gym_logo_updated' ? 'uploaded new logo' : 'removed logo'} for ${localOrg.name}.`
            : `Updated gym profile (${localOrg.name}, ${localOrg.currency}, ${localOrg.timezone}).`,
          metadata: {
            currency: localOrg.currency,
            timezone: localOrg.timezone,
            logoChanged: Boolean(logoAction),
          },
          created_at: pendingOrgMeta.updated_at,
          ...pendingOrgMeta,
        };

        await db.transaction(
          'rw',
          [
            db.organizations,
            db.organization_settings,
            db.activity_logs,
            db.sync_queue,
            db.sync_metadata,
          ],
          async () => {
            await db.organizations.put(localOrg);
            await db.organization_settings.put(localBp);
            await db.activity_logs.put(logRecord);

            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'organizations',
              record_id: organizationId,
              operation: 'UPDATE',
              payload: updateOrgFields,
              base_version: orgBaseVersion,
              pending_blob: logoOptions?.logoFile ?? null,
              pending_blob_kind: logoOptions?.logoFile ? 'organization_logo' : null,
              pending_blob_name: logoOptions?.logoFile?.name ?? null,
              pending_blob_mime: logoOptions?.logoFile?.type ?? null,
              clear_pending_blob: Boolean(logoOptions?.removeLogo),
            });

            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'organization_settings',
              record_id: bpId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
                setting_key: SETTING_KEYS.BUSINESS_PROFILE,
                setting_value: cleanBusinessProfile,
              },
              base_version: bpBaseVersion,
            });

            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'activity_logs',
              record_id: logId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
                user_id: validUserId,
                action: logRecord.action,
                entity_type: logRecord.entity_type,
                entity_id: logRecord.entity_id,
                description: logRecord.description,
                metadata: logRecord.metadata,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'organizations',
          recordId: organizationId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;

        const latestOrg = (await repo.getOrganization(organizationId)) ?? localOrg;
        if (
          pushRes.syncedNow &&
          (logoOptions?.logoFile || logoOptions?.removeLogo) &&
          logoOptions?.currentLogoPath &&
          logoOptions.currentLogoPath !== latestOrg.logo_url &&
          client
        ) {
          await removeOrganizationLogo(client, logoOptions.currentLogoPath);
        }

        const logoSignedUrl =
          client && isOnlineNow()
            ? await getOrganizationLogoSignedUrl(client, latestOrg.logo_url)
            : null;

        return okResult({
          organization: latestOrg,
          logoSignedUrl,
          businessProfile: cleanBusinessProfile,
        });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      let nextLogoPath: string | null | undefined = undefined;
      let logoAction: 'gym_logo_updated' | 'gym_logo_removed' | null = null;

      if (logoOptions?.logoFile) {
        const uploadRes = await uploadOrganizationLogo(
          directClient,
          organizationId,
          logoOptions.logoFile
        );
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code ?? 'STORAGE_UPLOAD_FAILED',
            uploadRes.error?.message ?? 'Unable to upload gym logo.'
          );
        }
        nextLogoPath = uploadRes.data;
        logoAction = 'gym_logo_updated';
      } else if (logoOptions?.removeLogo) {
        nextLogoPath = null;
        logoAction = 'gym_logo_removed';
      }

      const updateFields: Record<string, unknown> = {
        name: payload.name.trim(),
        address: payload.address?.trim() || null,
        contact_number: payload.contact_number?.trim() || null,
        email: payload.email?.trim() || null,
        currency: payload.currency.trim().toUpperCase(),
        timezone: payload.timezone.trim(),
      };

      if (nextLogoPath !== undefined) {
        updateFields.logo_url = nextLogoPath;
      }

      const { data: orgData, error: orgError } = await directClient
        .from('organizations')
        .update(updateFields)
        .eq('id', organizationId)
        .select('*')
        .single();

      if (orgError || !orgData) {
        if (nextLogoPath && typeof nextLogoPath === 'string') {
          await removeOrganizationLogo(directClient, nextLogoPath);
        }
        const mapped = mapGymDatabaseError(
          orgError,
          'Failed to update gym organization details.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if (
        (logoOptions?.logoFile || logoOptions?.removeLogo) &&
        logoOptions?.currentLogoPath &&
        logoOptions.currentLogoPath !== nextLogoPath
      ) {
        await removeOrganizationLogo(directClient, logoOptions.currentLogoPath);
      }

      const { error: bpError } = await directClient.from('organization_settings').upsert(
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.BUSINESS_PROFILE,
          setting_value: cleanBusinessProfile,
        },
        { onConflict: 'organization_id,setting_key' }
      );

      if (bpError) {
        const mapped = mapGymDatabaseError(
          bpError,
          'Gym record saved, but business profile settings could not be updated.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const updatedOrg = orgData as OrganizationRecord;
      const logoSignedUrl = await getOrganizationLogoSignedUrl(
        directClient,
        updatedOrg.logo_url
      );

      await appendActivityLogDirect(directClient, {
        organizationId,
        userId: userId && validateUuid(userId).valid ? userId : null,
        action: logoAction ?? 'gym_info_updated',
        entityType: 'organization',
        entityId: organizationId,
        description: logoAction
          ? `Updated gym details and ${logoAction === 'gym_logo_updated' ? 'uploaded new logo' : 'removed logo'} for ${updatedOrg.name}.`
          : `Updated gym profile (${updatedOrg.name}, ${updatedOrg.currency}, ${updatedOrg.timezone}).`,
        metadata: {
          currency: updatedOrg.currency,
          timezone: updatedOrg.timezone,
          logoChanged: Boolean(logoAction),
        },
      });

      return okResult({
        organization: updatedOrg,
        logoSignedUrl,
        businessProfile: cleanBusinessProfile,
      });
    },

    async updateApplicationSettings(
      organizationId: string,
      userId: string | null,
      nextSettings: GymApplicationSettings,
      changedSectionLabel = 'Application Settings'
    ): Promise<ServiceResult<GymApplicationSettings>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const validations = [
        validateExpiryAlertConfig(nextSettings.expiryReminderPeriods),
        validateReceiptCustomization(nextSettings.receiptCustomization),
        validateDefaultMembershipSettings(nextSettings.defaultMembershipSettings),
        validatePaymentMethodsSettings(nextSettings.paymentMethods),
        validateExpenseCategoriesSettings(nextSettings.expenseCategories),
      ];
      const firstError = validations.find(Boolean);
      if (firstError) {
        return errorResult('VALIDATION_ERROR', firstError);
      }

      const cleanSettings: GymApplicationSettings = {
        ...nextSettings,
        expiryReminderPeriods: {
          primaryDays: Math.trunc(nextSettings.expiryReminderPeriods.primaryDays),
          secondaryDays: Math.trunc(nextSettings.expiryReminderPeriods.secondaryDays),
        },
        receiptCustomization: {
          ...nextSettings.receiptCustomization,
          receiptPrefix: nextSettings.receiptCustomization.receiptPrefix.trim().toUpperCase(),
          headerSubtitle: nextSettings.receiptCustomization.headerSubtitle.trim(),
          footerMessage: nextSettings.receiptCustomization.footerMessage.trim(),
        },
        defaultMembershipSettings: {
          ...nextSettings.defaultMembershipSettings,
          defaultDiscountAmount: Number(
            Number(nextSettings.defaultMembershipSettings.defaultDiscountAmount || 0).toFixed(2)
          ),
          gracePeriodDays: Math.trunc(nextSettings.defaultMembershipSettings.gracePeriodDays),
        },
        paymentMethods: nextSettings.paymentMethods.map((m) => ({
          ...m,
          label: m.label.trim(),
        })),
        expenseCategories: nextSettings.expenseCategories.map((c) => ({
          ...c,
          label: c.label.trim(),
        })),
      };

      const rowsToUpsert = [
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.DASHBOARD_PREFERENCES,
          setting_value: cleanSettings.dashboardPreferences,
        },
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.EXPIRY_REMINDER_PERIODS,
          setting_value: {
            days: cleanSettings.expiryReminderPeriods.primaryDays,
            secondary_days: cleanSettings.expiryReminderPeriods.secondaryDays,
          },
        },
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.RECEIPT_CUSTOMIZATION,
          setting_value: cleanSettings.receiptCustomization,
        },
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.BILLING_RULES,
          setting_value: {
            allow_partial_payments:
              cleanSettings.defaultMembershipSettings.allowPartialPayments,
          },
        },
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.DEFAULT_MEMBERSHIP_SETTINGS,
          setting_value: cleanSettings.defaultMembershipSettings,
        },
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.PAYMENT_METHODS_CONFIG,
          setting_value: { items: cleanSettings.paymentMethods },
        },
        {
          organization_id: organizationId,
          setting_key: SETTING_KEYS.EXPENSE_CATEGORIES_CONFIG,
          setting_value: { items: cleanSettings.expenseCategories },
        },
      ];

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const repo = createGymLocalRepository(db);
        const existingSettings = await repo.listOrganizationSettings(organizationId);
        const byKey = new Map(existingSettings.map((s) => [s.setting_key, s]));
        const validUserId = userId && validateUuid(userId).valid ? userId : null;
        const logId = generateClientUuid();
        const nowIso = new Date().toISOString();

        let lastSettingId = '';
        await db.transaction(
          'rw',
          [db.organization_settings, db.activity_logs, db.sync_queue, db.sync_metadata],
          async () => {
            for (const row of rowsToUpsert) {
              const prev = byKey.get(row.setting_key);
              const recId = prev?.id ?? generateClientUuid();
              lastSettingId = recId;
              const baseVer = Number(prev?.version ?? 1);
              const pendingMeta = await stampLocalPendingFields(db, baseVer);
              const record: OrganizationSettingRecord = {
                id: recId,
                organization_id: organizationId,
                setting_key: row.setting_key,
                setting_value: row.setting_value as unknown as Record<string, unknown>,
                ...pendingMeta,
              };
              await db.organization_settings.put(record);
              await enqueueMutation(db, {
                organization_id: organizationId,
                table_name: 'organization_settings',
                record_id: recId,
                operation: 'INSERT',
                payload: row,
                base_version: baseVer,
              });
            }

            const logMeta = await stampLocalPendingFields(db, 1);
            const logRecord: ActivityLogRecord = {
              id: logId,
              organization_id: organizationId,
              user_id: validUserId,
              action: 'app_settings_updated',
              entity_type: 'organization_settings',
              entity_id: organizationId,
              description: `Updated ${changedSectionLabel} (expiry alerts: ${cleanSettings.expiryReminderPeriods.primaryDays}d / ${cleanSettings.expiryReminderPeriods.secondaryDays}d).`,
              metadata: {
                section: changedSectionLabel,
                expiryAlertDays: cleanSettings.expiryReminderPeriods,
                allowPartialPayments:
                  cleanSettings.defaultMembershipSettings.allowPartialPayments,
              },
              created_at: nowIso,
              ...logMeta,
            };
            await db.activity_logs.put(logRecord);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'activity_logs',
              record_id: logId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
                user_id: validUserId,
                action: logRecord.action,
                entity_type: logRecord.entity_type,
                entity_id: logRecord.entity_id,
                description: logRecord.description,
                metadata: logRecord.metadata,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'organization_settings',
          recordId: lastSettingId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        return okResult(cleanSettings);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient
        .from('organization_settings')
        .upsert(rowsToUpsert, { onConflict: 'organization_id,setting_key' });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to save application settings.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      await appendActivityLogDirect(directClient, {
        organizationId,
        userId: userId && validateUuid(userId).valid ? userId : null,
        action: 'app_settings_updated',
        entityType: 'organization_settings',
        entityId: organizationId,
        description: `Updated ${changedSectionLabel} (expiry alerts: ${cleanSettings.expiryReminderPeriods.primaryDays}d / ${cleanSettings.expiryReminderPeriods.secondaryDays}d).`,
        metadata: {
          section: changedSectionLabel,
          expiryAlertDays: cleanSettings.expiryReminderPeriods,
          allowPartialPayments:
            cleanSettings.defaultMembershipSettings.allowPartialPayments,
        },
      });

      return okResult(cleanSettings);
    },

    async updateOwnerProfile(
      organizationId: string,
      userId: string,
      payload: OwnerProfileUpdatePayload
    ): Promise<ServiceResult<ProfileRecord>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const userCheck = validateUuid(userId);
      if (!userCheck.valid) {
        return errorResult('INVALID_USER_ID', 'Invalid authenticated owner ID.');
      }

      const validationError = validateOwnerProfilePayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const cleanName = payload.full_name.trim();
      const cleanPhone = payload.phone?.trim() || null;

      const { data: profileData, error: profileError } = await client
        .from('profiles')
        .upsert(
          {
            id: userId,
            full_name: cleanName,
            phone: cleanPhone,
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();

      if (profileError || !profileData) {
        const mapped = mapGymDatabaseError(
          profileError,
          'Failed to update owner profile.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const { error: authUpdateErr } = await client.auth.updateUser({
        data: {
          full_name: cleanName,
          phone: cleanPhone ?? '',
        },
      });

      if (authUpdateErr) {
        return errorResult(
          authUpdateErr.code ?? 'AUTH_PROFILE_SYNC_FAILED',
          mapAuthErrorMessage(
            authUpdateErr.message,
            'Profile saved, but failed to sync authentication metadata.'
          )
        );
      }

      await appendActivityLogDirect(client, {
        organizationId,
        userId,
        action: 'owner_profile_updated',
        entityType: 'owner_account',
        entityId: userId,
        description: `Updated owner personal information (${cleanName}).`,
        metadata: {
          full_name: cleanName,
          phone_updated: Boolean(cleanPhone),
        },
      });

      return okResult(profileData as ProfileRecord);
    },

    async changeOwnerPassword(
      organizationId: string,
      userId: string,
      payload: PasswordChangePayload
    ): Promise<ServiceResult<boolean>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const userCheck = validateUuid(userId);
      if (!userCheck.valid) {
        return errorResult('INVALID_USER_ID', 'Invalid authenticated owner ID.');
      }

      const validationError = validatePasswordChangePayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { error } = await client.auth.updateUser({
        password: payload.newPassword,
      });

      if (error) {
        return errorResult(
          error.code ?? 'AUTH_UPDATE_PASSWORD_FAILED',
          mapAuthErrorMessage(error.message, 'Unable to change owner password.')
        );
      }

      await appendActivityLogDirect(client, {
        organizationId,
        userId,
        action: 'owner_password_changed',
        entityType: 'owner_account',
        entityId: userId,
        description: 'Owner changed account password via Supabase Auth.',
        metadata: { method: 'authenticated_update' },
      });

      return okResult(true);
    },

    async sendOwnerPasswordReset(
      organizationId: string,
      userId: string,
      email: string
    ): Promise<ServiceResult<boolean>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const emailCheck = validateEmail(email);
      if (!emailCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          emailCheck.error || 'Valid owner email is required.'
        );
      }

      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/forgot-password`
          : undefined;

      const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
        redirectTo,
      });

      if (error) {
        return errorResult(
          error.code ?? 'AUTH_RESET_FAILED',
          mapAuthErrorMessage(
            error.message,
            'Unable to send password recovery email.'
          )
        );
      }

      await appendActivityLogDirect(client, {
        organizationId,
        userId: validateUuid(userId).valid ? userId : null,
        action: 'password_reset_requested',
        entityType: 'owner_account',
        entityId: validateUuid(userId).valid ? userId : organizationId,
        description: `Sent password reset email to ${email.trim()}.`,
      });

      return okResult(true);
    },

    async listActivityLogs(
      organizationId: string,
      limit = 200
    ): Promise<ServiceResult<ActivityLogRecord[]>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'activity_logs',
        ]);
        if (hydrateErr) return hydrateErr;

        return okResult(
          await createGymLocalRepository(db).listActivityLogs(organizationId, limit)
        );
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('activity_logs')
        .select('*')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to load activity logs.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult((data ?? []) as ActivityLogRecord[]);
    },

    async exportDatasetCsv(
      organizationId: string,
      userId: string | null,
      dataset: ExportDatasetType
    ): Promise<ServiceResult<CsvExportResult>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const todayIso = getTodayIsoDate();
      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const repo = createGymLocalRepository(db);
        const org = await repo.getOrganization(organizationId);
        if (!org) {
          return errorResult('NOT_FOUND', 'Organization not found for export.');
        }

        const currency = org.currency || 'USD';
        const safeOrgSlug =
          org.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'gym';

        let csvContent = '';
        let rowCount = 0;

        if (dataset === 'members') {
          const [members, memberships] = await Promise.all([
            repo.listMembers(organizationId),
            repo.listMemberships(organizationId),
          ]);
          const sortedMs = [...memberships].sort((a, b) =>
            b.expiry_date.localeCompare(a.expiry_date)
          );
          const latestStatus = new Map<string, string>();
          for (const ms of sortedMs) {
            if (!latestStatus.has(ms.member_id)) {
              latestStatus.set(ms.member_id, `${ms.status} (until ${ms.expiry_date})`);
            }
          }
          csvContent = buildMembersCsv(members, latestStatus);
          rowCount = members.length;
        } else if (dataset === 'payments') {
          const [payments, allMembers, memberships] = await Promise.all([
            repo.listPayments(organizationId),
            repo.listAllMembersIncludingDeleted(organizationId),
            repo.listMemberships(organizationId),
          ]);
          const memberMap = new Map(allMembers.map((m) => [m.id, m]));
          const membershipMap = new Map(memberships.map((ms) => [ms.id, ms]));
          const byMembership = new Map<string, PaymentRecord[]>();
          for (const p of payments) {
            const list = byMembership.get(p.membership_id) ?? [];
            list.push(p);
            byMembership.set(p.membership_id, list);
          }

          const rows: PaymentCsvRow[] = payments.map((p) => {
            const member = memberMap.get(p.member_id);
            const ms = membershipMap.get(p.membership_id);
            const breakdown = calculateReceiptBalances(
              ms?.total_fee ?? p.amount,
              ms?.discount ?? 0,
              byMembership.get(p.membership_id) ?? [p],
              p.id
            );
            return {
              receiptNumber: p.receipt_number || `RCP-${p.id.slice(0, 8).toUpperCase()}`,
              paymentDate: p.payment_date.slice(0, 10),
              memberName: member?.full_name ?? 'Member',
              memberCode: member?.member_code ?? '',
              planName: ms?.plan_name_snapshot ?? 'Membership',
              paymentMethod: formatPaymentMethodLabel(p.payment_method),
              referenceNumber: p.reference_number ?? '',
              paymentStatus: formatPaymentStatusLabel(p.payment_status),
              amount: Number(p.amount || 0),
              previousBalance: breakdown.previousBalance,
              remainingBalance: breakdown.remainingBalance,
              notes: p.notes ?? '',
            };
          });
          csvContent = buildPaymentsCsv(rows, currency);
          rowCount = rows.length;
        } else if (dataset === 'expenses') {
          const expenses = await repo.listExpenses(organizationId);
          csvContent = formatExpensesCsv(expenses);
          rowCount = expenses.length;
        } else if (dataset === 'attendance') {
          const [attList, allMembers] = await Promise.all([
            repo.listAttendance(organizationId),
            repo.listAllMembersIncludingDeleted(organizationId),
          ]);
          const memberMap = new Map(allMembers.map((m) => [m.id, m]));
          const attendanceRows: AttendanceItemWithMember[] = attList.map((rec) => {
            const m = memberMap.get(rec.member_id);
            const mins = rec.check_out_time
              ? calculateSessionMinutes(rec.check_in_time, rec.check_out_time)
              : null;
            return {
              ...rec,
              memberName: m?.full_name ?? 'Member',
              memberCode: m?.member_code ?? null,
              memberPhone: m?.phone ?? '',
              photoUrl: m?.photo_url ?? null,
              photoSignedUrl: null,
              durationMinutes: mins,
              durationFormatted: formatDurationFromMinutes(mins),
              isActiveSession: !rec.check_out_time,
            };
          });
          csvContent = buildAttendanceCsv(attendanceRows);
          rowCount = attendanceRows.length;
        } else {
          const reportsSvc = createReportsService(resolveClient, serviceOptions);
          const reportRes = await reportsSvc.getComprehensiveReports(organizationId, 'all');
          if (!reportRes.ok || !reportRes.data) {
            return errorResult(
              reportRes.error?.code ?? 'REPORT_EXPORT_FAILED',
              reportRes.error?.message ?? 'Failed to compile report export.'
            );
          }
          csvContent = buildComprehensiveReportCsv(org, reportRes.data);
          rowCount =
            reportRes.data.statementRows.length +
            reportRes.data.membership.planPopularity.length;
        }

        const filename = `${safeOrgSlug}-${dataset}-${todayIso}.csv`;
        const logId = generateClientUuid();
        const validUserId = userId && validateUuid(userId).valid ? userId : null;
        const logMeta = await stampLocalPendingFields(db, 1);

        const logRecord: ActivityLogRecord = {
          id: logId,
          organization_id: organizationId,
          user_id: validUserId,
          action: 'data_exported_csv',
          entity_type: 'data_export',
          entity_id: organizationId,
          description: `Exported ${dataset} dataset (${rowCount} records) to ${filename}.`,
          metadata: { dataset, filename, rowCount },
          created_at: logMeta.updated_at,
          ...logMeta,
        };

        await db.transaction(
          'rw',
          [db.activity_logs, db.sync_queue, db.sync_metadata],
          async () => {
            await db.activity_logs.put(logRecord);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'activity_logs',
              record_id: logId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
                user_id: validUserId,
                action: logRecord.action,
                entity_type: logRecord.entity_type,
                entity_id: logRecord.entity_id,
                description: logRecord.description,
                metadata: logRecord.metadata,
              },
              base_version: 1,
            });
          }
        );

        if (client && isOnlineNow()) {
          void syncNow();
        }

        return okResult({
          dataset,
          filename,
          csvContent,
          rowCount,
        });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const orgRes = await directClient
        .from('organizations')
        .select('id, name, currency')
        .eq('id', organizationId)
        .single();

      if (orgRes.error || !orgRes.data) {
        const mapped = mapGymDatabaseError(
          orgRes.error,
          'Failed to verify organization before export.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const org = orgRes.data as Pick<OrganizationRecord, 'id' | 'name' | 'currency'>;
      const currency = org.currency || 'USD';
      const safeOrgSlug =
        org.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'gym';

      let csvContent = '';
      let rowCount = 0;

      if (dataset === 'members') {
        const [membersRes, membershipsRes] = await Promise.all([
          directClient
            .from('gym_members')
            .select('*')
            .eq('organization_id', organizationId)
            .is('deleted_at', null)
            .order('created_at', { ascending: false }),
          directClient
            .from('memberships')
            .select('member_id, status, expiry_date')
            .eq('organization_id', organizationId)
            .order('expiry_date', { ascending: false }),
        ]);

        if (membersRes.error) {
          const mapped = mapGymDatabaseError(membersRes.error, 'Failed to export members.');
          return errorResult(mapped.code, mapped.message, mapped.details);
        }

        const latestStatus = new Map<string, string>();
        for (const ms of (membershipsRes.data ?? []) as Array<{
          member_id: string;
          status: string;
          expiry_date: string;
        }>) {
          if (!latestStatus.has(ms.member_id)) {
            latestStatus.set(ms.member_id, `${ms.status} (until ${ms.expiry_date})`);
          }
        }

        const members = (membersRes.data ?? []) as GymMemberRecord[];
        csvContent = buildMembersCsv(members, latestStatus);
        rowCount = members.length;
      } else if (dataset === 'payments') {
        const [paymentsRes, membersRes, membershipsRes] = await Promise.all([
          directClient
            .from('payments')
            .select('*')
            .eq('organization_id', organizationId)
            .order('payment_date', { ascending: false }),
          directClient
            .from('gym_members')
            .select('id, member_code, full_name')
            .eq('organization_id', organizationId),
          directClient
            .from('memberships')
            .select('id, plan_name_snapshot, total_fee, discount')
            .eq('organization_id', organizationId),
        ]);

        if (paymentsRes.error) {
          const mapped = mapGymDatabaseError(paymentsRes.error, 'Failed to export payments.');
          return errorResult(mapped.code, mapped.message, mapped.details);
        }

        const payments = (paymentsRes.data ?? []) as PaymentRecord[];
        const memberMap = new Map<string, { member_code: string | null; full_name: string }>();
        for (const m of (membersRes.data ?? []) as Array<{
          id: string;
          member_code: string | null;
          full_name: string;
        }>) {
          memberMap.set(m.id, m);
        }
        const membershipMap = new Map<
          string,
          { plan_name_snapshot: string; total_fee: number; discount: number }
        >();
        for (const ms of (membershipsRes.data ?? []) as Array<{
          id: string;
          plan_name_snapshot: string;
          total_fee: number;
          discount: number;
        }>) {
          membershipMap.set(ms.id, ms);
        }

        const byMembership = new Map<string, PaymentRecord[]>();
        for (const p of payments) {
          const list = byMembership.get(p.membership_id) ?? [];
          list.push(p);
          byMembership.set(p.membership_id, list);
        }

        const rows: PaymentCsvRow[] = payments.map((p) => {
          const member = memberMap.get(p.member_id);
          const ms = membershipMap.get(p.membership_id);
          const breakdown = calculateReceiptBalances(
            ms?.total_fee ?? p.amount,
            ms?.discount ?? 0,
            byMembership.get(p.membership_id) ?? [p],
            p.id
          );
          return {
            receiptNumber: p.receipt_number || `RCP-${p.id.slice(0, 8).toUpperCase()}`,
            paymentDate: p.payment_date.slice(0, 10),
            memberName: member?.full_name ?? 'Member',
            memberCode: member?.member_code ?? '',
            planName: ms?.plan_name_snapshot ?? 'Membership',
            paymentMethod: formatPaymentMethodLabel(p.payment_method),
            referenceNumber: p.reference_number ?? '',
            paymentStatus: formatPaymentStatusLabel(p.payment_status),
            amount: Number(p.amount || 0),
            previousBalance: breakdown.previousBalance,
            remainingBalance: breakdown.remainingBalance,
            notes: p.notes ?? '',
          };
        });

        csvContent = buildPaymentsCsv(rows, currency);
        rowCount = rows.length;
      } else if (dataset === 'expenses') {
        const { data: expData, error: expErr } = await directClient
          .from('expenses')
          .select('*')
          .eq('organization_id', organizationId)
          .order('expense_date', { ascending: false });

        if (expErr) {
          const mapped = mapGymDatabaseError(expErr, 'Failed to export expenses.');
          return errorResult(mapped.code, mapped.message, mapped.details);
        }

        const expenses = (expData ?? []) as ExpenseRecord[];
        csvContent = formatExpensesCsv(expenses);
        rowCount = expenses.length;
      } else if (dataset === 'attendance') {
        const [attRes, membersRes] = await Promise.all([
          directClient
            .from('attendance')
            .select('*')
            .eq('organization_id', organizationId)
            .order('attendance_date', { ascending: false })
            .order('check_in_time', { ascending: false }),
          directClient
            .from('gym_members')
            .select('id, member_code, full_name, phone, photo_url')
            .eq('organization_id', organizationId),
        ]);

        if (attRes.error) {
          const mapped = mapGymDatabaseError(attRes.error, 'Failed to export attendance.');
          return errorResult(mapped.code, mapped.message, mapped.details);
        }

        const memberMap = new Map<
          string,
          Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone' | 'photo_url'>
        >();
        for (const m of (membersRes.data ?? []) as Array<
          Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone' | 'photo_url'>
        >) {
          memberMap.set(m.id, m);
        }

        const attendanceRows: AttendanceItemWithMember[] = (
          (attRes.data ?? []) as AttendanceRecord[]
        ).map((rec) => {
          const m = memberMap.get(rec.member_id);
          const mins = rec.check_out_time
            ? calculateSessionMinutes(rec.check_in_time, rec.check_out_time)
            : null;
          return {
            ...rec,
            memberName: m?.full_name ?? 'Member',
            memberCode: m?.member_code ?? null,
            memberPhone: m?.phone ?? '',
            photoUrl: m?.photo_url ?? null,
            photoSignedUrl: null,
            durationMinutes: mins,
            durationFormatted: formatDurationFromMinutes(mins),
            isActiveSession: !rec.check_out_time,
          };
        });

        csvContent = buildAttendanceCsv(attendanceRows);
        rowCount = attendanceRows.length;
      } else {
        const reportsSvc = createReportsService(() => directClient);
        const reportRes = await reportsSvc.getComprehensiveReports(organizationId, 'all');
        if (!reportRes.ok || !reportRes.data) {
          return errorResult(
            reportRes.error?.code ?? 'REPORT_EXPORT_FAILED',
            reportRes.error?.message ?? 'Failed to compile report export.'
          );
        }
        csvContent = buildComprehensiveReportCsv(org, reportRes.data);
        rowCount =
          reportRes.data.statementRows.length +
          reportRes.data.membership.planPopularity.length;
      }

      const filename = `${safeOrgSlug}-${dataset}-${todayIso}.csv`;

      await appendActivityLogDirect(directClient, {
        organizationId,
        userId: userId && validateUuid(userId).valid ? userId : null,
        action: 'data_exported_csv',
        entityType: 'data_export',
        entityId: organizationId,
        description: `Exported ${dataset} dataset (${rowCount} records) to ${filename}.`,
        metadata: { dataset, filename, rowCount },
      });

      return okResult({
        dataset,
        filename,
        csvContent,
        rowCount,
      });
    },
  };
}

export const settingsService = createSettingsService();
