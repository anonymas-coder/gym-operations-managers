import type {
  SyncConflictRecord,
  SyncConflictType,
  SyncEntityTable,
  SyncQueueItem,
} from '../../database/databaseSchema';
import type { AtlasGymLocalDB } from '../../database/localDatabase';

const IGNORED_DIFF_KEYS = new Set([
  'version',
  'updated_at',
  'created_at',
  'created_by_device',
  'local_sync_status',
  'local_sync_error',
]);

const IMMUTABLE_FINANCIAL_TABLES = new Set<SyncEntityTable>([
  'payments',
  'trainer_salary_payments',
]);

export interface VersionConflictEvaluation {
  hasConflict: boolean;
  conflictType: SyncConflictType | null;
  localVersion: number;
  remoteVersion: number;
  conflictingFields: string[];
  summary: string;
}

function normalizeComparable(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val).trim();
}

export function computeChangedFields(
  localRecord: Record<string, unknown>,
  remoteRecord: Record<string, unknown>
): string[] {
  const keys = new Set([
    ...Object.keys(localRecord),
    ...Object.keys(remoteRecord),
  ]);
  const changed: string[] = [];

  for (const key of keys) {
    if (IGNORED_DIFF_KEYS.has(key)) continue;
    if (
      normalizeComparable(localRecord[key]) !==
      normalizeComparable(remoteRecord[key])
    ) {
      changed.push(key);
    }
  }

  return changed.sort();
}

/**
 * Pure domain conflict evaluator implementing AtlasGym conflict rules:
 * - Member profiles & mutable entities: compare version numbers and changed fields.
 * - Payments & Trainer salary disbursements: financial records are immutable audit history.
 * - Attendance: prevent duplicate open sessions without deleting attendance history.
 * - Expenses: preserve financial accuracy and protect salary-synced ledger entries.
 */
export function evaluateSyncConflict(input: {
  tableName: SyncEntityTable;
  localRecord: Record<string, unknown>;
  remoteRecord: Record<string, unknown>;
  baseVersion?: number | null;
}): VersionConflictEvaluation {
  const localVersion = Number(input.baseVersion ?? input.localRecord.version ?? 1);
  const remoteVersion = Number(input.remoteRecord.version ?? 1);
  const conflictingFields = computeChangedFields(
    input.localRecord,
    input.remoteRecord
  );

  if (IMMUTABLE_FINANCIAL_TABLES.has(input.tableName)) {
    if (conflictingFields.length === 0) {
      return {
        hasConflict: false,
        conflictType: null,
        localVersion,
        remoteVersion,
        conflictingFields: [],
        summary: 'Financial record already matches cloud state.',
      };
    }
    return {
      hasConflict: true,
      conflictType: 'financial_immutable',
      localVersion,
      remoteVersion,
      conflictingFields,
      summary: `Immutable ${input.tableName} record differs from cloud history (${conflictingFields.join(', ')}). Preserving cloud financial audit ledger.`,
    };
  }

  if (input.tableName === 'expenses' && input.remoteRecord.source_salary_payment_id) {
    return {
      hasConflict: true,
      conflictType: 'expense_locked',
      localVersion,
      remoteVersion,
      conflictingFields,
      summary:
        'Salary-synchronized expense entries are locked financial ledger records and cannot be overwritten.',
    };
  }

  if (remoteVersion > localVersion && conflictingFields.length > 0) {
    return {
      hasConflict: true,
      conflictType: 'version_mismatch',
      localVersion,
      remoteVersion,
      conflictingFields,
      summary: `Updated on another device (v${remoteVersion} vs local base v${localVersion}) across fields: ${conflictingFields.join(', ')}.`,
    };
  }

  return {
    hasConflict: false,
    conflictType: null,
    localVersion,
    remoteVersion,
    conflictingFields,
    summary: 'No conflicting field divergence.',
  };
}

function createConflictId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conf-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function recordConflictAndMarkQueue(
  db: AtlasGymLocalDB,
  input: {
    queueItem: SyncQueueItem;
    remoteSnapshot: Record<string, unknown>;
    evaluation: VersionConflictEvaluation;
  }
): Promise<SyncConflictRecord> {
  const nowIso = new Date().toISOString();
  const conflict: SyncConflictRecord = {
    id: createConflictId(),
    organization_id: input.queueItem.organization_id,
    table_name: input.queueItem.table_name,
    record_id: input.queueItem.record_id,
    conflict_type: input.evaluation.conflictType ?? 'version_mismatch',
    local_snapshot: input.queueItem.payload,
    remote_snapshot: input.remoteSnapshot,
    local_version: input.evaluation.localVersion,
    remote_version: input.evaluation.remoteVersion,
    conflicting_fields: input.evaluation.conflictingFields,
    resolution_status: 'open',
    summary: input.evaluation.summary,
    created_at: nowIso,
    resolved_at: null,
  };

  await db.transaction(
    'rw',
    [db.sync_conflicts, db.sync_queue, db.getDomainTable(input.queueItem.table_name)],
    async () => {
      await db.sync_conflicts.put(conflict);
      await db.sync_queue.put({
        ...input.queueItem,
        status: 'conflict',
        last_error: input.evaluation.summary,
        updated_at: nowIso,
      });

      const localRow = await db
        .getDomainTable(input.queueItem.table_name)
        .get(input.queueItem.record_id);
      if (localRow) {
        await db.getDomainTable(input.queueItem.table_name).put({
          ...localRow,
          local_sync_status: 'conflict',
          local_sync_error: input.evaluation.summary,
        });
      }
    }
  );

  return conflict;
}

