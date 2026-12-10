import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAttendanceService } from './attendanceService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const ATTENDANCE_ID = '33333333-3333-4333-8333-333333333333';

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    gte: () => chain,
    lte: () => chain,
    is: () => chain,
    order: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (val: unknown) => void) => resolve(result),
  };
  return chain;
}

test('checkIn enforces valid member UUID and calls check_in_member RPC with full payload', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: ATTENDANCE_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createAttendanceService(() => fakeClient);

  // Invalid UUID
  const invalidRes = await service.checkIn(ORG_ID, {
    member_id: 'not-a-uuid',
  });
  assert.equal(invalidRes.ok, false);
  assert.equal(invalidRes.error?.code, 'INVALID_MEMBER_ID');

  // Valid check-in with override
  const validRes = await service.checkIn(ORG_ID, {
    member_id: MEMBER_ID,
    check_in_method: 'card',
    notes: 'Keycard tapped at turnstile',
    is_override: true,
    override_reason: 'Owner approved temporary pass',
  });

  assert.equal(validRes.ok, true);
  assert.equal(validRes.data, ATTENDANCE_ID);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, 'check_in_member');
  assert.equal(rpcCalls[0].args.p_organization_id, ORG_ID);
  assert.equal(rpcCalls[0].args.p_member_id, MEMBER_ID);
  assert.equal(rpcCalls[0].args.p_check_in_method, 'card');
  assert.equal(rpcCalls[0].args.p_is_override, true);
  assert.equal(rpcCalls[0].args.p_override_reason, 'Owner approved temporary pass');
});

test('checkIn maps duplicate open session constraint error', async () => {
  const fakeClient = {
    rpc: async () => ({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_attendance_open_session"',
      },
    }),
  } as unknown as SupabaseClient;

  const service = createAttendanceService(() => fakeClient);
  const res = await service.checkIn(ORG_ID, { member_id: MEMBER_ID });

  assert.equal(res.ok, false);
  assert.equal(res.error?.code, 'DUPLICATE_OPEN_SESSION');
  assert.match(res.error?.message || '', /already has an open check-in session/i);
});

test('checkOut and checkOutMemberSession invoke appropriate RPCs', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const fakeClient = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: ATTENDANCE_ID, error: null };
    },
  } as unknown as SupabaseClient;

  const service = createAttendanceService(() => fakeClient);

  const outRes = await service.checkOut(ORG_ID, ATTENDANCE_ID, 'Workout finished');
  assert.equal(outRes.ok, true);
  assert.equal(rpcCalls[0].fn, 'check_out_member');
  assert.equal(rpcCalls[0].args.p_attendance_id, ATTENDANCE_ID);
  assert.equal(rpcCalls[0].args.p_notes, 'Workout finished');

  const sessionRes = await service.checkOutMemberSession(ORG_ID, MEMBER_ID, 'Auto checked out');
  assert.equal(sessionRes.ok, true);
  assert.equal(rpcCalls[1].fn, 'check_out_member_session');
  assert.equal(rpcCalls[1].args.p_member_id, MEMBER_ID);
});

test('listAttendance joins attendance with member records and formats active session durations', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'attendance') {
        return createQueryChain({
          data: [
            {
              id: ATTENDANCE_ID,
              organization_id: ORG_ID,
              member_id: MEMBER_ID,
              attendance_date: '2026-12-09',
              check_in_time: '2026-12-09T08:00:00Z',
              check_out_time: null,
              check_in_method: 'manual',
              is_override: false,
              override_reason: null,
              notes: 'Morning session',
              created_at: '2026-12-09T08:00:00Z',
              updated_at: '2026-12-09T08:00:00Z',
            },
          ],
          error: null,
        });
      }
      if (table === 'gym_members') {
        return createQueryChain({
          data: [
            {
              id: MEMBER_ID,
              member_code: 'MEM-1001',
              full_name: 'Alex Rivera',
              phone: '+92 300 1234567',
              photo_url: null,
            },
          ],
          error: null,
        });
      }
      return createQueryChain({ data: [], error: null });
    },
  } as unknown as SupabaseClient;

  const service = createAttendanceService(() => fakeClient);
  const res = await service.listAttendance(ORG_ID, { openOnly: true });

  assert.equal(res.ok, true);
  assert.equal(res.data?.length, 1);
  const item = res.data![0];
  assert.equal(item.memberName, 'Alex Rivera');
  assert.equal(item.memberCode, 'MEM-1001');
  assert.equal(item.isActiveSession, true);
  assert.match(item.durationFormatted, /^Active \(/);
});

test('getMemberCheckInProfile detects expired membership and identifies open sessions', async () => {
  const fakeClient = {
    from: (table: string) => {
      if (table === 'gym_members') {
        return createQueryChain({
          data: {
            id: MEMBER_ID,
            organization_id: ORG_ID,
            member_code: 'MEM-1001',
            full_name: 'Jordan Smith',
            phone: '+92 300 9876543',
            photo_url: null,
            status: 'active',
            joining_date: '2026-10-01',
          },
          error: null,
        });
      }
      if (table === 'memberships') {
        // Expired membership
        return createQueryChain({
          data: [
            {
              id: 'mem-ship-1',
              organization_id: ORG_ID,
              member_id: MEMBER_ID,
              start_date: '2026-10-01',
              expiry_date: '2026-11-01',
              status: 'expired',
              payment_status: 'paid',
            },
          ],
          error: null,
        });
      }
      if (table === 'attendance') {
        return createQueryChain({
          data: null, // No open session today
          error: null,
        });
      }
      return createQueryChain({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  const service = createAttendanceService(() => fakeClient);
  const res = await service.getMemberCheckInProfile(ORG_ID, MEMBER_ID);

  assert.equal(res.ok, true);
  assert.equal(res.data?.isExpired, true);
  assert.equal(res.data?.effectiveStatus, 'expired');
  assert.equal(res.data?.activeTodaySession, null);
});
