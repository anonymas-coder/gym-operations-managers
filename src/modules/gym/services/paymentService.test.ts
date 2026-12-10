import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPaymentService, validatePaymentPayload } from './paymentService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const MEMBERSHIP_ID = '33333333-3333-4333-8333-333333333333';
const PAYMENT_ID = '44444444-4444-4444-8444-444444444444';

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (val: unknown) => void) => resolve(result),
  };
  return chain;
}

test('validatePaymentPayload prevents invalid amounts and overpayments', () => {
  assert.equal(
    validatePaymentPayload(
      {
        member_id: MEMBER_ID,
        membership_id: MEMBERSHIP_ID,
        amount: 2000,
        payment_method: 'cash',
        payment_date: '2026-12-09',
        payment_status: 'completed',
        idempotency_key: 'sub-key-123456',
      },
      3000
    ),
    null
  );

  assert.match(
    validatePaymentPayload(
      {
        member_id: MEMBER_ID,
        membership_id: MEMBERSHIP_ID,
        amount: 3500,
        payment_method: 'cash',
        payment_date: '2026-12-09',
        payment_status: 'completed',
        idempotency_key: 'sub-key-123456',
      },
      3000
    ) || '',
    /exceeds remaining balance/
  );

  assert.match(
    validatePaymentPayload({
      member_id: MEMBER_ID,
      membership_id: MEMBERSHIP_ID,
      amount: 0,
      payment_method: 'cash',
      payment_date: '2026-12-09',
      payment_status: 'completed',
      idempotency_key: 'sub-key-123456',
    }) || '',
    /greater than zero/
  );
});

test('recordPayment submits idempotency key and maps duplicate submission errors', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const okClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: PAYMENT_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createPaymentService(() => okClient);
  const res = await service.recordPayment(
    ORG_ID,
    {
      member_id: MEMBER_ID,
      membership_id: MEMBERSHIP_ID,
      amount: 2000,
      payment_method: 'bank_transfer',
      payment_date: '2026-12-09',
      payment_status: 'completed',
      reference_number: 'TRX-889',
      notes: 'First partial',
      idempotency_key: 'idem-key-12345',
    },
    5000
  );

  assert.equal(res.ok, true);
  assert.equal(res.data, PAYMENT_ID);
  assert.equal(rpcCalls[0].fn, 'record_membership_payment');
  assert.equal(rpcCalls[0].args.p_idempotency_key, 'idem-key-12345');

  const dupClient = {
    rpc: async () => ({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_payments_org_idempotency_key"',
      },
    }),
  } as unknown as SupabaseClient;

  const dupService = createPaymentService(() => dupClient);
  const dupRes = await dupService.recordPayment(ORG_ID, {
    member_id: MEMBER_ID,
    membership_id: MEMBERSHIP_ID,
    amount: 2000,
    payment_method: 'cash',
    payment_date: '2026-12-09',
    payment_status: 'completed',
    idempotency_key: 'idem-key-12345',
  });

  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.error?.code, 'DUPLICATE_PAYMENT_SUBMISSION');
});

test('voidPayment enforces audit reason and invokes void_membership_payment RPC', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createPaymentService(() => fakeClient);
  const invalid = await service.voidPayment(ORG_ID, PAYMENT_ID, 'no');
  assert.equal(invalid.ok, false);

  const valid = await service.voidPayment(ORG_ID, PAYMENT_ID, 'Bounced check');
  assert.equal(valid.ok, true);
  assert.equal(rpcCalls[0].fn, 'void_membership_payment');
  assert.equal(rpcCalls[0].args.p_reason, 'Bounced check');
});

test('getReceiptDetails calculates accurate previous and remaining balance with org branding', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'payments') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => {
              if (val === ORG_ID) {
                return {
                  eq: (_c2: string, target: string) => {
                    if (target === PAYMENT_ID) {
                      return {
                        single: async () => ({
                          data: {
                            id: PAYMENT_ID,
                            organization_id: ORG_ID,
                            member_id: MEMBER_ID,
                            membership_id: MEMBERSHIP_ID,
                            receipt_number: 'RCP-2026-0002',
                            amount: 1000,
                            payment_date: '2026-12-05T10:00:00Z',
                            payment_method: 'cash',
                            reference_number: null,
                            payment_status: 'completed',
                            notes: 'Second installment',
                            idempotency_key: null,
                            voided_at: null,
                            voided_by: null,
                            void_reason: null,
                            created_at: '2026-12-05T10:00:00Z',
                            created_by: '55555555-5555-4555-8555-555555555555',
                          },
                          error: null,
                        }),
                      };
                    }
                    return createQueryChain({
                      data: [
                        {
                          id: '66666666-6666-4666-8666-666666666666',
                          amount: 2000,
                          payment_status: 'completed',
                          payment_date: '2026-12-01T10:00:00Z',
                          created_at: '2026-12-01T10:00:00Z',
                        },
                        {
                          id: PAYMENT_ID,
                          amount: 1000,
                          payment_status: 'completed',
                          payment_date: '2026-12-05T10:00:00Z',
                          created_at: '2026-12-05T10:00:00Z',
                        },
                      ],
                      error: null,
                    });
                  },
                };
              }
              return createQueryChain({ data: [], error: null });
            },
          }),
        };
      }
      if (table === 'gym_members') {
        return createQueryChain({
          data: {
            id: MEMBER_ID,
            member_code: 'MEM-1001',
            full_name: 'Alex Rivera',
            phone: '+92 300 1234567',
            email: null,
            address: null,
          },
          error: null,
        });
      }
      if (table === 'memberships') {
        return createQueryChain({
          data: {
            id: MEMBERSHIP_ID,
            plan_name_snapshot: 'Monthly',
            start_date: '2026-12-01',
            expiry_date: '2026-12-31',
            total_fee: 5000,
            discount: 0,
            status: 'active',
          },
          error: null,
        });
      }
      if (table === 'organizations') {
        return createQueryChain({
          data: {
            id: ORG_ID,
            name: 'Iron Peak Gym',
            contact_number: '+92 300 9999999',
            email: 'owner@ironpeak.pk',
            address: 'Lahore',
            logo_url: null,
            currency: 'PKR',
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createQueryChain({
          data: { full_name: 'Jordan Mercer' },
          error: null,
        });
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createPaymentService(() => fakeClient);
  const res = await service.getReceiptDetails(ORG_ID, PAYMENT_ID);

  assert.equal(res.ok, true);
  assert.equal(res.data?.breakdown.previousBalance, 3000);
  assert.equal(res.data?.breakdown.amountReceived, 1000);
  assert.equal(res.data?.breakdown.remainingBalance, 2000);
  assert.equal(res.data?.breakdown.resultingPaymentState, 'partial');
  assert.equal(res.data?.organization.name, 'Iron Peak Gym');
  assert.equal(res.data?.recordedByLabel, 'Jordan Mercer');
});
