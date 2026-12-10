import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult } from '../../../core/services/baseRepository';
import type { ServiceResult } from '../../../core/types/platform';
import type { SyncEntityTable } from '../../../database/databaseSchema';
import { getOrCreateDeviceId } from '../../../database/deviceIdentity';
import { getLocalDatabase, type AtlasGymLocalDB } from '../../../database/localDatabase';
import { runPullSync } from '../../../services/sync/pullSync';
import { createSyncEngine, syncEngine, type SyncRunResult } from '../../../services/sync/syncEngine';
import {
  discardQueueItem,
  getQueueAndConflictStats,
} from '../../../services/sync/syncQueue';
import { syncStatusStore } from '../../../services/sync/syncStatus';

export interface LocalServiceOptions {
  db?: AtlasGymLocalDB | null;
  syncNow?: () => Promise<SyncRunResult>;
}

export interface ResolvedLocalContext {
  db: AtlasGymLocalDB | null;
  client: SupabaseClient | null;
  syncNow: () => Promise<SyncRunResult>;
}

export function resolveLocalContext(
  resolveClient: () => SupabaseClient | null,
  options?: LocalServiceOptions
): ResolvedLocalContext {
  const client = resolveClient();
  const db =
    options?.db !== undefined
      ? options.db
      : resolveClient === getSupabaseClient
        ? getLocalDatabase()
        : null;

  const syncNow =
    options?.syncNow ??
    (() => {
      if (!db) {
        return Promise.resolve({
          ok: true,
          pushedCount: 0,
          pulledCount: 0,
          failedCount: 0,
          conflictCount: 0,
          errors: [],
        });
      }
      if (db === getLocalDatabase()) {
        return syncEngine.syncNow();
      }
      const adHocEngine = createSyncEngine({
        resolveClient: () => client,
        resolveDb: () => db,
      });
      return adHocEngine.start(syncStatusStore.getSnapshot().activeOrganizationId || '').then(() =>
        adHocEngine.syncNow()
      );
    });

  return { db, client, syncNow };
}

export function isOnlineNow(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function refreshLocalSyncStats(
  db: AtlasGymLocalDB,
  organizationId: string
): Promise<void> {
  const stats = await getQueueAndConflictStats(db, organizationId);
  syncStatusStore.update({
    activeOrganizationId: organizationId,
    pendingCount: stats.pendingCount,
    failedCount: stats.failedCount,
    conflictCount: stats.conflictCount,
    syncErrors: stats.errors,
  });
}

const hydrationInFlight = new Map<string, Promise<ServiceResult<never> | null>>();

export async function ensureHydratedTables(
  db: AtlasGymLocalDB,
  client: SupabaseClient | null,
  organizationId: string,
  tables: readonly SyncEntityTable[]
): Promise<ServiceResult<never> | null> {
  if (!client || !isOnlineNow()) {
    return null;
  }

  const missingTables: SyncEntityTable[] = [];
  for (const tbl of tables) {
    const meta = await db.sync_metadata.get(`${organizationId}:${tbl}`);
    if (!meta?.last_synced_at) {
      missingTables.push(tbl);
    }
  }

  if (missingTables.length === 0) {
    return null;
  }

  const key = `${organizationId}:${missingTables.join(',')}`;
  const existing = hydrationInFlight.get(key);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<ServiceResult<never> | null> => {
    try {
      const pullRes = await runPullSync(db, client, organizationId, {
        tables: missingTables,
        fullRefresh: false,
      });

      if (pullRes.errors.length > 0 && pullRes.tablesSynced === 0) {
        // Check if schema isn't deployed yet
        const joined = pullRes.errors.join(' ').toLowerCase();
        if (joined.includes('schema cache') || joined.includes('could not find the table')) {
          return errorResult(
            'SCHEMA_NOT_DEPLOYED',
            'Database tables or functions are not deployed in Supabase yet. Run supabase/complete_setup.sql (or migrations 0001 through 0010) in your Supabase SQL Editor.',
            pullRes.errors[0]
          );
        }
      }
      return null;
    } finally {
      hydrationInFlight.delete(key);
    }
  })();

  hydrationInFlight.set(key, promise);
  return promise;
}

export async function pushAndInspectMutationOutcome(input: {
  db: AtlasGymLocalDB;
  client: SupabaseClient | null;
  organizationId: string;
  tableName: SyncEntityTable;
  recordId: string;
  resolveClient: () => SupabaseClient | null;
  syncNowFn?: () => Promise<SyncRunResult>;
}): Promise<{
  syncedNow: boolean;
  offlineQueued: boolean;
  error: ServiceResult<never> | null;
}> {
  const { db, client, organizationId, tableName, recordId, resolveClient, syncNowFn } = input;
  await refreshLocalSyncStats(db, organizationId);

  if (!isOnlineNow() || !client) {
    return { syncedNow: false, offlineQueued: true, error: null };
  }

  if (syncNowFn) {
    await syncNowFn();
  } else if (db === getLocalDatabase()) {
    if (syncEngine.getActiveOrganizationId() !== organizationId) {
      await syncEngine.start(organizationId);
    } else {
      await syncEngine.syncNow();
    }
  } else {
    const adHocEngine = createSyncEngine({
      resolveClient,
      resolveDb: () => db,
    });
    await adHocEngine.start(organizationId);
  }

  const openConflict = await db.sync_conflicts
    .where('[organization_id+resolution_status]')
    .equals([organizationId, 'open'])
    .filter((c) => c.table_name === tableName && c.record_id === recordId)
    .first();

  if (openConflict) {
    await refreshLocalSyncStats(db, organizationId);
    return {
      syncedNow: false,
      offlineQueued: false,
      error: errorResult('SYNC_CONFLICT', openConflict.summary),
    };
  }

  const failedQueueItem = await db.sync_queue
    .where('[organization_id+table_name+record_id]')
    .equals([organizationId, tableName, recordId])
    .filter((q) => q.status === 'failed')
    .first();

  if (failedQueueItem) {
    const errMsg = failedQueueItem.last_error || 'Synchronization rejected this operation.';
    // Clean up deterministic rejected new inserts so bad input isn't stuck in local list
    if (failedQueueItem.operation === 'INSERT' || failedQueueItem.operation === 'RPC') {
      await discardQueueItem(db, failedQueueItem.id);
    }
    await refreshLocalSyncStats(db, organizationId);
    return {
      syncedNow: false,
      offlineQueued: false,
      error: errorResult('SYNC_REJECTED', errMsg),
    };
  }

  const stillPending = await db.sync_queue
    .where('[organization_id+table_name+record_id]')
    .equals([organizationId, tableName, recordId])
    .filter((q) => q.status === 'pending' || q.status === 'processing')
    .first();

  await refreshLocalSyncStats(db, organizationId);

  if (stillPending) {
    return { syncedNow: false, offlineQueued: true, error: null };
  }

  return { syncedNow: true, offlineQueued: false, error: null };
}

export async function stampLocalPendingFields(
  db: AtlasGymLocalDB,
  baseVersion = 1
): Promise<{
  version: number;
  updated_at: string;
  created_by_device: string;
  local_sync_status: 'pending';
  local_sync_error: null;
}> {
  const deviceId = await getOrCreateDeviceId(db);
  return {
    version: baseVersion,
    updated_at: new Date().toISOString(),
    created_by_device: deviceId,
    local_sync_status: 'pending',
    local_sync_error: null,
  };
}
