import {
  PUSH_DEPENDENCY_ORDER,
  type PendingBlobKind,
  type SyncEntityTable,
  type SyncQueueItem,
  type SyncQueueOperation,
} from '../../database/databaseSchema';
import { getOrCreateDeviceId } from '../../database/deviceIdentity';
import type { AtlasGymLocalDB } from '../../database/localDatabase';
import type { SyncErrorSummary } from './syncStatus';

export interface EnqueueMutationInput {
  organization_id: string;
  table_name: SyncEntityTable;
  record_id: string;
  operation: SyncQueueOperation;
  rpc_name?: string | null;
  payload: Record<string, unknown>;
  idempotency_key?: string | null;
  base_version?: number | null;
  pending_blob?: Blob | null;
  pending_blob_kind?: PendingBlobKind | null;
  pending_blob_name?: string | null;
  pending_blob_mime?: string | null;
  clear_pending_blob?: boolean;
}

const IMMUTABLE_OR_EVENT_TABLES = new Set<SyncEntityTable>([
  'payments',
  'trainer_salary_payments',
  'attendance',
  'trainer_attendance',
  'activity_logs',
  'trainer_member_assignments',
]);

function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function enqueueMutation(
  db: AtlasGymLocalDB,
  input: EnqueueMutationInput
): Promise<SyncQueueItem> {
  const nowIso = new Date().toISOString();
  const deviceId = await getOrCreateDeviceId(db);

  // Coalesce pending mutable INSERT/UPDATE on the same record to avoid redundant push round-trips
  if (
    !IMMUTABLE_OR_EVENT_TABLES.has(input.table_name) &&
    (input.operation === 'UPDATE' || input.operation === 'INSERT')
  ) {
    const existingPending = await db.sync_queue
      .where('[organization_id+table_name+record_id]')
      .equals([input.organization_id, input.table_name, input.record_id])
      .filter((q) => q.status === 'pending')
      .first();

    if (
      existingPending &&
      (existingPending.operation === 'INSERT' || existingPending.operation === 'UPDATE')
    ) {
      const shouldClearBlob = Boolean(input.clear_pending_blob);
      const nextPayload = {
        ...existingPending.payload,
        ...input.payload,
      };
      if (input.pending_blob && 'logo_url' in nextPayload && nextPayload.logo_url === null) {
        delete nextPayload.logo_url;
      }

      const merged: SyncQueueItem = {
        ...existingPending,
        payload: nextPayload,
        base_version: existingPending.base_version ?? input.base_version ?? null,
        pending_blob: shouldClearBlob
          ? null
          : (input.pending_blob ?? existingPending.pending_blob ?? null),
        pending_blob_kind: shouldClearBlob
          ? null
          : (input.pending_blob_kind ?? existingPending.pending_blob_kind ?? null),
        pending_blob_name: shouldClearBlob
          ? null
          : (input.pending_blob_name ?? existingPending.pending_blob_name ?? null),
        pending_blob_mime: shouldClearBlob
          ? null
          : (input.pending_blob_mime ?? existingPending.pending_blob_mime ?? null),
        updated_at: nowIso,
      };
      await db.sync_queue.put(merged);
      return merged;
    }
  }

  const item: SyncQueueItem = {
    id: createUuid(),
    organization_id: input.organization_id,
    table_name: input.table_name,
    record_id: input.record_id,
    operation: input.operation,
    rpc_name: input.rpc_name ?? null,
    payload: input.payload,
    idempotency_key: input.idempotency_key ?? null,
    base_version: input.base_version ?? null,
    status: 'pending',
    retry_count: 0,
    last_error: null,
    created_by_device: deviceId,
    created_at: nowIso,
    updated_at: nowIso,
    next_retry_at: null,
    pending_blob: input.pending_blob ?? null,
    pending_blob_kind: input.pending_blob_kind ?? null,
    pending_blob_name: input.pending_blob_name ?? null,
    pending_blob_mime: input.pending_blob_mime ?? null,
  };

  await db.sync_queue.put(item);
  return item;
}

const ORDER_INDEX = new Map<SyncEntityTable, number>(
  PUSH_DEPENDENCY_ORDER.map((table, idx) => [table, idx])
);

export async function getOrderedPendingQueueItems(
  db: AtlasGymLocalDB,
  organizationId: string,
  includeDueFailed = true
): Promise<SyncQueueItem[]> {
  const nowIso = new Date().toISOString();
  const rows = await db.sync_queue
    .where('organization_id')
    .equals(organizationId)
    .filter((item) => {
      if (item.status === 'pending') return true;
      if (includeDueFailed && item.status === 'failed') {
        if (!item.next_retry_at) return true;
        return item.next_retry_at <= nowIso;
      }
      return false;
    })
    .toArray();

  rows.sort((a, b) => {
    const orderA = ORDER_INDEX.get(a.table_name) ?? 999;
    const orderB = ORDER_INDEX.get(b.table_name) ?? 999;
    if (orderA !== orderB) return orderA - orderB;
    return a.created_at.localeCompare(b.created_at);
  });

  return rows;
}

