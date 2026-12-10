import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import {
  errorResult,
  okResult,
} from '../../../core/services/baseRepository';
import type {
  GymMemberRecord,
  MembershipBalanceRecord,
  MembershipPlanRecord,
  MembershipRecord,
  MembershipStatus,
  PaymentState,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import {
  validateRequiredText,
  validateUuid,
} from '../../../core/validation/validators';
import {
  computeMembershipStatus,
  DEFAULT_EXPIRY_ALERT_CONFIG,
  getTodayIsoDate,
  parseIsoDateParts,
  type ExpiryAlertConfig,
} from '../utils/membershipCalculations';
import { mapGymDatabaseError } from './errorMapper';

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
  resolveClient: () => SupabaseClient | null = getSupabaseClient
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const { data, error } = await client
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

    async seedDefaultPlans(organizationId: string): Promise<ServiceResult<MembershipPlanRecord[]>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const { error: rpcError } = await client.rpc('seed_default_membership_plans', {
        p_organization_id: organizationId,
      });

      if (rpcError) {
        const mapped = mapGymDatabaseError(rpcError, 'Failed to create default membership plans.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return this.listPlans(organizationId);
    },

    async createPlan(
      organizationId: string,
      payload: MembershipPlanPayload
    ): Promise<ServiceResult<MembershipPlanRecord>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const validationError = validatePlanPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { data, error } = await client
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
      await client.from('activity_logs').insert({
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const planIdCheck = validateUuid(planId);
      if (!planIdCheck.valid) {
        return errorResult('INVALID_PLAN_ID', planIdCheck.error || 'Invalid plan ID.');
      }

      const validationError = validatePlanPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { data, error } = await client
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
      await client.from('activity_logs').insert({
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const planIdCheck = validateUuid(planId);
      if (!planIdCheck.valid) {
        return errorResult('INVALID_PLAN_ID', planIdCheck.error || 'Invalid plan ID.');
      }

      const { data, error } = await client
        .from('membership_plans')
        .update({ is_active: isActive })
        .eq('id', planId)
        .eq('organization_id', organizationId)
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to change plan activation status.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(data as MembershipPlanRecord);
    },

    async listMemberships(
      organizationId: string
    ): Promise<ServiceResult<MembershipWithMember[]>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const [membershipsRes, membersRes, balancesRes] = await Promise.all([
        client
          .from('memberships')
          .select('*')
          .eq('organization_id', organizationId)
          .order('start_date', { ascending: false })
          .order('created_at', { ascending: false }),
        client
          .from('gym_members')
          .select('id, member_code, full_name, phone, deleted_at')
          .eq('organization_id', organizationId),
        client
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
        const mapped = mapGymDatabaseError(balancesRes.error, 'Failed to load membership balances.');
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
            paymentState: balance?.payment_state ?? (remainingBalance <= 0 ? 'paid' : 'unpaid'),
          };
        }
      );

      return okResult(rows);
    },

    async createMembership(
      organizationId: string,
      payload: MembershipAssignmentPayload
    ): Promise<ServiceResult<string>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const validationError = validateMembershipAssignmentPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { data, error } = await client.rpc('create_or_renew_membership', {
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const prevCheck = validateUuid(previousMembershipId);
      if (!prevCheck.valid) {
        return errorResult('INVALID_MEMBERSHIP_ID', 'Invalid previous membership ID.');
      }

      const validationError = validateMembershipAssignmentPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const { data, error } = await client.rpc('create_or_renew_membership', {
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const idCheck = validateUuid(membershipId);
      if (!idCheck.valid) {
        return errorResult('INVALID_MEMBERSHIP_ID', idCheck.error || 'Invalid membership ID.');
      }

      const { error } = await client.rpc('cancel_membership', {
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const { data, error } = await client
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
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const primaryDays = Math.trunc(config.primaryDays);
      const secondaryDays = Math.trunc(config.secondaryDays);

      if (!Number.isFinite(primaryDays) || primaryDays < 1 || primaryDays > 90) {
        return errorResult('VALIDATION_ERROR', 'Primary reminder window must be between 1 and 90 days.');
      }
      if (!Number.isFinite(secondaryDays) || secondaryDays <= primaryDays || secondaryDays > 180) {
        return errorResult(
          'VALIDATION_ERROR',
          'Secondary reminder window must be greater than the primary window and up to 180 days.'
        );
      }

      const { error } = await client.from('organization_settings').upsert(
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
