import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeDashboardDataFromRows,
  createDashboardService,
} from './dashboardService';
import type {
  ExpenseRecord,
  GymMemberRecord,
  MembershipBalanceRecord,
  MembershipPlanRecord,
  PaymentRecord,
} from '../../../core/types/database';

const ORG_ID = '11111111-1111-4111-8111-111111111111';

function makeMember(id: string, overrides: Partial<GymMemberRecord> = {}): GymMemberRecord {
  return {
    id,
    organization_id: ORG_ID,
    member_code: `MEM-${id.slice(0, 4)}`,
    full_name: `Member ${id}`,
    phone: '+923001112233',
    email: null,
    gender: null,
    date_of_birth: null,
    address: null,
    emergency_contact: null,
    photo_url: null,
    joining_date: '2026-06-02',
    notes: null,
    status: 'active',
    deleted_at: null,
    created_at: '2026-06-02T09:00:00Z',
    updated_at: '2026-06-02T09:00:00Z',
    ...overrides,
  };
}

function makeBalance(
  membershipId: string,
  memberId: string,
  overrides: Partial<MembershipBalanceRecord> = {}
): MembershipBalanceRecord {
  return {
    membership_id: membershipId,
    organization_id: ORG_ID,
    member_id: memberId,
    plan_id: 'plan-1',
    plan_name_snapshot: 'Monthly Pro',
    duration_days_snapshot: 30,
    start_date: '2026-06-01',
    expiry_date: '2026-06-30',
    total_fee: 5000,
    discount: 0,
    net_fee: 5000,
    paid_amount: 2000,
    remaining_balance: 3000,
    payment_state: 'partial',
    status: 'active',
    renewed_from_membership_id: null,
    ...overrides,
  };
}

test('computeDashboardDataFromRows excludes deleted members, applies live status, and computes KPIs accurately', () => {
  const refDate = new Date(2026, 5, 10, 12, 0, 0); // 2026-06-10 local

  const members: GymMemberRecord[] = [
    makeMember('m-active', { full_name: 'Active User', joining_date: '2026-06-05' }),
    makeMember('m-stale-expired', { full_name: 'Stale Active DB', joining_date: '2026-05-01' }),
    makeMember('m-deleted', {
      full_name: 'Archived User',
      joining_date: '2026-06-01',
      deleted_at: '2026-06-08T10:00:00Z',
    }),
  ];

  const balances: MembershipBalanceRecord[] = [
    // Active expiring in 5 days (within primary 7d window)
    makeBalance('ms-1', 'm-active', {
      start_date: '2026-05-15',
      expiry_date: '2026-06-15',
      remaining_balance: 2000,
      status: 'active',
    }),
    // Stale DB status='active' but expiry_date already passed (2026-06-01) -> should count as expired!
    makeBalance('ms-2', 'm-stale-expired', {
      start_date: '2026-05-01',
      expiry_date: '2026-06-01',
      remaining_balance: 1500,
      status: 'active',
    }),
    // Deleted member balance -> must be ignored everywhere
    makeBalance('ms-3', 'm-deleted', {
      start_date: '2026-06-01',
      expiry_date: '2026-06-30',
      remaining_balance: 9999,
      status: 'active',
    }),
  ];

  const payments: PaymentRecord[] = [
    {
      id: 'pay-1',
      organization_id: ORG_ID,
      member_id: 'm-active',
      membership_id: 'ms-1',
      amount: 3000,
      payment_date: '2026-06-05',
      payment_method: 'cash',
      payment_status: 'completed',
      reference_number: null,
      receipt_number: 'RCP-001',
      notes: null,
      idempotency_key: null,
      voided_at: null,
      voided_by: null,
      void_reason: null,
      created_at: '2026-06-05T10:00:00Z',
      created_by: null,
    },
    // Voided payment must not count
    {
      id: 'pay-2',
      organization_id: ORG_ID,
      member_id: 'm-active',
      membership_id: 'ms-1',
      amount: 1000,
      payment_date: '2026-06-06',
      payment_method: 'cash',
      payment_status: 'completed',
      reference_number: null,
      receipt_number: 'RCP-002',
      notes: null,
      idempotency_key: null,
      voided_at: '2026-06-06T12:00:00Z',
      voided_by: null,
      void_reason: 'Reversed',
      created_at: '2026-06-06T10:00:00Z',
      created_by: null,
    },
  ];

  const expenses: ExpenseRecord[] = [
    {
      id: 'exp-1',
      organization_id: ORG_ID,
      category: 'rent',
      title: 'Gym Rent',
      description: null,
      amount: 1200,
      expense_date: '2026-06-01',
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-01T10:00:00Z',
      updated_at: '2026-06-01T10:00:00Z',
    },
  ];

  const plans: MembershipPlanRecord[] = [
    {
      id: 'plan-1',
      organization_id: ORG_ID,
      plan_name: 'Monthly Pro',
      duration_days: 30,
      price: 5000,
      description: null,
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const result = computeDashboardDataFromRows({
    members,
    balances,
    payments,
    attendance: [
      {
        id: 'att-1',
        organization_id: ORG_ID,
        member_id: 'm-active',
        attendance_date: '2026-06-10',
        check_in_time: '2026-06-10T09:00:00',
        check_out_time: null,
        check_in_method: 'manual',
        is_override: false,
        override_reason: null,
        notes: null,
        created_at: '2026-06-10T09:00:00',
        created_by: null,
      },
    ],
    expenses,
    plans,
    settingsRows: [
      {
        setting_key: 'membership_expiry_alert_days',
        setting_value: { days: 7, secondary_days: 15 },
      },
    ],
    referenceDate: refDate,
  });

  assert.equal(result.metrics.totalMembers, 2);
  assert.equal(result.metrics.activeMembers, 1);
  assert.equal(result.metrics.expiredMemberships, 1);
  assert.equal(result.metrics.newMembersThisMonth, 1);
  assert.equal(result.metrics.todaysAttendance, 1);
  assert.equal(result.metrics.monthlyRevenue, 3000);
  assert.equal(result.metrics.monthlyExpenses, 1200);
  assert.equal(result.metrics.netProfit, 1800);
  assert.equal(result.metrics.pendingPaymentsTotal, 3500);
  assert.equal(result.metrics.expiryAlertsCount, 1);
  assert.equal(result.upcomingExpiries.length, 1);
  assert.equal(result.upcomingExpiries[0].daysRemaining, 5);
  assert.equal(result.planDistribution[0].value, 1);
});

test('dashboardService returns DATABASE_ERROR when any underlying query fails', async () => {
  const failingChain = {
    select: () => failingChain,
    eq: () => failingChain,
    is: () => failingChain,
    order: () => failingChain,
    then: (resolve: (val: unknown) => void) =>
      resolve({ data: null, error: { code: '42501', message: 'permission denied' } }),
  };

  const fakeClient = {
    from: () => failingChain,
  } as unknown as SupabaseClient;

  const svc = createDashboardService(() => fakeClient);
  const res = await svc.getDashboardData(ORG_ID);
  assert.equal(res.ok, false);
  assert.ok(res.error?.message.length);
});
