import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ALL_SYNC_TABLES,
  type SyncEntityTable,
} from '../../database/databaseSchema';
import type { AtlasGymLocalDB } from '../../database/localDatabase';
import {
  evaluateSyncConflict,
  recordConflictAndMarkQueue,
} from './conflictHandler';
import { hasUnpushedMutationForRecord } from './syncQueue';

export interface PullSyncSummary {
  pulledCount: number;
  conflictCount: number;
  tablesSynced: number;
  errors: string[];
}

function getCursorColumnFallback(tableName: SyncEntityTable): string {
  if (tableName === 'trainer_member_assignments') return 'assigned_at';
  if (
    tableName === 'payments' ||
    tableName === 'attendance' ||
    tableName === 'trainer_attendance' ||
    tableName === 'trainer_salary_payments' ||
    tableName === 'notifications' ||
    tableName === 'activity_logs'
  ) {
    return 'created_at';
  }
  return 'updated_at';
}

function isMissingUpdatedAtColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return msg.includes('updated_at') && (msg.includes('does not exist') || msg.includes('schema cache'));
}

async function queryTableDelta(
  client: SupabaseClient,
  tableName: SyncEntityTable,
  organizationId: string,
  cursor: string | null
): Promise<{ rows: Array<Record<string, unknown>>; cursorCol: string; error: string | null }> {
  const primaryCursorCol = 'updated_at';

  const buildQuery = (col: string, afterCursor: string | null) => {
    let q = client.from(tableName).select('*');
    if (tableName === 'organizations') {
      q = q.eq('id', organizationId);
    } else {
      q = q.eq('organization_id', organizationId);
    }
    if (afterCursor) {
      q = q.gte(col, afterCursor);
    }
    return q.order(col, { ascending: true });
  };

  let res = await buildQuery(primaryCursorCol, cursor);
  let usedCol = primaryCursorCol;

  if (res.error && isMissingUpdatedAtColumnError(res.error)) {
    usedCol = getCursorColumnFallback(tableName);
    res = await buildQuery(usedCol, cursor);
  }

  if (res.error) {
    return {
      rows: [],
      cursorCol: usedCol,
      error: res.error.message || `Failed to pull ${tableName}.`,
    };
  }

  return {
    rows: (res.data ?? []) as Array<Record<string, unknown>>,
    cursorCol: usedCol,
    error: null,
  };
}

export async function pullTableDelta(
  db: AtlasGymLocalDB,
  client: SupabaseClient,
  organizationId: string,
  tableName: SyncEntityTable,
  options?: { fullRefresh?: boolean }
): Promise<{ pulled: number; conflicts: number; error: string | null }> {
  const metaKey = `${organizationId}:${tableName}`;
  const existingMeta = await db.sync_metadata.get(metaKey);
  const cursor = options?.fullRefresh ? null : existingMeta?.last_synced_at ?? null;

  const { rows, cursorCol, error } = await queryTableDelta(
    client,
    tableName,
    organizationId,
    cursor
  );

  if (error) {
    return { pulled: 0, conflicts: 0, error };
  }

  let conflicts = 0;
  const rowsToPut: Array<Record<string, unknown>> = [];
  let maxTimestamp: string | null = cursor;

  for (const remoteRow of rows) {
    const id = String(remoteRow.id || '');
    if (!id) continue;

    const ts =
      (typeof remoteRow[cursorCol] === 'string' ? (remoteRow[cursorCol] as string) : null) ??
      (typeof remoteRow.updated_at === 'string' ? (remoteRow.updated_at as string) : null) ??
      (typeof remoteRow.created_at === 'string' ? (remoteRow.created_at as string) : null);

    if (ts && (!maxTimestamp || ts > maxTimestamp)) {
      maxTimestamp = ts;
    }

    const hasPending = await hasUnpushedMutationForRecord(
      db,
      organizationId,
      tableName,
      id
    );

    if (hasPending) {
      const queueItem = await db.sync_queue
        .where('[organization_id+table_name+record_id]')
        .equals([organizationId, tableName, id])
        .filter((q) => q.status === 'pending' || q.status === 'processing')
        .first();

      const localRow = (await db.getDomainTable(tableName).get(id)) as
        | Record<string, unknown>
        | undefined;

      if (queueItem && localRow) {
        const evalRes = evaluateSyncConflict({
          tableName,
          localRecord: localRow,
          remoteRecord: remoteRow,
          baseVersion: queueItem.base_version,
        });
        if (evalRes.hasConflict) {
          await recordConflictAndMarkQueue(db, {
            queueItem,
            remoteSnapshot: remoteRow,
            evaluation: evalRes,
          });
          conflicts += 1;
        }
      }
      continue;
    }

    rowsToPut.push({
      ...remoteRow,
      local_sync_status: 'synced',
      local_sync_error: null,
    });
  }

  const nowIso = new Date().toISOString();

  await db.transaction(
    'rw',
    [db.getDomainTable(tableName), db.sync_metadata],
    async () => {
      if (rowsToPut.length > 0) {
        await db.getDomainTable(tableName).bulkPut(rowsToPut);
      }

      // If performing a full refresh on hard-deletable tables, prune records absent remotely
      if (
        options?.fullRefresh &&
        (tableName === 'trainer_member_assignments' || tableName === 'expenses')
      ) {
        const remoteIds = new Set(rows.map((r) => String(r.id)));
        const localRows = (await db
          .getDomainTable(tableName)
          .where('organization_id')
          .equals(organizationId)
          .toArray()) as Array<{ id: string; local_sync_status?: string }>;
        const toDeleteIds = localRows
          .filter(
            (r) =>
              !remoteIds.has(r.id) &&
              (!r.local_sync_status || r.local_sync_status === 'synced')
          )
          .map((r) => r.id);
        if (toDeleteIds.length > 0) {
          await db.getDomainTable(tableName).bulkDelete(toDeleteIds);
        }
      }

      await db.sync_metadata.put({
        key: metaKey,
        organization_id: organizationId,
        table_name: tableName,
        last_synced_at: maxTimestamp ?? existingMeta?.last_synced_at ?? nowIso,
        last_pull_count: rowsToPut.length,
        updated_at: nowIso,
      });
    }
  );

  return { pulled: rowsToPut.length, conflicts, error: null };
}

export async function runPullSync(
  db: AtlasGymLocalDB,
  client: SupabaseClient,
  organizationId: string,
  options?: { fullRefresh?: boolean; tables?: readonly SyncEntityTable[] }
): Promise<PullSyncSummary> {
  const tables = options?.tables ?? ALL_SYNC_TABLES;
  const summary: PullSyncSummary = {
    pulledCount: 0,
    conflictCount: 0,
    tablesSynced: 0,
    errors: [],
  };

  for (const tableName of tables) {
    const res = await pullTableDelta(db, client, organizationId, tableName, options);
    if (res.error) {
      summary.errors.push(`${tableName}: ${res.error}`);
    } else {
      summary.tablesSynced += 1;
      summary.pulledCount += res.pulled;
      summary.conflictCount += res.conflicts;
    }
  }

  return summary;
}