export async function recordDomainRejectedConflict(
  db: AtlasGymLocalDB,
  input: {
    queueItem: SyncQueueItem;
    conflictType: SyncConflictType;
    summary: string;
    remoteSnapshot?: Record<string, unknown>;
  }
): Promise<SyncConflictRecord> {
  const nowIso = new Date().toISOString();
  const conflict: SyncConflictRecord = {
    id: createConflictId(),
    organization_id: input.queueItem.organization_id,
    table_name: input.queueItem.table_name,
    record_id: input.queueItem.record_id,
    conflict_type: input.conflictType,
    local_snapshot: input.queueItem.payload,
    remote_snapshot: input.remoteSnapshot ?? {},
    local_version: Number(input.queueItem.base_version ?? 1),
    remote_version: Number(input.remoteSnapshot?.version ?? 1),
    conflicting_fields: Object.keys(input.queueItem.payload).filter(
      (k) => !IGNORED_DIFF_KEYS.has(k)
    ),
    resolution_status: 'open',
    summary: input.summary,
    created_at: nowIso,
    resolved_at: null,
  };

  await db.sync_conflicts.put(conflict);
  return conflict;
}

export async function resolveConflictAcceptRemote(
  db: AtlasGymLocalDB,
  conflictId: string
): Promise<void> {
  const conflict = await db.sync_conflicts.get(conflictId);
  if (!conflict) return;

  const nowIso = new Date().toISOString();
  await db.transaction(
    'rw',
    [db.sync_conflicts, db.sync_queue, db.getDomainTable(conflict.table_name)],
    async () => {
      if (
        conflict.remote_snapshot &&
        Object.keys(conflict.remote_snapshot).length > 0 &&
        conflict.remote_snapshot.id
      ) {
        await db.getDomainTable(conflict.table_name).put({
          ...conflict.remote_snapshot,
          local_sync_status: 'synced',
          local_sync_error: null,
        });
      } else if (
        conflict.conflict_type === 'financial_immutable' ||
        conflict.conflict_type === 'duplicate_attendance'
      ) {
        await db.getDomainTable(conflict.table_name).delete(conflict.record_id);
      }

      const matchingQueue = await db.sync_queue
        .where('[organization_id+table_name+record_id]')
        .equals([conflict.organization_id, conflict.table_name, conflict.record_id])
        .toArray();
      if (matchingQueue.length > 0) {
        await db.sync_queue.bulkDelete(matchingQueue.map((q) => q.id));
      }

      await db.sync_conflicts.put({
        ...conflict,
        resolution_status: 'resolved_remote',
        resolved_at: nowIso,
      });
    }
  );
}

export async function resolveConflictKeepLocal(
  db: AtlasGymLocalDB,
  conflictId: string
): Promise<void> {
  const conflict = await db.sync_conflicts.get(conflictId);
  if (!conflict) return;
  if (
    IMMUTABLE_FINANCIAL_TABLES.has(conflict.table_name) ||
    conflict.conflict_type === 'expense_locked'
  ) {
    // Financial records cannot forcibly overwrite canonical audit history
    await resolveConflictAcceptRemote(db, conflictId);
    return;
  }

  const nowIso = new Date().toISOString();
  await db.transaction(
    'rw',
    [db.sync_conflicts, db.sync_queue, db.getDomainTable(conflict.table_name)],
    async () => {
      const matchingQueue = await db.sync_queue
        .where('[organization_id+table_name+record_id]')
        .equals([conflict.organization_id, conflict.table_name, conflict.record_id])
        .toArray();

      for (const q of matchingQueue) {
        await db.sync_queue.put({
          ...q,
          status: 'pending',
          base_version: conflict.remote_version,
          last_error: null,
          next_retry_at: null,
          updated_at: nowIso,
        });
      }

      const localRow = await db
        .getDomainTable(conflict.table_name)
        .get(conflict.record_id);
      if (localRow) {
        await db.getDomainTable(conflict.table_name).put({
          ...localRow,
          version: conflict.remote_version,
          local_sync_status: 'pending',
          local_sync_error: null,
        });
      }

      await db.sync_conflicts.put({
        ...conflict,
        resolution_status: 'resolved_local',
        resolved_at: nowIso,
      });
    }
  );
}

export async function listOpenConflicts(
  db: AtlasGymLocalDB,
  organizationId: string
): Promise<SyncConflictRecord[]> {
  const rows = await db.sync_conflicts
    .where('[organization_id+resolution_status]')
    .equals([organizationId, 'open'])
    .toArray();
  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return rows;
}
