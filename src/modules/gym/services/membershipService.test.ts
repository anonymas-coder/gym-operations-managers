import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createMembershipService,
  validateMembershipAssignmentPayload,
  validatePlanPayload,
} from './membershipService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const PLAN_ID = '33333333-3333-4333-8333-333333333333';
const PREV_MEMBERSHIP_ID = '44444444-4444-4444-8444-444444444444';
const NEW_MEMBERSHIP_ID = '55555555-5555-4555-8555-555555555555';

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    upsert: async () => result,
    eq: () => chain,
    order: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (val: unknown) => void) => resolve(result),
  };
  return chain;
}

test('validatePlanPayload and validateMembershipAssignmentPayload enforce valid bounds', () => {
  assert.equal(
    validatePlanPayload({
      plan_name: 'Monthly',
      duration_days: 30,
      price: 49,
      is_active: true,
    }),
    null
  );
  assert.match(
    validatePlanPayload({
      plan_name: 'Monthly',
      duration_days: 0,
      price: 49,
      is_active: true,
    }) || '',
    /greater than 0/
  );

  assert.match(
    validateMembershipAssignmentPayload({
      member_id: MEMBER_ID,
      plan_id: PLAN_ID,
      start_date: '2026-05-10',
      expiry_date: '2026-05-01',
      total_fee: 100,
      discount: 0,
    }) || '',
    /earlier than start date/
  );

  assert.match(
    validateMembershipAssignmentPayload({
      member_id: MEMBER_ID,
      plan_id: PLAN_ID,
      start_date: '2026-05-10',
      expiry_date: '2026-06-09',
      total_fee: 100,
      discount: 120,
    }) || '',
    /exceed total fee/
  );
});

test('renewMembership passes renewed_from_membership_id to preserve history', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: NEW_MEMBERSHIP_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createMembershipService(() => fakeClient);
  const res = await service.renewMembership(ORG_ID, PREV_MEMBERSHIP_ID, {
    member_id: MEMBER_ID,
    plan_id: PLAN_ID,
    start_date: '2026-06-01',
    expiry_date: '2026-07-01',
    total_fee: 49,
    discount: 5,
    notes: 'Loyalty renewal',
  });

  assert.equal(res.ok, true);
  assert.equal(res.data, NEW_MEMBERSHIP_ID);
  assert.equal(rpcCalls[0].fn, 'create_or_renew_membership');
  assert.equal(rpcCalls[0].args.p_renewed_from_membership_id, PREV_MEMBERSHIP_ID);
});

test('saveExpiryAlertConfig validates threshold bounds and upserts organization_settings', async () => {
  const upserts: unknown[] = [];
  const fakeClient = {
    from: () => ({
      upsert: async (payload: unknown) => {
        upserts.push(payload);
        return { data: null, error: null };
      },
    }),
  } as unknown as SupabaseClient;

  const service = createMembershipService(() => fakeClient);

  const invalidRes = await service.saveExpiryAlertConfig(ORG_ID, {
    primaryDays: 10,
    secondaryDays: 7,
  });
  assert.equal(invalidRes.ok, false);

  const validRes = await service.saveExpiryAlertConfig(ORG_ID, {
    primaryDays: 5,
    secondaryDays: 20,
  });
  assert.equal(validRes.ok, true);
  assert.deepEqual(validRes.data, { primaryDays: 5, secondaryDays: 20 });
  assert.equal(upserts.length, 1);
});

test('getExpiryAlertConfig falls back cleanly to defaults when row missing', async () => {
  const fakeClient = {
    from: () => createQueryChain({ data: null, error: null }),
  } as unknown as SupabaseClient;

  const service = createMembershipService(() => fakeClient);
  const res = await service.getExpiryAlertConfig(ORG_ID);
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, { primaryDays: 7, secondaryDays: 15 });
});
