import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeComprehensiveReportFromRows,
  createReportsService,
} from './reportsService';
import type {
  AttendanceRecord,
  ExpenseRecord,
  GymMemberRecord,
  MembershipBalanceRecord,
  PaymentRecord,
} from '../../../core/types/database';

const ORG_ID = '11111111-1111-4111-8111-111111111111';

test('computeComprehensiveReportFromRows filters financial, attendance, and registration metrics by dateRange', () => {
  const refDate = new Date(2026, 5, 20, 12, 0, 0); // 2026-06-20

  const members: GymMemberRecord[] = [
    {
      id: 'm1',
      organization_id: ORG_ID,
      member_code: 'M-1',
      full_name: 'Alice Recent',
      phone: '+15550001',
      email: null,
      gender: null,
      date_of_birth: null,
      address: null,
      emergency_contact: null,
      photo_url: null,
      joining_date: '2026-06-18',
      notes: null,
      status: 'active',
      deleted_at: null,
      created_at: '2026-06-18T10:00:00Z',
      updated_at: '2026-06-18T10:00:00Z',
    },
    {
      id: 'm2',
      organization_id: ORG_ID,
      member_code: 'M-2',
      full_name: 'Bob Absent',
      phone: '+15550002',
      email: null,
      gender: null,
      date_of_birth: null,
      address: null,
      emergency_contact: null,
      photo_url: null,
      joining_date: '2026-04-01',
      notes: null,
      status: 'active',
      deleted_at: null,
      created_at: '2026-04-01T10:00:00Z',
      updated_at: '2026-04-01T10:00:00Z',
    },
  ];

  const balances: MembershipBalanceRecord[] = [
    {
      membership_id: 'ms1',
      organization_id: ORG_ID,
      member_id: 'm1',
      plan_id: 'plan-1',
      plan_name_snapshot: 'Monthly',
      duration_days_snapshot: 30,
      start_date: '2026-06-18',
      expiry_date: '2026-07-18',
      total_fee: 3000,
      discount: 0,
      net_fee: 3000,
      paid_amount: 3000,
      remaining_balance: 0,
      payment_state: 'paid',
      status: 'active',
      renewed_from_membership_id: null,
    },
    {
      membership_id: 'ms2',
      organization_id: ORG_ID,
      member_id: 'm2',
      plan_id: 'plan-2',
      plan_name_snapshot: 'Quarterly',
      duration_days_snapshot: 90,
      start_date: '2026-04-01',
      expiry_date: '2026-07-01',
      total_fee: 8000,
      discount: 0,
      net_fee: 8000,
      paid_amount: 8000,
      remaining_balance: 0,
      payment_state: 'paid',
      status: 'active',
      renewed_from_membership_id: null,
    },
  ];

  const payments: PaymentRecord[] = [
    {
      id: 'p1',
      organization_id: ORG_ID,
      member_id: 'm1',
      membership_id: 'ms1',
      amount: 3000,
      payment_date: '2026-06-18', // within 7d
      payment_method: 'cash',
      payment_status: 'completed',
      reference_number: null,
      receipt_number: 'R1',
      notes: null,
      idempotency_key: null,
      voided_at: null,
      voided_by: null,
      void_reason: null,
      created_at: '2026-06-18T10:00:00Z',
      created_by: null,
    },
    {
      id: 'p2',
      organization_id: ORG_ID,
      member_id: 'm2',
      membership_id: 'ms2',
      amount: 8000,
      payment_date: '2026-04-01', // outside 30d, within 90d / ytd
      payment_method: 'bank_transfer',
      payment_status: 'completed',
      reference_number: null,
      receipt_number: 'R2',
      notes: null,
      idempotency_key: null,
      voided_at: null,
      voided_by: null,
      void_reason: null,
      created_at: '2026-04-01T10:00:00Z',
      created_by: null,
    },
  ];

  const expenses: ExpenseRecord[] = [
    {
      id: 'e1',
      organization_id: ORG_ID,
      category: 'utilities',
      title: 'June Power',
      description: null,
      amount: 500,
      expense_date: '2026-06-17', // within 7d
      payment_method: 'cash',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-17T00:00:00Z',
      updated_at: '2026-06-17T00:00:00Z',
    },
    {
      id: 'e2',
      organization_id: ORG_ID,
      category: 'rent',
      title: 'April Rent',
      description: null,
      amount: 2000,
      expense_date: '2026-04-05', // within 90d / ytd
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-04-05T00:00:00Z',
      updated_at: '2026-04-05T00:00:00Z',
    },
  ];

  const attendance: AttendanceRecord[] = [
    {
      id: 'a1',
      organization_id: ORG_ID,
      member_id: 'm1',
      attendance_date: '2026-06-19',
      check_in_time: '2026-06-19T08:00:00',
      check_out_time: '2026-06-19T09:00:00',
      check_in_method: 'manual',
      is_override: false,
      override_reason: null,
      notes: null,
      created_at: '2026-06-19T08:00:00',
      created_by: null,
    },
    {
      id: 'a2',
      organization_id: ORG_ID,
      member_id: 'm2',
      attendance_date: '2026-06-05', // 15 days absent from 2026-06-20
      check_in_time: '2026-06-05T08:00:00',
      check_out_time: '2026-06-05T09:00:00',
      check_in_method: 'manual',
      is_override: false,
      override_reason: null,
      notes: null,
      created_at: '2026-06-05T08:00:00',
      created_by: null,
    },
  ];

  const r7 = computeComprehensiveReportFromRows({
    members,
    balances,
    payments,
    attendance,
    expenses,
    dateRange: '7d',
    referenceDate: refDate,
  });

  const r90 = computeComprehensiveReportFromRows({
    members,
    balances,
    payments,
    attendance,
    expenses,
    dateRange: '90d',
    referenceDate: refDate,
  });

  assert.equal(r7.financial.rangeRevenue, 3000);
  assert.equal(r7.financial.rangeExpenses, 500);
  assert.equal(r7.financial.rangeNetProfit, 2500);
  assert.equal(r7.attendance.rangeAttendance, 1);
  assert.equal(r7.attendance.frequentAttendees.length, 1);
  assert.equal(r7.statementRows.length, 1);

  assert.equal(r90.financial.rangeRevenue, 11000);
  assert.equal(r90.financial.rangeExpenses, 2500);
  assert.equal(r90.financial.rangeNetProfit, 8500);
  assert.equal(r90.attendance.rangeAttendance, 2);
  assert.equal(r90.attendance.frequentAttendees.length, 2);
  assert.equal(r90.statementRows.length, 3);

  // Absent check: m2 last visited 2026-06-05 (15 days before 2026-06-20)
  assert.equal(r7.attendance.absentMembers.length, 1);
  assert.equal(r7.attendance.absentMembers[0].memberId, 'm2');
  assert.equal(r7.attendance.absentMembers[0].daysAbsent, 15);
});

test('reportsService propagates Supabase errors instead of returning zero metrics', async () => {
  const failingChain = {
    select: () => failingChain,
    eq: () => failingChain,
    is: () => failingChain,
    then: (resolve: (val: unknown) => void) =>
      resolve({ data: null, error: { code: '42501', message: 'RLS denied' } }),
  };

  const fakeClient = {
    from: () => failingChain,
  } as unknown as SupabaseClient;

  const svc = createReportsService(() => fakeClient);
  const res = await svc.getComprehensiveReports(ORG_ID, '30d');
  assert.equal(res.ok, false);
});
