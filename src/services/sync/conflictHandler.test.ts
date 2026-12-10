import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import type { GymMemberRecord } from '../../core/types/database';
import { resetCachedDeviceIdForTests } from '../../database/deviceIdentity';
import { createLocalDatabase, type AtlasGymLocalDB } from '../../database/localDatabase';
import {
  evaluateSyncConflict,
  listOpenConflicts,
  recordConflictAndMarkQueue,
  resolveConflictAcceptRemote,
  resolveConflictKeepLocal,
} from './conflictHandler';
import { enqueueMutation } from './syncQueue';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

describe('Conflict Evaluation & Resolution Rules', () => {
  let db: AtlasGymLocalDB;

  beforeEach(async () => {
    resetCachedDeviceIdForTests();
    const dbName = `test_conflict_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    db = createLocalDatabase(dbName, { indexedDB, IDBKeyRange });
    await db.open();
  });

  afterEach(() => {
    resetCachedDeviceIdForTests();
    db.close();
  });

  it('detects version_mismatch conflicts on gym_members and computes changed fields', () => {
    const evalRes = evaluateSyncConflict({
      tableName: 'gym_members',
      baseVersion: 1,
      localRecord: {
        id: MEMBER_ID,
        full_name: 'Ava Local',
        phone: '555-1111',
        version: 1,
      },
      remoteRecord: {
        id: MEMBER_ID,
        full_name: 'Ava Remote',
        phone: '555-2222',
        version: 2,
      },
    });

    assert.equal(evalRes.hasConflict, true);
    assert.equal(evalRes.conflictType, 'version_mismatch');
    assert.deepEqual(evalRes.conflictingFields, ['full_name', 'phone']);
  });

  it('enforces immutable financial audit protection on payments and salary-linked expenses', () => {
    const paymentConflict = evaluateSyncConflict({
      tableName: 'payments',
      baseVersion: 1,
      localRecord: { id: 'p1', amount: 150, payment_status: 'completed' },
      remoteRecord: { id: 'p1', amount: 100, payment_status: 'completed', version: 1 },
    });
    assert.equal(paymentConflict.hasConflict, true);
    assert.equal(paymentConflict.conflictType, 'financial_immutable');

    const expenseConflict = evaluateSyncConflict({
      tableName: 'expenses',
      baseVersion: 1,
      localRecord: { id: 'e1', amount: 500 },
      remoteRecord: {
        id: 'e1',
        amount: 600,
        source_salary_payment_id: 'sal-123',
        version: 2,
      },
    });
    assert.equal(expenseConflict.hasConflict, true);
    assert.equal(expenseConflict.conflictType, 'expense_locked');
  });

  it('records open conflicts and resolves cleanly with Accept Server and Keep Local', async () => {
    const localMember: GymMemberRecord = {
      id: MEMBER_ID,
      organization_id: ORG_ID,
      member_code: 'MEM-100',
      full_name: 'Ava Local Edit',
      phone: '555-0001',
      email: null,
      gender: null,
      date_of_birth: null,
      address: null,
      photo_url: null,
      emergency_contact: null,
      joining_date: '2026-12-01',
      status: 'active',
      notes: 'Edited offline',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-02T00:00:00.000Z',
      deleted_at: null,
      version: 1,
      local_sync_status: 'pending',
    };
    await db.gym_members.put(localMember);

    const queueItem = await enqueueMutation(db, {
      organization_id: ORG_ID,
      table_name: 'gym_members',
      record_id: MEMBER_ID,
      operation: 'UPDATE',
      base_version: 1,
      payload: { full_name: 'Ava Local Edit', notes: 'Edited offline' },
    });

    const remoteSnapshot = {
      ...localMember,
      full_name: 'Ava Remote Edit',
      notes: 'Edited on tablet',
      version: 2,
    };

    const evaluation = evaluateSyncConflict({
      tableName: 'gym_members',
      localRecord: localMember as unknown as Record<string, unknown>,
      remoteRecord: remoteSnapshot as unknown as Record<string, unknown>,
      baseVersion: 1,
    });

    const conflict = await recordConflictAndMarkQueue(db, {
      queueItem,
      remoteSnapshot: remoteSnapshot as unknown as Record<string, unknown>,
      evaluation,
    });

    const openBefore = await listOpenConflicts(db, ORG_ID);
    assert.equal(openBefore.length, 1);
    assert.equal(openBefore[0].id, conflict.id);

    // Keep Local bumps base_version to remote_version and requeues pending
    await resolveConflictKeepLocal(db, conflict.id);
    const openAfterKeep = await listOpenConflicts(db, ORG_ID);
    assert.equal(openAfterKeep.length, 0);

    const requeued = await db.sync_queue.get(queueItem.id);
    assert.equal(requeued?.status, 'pending');
    assert.equal(requeued?.base_version, 2);

    // Now test Accept Server path on a second conflict
    const queueItem2 = (await db.sync_queue.get(queueItem.id))!;
    const conflict2 = await recordConflictAndMarkQueue(db, {
      queueItem: queueItem2,
      remoteSnapshot: { ...remoteSnapshot, version: 3 } as unknown as Record<string, unknown>,
      evaluation: { ...evaluation, remoteVersion: 3 },
    });

    await resolveConflictAcceptRemote(db, conflict2.id);
    const finalMember = await db.gym_members.get(MEMBER_ID);
    assert.equal(finalMember?.full_name, 'Ava Remote Edit');
    assert.equal(finalMember?.local_sync_status, 'synced');
    const remainingQ = await db.sync_queue.get(queueItem.id);
    assert.equal(remainingQ, undefined);
  });
});
