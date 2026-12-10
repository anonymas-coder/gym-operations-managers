import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PUSH_DEPENDENCY_ORDER } from '../../database/databaseSchema';
import { resetCachedDeviceIdForTests } from '../../database/deviceIdentity';
import { createLocalDatabase, type AtlasGymLocalDB } from '../../database/localDatabase';
import { createMemberService } from '../../modules/gym/services/memberService';
import { createPaymentService } from '../../modules/gym/services/paymentService';
import { isPaymentConfirmedSynced } from '../../modules/gym/utils/paymentCalculations';
import { createSyncEngine } from './syncEngine';
import { enqueueMutation, getOrderedPendingQueueItems } from './syncQueue';

const ORG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MS_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function buildFakeSupabaseClient(options?: {
  onRpc?: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown };
  remoteRows?: Record<string, Array<Record<string, unknown>>>;
}): SupabaseClient {
  const store: Record<string, Array<Record<string, unknown>>> = {
    organizations: [{ id: ORG_ID, name: 'Iron Forge', updated_at: '2026-12-01T00:00:00.000Z', version: 1 }],
    organization_settings: [],
    gym_members: [],
    membership_plans: [],
    memberships: [
      {
        id: MS_ID,
        organization_id: ORG_ID,
        member_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        plan_id: PLAN_ID,
        start_date: '2026-12-01',
        expiry_date: '2026-12-31',
        plan_name_snapshot: 'Gold',
        duration_days_snapshot: 30,
        total_fee: 120,
        discount: 0,
        status: 'active',
        updated_at: '2026-12-01T00:00:00.000Z',
        version: 1,
      },
    ],
    payments: [],
    attendance: [],
    trainers: [],
    trainer_member_assignments: [],
    trainer_attendance: [],
    trainer_salary_payments: [],
    expenses: [],
    notifications: [],
    activity_logs: [],
    ...options?.remoteRows,
  };

  const makeChain = (tableName: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let pendingUpsert: Record<string, unknown> | null = null;
    let pendingUpdate: Record<string, unknown> | null = null;
    let mode: 'select' | 'upsert' | 'update' | 'delete' = 'select';

    const exec = async () => {
      const tableRows = store[tableName] ?? [];
      if (mode === 'upsert' && pendingUpsert) {
        const nowIso = new Date().toISOString();
        const row: Record<string, unknown> = {
          ...pendingUpsert,
          id: pendingUpsert.id ? String(pendingUpsert.id) : `gen-${Math.random()}`,
          created_at: pendingUpsert.created_at ?? nowIso,
          updated_at: nowIso,
          version: Number(pendingUpsert.version ?? 1),
        };
        const idx = tableRows.findIndex((r) => r.id === row.id);
        if (idx >= 0) {
          tableRows[idx] = { ...tableRows[idx], ...row };
        } else {
          tableRows.push(row);
        }
        store[tableName] = tableRows;
        return { data: row, error: null };
      }

      if (mode === 'update' && pendingUpdate) {
        const nowIso = new Date().toISOString();
        let matched: Record<string, unknown> | null = null;
        for (let i = 0; i < tableRows.length; i += 1) {
          if (filters.every((fn) => fn(tableRows[i]))) {
            tableRows[i] = {
              ...tableRows[i],
              ...pendingUpdate,
              updated_at: nowIso,
              version: Number(tableRows[i].version ?? 1) + 1,
            };
            matched = tableRows[i];
          }
        }
        return { data: matched, error: null };
      }

      if (mode === 'delete') {
        store[tableName] = tableRows.filter((r) => !filters.every((fn) => fn(r)));
        return { data: null, error: null };
      }

      const matchedRows = tableRows.filter((r) => filters.every((fn) => fn(r)));
      return { data: matchedRows, error: null };
    };

    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return chain;
      },
      neq: (col: string, val: unknown) => {
        filters.push((r) => r[col] !== val);
        return chain;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (r[col] ?? null) === val);
        return chain;
      },
      gte: (col: string, val: unknown) => {
        filters.push((r) => String(r[col] ?? '') >= String(val));
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      upsert: (row: Record<string, unknown>) => {
        mode = 'upsert';
        pendingUpsert = row;
        return chain;
      },
      update: (patch: Record<string, unknown>) => {
        mode = 'update';
        pendingUpdate = patch;
        return chain;
      },
      delete: () => {
        mode = 'delete';
        return chain;
      },
      single: async () => {
        const res = await exec();
        if (Array.isArray(res.data)) {
          return { data: res.data[0] ?? null, error: null };
        }
        return res;
      },
      maybeSingle: async () => {
        const res = await exec();
        if (Array.isArray(res.data)) {
          return { data: res.data[0] ?? null, error: null };
        }
        return res;
      },
      then: (
        onFulfilled: (val: { data: unknown; error: unknown }) => unknown,
        onRejected?: (err: unknown) => unknown
      ) => exec().then(onFulfilled, onRejected),
    };
    return chain;
  };

  return {
    from: (tableName: string) => makeChain(tableName),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (options?.onRpc) {
        return options.onRpc(name, args);
      }
      if (name === 'record_membership_payment') {
        const paymentId = String(args.p_id || '99999999-9999-4999-8999-999999999999');
        const key = String(args.p_idempotency_key || '');
        const existingByKey = store.payments.find((p) => p.idempotency_key === key);
        if (existingByKey) {
          if (existingByKey.id === paymentId) {
            return { data: existingByKey.id, error: null };
          }
          return {
            data: null,
            error: {
              message:
                'Duplicate payment submission blocked. This transaction was already recorded.',
            },
          };
        }
        store.payments.push({
          id: paymentId,
          organization_id: args.p_organization_id,
          member_id: args.p_member_id,
          membership_id: args.p_membership_id,
          receipt_number: `RCP-${store.payments.length + 1}`,
          amount: args.p_amount,
          payment_date: args.p_payment_date,
          payment_method: args.p_payment_method,
          payment_status: args.p_payment_status,
          idempotency_key: key,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          created_by_device: args.p_created_by_device ?? null,
          version: 1,
        });
        return { data: paymentId, error: null };
      }
      return { data: null, error: { message: `Unhandled rpc: ${name}` } };
    },
  } as unknown as SupabaseClient;
}

