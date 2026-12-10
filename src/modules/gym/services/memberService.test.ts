import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createMemberService, validateMemberPayload } from './memberService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    eq: () => chain,
    neq: () => chain,
    is: () => chain,
    ilike: () => chain,
    order: () => chain,
    limit: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (val: unknown) => void) => resolve(result),
  };
  return chain;
}

test('validateMemberPayload enforces required fields, formats, and future DOB guard', () => {
  assert.equal(
    validateMemberPayload({
      full_name: 'Alex Rivera',
      phone: '+1 555 234 5678',
      email: 'alex@example.com',
      joining_date: '2026-05-01',
      status: 'active',
    }),
    null
  );

  assert.match(
    validateMemberPayload({
      full_name: '',
      phone: '+1 555 234 5678',
      joining_date: '2026-05-01',
      status: 'active',
    }) || '',
    /Full name is required/
  );

  assert.match(
    validateMemberPayload({
      full_name: 'Alex Rivera',
      phone: '12',
      joining_date: '2026-05-01',
      status: 'active',
    }) || '',
    /valid phone/
  );

  assert.match(
    validateMemberPayload({
      full_name: 'Alex Rivera',
      phone: '+1 555 234 5678',
      email: 'bad-email',
      joining_date: '2026-05-01',
      status: 'active',
    }) || '',
    /valid email/
  );

  assert.match(
    validateMemberPayload({
      full_name: 'Alex Rivera',
      phone: '+1 555 234 5678',
      date_of_birth: '2099-01-01',
      joining_date: '2026-05-01',
      status: 'active',
    }) || '',
    /future/
  );
});

test('createMember blocks duplicate phone numbers inside the organization', async () => {
  const fakeClient = {
    from: () => createQueryChain({ data: [{ id: MEMBER_ID }], error: null }),
  } as unknown as SupabaseClient;

  const service = createMemberService(() => fakeClient);
  const res = await service.createMember(ORG_ID, {
    full_name: 'Alex Rivera',
    phone: '+1 555 234 5678',
    joining_date: '2026-05-01',
    status: 'active',
  });

  assert.equal(res.ok, false);
  assert.equal(res.error?.code, 'DUPLICATE_PHONE');
});

test('listMembers translates PGRST205 schema cache error into actionable migration notice', async () => {
  const fakeClient = {
    from: () =>
      createQueryChain({
        data: null,
        error: {
          code: 'PGRST205',
          message: "Could not find the table 'public.gym_members' in the schema cache",
        },
      }),
    storage: {
      from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }),
    },
  } as unknown as SupabaseClient;

  const service = createMemberService(() => fakeClient);
  const res = await service.listMembers(ORG_ID);

  assert.equal(res.ok, false);
  assert.equal(res.error?.code, 'SCHEMA_NOT_DEPLOYED');
  assert.match(res.error?.message || '', /0001 through (000\d+|0010)|complete_setup\.sql/);
});

test('softDeleteMember calls soft_delete_gym_member RPC', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createMemberService(() => fakeClient);
  const res = await service.softDeleteMember(ORG_ID, MEMBER_ID);

  assert.equal(res.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, 'soft_delete_gym_member');
  assert.deepEqual(rpcCalls[0].args, {
    p_organization_id: ORG_ID,
    p_member_id: MEMBER_ID,
  });
});

test('getMemberProfile aggregates member details, balances, trainer, and signed photo URL', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'gym_members') {
        return createQueryChain({
          data: {
            id: MEMBER_ID,
            organization_id: ORG_ID,
            member_code: 'MEM-1001',
            full_name: 'Alex Rivera',
            phone: '+1 555 234 5678',
            email: 'alex@example.com',
            gender: 'male',
            date_of_birth: null,
            address: '100 Main St',
            photo_url: `${ORG_ID}/${MEMBER_ID}/photo.jpg`,
            emergency_contact: null,
            joining_date: '2026-01-10',
            status: 'active',
            notes: null,
            created_at: '2026-01-10T00:00:00Z',
            updated_at: '2026-01-10T00:00:00Z',
            deleted_at: null,
          },
          error: null,
        });
      }
      if (table === 'membership_balances') {
        return createQueryChain({
          data: [
            {
              membership_id: '33333333-3333-4333-8333-333333333333',
              organization_id: ORG_ID,
              member_id: MEMBER_ID,
              status: 'active',
              net_fee: 100,
              paid_amount: 60,
              remaining_balance: 40,
              payment_state: 'partial',
            },
          ],
          error: null,
        });
      }
      if (table === 'trainer_member_assignments') {
        return createQueryChain({
          data: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              assigned_at: '2026-02-01T00:00:00Z',
              trainer: {
                id: '55555555-5555-4555-8555-555555555555',
                organization_id: ORG_ID,
                full_name: 'Coach Maya',
                phone: '+1 555 999 0000',
                specialization: 'Strength',
              },
            },
          ],
          error: null,
        });
      }
      return createQueryChain({ data: [], error: null });
    },
    storage: {
      from: () => ({
        createSignedUrl: async () => ({
          data: { signedUrl: 'https://signed.example.com/photo.jpg' },
          error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient;

  const service = createMemberService(() => fakeClient);
  const res = await service.getMemberProfile(ORG_ID, MEMBER_ID);

  assert.equal(res.ok, true);
  assert.equal(res.data?.member.full_name, 'Alex Rivera');
  assert.equal(res.data?.photoSignedUrl, 'https://signed.example.com/photo.jpg');
  assert.equal(res.data?.outstandingBalance, 40);
  assert.equal(res.data?.assignedTrainers[0]?.trainer.full_name, 'Coach Maya');
});