export async function hasUnpushedMutationForRecord(
  db: AtlasGymLocalDB,
  organizationId: string,
  tableName: SyncEntityTable,
  recordId: string
): Promise<boolean> {
  const match = await db.sync_queue
    .where('[organization_id+table_name+record_id]')
    .equals([organizationId, tableName, recordId])
    .filter(
      (q) =>
        q.status === 'pending' ||
        q.status === 'processing' ||
        q.status === 'failed' ||
        q.status === 'conflict'
    )
    .first();
  return Boolean(match);
}

export async function markQueueItemCompleted(
  db: AtlasGymLocalDB,
  queueItem: SyncQueueItem,
  canonicalRecord?: Record<string, unknown> | null
): Promise<void> {
  await db.transaction(
    'rw',
    [db.sync_queue, db.getDomainTable(queueItem.table_name)],
    async () => {
      await db.sync_queue.delete(queueItem.id);
      if (canonicalRecord) {
        await db.getDomainTable(queueItem.table_name).put({
          ...canonicalRecord,
          local_sync_status: 'synced',
          local_sync_error: null,
        });
      } else {
        const existing = await db
          .getDomainTable(queueItem.table_name)
          .get(queueItem.record_id);
        if (existing) {
          await db.getDomainTable(queueItem.table_name).put({
            ...existing,
            local_sync_status: 'synced',
            local_sync_error: null,
          });
        }
      }
    }
  );
}

export async function markQueueItemFailed(
  db: AtlasGymLocalDB,
  queueItem: SyncQueueItem,
  errorMessage: string,
  options?: { permanent?: boolean; errorCode?: string | null; errorDetails?: string | null }
): Promise<void> {
  const nextRetryCount = queueItem.retry_count + 1;
  const backoffSeconds = Math.min(300, Math.pow(2, Math.min(nextRetryCount, 8)) * 2);
  const nextRetryAt = options?.permanent
    ? null
    : new Date(Date.now() + backoffSeconds * 1000).toISOString();
  const nowIso = new Date().toISOString();

  await db.transaction(
    'rw',
    [db.sync_queue, db.getDomainTable(queueItem.table_name)],
    async () => {
      await db.sync_queue.put({
        ...queueItem,
        status: 'failed',
        retry_count: nextRetryCount,
        last_error: errorMessage,
        last_error_code: options?.errorCode ?? null,
        last_error_details: options?.errorDetails ?? null,
        updated_at: nowIso,
        next_retry_at: nextRetryAt,
      });

      const existing = await db
        .getDomainTable(queueItem.table_name)
        .get(queueItem.record_id);
      if (existing) {
        await db.getDomainTable(queueItem.table_name).put({
          ...existing,
          local_sync_status: 'failed',
          local_sync_error: errorMessage,
        });
      }
    }
  );
}

export async function retryAllFailedQueueItems(
  db: AtlasGymLocalDB,
  organizationId: string
): Promise<number> {
  const failed = await db.sync_queue
    .where('[organization_id+status]')
    .equals([organizationId, 'failed'])
    .toArray();

  if (failed.length === 0) return 0;

  const nowIso = new Date().toISOString();
  await db.sync_queue.bulkPut(
    failed.map((item) => ({
      ...item,
      status: 'pending' as const,
      next_retry_at: null,
      updated_at: nowIso,
    }))
  );
  return failed.length;
}

export async function discardQueueItem(
  db: AtlasGymLocalDB,
  queueItemId: string
): Promise<void> {
  const item = await db.sync_queue.get(queueItemId);
  if (!item) return;

  await db.transaction(
    'rw',
    [db.sync_queue, db.getDomainTable(item.table_name)],
    async () => {
      await db.sync_queue.delete(queueItemId);
      if (item.operation === 'INSERT' || item.operation === 'RPC') {
        const domainRec = await db.getDomainTable(item.table_name).get(item.record_id);
        if (domainRec && domainRec.local_sync_status !== 'synced') {
          await db.getDomainTable(item.table_name).delete(item.record_id);
        }
      }
    }
  );
}

export async function getQueueAndConflictStats(
  db: AtlasGymLocalDB,
  organizationId: string
): Promise<{
  pendingCount: number;
  failedCount: number;
  conflictCount: number;
  errors: SyncErrorSummary[];
}> {
  const [queueItems, openConflicts] = await Promise.all([
    db.sync_queue.where('organization_id').equals(organizationId).toArray(),
    db.sync_conflicts
      .where('[organization_id+resolution_status]')
      .equals([organizationId, 'open'])
      .toArray(),
  ]);

  let pendingCount = 0;
  let failedCount = 0;
  const errors: SyncErrorSummary[] = [];

  for (const item of queueItems) {
    if (item.status === 'pending' || item.status === 'processing') {
      pendingCount += 1;
    } else if (item.status === 'failed') {
      failedCount += 1;
      if (item.last_error) {
        errors.push({
          id: item.id,
          tableName: item.table_name,
          recordId: item.record_id,
          message: item.last_error,
          updatedAt: item.updated_at,
        });
      }
    }
  }

  return {
    pendingCount,
    failedCount,
    conflictCount: openConflicts.length,
    errors,
  };
}