describe('Two-Way Sync Engine & Offline Queuing', () => {
  let db: AtlasGymLocalDB;

  beforeEach(async () => {
    resetCachedDeviceIdForTests();
    const dbName = `test_sync_engine_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    db = createLocalDatabase(dbName, { indexedDB, IDBKeyRange });
    await db.open();
  });

  afterEach(() => {
    resetCachedDeviceIdForTests();
    db.close();
  });

  it('orders queued mutations according to PUSH_DEPENDENCY_ORDER (parents before children)', async () => {
    await enqueueMutation(db, {
      organization_id: ORG_ID,
      table_name: 'payments',
      record_id: 'pay-1',
      operation: 'RPC',
      rpc_name: 'record_membership_payment',
      payload: {},
    });
    await enqueueMutation(db, {
      organization_id: ORG_ID,
      table_name: 'memberships',
      record_id: 'ms-1',
      operation: 'RPC',
      rpc_name: 'create_or_renew_membership',
      payload: {},
    });
    await enqueueMutation(db, {
      organization_id: ORG_ID,
      table_name: 'gym_members',
      record_id: 'mem-1',
      operation: 'INSERT',
      payload: {},
    });

    const ordered = await getOrderedPendingQueueItems(db, ORG_ID);
    const tables = ordered.map((item) => item.table_name);
    assert.deepEqual(tables, ['gym_members', 'memberships', 'payments']);
    assert.ok(
      PUSH_DEPENDENCY_ORDER.indexOf('gym_members') <
        PUSH_DEPENDENCY_ORDER.indexOf('memberships')
    );
    assert.ok(
      PUSH_DEPENDENCY_ORDER.indexOf('memberships') <
        PUSH_DEPENDENCY_ORDER.indexOf('payments')
    );
  });

  it('queues offline member and payment writes locally, keeps payment unconfirmed until synced, then pushes idempotently on reconnect', async () => {
    // Seed synced metadata so offline reads don't look unhydrated
    await db.sync_metadata.put({
      key: `${ORG_ID}:payments`,
      organization_id: ORG_ID,
      table_name: 'payments',
      last_synced_at: '2026-12-01T00:00:00.000Z',
      last_pull_count: 0,
      updated_at: '2026-12-01T00:00:00.000Z',
    });

    // 1. Offline: client unavailable
    const offlineMemberSvc = createMemberService(() => null, { db });
    const createMemRes = await offlineMemberSvc.createMember(ORG_ID, {
      full_name: 'Offline Member',
      phone: '555-0199',
      joining_date: '2026-12-10',
      status: 'active',
    });
    assert.equal(createMemRes.ok, true);
    assert.ok(createMemRes.data);
    const offlineMemberId = createMemRes.data.id;
    assert.equal(createMemRes.data.local_sync_status, 'pending');

    const offlinePaymentSvc = createPaymentService(() => null, { db });
    const payRes = await offlinePaymentSvc.recordPayment(ORG_ID, {
      member_id: offlineMemberId,
      membership_id: MS_ID,
      amount: 75,
      payment_method: 'cash',
      payment_date: '2026-12-10',
      payment_status: 'completed',
      idempotency_key: 'offline-idem-key-001',
    });
    assert.equal(payRes.ok, true);
    assert.ok(payRes.data);
    const offlinePaymentId = payRes.data;

    const storedOfflinePayment = await db.payments.get(offlinePaymentId);
    assert.ok(storedOfflinePayment);
    assert.equal(storedOfflinePayment.local_sync_status, 'pending');
    assert.equal(isPaymentConfirmedSynced(storedOfflinePayment), false);

    // Duplicate idempotency key blocked locally even while still offline
    const dupPayRes = await offlinePaymentSvc.recordPayment(ORG_ID, {
      member_id: offlineMemberId,
      membership_id: MS_ID,
      amount: 75,
      payment_method: 'cash',
      payment_date: '2026-12-10',
      payment_status: 'completed',
      idempotency_key: 'offline-idem-key-001',
    });
    assert.equal(dupPayRes.ok, false);
    assert.equal(dupPayRes.error?.code, 'DUPLICATE_PAYMENT_SUBMISSION');

    // 2. Reconnect: run syncEngine against fake Supabase
    const fakeSupabase = buildFakeSupabaseClient();
    const engine = createSyncEngine({
      resolveClient: () => fakeSupabase,
      resolveDb: () => db,
    });
    await engine.start(ORG_ID);

    const remainingQueue = await db.sync_queue.where('organization_id').equals(ORG_ID).toArray();
    assert.equal(remainingQueue.length, 0);

    const syncedMember = await db.gym_members.get(offlineMemberId);
    assert.equal(syncedMember?.local_sync_status, 'synced');

    const syncedPayment = await db.payments.get(offlinePaymentId);
    assert.ok(syncedPayment);
    assert.equal(syncedPayment.local_sync_status, 'synced');
    assert.equal(syncedPayment.receipt_number, 'RCP-1');
    assert.equal(isPaymentConfirmedSynced(syncedPayment), true);
  });
});
