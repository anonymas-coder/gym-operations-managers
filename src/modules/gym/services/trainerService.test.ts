import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createTrainerService } from './trainerService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const TRAINER_ID = '22222222-2222-4222-8222-222222222222';
const ATTENDANCE_ID = '33333333-3333-4333-8333-333333333333';
const PAYMENT_ID = '44444444-4444-4444-8444-444444444444';

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    eq: () => chain,
    gte: () => chain,
    lte: () => chain,
    is: () => chain,
    ilike: () => chain,
    order: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (val: unknown) => void) => resolve(result),
  };
  return chain;
}

test('createTrainer validates payload, inserts record, and returns TrainerRecord', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'trainers') {
        return createQueryChain({
          data: {
            id: TRAINER_ID,
            organization_id: ORG_ID,
            full_name: 'Morgan Vance',
            phone: '+92 300 1234567',
            email: 'morgan@gym.pk',
            specialization: 'Strength & Conditioning',
            salary_type: 'fixed',
            salary_amount: 50000,
            joining_date: '2026-11-01',
            status: 'active',
            photo_url: null,
            notes: 'Head Coach',
            created_at: '2026-11-01T00:00:00Z',
            updated_at: '2026-11-01T00:00:00Z',
          },
          error: null,
        });
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createTrainerService(() => fakeClient);

  // Invalid data check
  const invalid = await service.createTrainer(ORG_ID, {
    full_name: '',
    phone: '12',
    salary_type: 'fixed',
    salary_amount: 5000,
    joining_date: '2026-11-01',
    status: 'active',
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error?.code, 'INVALID_TRAINER_DATA');

  // Valid creation
  const valid = await service.createTrainer(ORG_ID, {
    full_name: 'Morgan Vance',
    phone: '+92 300 1234567',
    email: 'morgan@gym.pk',
    specialization: 'Strength & Conditioning',
    salary_type: 'fixed',
    salary_amount: 50000,
    joining_date: '2026-11-01',
    status: 'active',
    notes: 'Head Coach',
  });

  assert.equal(valid.ok, true);
  assert.equal(valid.data?.id, TRAINER_ID);
  assert.equal(valid.data?.full_name, 'Morgan Vance');
});

test('checkInTrainer enforces duplicate open session check and calls check_in_trainer RPC', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: ATTENDANCE_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createTrainerService(() => fakeClient);
  const res = await service.checkInTrainer(ORG_ID, TRAINER_ID, 'Morning floor shift');

  assert.equal(res.ok, true);
  assert.equal(res.data, ATTENDANCE_ID);
  assert.equal(rpcCalls[0].fn, 'check_in_trainer');
  assert.equal(rpcCalls[0].args.p_trainer_id, TRAINER_ID);
  assert.equal(rpcCalls[0].args.p_notes, 'Morning floor shift');

  // Duplicate session mapping
  const dupClient = {
    rpc: async () => ({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_trainer_attendance_open"',
      },
    }),
  } as unknown as SupabaseClient;

  const dupService = createTrainerService(() => dupClient);
  const dupRes = await dupService.checkInTrainer(ORG_ID, TRAINER_ID);
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.error?.code, 'DUPLICATE_OPEN_SESSION');
});

test('checkOutTrainer and checkOutTrainerSession invoke corresponding checkout RPCs', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: ATTENDANCE_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createTrainerService(() => fakeClient);

  const outRes = await service.checkOutTrainer(ORG_ID, ATTENDANCE_ID, 'Shift ended');
  assert.equal(outRes.ok, true);
  assert.equal(rpcCalls[0].fn, 'check_out_trainer');
  assert.equal(rpcCalls[0].args.p_attendance_id, ATTENDANCE_ID);

  const sessionRes = await service.checkOutTrainerSession(ORG_ID, TRAINER_ID);
  assert.equal(sessionRes.ok, true);
  assert.equal(rpcCalls[1].fn, 'check_out_trainer_session');
  assert.equal(rpcCalls[1].args.p_trainer_id, TRAINER_ID);
});

test('assignMembers and unassignMember invoke assignment RPCs', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: 2, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createTrainerService(() => fakeClient);

  const memberIds = [
    '55555555-5555-4555-8555-555555555555',
    '66666666-6666-4666-8666-666666666666',
  ];
  const assignRes = await service.assignMembers(ORG_ID, TRAINER_ID, memberIds);
  assert.equal(assignRes.ok, true);
  assert.equal(assignRes.data, 2);
  assert.equal(rpcCalls[0].fn, 'assign_members_to_trainer');
  assert.deepEqual(rpcCalls[0].args.p_member_ids, memberIds);

  const unassignRes = await service.unassignMember(
    ORG_ID,
    TRAINER_ID,
    '55555555-5555-4555-8555-555555555555'
  );
  assert.equal(unassignRes.ok, true);
  assert.equal(rpcCalls[1].fn, 'unassign_member_from_trainer');
});

test('recordSalaryPayment validates payroll payload and invokes record_trainer_salary_payment RPC', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: PAYMENT_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createTrainerService(() => fakeClient);

  // Invalid payload
  const badRes = await service.recordSalaryPayment(ORG_ID, {
    trainer_id: TRAINER_ID,
    amount: 0,
    payment_date: '2026-12-09',
    payment_period: 'December 2026',
    payment_method: 'bank_transfer',
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.error?.code, 'INVALID_SALARY_PAYMENT');

  // Valid payload
  const goodRes = await service.recordSalaryPayment(ORG_ID, {
    trainer_id: TRAINER_ID,
    amount: 50000,
    payment_date: '2026-12-09',
    payment_period: 'December 2026',
    payment_method: 'bank_transfer',
    notes: 'December monthly salary',
  });

  assert.equal(goodRes.ok, true);
  assert.equal(goodRes.data, PAYMENT_ID);
  assert.equal(rpcCalls[0].fn, 'record_trainer_salary_payment');
  assert.equal(rpcCalls[0].args.p_amount, 50000);
  assert.equal(rpcCalls[0].args.p_payment_period, 'December 2026');
  assert.equal(rpcCalls[0].args.p_payment_method, 'bank_transfer');
});
