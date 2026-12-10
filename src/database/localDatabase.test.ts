import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import type { MembershipRecord, PaymentRecord } from '../core/types/database';
import {
  getOrCreateDeviceId,
  resetCachedDeviceIdForTests,
} from './deviceIdentity';
import { ALL_SYNC_TABLES } from './databaseSchema';
import { createLocalDatabase, type AtlasGymLocalDB } from './localDatabase';
import { createGymLocalRepository } from './repositories/gymRepositories';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const MEMBER_1 = '22222222-2222-4222-8222-222222222222';
const PLAN_1 = '33333333-3333-4333-8333-333333333333';
const MS_1 = '44444444-4444-4444-8444-444444444444';

describe('AtlasGymLocalDB & Local Repositories', () => {
  let db: AtlasGymLocalDB;
  let dbName: string;

  beforeEach(async () => {
    resetCachedDeviceIdForTests();
    dbName = `test_atlasgym_db_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    db = createLocalDatabase(dbName, { indexedDB, IDBKeyRange });
    await db.open();
  });

  afterEach(async () => {
    resetCachedDeviceIdForTests();
    db.close();
  });

  it('provisions all 14 domain tables plus sync_queue, sync_metadata, and sync_conflicts', () => {
    const storeNames = new Set(db.tables.map((t) => t.name));
    for (const table of ALL_SYNC_TABLES) {
      assert.equal(storeNames.has(table), true, `Missing store: ${table}`);
    }
    assert.equal(storeNames.has('sync_queue'), true);
    assert.equal(storeNames.has('sync_metadata'), true);
    assert.equal(storeNames.has('sync_conflicts'), true);
    assert.equal(storeNames.size, 17);
  });

  it('persists device identity inside IndexedDB sync_metadata across cache resets', async () => {
    const firstId = await getOrCreateDeviceId(db);
    assert.ok(firstId.startsWith('dev-'));

    resetCachedDeviceIdForTests();

    const secondId = await getOrCreateDeviceId(db);
    assert.equal(secondId, firstId);
  });

  it('excludes unconfirmed local pending payments from paid_amount until synced', async () => {
    const repo = createGymLocalRepository(db);

    const membership: MembershipRecord = {
      id: MS_1,
      organization_id: ORG_A,
      member_id: MEMBER_1,
      plan_id: PLAN_1,
      start_date: '2026-12-01',
      expiry_date: '2026-12-31',
      plan_name_snapshot: 'Pro Monthly',
      duration_days_snapshot: 30,
      total_fee: 100,
      discount: 0,
      status: 'active',
      notes: null,
      renewed_from_membership_id: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      local_sync_status: 'synced',
    };

    const syncedPayment: PaymentRecord = {
      id: '55555555-5555-4555-8555-555555555551',
      organization_id: ORG_A,
      member_id: MEMBER_1,
      membership_id: MS_1,
      receipt_number: 'RCP-001',
      amount: 40,
      payment_date: '2026-12-02',
      payment_method: 'cash',
      reference_number: null,
      payment_status: 'completed',
      notes: null,
      idempotency_key: 'key-1',
      voided_at: null,
      voided_by: null,
      void_reason: null,
      created_at: '2026-12-02T10:00:00.000Z',
      created_by: null,
      local_sync_status: 'synced',
    };

    const pendingOfflinePayment: PaymentRecord = {
      id: '55555555-5555-4555-8555-555555555552',
      organization_id: ORG_A,
      member_id: MEMBER_1,
      membership_id: MS_1,
      receipt_number: null,
      amount: 60,
      payment_date: '2026-12-03',
      payment_method: 'card',
      reference_number: null,
      payment_status: 'completed',
      notes: null,
      idempotency_key: 'key-2',
      voided_at: null,
      voided_by: null,
      void_reason: null,
      created_at: '2026-12-03T10:00:00.000Z',
      created_by: null,
      local_sync_status: 'pending',
    };

    await repo.upsertMembership(membership);
    await repo.upsertPayment(syncedPayment);
    await repo.upsertPayment(pendingOfflinePayment);

    const balances = await repo.listMembershipBalances(ORG_A);
    assert.equal(balances.length, 1);
    assert.equal(balances[0].paid_amount, 40);
    assert.equal(balances[0].remaining_balance, 60);
    assert.equal(balances[0].payment_state, 'partial');
    assert.equal(balances[0].pending_local_amount, 60);

    // Once verified as synced, paid_amount reflects full $100 and balance becomes 0
    await repo.upsertPayment({
      ...pendingOfflinePayment,
      receipt_number: 'RCP-002',
      local_sync_status: 'synced',
    });

    const syncedBalances = await repo.listMembershipBalances(ORG_A);
    assert.equal(syncedBalances[0].paid_amount, 100);
    assert.equal(syncedBalances[0].remaining_balance, 0);
    assert.equal(syncedBalances[0].payment_state, 'paid');
    assert.equal(syncedBalances[0].pending_local_amount, 0);
  });
});
