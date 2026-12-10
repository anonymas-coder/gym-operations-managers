import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import {
  errorResult,
  okResult,
} from '../../../core/services/baseRepository';
import type {
  ActivityLogRecord,
  GymMemberRecord,
  MembershipBalanceRecord,
  MembershipPlanRecord,
  MembershipRecord,
  MembershipStatus,
  OrganizationSettingRecord,
  PaymentState,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import {
  validateRequiredText,
  validateUuid,
} from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import { runPullSync } from '../../../services/sync/pullSync';
import { enqueueMutation } from '../../../services/sync/syncQueue';
import {
  computeMembershipStatus,
  DEFAULT_EXPIRY_ALERT_CONFIG,
  getTodayIsoDate,
  parseIsoDateParts,
  type ExpiryAlertConfig,
} from '../utils/membershipCalculations';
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

export interface MembershipPlanPayload {
  plan_name: string;
  duration_days: number;
  price: number;
  description?: string | null;
  is_active: boolean;
}

export interface MembershipAssignmentPayload {
  member_id: string;
  plan_id: string;
  start_date: string;
  expiry_date: string;
  total_fee: number;
  discount: number;
  notes?: string | null;
}

export interface MembershipWithMember extends MembershipRecord {
  computedStatus: MembershipStatus;
  memberName: string;
  memberCode: string | null;
  memberPhone: string;
  memberDeleted: boolean;
  netFee: number;
  paidAmount: number;
  remainingBalance: number;
  paymentState: PaymentState;
}

export const DEFAULT_GYM_PLANS: Array<{
  plan_name: string;
  duration_days: number;
  price: number;
  description: string;
}> = [
  {
    plan_name: 'Monthly',
    duration_days: 30,
    price: 49,
    description: 'Standard 30-day gym membership access.',
  },
  {
    plan_name: '3 Months',
    duration_days: 90,
    price: 129,
    description: 'Quarterly 90-day membership package.',
  },
  {
    plan_name: '6 Months',
    duration_days: 180,
    price: 239,
    description: 'Semi-annual 180-day membership package.',
  },
  {
    plan_name: 'Yearly',
    duration_days: 365,
    price: 429,
    description: 'Full 365-day annual gym membership.',
  },
];

export function validatePlanPayload(payload: MembershipPlanPayload): string | null {
  const nameCheck = validateRequiredText(payload.plan_name, 'Plan name', 2);
  if (!nameCheck.valid) return nameCheck.error;

  if (!Number.isInteger(payload.duration_days) || payload.duration_days <= 0) {
    return 'Duration must be a whole number of days greater than 0.';
  }

  if (!Number.isFinite(payload.price) || payload.price < 0) {
    return 'Plan price must be 0 or greater.';
  }

  return null;
}

export function validateMembershipAssignmentPayload(
  payload: MembershipAssignmentPayload
): string | null {
  const memberCheck = validateUuid(payload.member_id);
  if (!memberCheck.valid) return 'Please select a valid gym member.';

  const planCheck = validateUuid(payload.plan_id);
  if (!planCheck.valid) return 'Please select a valid membership plan.';

  if (!parseIsoDateParts(payload.start_date)) {
    return 'Start date must be a valid date (YYYY-MM-DD).';
  }
  if (!parseIsoDateParts(payload.expiry_date)) {
    return 'Expiry date must be a valid date (YYYY-MM-DD).';
  }
  if (payload.expiry_date < payload.start_date) {
    return 'Expiry date cannot be earlier than start date.';
  }

  if (!Number.isFinite(payload.total_fee) || payload.total_fee < 0) {
    return 'Total fee must be 0 or greater.';
  }
  if (!Number.isFinite(payload.discount) || payload.discount < 0) {
    return 'Discount cannot be negative.';
  }
  if (payload.discount > payload.total_fee) {
    return 'Discount cannot exceed total fee.';
  }

  return null;
}

export function createMembershipService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient,
  serviceOptions?: LocalServiceOptions
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.'),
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
    async listPlans(organizationId: string): Promise<ServiceResult<MembershipPlanRecord[]>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'membership_plans',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        return okResult(await repo.listPlans(organizationId));
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('membership_plans')
        .select('*')
        .eq('organization_id', organizationId)
        .order('duration_days', { ascending: true })
        .order('plan_name', { ascending: true });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to load membership plans.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult((data ?? []) as MembershipPlanRecord[]);
    },

    async seedDefaultPlans(
      organizationId: string
    ): Promise<ServiceResult<MembershipPlanRecord[]>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        if (client && isOnlineNow()) {
          const { error: rpcError } = await client.rpc('seed_default_membership_plans', {
            p_organization_id: organizationId,
          });
          if (rpcError) {
            const mapped = mapGymDatabaseError(
              rpcError,
              'Failed to create default membership plans.'
            );
            return errorResult(mapped.code, mapped.message, mapped.details);
          }
          await runPullSync(db, client, organizationId, {
            tables: ['membership_plans'],
            fullRefresh: true,
          });
          return this.listPlans(organizationId);
        }

        const existing = await createGymLocalRepository(db).listPlans(organizationId);
        const existingNames = new Set(existing.map((p) => p.plan_name.toLowerCase()));
        const pendingMeta = await stampLocalPendingFields(db, 1);
        let firstNewPlanId: string | null = null;

        await db.transaction(
          'rw',
          [db.membership_plans, db.sync_queue, db.sync_metadata],
          async () => {
            for (const preset of DEFAULT_GYM_PLANS) {
              if (existingNames.has(preset.plan_name.toLowerCase())) continue;
              const planId = generateClientUuid();
              if (!firstNewPlanId) firstNewPlanId = planId;
              const record: MembershipPlanRecord = {
                id: planId,
                organization_id: organizationId,
                plan_name: preset.plan_name,
                duration_days: preset.duration_days,
                price: preset.price,
                description: preset.description,
                is_active: true,
                created_at: pendingMeta.updated_at,
                ...pendingMeta,
              };
              await db.membership_plans.put(record);
              await enqueueMutation(db, {
                organization_id: organizationId,
                table_name: 'membership_plans',
                record_id: planId,
                operation: 'INSERT',
                payload: {
                  organization_id: organizationId,
                  plan_name: preset.plan_name,
                  duration_days: preset.duration_days,
                  price: preset.price,
                  description: preset.description,
                  is_active: true,
                },
                base_version: 1,
              });
            }
          }
        );

        if (firstNewPlanId && client && isOnlineNow()) {
          await syncNow();
        }
        return this.listPlans(organizationId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error: rpcError } = await directClient.rpc('seed_default_membership_plans', {
        p_organization_id: organizationId,
      });

      if (rpcError) {
        const mapped = mapGymDatabaseError(
          rpcError,
          'Failed to create default membership plans.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return this.listPlans(organizationId);
    },

    async createPlan(
      organizationId: string,
      payload: MembershipPlanPayload
    ): Promise<ServiceResult<MembershipPlanRecord>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const validationError = validatePlanPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existingPlans = await createGymLocalRepository(db).listPlans(organizationId);
        const cleanName = payload.plan_name.trim().toLowerCase();
        if (existingPlans.some((p) => p.plan_name.trim().toLowerCase() === cleanName)) {
          return errorResult(
            'DUPLICATE_PLAN_NAME',
            'A membership plan with this name already exists.'
          );
        }

        const planId = generateClientUuid();
        const logId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);

        const insertPayload = {
          organization_id: organizationId,
          plan_name: payload.plan_name.trim(),
          duration_days: Math.trunc(payload.duration_days),
          price: Number(payload.price.toFixed(2)),
          description: payload.description?.trim() || null,
          is_active: payload.is_active,
        };

        const localPlan: MembershipPlanRecord = {
          id: planId,
          ...insertPayload,
          created_at: pendingMeta.updated_at,
          ...pendingMeta,
        };

        const logRecord: ActivityLogRecord = {
          id: logId,
          organization_id: organizationId,
          user_id: null,
          action: 'plan_created',
          entity_type: 'membership_plan',
          entity_id: planId,
          description: `Created plan ${localPlan.plan_name} (${localPlan.duration_days} days)`,
          metadata: { price: localPlan.price, duration_days: localPlan.duration_days },
          created_at: pendingMeta.updated_at,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.membership_plans, db.activity_logs, db.sync_queue, db.sync_metadata],
          async () => {
            await db.membership_plans.put(localPlan);
            await db.activity_logs.put(logRecord);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'membership_plans',
              record_id: planId,
              operation: 'INSERT',
              payload: insertPayload,
              base_version: 1,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'activity_logs',
              record_id: logId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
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
          tableName: 'membership_plans',
          recordId: planId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const latest = await db.membership_plans.get(planId);
        return okResult(latest ?? localPlan);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('membership_plans')
        .insert({
          organization_id: organizationId,
          plan_name: payload.plan_name.trim(),
          duration_days: Math.trunc(payload.duration_days),
          price: Number(payload.price.toFixed(2)),
          description: payload.description?.trim() || null,
          is_active: payload.is_active,
        })
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to create membership plan.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const plan = data as MembershipPlanRecord;
      await directClient.from('activity_logs').insert({
        organization_id: organizationId,
        action: 'plan_created',
        entity_type: 'membership_plan',
        entity_id: plan.id,
        description: `Created plan ${plan.plan_name} (${plan.duration_days} days)`,
        metadata: { price: plan.price, duration_days: plan.duration_days },
      });

      return okResult(plan);
    },

    async updatePlan(
      organizationId: string,
      planId: string,
      payload: MembershipPlanPayload
    ): Promise<ServiceResult<MembershipPlanRecord>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const planIdCheck = validateUuid(planId);
      if (!planIdCheck.valid) {
        return errorResult('INVALID_PLAN_ID', planIdCheck.error || 'Invalid plan ID.');
      }

      const validationError = validatePlanPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.membership_plans.get(planId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Membership plan not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);
        const updateFields = {
          plan_name: payload.plan_name.trim(),
          duration_days: Math.trunc(payload.duration_days),
          price: Number(payload.price.toFixed(2)),
          description: payload.description?.trim() || null,
          is_active: payload.is_active,
        };

        const updatedLocal: MembershipPlanRecord = {
          ...existing,
          ...updateFields,
          ...pendingMeta,
        };

        const logId = generateClientUuid();
        const logRecord: ActivityLogRecord = {
          id: logId,
          organization_id: organizationId,
          user_id: null,
          action: 'plan_updated',
          entity_type: 'membership_plan',
          entity_id: planId,
          description: `Updated plan ${updatedLocal.plan_name}`,
          metadata: {
            price: updatedLocal.price,
            duration_days: updatedLocal.duration_days,
            is_active: updatedLocal.is_active,
          },
          created_at: pendingMeta.updated_at,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.membership_plans, db.activity_logs, db.sync_queue, db.sync_metadata],
          async () => {
            await db.membership_plans.put(updatedLocal);
            await db.activity_logs.put(logRecord);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'membership_plans',
              record_id: planId,
              operation: 'UPDATE',
              payload: updateFields,
              base_version: baseVersion,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'activity_logs',
              record_id: logId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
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
          tableName: 'membership_plans',
          recordId: planId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const latest = await db.membership_plans.get(planId);
        return okResult(latest ?? updatedLocal);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('membership_plans')
        .update({
          plan_name: payload.plan_name.trim(),
          duration_days: Math.trunc(payload.duration_days),
          price: Number(payload.price.toFixed(2)),
          description: payload.description?.trim() || null,
          is_active: payload.is_active,
        })
        .eq('id', planId)
        .eq('organization_id', organizationId)
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to update membership plan.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const plan = data as MembershipPlanRecord;
      await directClient.from('activity_logs').insert({
        organization_id: organizationId,
        action: 'plan_updated',
        entity_type: 'membership_plan',
        entity_id: plan.id,
        description: `Updated plan ${plan.plan_name}`,
        metadata: {
          price: plan.price,
          duration_days: plan.duration_days,
          is_active: plan.is_active,
        },
      });

      return okResult(plan);
    },

    async togglePlanActive(
      organizationId: string,
      planId: string,
      isActive: boolean
    ): Promise<ServiceResult<MembershipPlanRecord>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const planIdCheck = validateUuid(planId);
      if (!planIdCheck.valid) {
        return errorResult('INVALID_PLAN_ID', planIdCheck.error || 'Invalid plan ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.membership_plans.get(planId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Membership plan not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);
        const updatedLocal: MembershipPlanRecord = {
          ...existing,
          is_active: isActive,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.membership_plans, db.sync_queue, db.sync_metadata],
          async () => {
            await db.membership_plans.put(updatedLocal);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'membership_plans',
              record_id: planId,
              operation: 'UPDATE',
              payload: { is_active: isActive },
              base_version: baseVersion,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'membership_plans',
          recordId: planId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const latest = await db.membership_plans.get(planId);
        return okResult(latest ?? updatedLocal);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('membership_plans')
        .update({ is_active: isActive })
        .eq('id', planId)
        .eq('organization_id', organizationId)
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(
          error,
          'Failed to change plan activation status.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(data as MembershipPlanRecord);
    },

    async listMemberships(
      organizationId: string
    ): Promise<ServiceResult<MembershipWithMember[]>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'memberships',
          'gym_members',
          'payments',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [memberships, allMembers, balances] = await Promise.all([
          repo.listMemberships(organizationId),
          repo.listAllMembersIncludingDeleted(organizationId),
          repo.listMembershipBalances(organizationId),
        ]);

        const memberLookup = new Map<string, GymMemberRecord>();
        for (const m of allMembers) {
          memberLookup.set(m.id, m);
        }

        const balanceLookup = new Map<string, MembershipBalanceRecord>();
        for (const b of balances) {
          balanceLookup.set(b.membership_id, b);
        }

        const todayIso = getTodayIsoDate();
        const rows: MembershipWithMember[] = memberships.map((m) => {
          const member = memberLookup.get(m.member_id);
          const balance = balanceLookup.get(m.id);
          const computedStatus = computeMembershipStatus(m, todayIso);
          const netFee = Number(
            balance?.net_fee ?? Math.max(0, Number(m.total_fee) - Number(m.discount))
          );
          const paidAmount = Number(balance?.paid_amount ?? 0);
          const remainingBalance = Number(
            balance?.remaining_balance ?? Math.max(0, netFee - paidAmount)
          );

          return {
            ...m,
            computedStatus,
            memberName: member?.full_name ?? 'Archived Member',
            memberCode: member?.member_code ?? null,
            memberPhone: member?.phone ?? '',
            memberDeleted: Boolean(member?.deleted_at),
            netFee,
            paidAmount,
            remainingBalance,
            paymentState:
              balance?.payment_state ?? (remainingBalance <= 0 ? 'paid' : 'unpaid'),
          };
        });

        return okResult(rows);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [membershipsRes, membersRes, balancesRes] = await Promise.all([
        directClient
          .from('memberships')
          .select('*')
          .eq('organization_id', organizationId)
          .order('start_date', { ascending: false })
          .order('created_at', { ascending: false }),
        directClient
          .from('gym_members')
          .select('id, member_code, full_name, phone, deleted_at')
          .eq('organization_id', organizationId),
        directClient
          .from('membership_balances')
          .select('*')
          .eq('organization_id', organizationId),
      ]);

      if (membershipsRes.error) {
        const mapped = mapGymDatabaseError(membershipsRes.error, 'Failed to load memberships.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membersRes.error) {
        const mapped = mapGymDatabaseError(membersRes.error, 'Failed to load member details.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (balancesRes.error) {
        const mapped = mapGymDatabaseError(
          balancesRes.error,
          'Failed to load membership balances.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const memberLookup = new Map<
        string,
        Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone' | 'deleted_at'>
      >();
      for (const m of (membersRes.data ?? []) as Array<
        Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone' | 'deleted_at'>
      >) {
        memberLookup.set(m.id, m);
      }

      const balanceLookup = new Map<string, MembershipBalanceRecord>();
      for (const b of (balancesRes.data ?? []) as MembershipBalanceRecord[]) {
        balanceLookup.set(b.membership_id, b);
      }

      const todayIso = getTodayIsoDate();
      const rows: MembershipWithMember[] = ((membershipsRes.data ?? []) as MembershipRecord[]).map(
        (m) => {
          const member = memberLookup.get(m.member_id);
          const balance = balanceLookup.get(m.id);
          const computedStatus = computeMembershipStatus(m, todayIso);
          const netFee = Number(
            balance?.net_fee ?? Math.max(0, Number(m.total_fee) - Number(m.discount))
          );
          const paidAmount = Number(balance?.paid_amount ?? 0);
          const remainingBalance = Number(
            balance?.remaining_balance ?? Math.max(0, netFee - paidAmount)
          );

          return {
            ...m,
            computedStatus,
            memberName: member?.full_name ?? 'Archived Member',
            memberCode: member?.member_code ?? null,
            memberPhone: member?.phone ?? '',
            memberDeleted: Boolean(member?.deleted_at),
            netFee,
            paidAmount,
            remainingBalance,
            paymentState:
              balance?.payment_state ?? (remainingBalance <= 0 ? 'paid' : 'unpaid'),
          };
        }
      );

      return okResult(rows);
    },

    async createMembership(
      organizationId: string,
      payload: MembershipAssignmentPayload
    ): Promise<ServiceResult<string>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const validationError = validateMembershipAssignmentPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const plan = await db.membership_plans.get(payload.plan_id);
        const membershipId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);

        const localMembership: MembershipRecord = {
          id: membershipId,
          organization_id: organizationId,
          member_id: payload.member_id,
          plan_id: payload.plan_id,
          plan_name_snapshot: plan?.plan_name ?? 'Membership Plan',
          duration_days_snapshot: plan?.duration_days ?? 30,
          start_date: payload.start_date,
          expiry_date: payload.expiry_date,
          total_fee: Number(payload.total_fee.toFixed(2)),
          discount: Number(payload.discount.toFixed(2)),
          status: payload.expiry_date < getTodayIsoDate() ? 'expired' : 'active',
          renewed_from_membership_id: null,
          notes: payload.notes?.trim() || null,
          created_at: pendingMeta.updated_at,
          created_by: null,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.memberships, db.sync_queue, db.sync_metadata],
          async () => {
            await db.memberships.put(localMembership);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'memberships',
              record_id: membershipId,
              operation: 'RPC',
              rpc_name: 'create_or_renew_membership',
              payload: {
                p_organization_id: organizationId,
                p_member_id: payload.member_id,
                p_plan_id: payload.plan_id,
                p_start_date: payload.start_date,
                p_discount: Number(payload.discount.toFixed(2)),
                p_notes: payload.notes?.trim() || null,
                p_total_fee: Number(payload.total_fee.toFixed(2)),
                p_expiry_date: payload.expiry_date,
                p_renewed_from_membership_id: null,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'memberships',
          recordId: membershipId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const stillThere = await db.memberships.get(membershipId);
        if (stillThere) return okResult(stillThere.id);

        // Legacy RPC without p_id may have replaced with server ID
        const matched = await db.memberships
          .where('organization_id')
          .equals(organizationId)
          .filter(
            (m) =>
              m.member_id === payload.member_id &&
              m.plan_id === payload.plan_id &&
              m.start_date === payload.start_date
          )
          .last();
        return okResult(matched?.id ?? membershipId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('create_or_renew_membership', {
        p_organization_id: organizationId,
        p_member_id: payload.member_id,
        p_plan_id: payload.plan_id,
        p_start_date: payload.start_date,
        p_discount: Number(payload.discount.toFixed(2)),
        p_notes: payload.notes?.trim() || null,
        p_total_fee: Number(payload.total_fee.toFixed(2)),
        p_expiry_date: payload.expiry_date,
        p_renewed_from_membership_id: null,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to create membership.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async renewMembership(
      organizationId: string,
      previousMembershipId: string,
      payload: MembershipAssignmentPayload
    ): Promise<ServiceResult<string>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const prevCheck = validateUuid(previousMembershipId);
      if (!prevCheck.valid) {
        return errorResult('INVALID_MEMBERSHIP_ID', 'Invalid previous membership ID.');
      }

      const validationError = validateMembershipAssignmentPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const plan = await db.membership_plans.get(payload.plan_id);
        const membershipId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);

        // Preserve historical record: renewals always insert a linked new record
        const localRenewal: MembershipRecord = {
          id: membershipId,
          organization_id: organizationId,
          member_id: payload.member_id,
          plan_id: payload.plan_id,
          plan_name_snapshot: plan?.plan_name ?? 'Membership Plan',
          duration_days_snapshot: plan?.duration_days ?? 30,
          start_date: payload.start_date,
          expiry_date: payload.expiry_date,
          total_fee: Number(payload.total_fee.toFixed(2)),
          discount: Number(payload.discount.toFixed(2)),
          status: payload.expiry_date < getTodayIsoDate() ? 'expired' : 'active',
          renewed_from_membership_id: previousMembershipId,
          notes: payload.notes?.trim() || null,
          created_at: pendingMeta.updated_at,
          created_by: null,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.memberships, db.sync_queue, db.sync_metadata],
          async () => {
            await db.memberships.put(localRenewal);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'memberships',
              record_id: membershipId,
              operation: 'RPC',
              rpc_name: 'create_or_renew_membership',
              payload: {
                p_organization_id: organizationId,
                p_member_id: payload.member_id,
                p_plan_id: payload.plan_id,
                p_start_date: payload.start_date,
                p_discount: Number(payload.discount.toFixed(2)),
                p_notes: payload.notes?.trim() || null,
                p_total_fee: Number(payload.total_fee.toFixed(2)),
                p_expiry_date: payload.expiry_date,
                p_renewed_from_membership_id: previousMembershipId,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'memberships',
          recordId: membershipId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const stillThere = await db.memberships.get(membershipId);
        if (stillThere) return okResult(stillThere.id);

        const matched = await db.memberships
          .where('organization_id')
          .equals(organizationId)
          .filter(
            (m) =>
              m.renewed_from_membership_id === previousMembershipId &&
              m.member_id === payload.member_id
          )
          .last();
        return okResult(matched?.id ?? membershipId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('create_or_renew_membership', {
        p_organization_id: organizationId,
        p_member_id: payload.member_id,
        p_plan_id: payload.plan_id,
        p_start_date: payload.start_date,
        p_discount: Number(payload.discount.toFixed(2)),
        p_notes: payload.notes?.trim() || null,
        p_total_fee: Number(payload.total_fee.toFixed(2)),
        p_expiry_date: payload.expiry_date,
        p_renewed_from_membership_id: previousMembershipId,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to renew membership.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async cancelMembership(
      organizationId: string,
      membershipId: string,
      reason?: string
    ): Promise<ServiceResult<void>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const idCheck = validateUuid(membershipId);
      if (!idCheck.valid) {
        return errorResult('INVALID_MEMBERSHIP_ID', idCheck.error || 'Invalid membership ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.memberships.get(membershipId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Membership record not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        await db.transaction(
          'rw',
          [db.memberships, db.sync_queue, db.sync_metadata],
          async () => {
            await db.memberships.put({
              ...existing,
              status: 'cancelled',
              notes: reason?.trim()
                ? `${existing.notes ? `${existing.notes} | ` : ''}Cancelled: ${reason.trim()}`
                : existing.notes,
              ...pendingMeta,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'memberships',
              record_id: membershipId,
              operation: 'RPC',
              rpc_name: 'cancel_membership',
              payload: {
                p_organization_id: organizationId,
                p_membership_id: membershipId,
                p_reason: reason?.trim() || null,
              },
              base_version: baseVersion,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'memberships',
          recordId: membershipId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.memberships.put(existing);
          return pushRes.error;
        }
        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient.rpc('cancel_membership', {
        p_organization_id: organizationId,
        p_membership_id: membershipId,
        p_reason: reason?.trim() || null,
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to cancel membership.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async getExpiryAlertConfig(
      organizationId: string
    ): Promise<ServiceResult<ExpiryAlertConfig>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'organization_settings',
        ]);
        if (hydrateErr) return hydrateErr;

        const settings = await createGymLocalRepository(db).listOrganizationSettings(organizationId);
        const match = settings.find((s) => s.setting_key === 'membership_expiry_alert_days');
        const rawValue = (match?.setting_value ?? {}) as Record<string, unknown>;
        const rawPrimary = Number(rawValue.days);
        const rawSecondary = Number(rawValue.secondary_days);

        const primaryDays =
          Number.isFinite(rawPrimary) && rawPrimary >= 1
            ? Math.trunc(rawPrimary)
            : DEFAULT_EXPIRY_ALERT_CONFIG.primaryDays;
        const secondaryDays =
          Number.isFinite(rawSecondary) && rawSecondary > primaryDays
            ? Math.trunc(rawSecondary)
            : Math.max(primaryDays + 1, DEFAULT_EXPIRY_ALERT_CONFIG.secondaryDays);

        return okResult({ primaryDays, secondaryDays });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('organization_settings')
        .select('setting_value')
        .eq('organization_id', organizationId)
        .eq('setting_key', 'membership_expiry_alert_days')
        .maybeSingle();

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to load expiry alert settings.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const rawValue = (data?.setting_value ?? {}) as Record<string, unknown>;
      const rawPrimary = Number(rawValue.days);
      const rawSecondary = Number(rawValue.secondary_days);

      const primaryDays =
        Number.isFinite(rawPrimary) && rawPrimary >= 1
          ? Math.trunc(rawPrimary)
          : DEFAULT_EXPIRY_ALERT_CONFIG.primaryDays;
      const secondaryDays =
        Number.isFinite(rawSecondary) && rawSecondary > primaryDays
          ? Math.trunc(rawSecondary)
          : Math.max(primaryDays + 1, DEFAULT_EXPIRY_ALERT_CONFIG.secondaryDays);

      return okResult({ primaryDays, secondaryDays });
    },

    async saveExpiryAlertConfig(
      organizationId: string,
      config: ExpiryAlertConfig
    ): Promise<ServiceResult<ExpiryAlertConfig>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.');
      }

      const primaryDays = Math.trunc(config.primaryDays);
      const secondaryDays = Math.trunc(config.secondaryDays);

      if (!Number.isFinite(primaryDays) || primaryDays < 1 || primaryDays > 90) {
        return errorResult(
          'VALIDATION_ERROR',
          'Primary reminder window must be between 1 and 90 days.'
        );
      }
      if (!Number.isFinite(secondaryDays) || secondaryDays <= primaryDays || secondaryDays > 180) {
        return errorResult(
          'VALIDATION_ERROR',
          'Secondary reminder window must be greater than the primary window and up to 180 days.'
        );
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const settings = await createGymLocalRepository(db).listOrganizationSettings(organizationId);
        const existing = settings.find((s) => s.setting_key === 'membership_expiry_alert_days');
        const recordId = existing?.id ?? generateClientUuid();
        const baseVersion = Number(existing?.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        const nextRecord: OrganizationSettingRecord = {
          id: recordId,
          organization_id: organizationId,
          setting_key: 'membership_expiry_alert_days',
          setting_value: {
            days: primaryDays,
            secondary_days: secondaryDays,
          },
          created_at: existing?.created_at ?? pendingMeta.updated_at,
          updated_at: pendingMeta.updated_at,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.organization_settings, db.sync_queue, db.sync_metadata],
          async () => {
            await db.organization_settings.put(nextRecord);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'organization_settings',
              record_id: recordId,
              operation: 'INSERT',
              payload: {
                organization_id: organizationId,
                setting_key: 'membership_expiry_alert_days',
                setting_value: {
                  days: primaryDays,
                  secondary_days: secondaryDays,
                },
              },
              base_version: baseVersion,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'organization_settings',
          recordId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        return okResult({ primaryDays, secondaryDays });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient.from('organization_settings').upsert(
        {
          organization_id: organizationId,
          setting_key: 'membership_expiry_alert_days',
          setting_value: {
            days: primaryDays,
            secondary_days: secondaryDays,
          },
        },
        { onConflict: 'organization_id,setting_key' }
      );

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to save expiry reminder settings.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult({ primaryDays, secondaryDays });
    },
  };
}

export const membershipService = createMembershipService();
