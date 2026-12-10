import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildAutomatedReminderNotifications,
  createNotificationService,
} from './notificationService';
import type { MembershipBalanceRecord } from '../../../core/types/database';

const ORG_ID = '11111111-1111-4111-8111-111111111111';

function makeBal(
  membershipId: string,
  memberId: string,
  overrides: Partial<MembershipBalanceRecord> = {}
): MembershipBalanceRecord {
  return {
    membership_id: membershipId,
    organization_id: ORG_ID,
    member_id: memberId,
    plan_id: 'plan-1',
    plan_name_snapshot: 'Gold Monthly',
    duration_days_snapshot: 30,
    start_date: '2026-05-15',
    expiry_date: '2026-06-15',
    total_fee: 5000,
    discount: 0,
    net_fee: 5000,
    paid_amount: 5000,
    remaining_balance: 0,
    payment_state: 'paid',
    status: 'active',
    renewed_from_membership_id: null,
    ...overrides,
  };
}

test('buildAutomatedReminderNotifications generates 7d, 15d, expired, and fee-due alerts while skipping deleted/cancelled and deduplicating', () => {
  const todayIso = '2026-06-10';

  const activeMembers = [
    { id: 'm-5d', full_name: 'Five Days Left' },
    { id: 'm-12d', full_name: 'Twelve Days Left' },
    { id: 'm-exp', full_name: 'Already Expired' },
    { id: 'm-cancelled', full_name: 'Cancelled Plan User' },
  ];

  const balances: MembershipBalanceRecord[] = [
    // Expiring in 5 days (within 7d primary window) + unpaid balance
    makeBal('ms-5d', 'm-5d', {
      expiry_date: '2026-06-15',
      paid_amount: 3500,
      remaining_balance: 1500,
      payment_state: 'partial',
    }),
    // Expiring in 12 days (within 15d secondary window)
    makeBal('ms-12d', 'm-12d', {
      expiry_date: '2026-06-22',
    }),
    // Expired on 2026-06-05
    makeBal('ms-exp', 'm-exp', {
      expiry_date: '2026-06-05',
      status: 'active', // even if stale DB status
    }),
    // Cancelled membership with remaining_balance -> must NOT alert
    makeBal('ms-can', 'm-cancelled', {
      expiry_date: '2026-06-12',
      remaining_balance: 2000,
      status: 'cancelled',
    }),
    // Deleted member (not in activeMembers) -> must NOT alert
    makeBal('ms-del', 'm-deleted', {
      expiry_date: '2026-06-12',
      remaining_balance: 3000,
      status: 'active',
    }),
  ];

  const generated = buildAutomatedReminderNotifications({
    organizationId: ORG_ID,
    balances,
    activeMembers,
    existingNotifications: [],
    todayIso,
  });

  const titles = generated.map((n) => `${n.related_member_id}:${n.notification_type}:${n.title}`);
  assert.ok(titles.includes('m-5d:membership_expiry:Membership Expiring Within 7 Days'));
  assert.ok(titles.includes('m-5d:payment_due:Fee Due Balance'));
  assert.ok(titles.includes('m-12d:membership_expiry:Membership Expiring Within 15 Days'));
  assert.ok(titles.includes('m-exp:membership_expiry:Membership Expired'));
  assert.equal(generated.some((n) => n.related_member_id === 'm-cancelled'), false);
  assert.equal(generated.some((n) => n.related_member_id === 'm-deleted'), false);
  assert.equal(generated.length, 4);

  // Deduplication check: running again with existing unread notifications creates 0 duplicates
  const existingAsRecords = generated.map((n) => ({
    ...n,
    created_at: `${todayIso}T09:00:00Z`,
  }));

  const secondPass = buildAutomatedReminderNotifications({
    organizationId: ORG_ID,
    balances,
    activeMembers,
    existingNotifications: existingAsRecords,
    todayIso,
  });
  assert.equal(secondPass.length, 0);
});

test('notificationService surfaces database errors cleanly', async () => {
  const failingChain = {
    select: () => failingChain,
    eq: () => failingChain,
    is: () => failingChain,
    then: (resolve: (val: unknown) => void) =>
      resolve({ data: null, error: { code: '42501', message: 'Unauthorized' } }),
  };

  const fakeClient = {
    from: () => failingChain,
  } as unknown as SupabaseClient;

  const svc = createNotificationService(() => fakeClient);
  const res = await svc.generateAutomatedReminders(ORG_ID);
  assert.equal(res.ok, false);
});
