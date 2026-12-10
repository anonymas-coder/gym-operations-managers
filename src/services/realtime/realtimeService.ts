import {
  ALL_SYNC_TABLES,
  type SyncEntityTable,
} from '../../database/databaseSchema';
import { getOrCreateDeviceId } from '../../database/deviceIdentity';
import type { AtlasGymLocalDB } from '../../database/localDatabase';
import {
  evaluateSyncConflict,
  recordConflictAndMarkQueue,
} from '../sync/conflictHandler';
import {
  getQueueAndConflictStats,
  hasUnpushedMutationForRecord,
} from '../sync/syncQueue';
import { syncStatusStore } from '../sync/syncStatus';

export interface RealtimePostgresChangePayload {
  schema?: string;
  table: string;
  eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string;
  new?: Record<string, unknown> | null;
  old?: Record<string, unknown> | null;
  commit_timestamp?: string;
}

export interface ReconcileRealtimeResult {
  applied: boolean;
  action?: 'upserted' | 'deleted';
  conflict?: boolean;
  reason?: string;
}

const VALID_TABLES = new Set<string>(ALL_SYNC_TABLES);

export function isValidSyncEntityTable(table: string): table is SyncEntityTable {
  return VALID_TABLES.has(table);
}

function getRecordOrganizationId(
  tableName: SyncEntityTable,
  record: Record<string, unknown> | null | undefined
): string | null {
  if (!record) return null;
  if (tableName === 'organizations') {
    return typeof record.id === 'string' ? record.id : null;
  }
  return typeof record.organization_id === 'string' ? record.organization_id : null;
}

export async function reconcileRealtimeEvent(
  db: AtlasGymLocalDB,
  organizationId: string,
  payload: RealtimePostgresChangePayload,
  options?: { deviceId?: string; updateStatusStore?: boolean }
): Promise<ReconcileRealtimeResult> {
  if (!isValidSyncEntityTable(payload.table)) {
    return { applied: false, reason: 'ignored_table' };
  }

  const tableName = payload.table;
  const eventType = String(payload.eventType || '').toUpperCase();
  const newRecord =
    payload.new && typeof payload.new === 'object' && Object.keys(payload.new).length > 0
      ? payload.new
      : null;
  const oldRecord =
    payload.old && typeof payload.old === 'object' && Object.keys(payload.old).length > 0
      ? payload.old
      : null;

  const activeRecord = eventType === 'DELETE' ? oldRecord : newRecord;
  const rowOrgId = getRecordOrganizationId(tableName, activeRecord);
  if (rowOrgId && rowOrgId !== organizationId) {
    // Strictly isolate tenant events
    return { applied: false, reason: 'cross_tenant_ignored' };
  }

  const recordId = String(newRecord?.id ?? oldRecord?.id ?? '');
  if (!recordId) {
    return { applied: false, reason: 'missing_record_id' };
  }

  const shouldUpdateStore = options?.updateStatusStore ?? true;

  if (eventType === 'DELETE') {
    const hasPending = await hasUnpushedMutationForRecord(
      db,
      organizationId,
      tableName,
      recordId
    );
    if (hasPending) {
      return { applied: false, reason: 'pending_local_mutation' };
    }

    await db.getDomainTable(tableName).delete(recordId);
    if (shouldUpdateStore) {
      syncStatusStore.update({
        lastSyncedAt: payload.commit_timestamp || new Date().toISOString(),
      });
    }
    return { applied: true, action: 'deleted' };
  }

  if (!newRecord) {
    return { applied: false, reason: 'empty_new_payload' };
  }

  // Ensure organization_id is intact even if omitted on non-org tables
  const normalizedRecord: Record<string, unknown> =
    tableName === 'organizations'
      ? { ...newRecord }
      : { organization_id: organizationId, ...newRecord };

  // Loop prevention: ignore self-originated echoes when local copy is already confirmed synced at same/newer version
  const deviceId = options?.deviceId ?? (await getOrCreateDeviceId(db));
  if (normalizedRecord.created_by_device === deviceId) {
    const existingLocal = (await db.getDomainTable(tableName).get(recordId)) as
      | Record<string, unknown>
      | undefined;
    const localVersion = Number(existingLocal?.version ?? 0);
    const remoteVersion = Number(normalizedRecord.version ?? 1);
    if (
      existingLocal &&
      existingLocal.local_sync_status === 'synced' &&
      localVersion >= remoteVersion
    ) {
      return { applied: false, reason: 'self_echo_skipped' };
    }
  }

  // Preserve unpushed local mutations & run conflict check instead of silently clobbering
  const hasPending = await hasUnpushedMutationForRecord(
    db,
    organizationId,
    tableName,
    recordId
  );

  if (hasPending) {
    const queueItem = await db.sync_queue
      .where('[organization_id+table_name+record_id]')
      .equals([organizationId, tableName, recordId])
      .filter((q) => q.status === 'pending' || q.status === 'processing')
      .first();

    const localRow = (await db.getDomainTable(tableName).get(recordId)) as
      | Record<string, unknown>
      | undefined;

    if (queueItem && localRow) {
      const evaluation = evaluateSyncConflict({
        tableName,
        localRecord: localRow,
        remoteRecord: normalizedRecord,
        baseVersion: queueItem.base_version,
      });

      if (evaluation.hasConflict) {
        await recordConflictAndMarkQueue(db, {
          queueItem,
          remoteSnapshot: normalizedRecord,
          evaluation,
        });
        if (shouldUpdateStore) {
          const stats = await getQueueAndConflictStats(db, organizationId);
          syncStatusStore.update({
            pendingCount: stats.pendingCount,
            failedCount: stats.failedCount,
            conflictCount: stats.conflictCount,
            syncErrors: stats.errors,
          });
        }
        return {
          applied: false,
          conflict: true,
          reason: 'conflict_detected',
        };
      }
    }

    return { applied: false, reason: 'pending_local_mutation' };
  }

  // Canonical remote write directly into IndexedDB — never re-enqueued into sync_queue
  await db.transaction(
    'rw',
    [db.getDomainTable(tableName), db.sync_metadata],
    async () => {
      await db.getDomainTable(tableName).put({
        ...normalizedRecord,
        local_sync_status: 'synced',
        local_sync_error: null,
      });

      const ts =
        (typeof normalizedRecord.updated_at === 'string' && normalizedRecord.updated_at) ||
        (typeof normalizedRecord.created_at === 'string' && normalizedRecord.created_at) ||
        payload.commit_timestamp ||
        new Date().toISOString();

      const metaKey = `${organizationId}:${tableName}`;
      const existingMeta = await db.sync_metadata.get(metaKey);
      if (!existingMeta || !existingMeta.last_synced_at || ts > existingMeta.last_synced_at) {
        await db.sync_metadata.put({
          key: metaKey,
          organization_id: organizationId,
          table_name: tableName,
          last_synced_at: ts,
          last_pull_count: (existingMeta?.last_pull_count ?? 0) + 1,
          updated_at: new Date().toISOString(),
        });
      }
    }
  );

  if (shouldUpdateStore) {
    syncStatusStore.update({
      lastSyncedAt: payload.commit_timestamp || new Date().toISOString(),
    });
  }

  return { applied: true, action: 'upserted' };
}
