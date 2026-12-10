import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { resetCachedDeviceIdForTests } from '../../database/deviceIdentity';
import { createLocalDatabase, type AtlasGymLocalDB } from '../../database/localDatabase';
import { enqueueMutation } from '../sync/syncQueue';
import { reconcileRealtimeEvent } from './realtimeService';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '99999999-9999-4999-8999-999999999999';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

describe('Realtime Event Reconciliation & Loop Prevention', () => {
  let db: AtlasGymLocalDB;

  beforeEach(async () => {
    resetCachedDeviceIdForTests();
    const dbName = `test_realtime_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    db = createLocalDatabase(dbName, { indexedDB, IDBKeyRange });
    await db.open();
  });

  afterEach(() => {
    resetCachedDeviceIdForTests();
    db.close();
  });

  it('applies remote INSERT, UPDATE, and DELETE without re-enqueueing into sync_queue', async () => {
    const insertRes = await reconcileRealtimeEvent(
      db,
      ORG_A,
      {
        table: 'gym_members',
        eventType: 'INSERT',
        new: {
          id: MEMBER_ID,
          organization_id: ORG_A,
          member_code: 'MEM-777',
          full_name: 'Device B Member',
          phone: '555-7777',
          joining_date: '2026-12-10',
          status: 'active',
          updated_at: '2026-12-10T10:00:00.000Z',
          version: 1,
          created_by_device: 'dev-other-device',
        },
      },
      { deviceId: 'dev-this-device', updateStatusStore: false }
    );

    assert.equal(insertRes.applied, true);
    assert.equal(insertRes.action, 'upserted');

    let stored = await db.gym_members.get(MEMBER_ID);
    assert.equal(stored?.full_name, 'Device B Member');
    assert.equal(stored?.local_sync_status, 'synced');

    // Never enqueue remote events back to sync_queue
    const qAfterInsert = await db.sync_queue.toArray();
    assert.equal(qAfterInsert.length, 0);

    const updateRes = await reconcileRealtimeEvent(
      db,
      ORG_A,
      {
        table: 'gym_members',
        eventType: 'UPDATE',
        new: {
          id: MEMBER_ID,
          organization_id: ORG_A,
          member_code: 'MEM-777',
          full_name: 'Device B Updated',
          phone: '555-7777',
          joining_date: '2026-12-10',
          status: 'active',
          updated_at: '2026-12-10T10:05:00.000Z',
          version: 2,
          created_by_device: 'dev-other-device',
        },
      },
      { deviceId: 'dev-this-device', updateStatusStore: false }
    );
    assert.equal(updateRes.applied, true);
    stored = await db.gym_members.get(MEMBER_ID);
    assert.equal(stored?.full_name, 'Device B Updated');

    const deleteRes = await reconcileRealtimeEvent(
      db,
      ORG_A,
      {
        table: 'gym_members',
        eventType: 'DELETE',
        old: { id: MEMBER_ID, organization_id: ORG_A },
      },
      { deviceId: 'dev-this-device', updateStatusStore: false }
    );
    assert.equal(deleteRes.applied, true);
    assert.equal(deleteRes.action, 'deleted');
    assert.equal(await db.gym_members.get(MEMBER_ID), undefined);
  });

  it('rejects cross-tenant events and skips redundant self-echo events', async () => {
    const crossTenantRes = await reconcileRealtimeEvent(
      db,
      ORG_A,
      {
        table: 'gym_members',
        eventType: 'INSERT',
        new: {
          id: MEMBER_ID,
          organization_id: ORG_B,
          full_name: 'Cross Org Intruder',
          phone: '555-9999',
          joining_date: '2026-12-10',
          status: 'active',
        },
      },
      { deviceId: 'dev-this-device', updateStatusStore: false }
    );

    assert.equal(crossTenantRes.applied, false);
    assert.equal(crossTenantRes.reason, 'cross_tenant_ignored');
    assert.equal(await db.gym_members.get(MEMBER_ID), undefined);

    // Seed local synced version 2 written by this device
    await db.gym_members.put({
      id: MEMBER_ID,
      organization_id: ORG_A,
      member_code: 'MEM-1',
      full_name: 'Local Synced',
      phone: '555-1234',
      email: null,
      gender: null,
      date_of_birth: null,
      address: null,
      photo_url: null,
      emergency_contact: null,
      joining_date: '2026-12-10',
      status: 'active',
      notes: null,
      created_at: '2026-12-10T09:00:00.000Z',
      updated_at: '2026-12-10T09:00:00.000Z',
      deleted_at: null,
      version: 2,
      created_by_device: 'dev-this-device',
      local_sync_status: 'synced',
    });

    const echoRes = await reconcileRealtimeEvent(
      db,
      ORG_A,
      {
        table: 'gym_members',
        eventType: 'UPDATE',
        new: {
          id: MEMBER_ID,
          organization_id: ORG_A,
          full_name: 'Local Synced',
          phone: '555-1234',
          joining_date: '2026-12-10',
          status: 'active',
          version: 2,
          created_by_device: 'dev-this-device',
        },
      },
      { deviceId: 'dev-this-device', updateStatusStore: false }
    );

    assert.equal(echoRes.applied, false);
    assert.equal(echoRes.reason, 'self_echo_skipped');
  });

  it('opens a conflict instead of silently clobbering an unpushed local mutation', async () => {
    await db.gym_members.put({
      id: MEMBER_ID,
      organization_id: ORG_A,
      member_code: 'MEM-1',
      full_name: 'Unsynced Local Name',
      phone: '555-1111',
      email: null,
      gender: null,
      date_of_birth: null,
      address: null,
      photo_url: null,
      emergency_contact: null,
      joining_date: '2026-12-10',
      status: 'active',
      notes: null,
      created_at: '2026-12-10T09:00:00.000Z',
      updated_at: '2026-12-10T09:05:00.000Z',
      deleted_at: null,
      version: 1,
      local_sync_status: 'pending',
    });

    await enqueueMutation(db, {
      organization_id: ORG_A,
      table_name: 'gym_members',
      record_id: MEMBER_ID,
      operation: 'UPDATE',
      base_version: 1,
      payload: { full_name: 'Unsynced Local Name' },
    });

    const res = await reconcileRealtimeEvent(
      db,
      ORG_A,
      {
        table: 'gym_members',
        eventType: 'UPDATE',
        new: {
          id: MEMBER_ID,
          organization_id: ORG_A,
          member_code: 'MEM-1',
          full_name: 'Remote Tablet Name',
          phone: '555-1111',
          joining_date: '2026-12-10',
          status: 'active',
          version: 2,
          created_by_device: 'dev-tablet',
        },
      },
      { deviceId: 'dev-this-device', updateStatusStore: false }
    );

    assert.equal(res.applied, false);
    assert.equal(res.conflict, true);
    assert.equal(res.reason, 'conflict_detected');

    const conflicts = await db.sync_conflicts.where('organization_id').equals(ORG_A).toArray();
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].conflict_type, 'version_mismatch');
    assert.equal(conflicts[0].resolution_status, 'open');
  });
});
