import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import type {
  GymMemberRecord,
  MembershipBalanceRecord,
  MembershipRecord,
  OrganizationRecord,
  PaymentMethod,
  PaymentRecord,
  PaymentState,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import { enqueueMutation } from '../../../services/sync/syncQueue';
import { parseIsoDateParts } from '../utils/membershipCalculations';
import {
  calculateReceiptBalances,
  extractLocalIsoDate,
  roundCurrency,
  type ReceiptBalanceBreakdown,
} from '../utils/paymentCalculations';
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

export interface RecordPaymentPayload {
  member_id: string;
  membership_id: string;
  amount: number;
  payment_method: PaymentMethod;
  payment_date: string;
  payment_status: 'completed' | 'pending' | 'failed';
  reference_number?: string | null;
  notes?: string | null;
  idempotency_key: string;
}

export interface PaymentLedgerItem extends PaymentRecord {
  paymentDateIso: string;
  memberName: string;
  memberCode: string | null;
  memberPhone: string;
  planName: string;
  membershipStartDate: string;
  membershipExpiryDate: string;
  receiptBreakdown: ReceiptBalanceBreakdown;
}

export interface MembershipBalanceItem extends MembershipBalanceRecord {
  memberName: string;
  memberCode: string | null;
  memberPhone: string;
  memberDeleted: boolean;
}

export interface PaymentReceiptData {
  payment: PaymentRecord;
  member: Pick<
    GymMemberRecord,
    'id' | 'member_code' | 'full_name' | 'phone' | 'email' | 'address'
  >;
  membership: Pick<
    MembershipRecord,
    'id' | 'plan_name_snapshot' | 'start_date' | 'expiry_date' | 'total_fee' | 'discount' | 'status'
  >;
  organization: Pick<
    OrganizationRecord,
    'id' | 'name' | 'contact_number' | 'email' | 'address' | 'logo_url' | 'currency'
  >;
  logoSignedUrl: string | null;
  breakdown: ReceiptBalanceBreakdown;
  recordedByLabel: string;
}

const VALID_PAYMENT_METHODS: ReadonlySet<PaymentMethod> = new Set([
  'cash',
  'card',
  'bank_transfer',
  'upi',
  'online',
  'other',
]);

export function validatePaymentPayload(
  payload: RecordPaymentPayload,
  availableRemainingBalance?: number
): string | null {
  if (!validateUuid(payload.member_id).valid) {
    return 'Please select a valid gym member.';
  }
  if (!validateUuid(payload.membership_id).valid) {
    return 'Please select a valid membership.';
  }
  if (!Number.isFinite(payload.amount) || payload.amount <= 0) {
    return 'Payment amount must be greater than zero.';
  }
  if (!parseIsoDateParts(payload.payment_date)) {
    return 'Payment date must be a valid date (YYYY-MM-DD).';
  }
  if (!VALID_PAYMENT_METHODS.has(payload.payment_method)) {
    return 'Select a valid payment method.';
  }
  if (!['completed', 'pending', 'failed'].includes(payload.payment_status)) {
    return 'Select a valid payment status.';
  }
  if (!payload.idempotency_key || payload.idempotency_key.trim().length < 8) {
    return 'Missing transaction submission key.';
  }
  if (
    payload.payment_status === 'completed' &&
    availableRemainingBalance !== undefined &&
    roundCurrency(payload.amount) > roundCurrency(availableRemainingBalance)
  ) {
    return `Payment amount (${roundCurrency(payload.amount).toFixed(
      2
    )}) exceeds remaining balance (${roundCurrency(availableRemainingBalance).toFixed(2)}).`;
  }
  return null;
}

export function createPaymentService(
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
    async listPayments(
      organizationId: string
    ): Promise<ServiceResult<PaymentLedgerItem[]>> {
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
          'payments',
          'gym_members',
          'memberships',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [payments, allMembers, memberships] = await Promise.all([
          repo.listPayments(organizationId),
          repo.listAllMembersIncludingDeleted(organizationId),
          repo.listMemberships(organizationId),
        ]);

        const memberLookup = new Map<string, GymMemberRecord>();
        for (const m of allMembers) {
          memberLookup.set(m.id, m);
        }

        const membershipLookup = new Map<string, MembershipRecord>();
        for (const ms of memberships) {
          membershipLookup.set(ms.id, ms);
        }

        const paymentsByMembership = new Map<string, PaymentRecord[]>();
        for (const p of payments) {
          const list = paymentsByMembership.get(p.membership_id) ?? [];
          list.push(p);
          paymentsByMembership.set(p.membership_id, list);
        }

        const items: PaymentLedgerItem[] = payments.map((p) => {
          const member = memberLookup.get(p.member_id);
          const membership = membershipLookup.get(p.membership_id);
          const membershipPayments = paymentsByMembership.get(p.membership_id) ?? [p];

          const receiptBreakdown = calculateReceiptBalances(
            membership?.total_fee ?? p.amount,
            membership?.discount ?? 0,
            membershipPayments,
            p.id
          );

          return {
            ...p,
            amount: Number(p.amount),
            paymentDateIso: extractLocalIsoDate(p.payment_date),
            memberName: member?.full_name ?? 'Archived Member',
            memberCode: member?.member_code ?? null,
            memberPhone: member?.phone ?? '',
            planName: membership?.plan_name_snapshot ?? 'Membership Plan',
            membershipStartDate: membership?.start_date ?? '',
            membershipExpiryDate: membership?.expiry_date ?? '',
            receiptBreakdown,
          };
        });

        return okResult(items);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [paymentsRes, membersRes, membershipsRes] = await Promise.all([
        directClient
          .from('payments')
          .select('*')
          .eq('organization_id', organizationId)
          .order('payment_date', { ascending: false })
          .order('created_at', { ascending: false }),
        directClient
          .from('gym_members')
          .select('id, member_code, full_name, phone')
          .eq('organization_id', organizationId),
        directClient
          .from('memberships')
          .select('id, plan_name_snapshot, start_date, expiry_date, total_fee, discount')
          .eq('organization_id', organizationId),
      ]);

      if (paymentsRes.error) {
        const mapped = mapGymDatabaseError(
          paymentsRes.error,
          'Failed to load payment records.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membersRes.error) {
        const mapped = mapGymDatabaseError(membersRes.error, 'Failed to load member details.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membershipsRes.error) {
        const mapped = mapGymDatabaseError(
          membershipsRes.error,
          'Failed to load membership details.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const payments = (paymentsRes.data ?? []) as PaymentRecord[];
      const memberLookup = new Map<
        string,
        Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone'>
      >();
      for (const m of (membersRes.data ?? []) as Array<
        Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone'>
      >) {
        memberLookup.set(m.id, m);
      }

      const membershipLookup = new Map<
        string,
        Pick<
          MembershipRecord,
          'id' | 'plan_name_snapshot' | 'start_date' | 'expiry_date' | 'total_fee' | 'discount'
        >
      >();
      for (const ms of (membershipsRes.data ?? []) as Array<
        Pick<
          MembershipRecord,
          'id' | 'plan_name_snapshot' | 'start_date' | 'expiry_date' | 'total_fee' | 'discount'
        >
      >) {
        membershipLookup.set(ms.id, ms);
      }

      const paymentsByMembership = new Map<string, PaymentRecord[]>();
      for (const p of payments) {
        const list = paymentsByMembership.get(p.membership_id) ?? [];
        list.push(p);
        paymentsByMembership.set(p.membership_id, list);
      }

      const items: PaymentLedgerItem[] = payments.map((p) => {
        const member = memberLookup.get(p.member_id);
        const membership = membershipLookup.get(p.membership_id);
        const membershipPayments = paymentsByMembership.get(p.membership_id) ?? [p];

        const receiptBreakdown = calculateReceiptBalances(
          membership?.total_fee ?? p.amount,
          membership?.discount ?? 0,
          membershipPayments,
          p.id
        );

        return {
          ...p,
          amount: Number(p.amount),
          paymentDateIso: extractLocalIsoDate(p.payment_date),
          memberName: member?.full_name ?? 'Archived Member',
          memberCode: member?.member_code ?? null,
          memberPhone: member?.phone ?? '',
          planName: membership?.plan_name_snapshot ?? 'Membership Plan',
          membershipStartDate: membership?.start_date ?? '',
          membershipExpiryDate: membership?.expiry_date ?? '',
          receiptBreakdown,
        };
      });

      return okResult(items);
    },

    async listMembershipBalances(
      organizationId: string
    ): Promise<ServiceResult<MembershipBalanceItem[]>> {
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
          'memberships',
          'payments',
          'gym_members',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [balances, allMembers] = await Promise.all([
          repo.listMembershipBalances(organizationId),
          repo.listAllMembersIncludingDeleted(organizationId),
        ]);

        const memberLookup = new Map<string, GymMemberRecord>();
        for (const m of allMembers) {
          memberLookup.set(m.id, m);
        }

        const items: MembershipBalanceItem[] = balances.map((b) => {
          const member = memberLookup.get(b.member_id);
          return {
            ...b,
            total_fee: Number(b.total_fee),
            discount: Number(b.discount),
            net_fee: Number(b.net_fee),
            paid_amount: Number(b.paid_amount),
            remaining_balance: Number(b.remaining_balance),
            payment_state: (b.payment_state || 'unpaid') as PaymentState,
            memberName: member?.full_name ?? 'Archived Member',
            memberCode: member?.member_code ?? null,
            memberPhone: member?.phone ?? '',
            memberDeleted: Boolean(member?.deleted_at),
          };
        });

        return okResult(items);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [balancesRes, membersRes] = await Promise.all([
        directClient
          .from('membership_balances')
          .select('*')
          .eq('organization_id', organizationId)
          .order('start_date', { ascending: false }),
        directClient
          .from('gym_members')
          .select('id, member_code, full_name, phone, deleted_at')
          .eq('organization_id', organizationId),
      ]);

      if (balancesRes.error) {
        const mapped = mapGymDatabaseError(
          balancesRes.error,
          'Failed to load membership balances.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membersRes.error) {
        const mapped = mapGymDatabaseError(membersRes.error, 'Failed to load members.');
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

      const items: MembershipBalanceItem[] = (
        (balancesRes.data ?? []) as MembershipBalanceRecord[]
      ).map((b) => {
        const member = memberLookup.get(b.member_id);
        return {
          ...b,
          total_fee: Number(b.total_fee),
          discount: Number(b.discount),
          net_fee: Number(b.net_fee),
          paid_amount: Number(b.paid_amount),
          remaining_balance: Number(b.remaining_balance),
          payment_state: (b.payment_state || 'unpaid') as PaymentState,
          memberName: member?.full_name ?? 'Archived Member',
          memberCode: member?.member_code ?? null,
          memberPhone: member?.phone ?? '',
          memberDeleted: Boolean(member?.deleted_at),
        };
      });

      return okResult(items);
    },

    async recordPayment(
      organizationId: string,
      payload: RecordPaymentPayload,
      knownRemainingBalance?: number
    ): Promise<ServiceResult<string>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const validationError = validatePaymentPayload(payload, knownRemainingBalance);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      const cleanAmount = roundCurrency(payload.amount);
      const cleanIdempotencyKey = payload.idempotency_key.trim();

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        // Local idempotency guard: block duplicate submissions even before network sync
        const existingLocal = await db.payments
          .where('organization_id')
          .equals(organizationId)
          .filter((p) => p.idempotency_key === cleanIdempotencyKey)
          .first();

        if (existingLocal) {
          return errorResult(
            'DUPLICATE_PAYMENT_SUBMISSION',
            'Duplicate payment submission blocked. This transaction was already recorded.'
          );
        }

        const paymentId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);

        // Stamped local_sync_status: 'pending' -> NEVER counted in confirmed revenue until synced!
        const optimisticPayment: PaymentRecord = {
          id: paymentId,
          organization_id: organizationId,
          member_id: payload.member_id,
          membership_id: payload.membership_id,
          receipt_number: null,
          amount: cleanAmount,
          payment_date: payload.payment_date,
          payment_method: payload.payment_method,
          reference_number: payload.reference_number?.trim() || null,
          payment_status: payload.payment_status,
          notes: payload.notes?.trim() || null,
          idempotency_key: cleanIdempotencyKey,
          voided_at: null,
          voided_by: null,
          void_reason: null,
          created_at: pendingMeta.updated_at,
          created_by: null,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.payments, db.sync_queue, db.sync_metadata],
          async () => {
            await db.payments.put(optimisticPayment);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'payments',
              record_id: paymentId,
              operation: 'RPC',
              rpc_name: 'record_membership_payment',
              idempotency_key: cleanIdempotencyKey,
              payload: {
                p_organization_id: organizationId,
                p_member_id: payload.member_id,
                p_membership_id: payload.membership_id,
                p_amount: cleanAmount,
                p_payment_method: payload.payment_method,
                p_payment_date: payload.payment_date,
                p_payment_status: payload.payment_status,
                p_reference_number: payload.reference_number?.trim() || null,
                p_notes: payload.notes?.trim() || null,
                p_idempotency_key: cleanIdempotencyKey,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'payments',
          recordId: paymentId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;

        const canonicalByKey = await db.payments
          .where('organization_id')
          .equals(organizationId)
          .filter((p) => p.idempotency_key === cleanIdempotencyKey)
          .first();
        return okResult(canonicalByKey?.id ?? paymentId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('record_membership_payment', {
        p_organization_id: organizationId,
        p_member_id: payload.member_id,
        p_membership_id: payload.membership_id,
        p_amount: cleanAmount,
        p_payment_method: payload.payment_method,
        p_payment_date: payload.payment_date,
        p_payment_status: payload.payment_status,
        p_reference_number: payload.reference_number?.trim() || null,
        p_notes: payload.notes?.trim() || null,
        p_idempotency_key: cleanIdempotencyKey,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to record payment.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async voidPayment(
      organizationId: string,
      paymentId: string,
      reason: string
    ): Promise<ServiceResult<void>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      if (!validateUuid(paymentId).valid) {
        return errorResult('INVALID_PAYMENT_ID', 'Invalid payment identifier.');
      }
      if (!reason || reason.trim().length < 3) {
        return errorResult(
          'VALIDATION_ERROR',
          'Please provide a void reason of at least 3 characters for audit compliance.'
        );
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.payments.get(paymentId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Payment record not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        await db.transaction(
          'rw',
          [db.payments, db.sync_queue, db.sync_metadata],
          async () => {
            await db.payments.put({
              ...existing,
              payment_status: 'voided',
              voided_at: pendingMeta.updated_at,
              void_reason: reason.trim(),
              ...pendingMeta,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'payments',
              record_id: paymentId,
              operation: 'RPC',
              rpc_name: 'void_membership_payment',
              payload: {
                p_organization_id: organizationId,
                p_payment_id: paymentId,
                p_reason: reason.trim(),
              },
              base_version: baseVersion,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'payments',
          recordId: paymentId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.payments.put(existing);
          return pushRes.error;
        }
        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient.rpc('void_membership_payment', {
        p_organization_id: organizationId,
        p_payment_id: paymentId,
        p_reason: reason.trim(),
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to void payment.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async getReceiptDetails(
      organizationId: string,
      paymentId: string
    ): Promise<ServiceResult<PaymentReceiptData>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      if (!validateUuid(paymentId).valid) {
        return errorResult('INVALID_PAYMENT_ID', 'Invalid payment identifier.');
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'payments',
          'gym_members',
          'memberships',
          'organizations',
        ]);
        if (hydrateErr) return hydrateErr;

        const payment = await db.payments.get(paymentId);
        if (!payment || payment.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Payment receipt not found.');
        }

        const [member, membership, allPayments, organization] = await Promise.all([
          db.gym_members.get(payment.member_id),
          db.memberships.get(payment.membership_id),
          db.payments
            .where('organization_id')
            .equals(organizationId)
            .filter((p) => p.membership_id === payment.membership_id)
            .toArray(),
          db.organizations.get(organizationId),
        ]);

        if (!member) {
          return errorResult('NOT_FOUND', 'Member record not found for receipt.');
        }
        if (!membership) {
          return errorResult('NOT_FOUND', 'Membership record not found for receipt.');
        }
        if (!organization) {
          return errorResult('NOT_FOUND', 'Organization details not found for receipt.');
        }

        let logoSignedUrl: string | null = null;
        if (organization.logo_url) {
          if (
            organization.logo_url.startsWith('http://') ||
            organization.logo_url.startsWith('https://')
          ) {
            logoSignedUrl = organization.logo_url;
          } else if (client && isOnlineNow()) {
            const { data: signed } = await client.storage
              .from('organization-logos')
              .createSignedUrl(organization.logo_url, 3600);
            logoSignedUrl = signed?.signedUrl ?? null;
          }
        }

        const breakdown = calculateReceiptBalances(
          membership.total_fee,
          membership.discount,
          allPayments,
          payment.id
        );

        let recordedByLabel = 'Authorized Gym Owner';
        if (payment.created_by && client && isOnlineNow()) {
          const { data: profileData } = await client
            .from('profiles')
            .select('full_name')
            .eq('id', payment.created_by)
            .maybeSingle();
          if (profileData?.full_name) {
            recordedByLabel = String(profileData.full_name);
          }
        }

        return okResult({
          payment: { ...payment, amount: Number(payment.amount) },
          member: {
            id: member.id,
            member_code: member.member_code,
            full_name: member.full_name,
            phone: member.phone,
            email: member.email,
            address: member.address,
          },
          membership: {
            id: membership.id,
            plan_name_snapshot: membership.plan_name_snapshot,
            start_date: membership.start_date,
            expiry_date: membership.expiry_date,
            total_fee: membership.total_fee,
            discount: membership.discount,
            status: membership.status,
          },
          organization: {
            id: organization.id,
            name: organization.name,
            contact_number: organization.contact_number,
            email: organization.email,
            address: organization.address,
            logo_url: organization.logo_url,
            currency: organization.currency,
          },
          logoSignedUrl,
          breakdown,
          recordedByLabel,
        });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data: paymentRow, error: paymentErr } = await directClient
        .from('payments')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('id', paymentId)
        .single();

      if (paymentErr || !paymentRow) {
        const mapped = mapGymDatabaseError(paymentErr, 'Payment receipt not found.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const payment = paymentRow as PaymentRecord;

      const [memberRes, membershipRes, allPaymentsRes, orgRes, profileRes] = await Promise.all([
        directClient
          .from('gym_members')
          .select('id, member_code, full_name, phone, email, address')
          .eq('organization_id', organizationId)
          .eq('id', payment.member_id)
          .single(),
        directClient
          .from('memberships')
          .select('id, plan_name_snapshot, start_date, expiry_date, total_fee, discount, status')
          .eq('organization_id', organizationId)
          .eq('id', payment.membership_id)
          .single(),
        directClient
          .from('payments')
          .select('id, amount, payment_status, payment_date, created_at')
          .eq('organization_id', organizationId)
          .eq('membership_id', payment.membership_id),
        directClient
          .from('organizations')
          .select('id, name, contact_number, email, address, logo_url, currency')
          .eq('id', organizationId)
          .single(),
        payment.created_by
          ? directClient
              .from('profiles')
              .select('full_name')
              .eq('id', payment.created_by)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (memberRes.error || !memberRes.data) {
        const mapped = mapGymDatabaseError(
          memberRes.error,
          'Member record not found for receipt.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membershipRes.error || !membershipRes.data) {
        const mapped = mapGymDatabaseError(
          membershipRes.error,
          'Membership record not found for receipt.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (orgRes.error || !orgRes.data) {
        const mapped = mapGymDatabaseError(
          orgRes.error,
          'Organization details not found for receipt.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const organization = orgRes.data as Pick<
        OrganizationRecord,
        'id' | 'name' | 'contact_number' | 'email' | 'address' | 'logo_url' | 'currency'
      >;

      let logoSignedUrl: string | null = null;
      if (organization.logo_url) {
        if (
          organization.logo_url.startsWith('http://') ||
          organization.logo_url.startsWith('https://')
        ) {
          logoSignedUrl = organization.logo_url;
        } else {
          const { data: signed } = await directClient.storage
            .from('organization-logos')
            .createSignedUrl(organization.logo_url, 3600);
          logoSignedUrl = signed?.signedUrl ?? null;
        }
      }

      const membership = membershipRes.data as Pick<
        MembershipRecord,
        'id' | 'plan_name_snapshot' | 'start_date' | 'expiry_date' | 'total_fee' | 'discount' | 'status'
      >;

      const breakdown = calculateReceiptBalances(
        membership.total_fee,
        membership.discount,
        (allPaymentsRes.data ?? []) as Array<
          Pick<
            PaymentRecord,
            'id' | 'amount' | 'payment_status' | 'payment_date' | 'created_at' | 'local_sync_status'
          >
        >,
        payment.id
      );

      const profileData = profileRes.data as { full_name?: string } | null;

      return okResult({
        payment: { ...payment, amount: Number(payment.amount) },
        member: memberRes.data as PaymentReceiptData['member'],
        membership,
        organization,
        logoSignedUrl,
        breakdown,
        recordedByLabel: profileData?.full_name || 'Authorized Gym Owner',
      });
    },
  };
}

export const paymentService = createPaymentService();
