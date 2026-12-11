import type { SupabaseClient } from '@supabase/supabase-js';
import {
  uploadExpenseReceipt,
  uploadMemberPhoto,
  uploadOrganizationLogo,
  uploadTrainerPhoto,
} from '../../core/services/storageService';
import type { SyncEntityTable, SyncQueueItem } from '../../database/databaseSchema';
import type { AtlasGymLocalDB } from '../../database/localDatabase';
import { mapGymDatabaseError } from '../../modules/gym/services/errorMapper';
import {
  evaluateSyncConflict,
  recordConflictAndMarkQueue,
  recordDomainRejectedConflict,
} from './conflictHandler';
import {
  getOrderedPendingQueueItems,
  markQueueItemCompleted,
  markQueueItemFailed,
} from './syncQueue';

export interface PushSyncSummary {
  pushedCount: number;
  failedCount: number;
  conflictCount: number;
  stoppedByNetwork: boolean;
  errors: string[];
}

function isTransientNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || '').toLowerCase()
      : String(err || '').toLowerCase();

  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('fetch failed') ||
    msg.includes('load failed') ||
    msg.includes('timeout') ||
    msg.includes('econnrefused') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504')
  );
}

function isMissingFunctionSignatureError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; hint?: string };
  const msg = `${e.message || ''} ${e.hint || ''}`.toLowerCase();
  return e.code === 'PGRST202' || msg.includes('could not find the function');
}

const TABLES_WITHOUT_CREATED_BY_DEVICE = new Set<SyncEntityTable>([
  'organizations',
]);

function stripLocalOnlyFields(
  payload: Record<string, unknown>,
  tableName?: SyncEntityTable
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (
      k === 'local_sync_status' ||
      k === 'local_sync_error' ||
      k === 'version' ||
      k === 'updated_at'
    ) {
      continue;
    }
    if (tableName === 'organizations' && (k === 'created_by_device' || k === 'organization_id')) {
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

async function uploadPendingBlobIfPresent(
  client: SupabaseClient,
  item: SyncQueueItem
): Promise<{ pathField?: string; storagePath?: string; errorMessage?: string }> {
  if (!item.pending_blob || !item.pending_blob_kind) {
    return {};
  }

  const fileName = item.pending_blob_name || `${item.record_id}.jpg`;
  const fileType = item.pending_blob_mime || item.pending_blob.type || 'image/jpeg';
  const fileObj =
    typeof File !== 'undefined'
      ? new File([item.pending_blob], fileName, { type: fileType })
      : (item.pending_blob as unknown as File);

  if (item.pending_blob_kind === 'member_photo') {
    const res = await uploadMemberPhoto(client, item.organization_id, item.record_id, fileObj);
    if (!res.ok || !res.data) {
      return { errorMessage: res.error?.message || 'Failed to upload member photo.' };
    }
    return { pathField: 'photo_url', storagePath: res.data };
  }

  if (item.pending_blob_kind === 'trainer_photo') {
    const res = await uploadTrainerPhoto(client, item.organization_id, item.record_id, fileObj);
    if (!res.ok || !res.data) {
      return { errorMessage: res.error?.message || 'Failed to upload trainer photo.' };
    }
    return { pathField: 'photo_url', storagePath: res.data };
  }

  if (item.pending_blob_kind === 'expense_receipt') {
    const res = await uploadExpenseReceipt(client, item.organization_id, item.record_id, fileObj);
    if (!res.ok || !res.data) {
      return { errorMessage: res.error?.message || 'Failed to upload expense receipt.' };
    }
    return { pathField: 'receipt_url', storagePath: res.data };
  }

  if (item.pending_blob_kind === 'organization_logo') {
    const res = await uploadOrganizationLogo(client, item.organization_id, fileObj);
    if (!res.ok || !res.data) {
      return { errorMessage: res.error?.message || 'Failed to upload organization logo.' };
    }
    return { pathField: 'logo_url', storagePath: res.data };
  }

  return {};
}

async function fetchCanonicalRow(
  client: SupabaseClient,
  tableName: SyncEntityTable,
  organizationId: string,
  recordId: string
): Promise<Record<string, unknown> | null> {
  const query = client.from(tableName).select('*').eq('id', recordId);
  const scopedQuery =
    tableName === 'organizations' ? query : query.eq('organization_id', organizationId);
  const { data } = await scopedQuery.maybeSingle();
  return (data as Record<string, unknown> | null) ?? null;
}

async function callRpcWithLegacyFallback(
  client: SupabaseClient,
  rpcName: string,
  extendedArgs: Record<string, unknown>,
  legacyArgs?: Record<string, unknown>
): Promise<{ data: unknown; error: unknown }> {
  const first = await client.rpc(rpcName, extendedArgs);
  if (first.error && legacyArgs && isMissingFunctionSignatureError(first.error)) {
    return client.rpc(rpcName, legacyArgs);
  }
  return first;
}

interface QueueExecutionOutcome {
  status: 'completed' | 'conflict' | 'failed';
  errorMessage?: string;
  errorCode?: string | null;
  errorDetails?: string | null;
}

async function executeRpcQueueItem(
  db: AtlasGymLocalDB,
  client: SupabaseClient,
  item: SyncQueueItem
): Promise<QueueExecutionOutcome> {
  const rpcName = item.rpc_name;
  const args = item.payload as Record<string, unknown>;

  if (!rpcName) {
    return { status: 'failed', errorMessage: 'Queue RPC mutation is missing rpc_name.' };
  }

  if (rpcName === 'create_or_renew_membership') {
    const extendedArgs = {
      ...args,
      p_id: item.record_id,
      p_created_by_device: item.created_by_device,
    };
    const { p_id: _pid, p_created_by_device: _pdev, ...legacyArgs } = extendedArgs;
    const res = await callRpcWithLegacyFallback(client, rpcName, extendedArgs, legacyArgs);

    if (res.error || !res.data) {
      if (isTransientNetworkFailure(res.error)) {
        throw res.error;
      }
      const mapped = mapGymDatabaseError(res.error, 'Failed to sync membership record.');
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    const serverId = String(res.data);
    const canonical = await fetchCanonicalRow(
      client,
      'memberships',
      item.organization_id,
      serverId
    );
    if (serverId !== item.record_id) {
      await db.memberships.delete(item.record_id);
    }
    await markQueueItemCompleted(db, item, canonical);
    return { status: 'completed' };
  }

  if (rpcName === 'record_membership_payment') {
    const extendedArgs = {
      ...args,
      p_id: item.record_id,
      p_created_by_device: item.created_by_device,
    };
    const { p_id: _pid, p_created_by_device: _pdev, ...legacyArgs } = extendedArgs;
    const res = await callRpcWithLegacyFallback(client, rpcName, extendedArgs, legacyArgs);

    if (res.error || !res.data) {
      if (isTransientNetworkFailure(res.error)) {
        throw res.error;
      }
      const mapped = mapGymDatabaseError(res.error, 'Failed to sync payment record.');
      // Check if an existing payment with the same idempotency_key already committed
      if (mapped.code === 'DUPLICATE_PAYMENT_SUBMISSION' && item.idempotency_key) {
        const { data: existingRow } = await client
          .from('payments')
          .select('*')
          .eq('organization_id', item.organization_id)
          .eq('idempotency_key', item.idempotency_key)
          .maybeSingle();

        if (existingRow) {
          if (existingRow.id !== item.record_id) {
            await db.payments.delete(item.record_id);
          }
          await markQueueItemCompleted(db, item, existingRow as Record<string, unknown>);
          return { status: 'completed' };
        }
      }

      await recordDomainRejectedConflict(db, {
        queueItem: item,
        conflictType: 'financial_immutable',
        summary: mapped.message,
      });
      await markQueueItemFailed(db, item, mapped.message, { permanent: true });
      return { status: 'conflict', errorMessage: mapped.message };
    }

    const serverId = String(res.data);
    const canonical = await fetchCanonicalRow(
      client,
      'payments',
      item.organization_id,
      serverId
    );
    if (serverId !== item.record_id) {
      await db.payments.delete(item.record_id);
    }
    await markQueueItemCompleted(db, item, canonical);
    return { status: 'completed' };
  }

  if (rpcName === 'void_membership_payment') {
    const res = await client.rpc(rpcName, args);
    if (res.error) {
      if (isTransientNetworkFailure(res.error)) throw res.error;
      const mapped = mapGymDatabaseError(res.error, 'Failed to sync payment void.');
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }
    const canonical = await fetchCanonicalRow(
      client,
      'payments',
      item.organization_id,
      item.record_id
    );
    await markQueueItemCompleted(db, item, canonical);
    return { status: 'completed' };
  }

  if (rpcName === 'check_in_member' || rpcName === 'check_in_trainer') {
    const targetTable: SyncEntityTable =
      rpcName === 'check_in_member' ? 'attendance' : 'trainer_attendance';
    const extendedArgs: Record<string, unknown> = {
      ...args,
      p_id: item.record_id,
      p_created_by_device: item.created_by_device,
    };
    const {
      p_id: _pid,
      p_check_in_time: _pcin,
      p_attendance_date: _pdate,
      p_created_by_device: _pdev,
      ...legacyArgs
    } = extendedArgs;

    const res = await callRpcWithLegacyFallback(client, rpcName, extendedArgs, legacyArgs);
    if (res.error || !res.data) {
      if (isTransientNetworkFailure(res.error)) throw res.error;
      const mapped = mapGymDatabaseError(res.error, 'Failed to sync check-in.');
      if (mapped.code === 'DUPLICATE_OPEN_SESSION') {
        await recordDomainRejectedConflict(db, {
          queueItem: item,
          conflictType: 'duplicate_attendance',
          summary: mapped.message,
        });
        await markQueueItemFailed(db, item, mapped.message, { permanent: true });
        return { status: 'conflict', errorMessage: mapped.message };
      }
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    const serverId = String(res.data);
    const canonical = await fetchCanonicalRow(
      client,
      targetTable,
      item.organization_id,
      serverId
    );
    if (serverId !== item.record_id) {
      await db.getDomainTable(targetTable).delete(item.record_id);
    }
    await markQueueItemCompleted(db, item, canonical);
    return { status: 'completed' };
  }

  if (rpcName === 'check_out_member' || rpcName === 'check_out_trainer') {
    const targetTable: SyncEntityTable =
      rpcName === 'check_out_member' ? 'attendance' : 'trainer_attendance';
    const res = await client.rpc(rpcName, args);
    if (res.error) {
      if (isTransientNetworkFailure(res.error)) throw res.error;
      const mapped = mapGymDatabaseError(res.error, 'Failed to sync check-out.');
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }
    const canonical = await fetchCanonicalRow(
      client,
      targetTable,
      item.organization_id,
      item.record_id
    );
    await markQueueItemCompleted(db, item, canonical);
    return { status: 'completed' };
  }

  if (rpcName === 'record_trainer_salary_payment') {
    const extendedArgs: Record<string, unknown> = {
      ...args,
      p_id: item.record_id,
      p_created_by_device: item.created_by_device,
    };
    const {
      p_id: _pid,
      p_expense_id: _pexp,
      p_created_by_device: _pdev,
      ...legacyArgs
    } = extendedArgs;

    const res = await callRpcWithLegacyFallback(client, rpcName, extendedArgs, legacyArgs);
    if (res.error || !res.data) {
      if (isTransientNetworkFailure(res.error)) throw res.error;
      const mapped = mapGymDatabaseError(res.error, 'Failed to sync salary payment.');
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    const serverSalaryId = String(res.data);
    const canonicalSalary = await fetchCanonicalRow(
      client,
      'trainer_salary_payments',
      item.organization_id,
      serverSalaryId
    );
    const { data: syncedExpense } = await client
      .from('expenses')
      .select('*')
      .eq('organization_id', item.organization_id)
      .eq('source_salary_payment_id', serverSalaryId)
      .maybeSingle();

    const localTempExpenseId =
      typeof args.p_expense_id === 'string' ? args.p_expense_id : null;
    if (
      localTempExpenseId &&
      syncedExpense &&
      syncedExpense.id !== localTempExpenseId
    ) {
      await db.expenses.delete(localTempExpenseId);
    }
    if (syncedExpense) {
      await db.expenses.put({
        ...(syncedExpense as Record<string, unknown>),
        local_sync_status: 'synced',
        local_sync_error: null,
      } as never);
    }

    if (serverSalaryId !== item.record_id) {
      await db.trainer_salary_payments.delete(item.record_id);
    }
    await markQueueItemCompleted(db, item, canonicalSalary);
    return { status: 'completed' };
  }

  if (
    rpcName === 'soft_delete_gym_member' ||
    rpcName === 'cancel_membership' ||
    rpcName === 'assign_members_to_trainer' ||
    rpcName === 'unassign_member_from_trainer'
  ) {
    const res = await client.rpc(rpcName, args);
    if (res.error) {
      if (isTransientNetworkFailure(res.error)) throw res.error;
      const mapped = mapGymDatabaseError(res.error, `Failed to execute ${rpcName}.`);
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    if (rpcName === 'soft_delete_gym_member' || rpcName === 'cancel_membership') {
      const canonical = await fetchCanonicalRow(
        client,
        item.table_name,
        item.organization_id,
        item.record_id
      );
      await markQueueItemCompleted(db, item, canonical);
    } else if (rpcName === 'assign_members_to_trainer') {
      const trainerId = String(args.p_trainer_id || '');
      const { data: latestAssignments } = await client
        .from('trainer_member_assignments')
        .select('*')
        .eq('organization_id', item.organization_id)
        .eq('trainer_id', trainerId);

      if (latestAssignments) {
        await db.trainer_member_assignments
          .where('organization_id')
          .equals(item.organization_id)
          .filter((a) => a.trainer_id === trainerId && a.local_sync_status !== 'synced')
          .delete();
        await db.trainer_member_assignments.bulkPut(
          latestAssignments.map((row) => ({
            ...(row as Record<string, unknown>),
            local_sync_status: 'synced',
            local_sync_error: null,
          })) as never[]
        );
      }
      await db.sync_queue.delete(item.id);
    } else {
      await db.trainer_member_assignments.delete(item.record_id);
      await db.sync_queue.delete(item.id);
    }
    return { status: 'completed' };
  }

  return { status: 'failed', errorMessage: `Unsupported RPC operation: ${rpcName}` };
}

async function executeCrudQueueItem(
  db: AtlasGymLocalDB,
  client: SupabaseClient,
  item: SyncQueueItem
): Promise<QueueExecutionOutcome> {
  const payload = stripLocalOnlyFields(item.payload, item.table_name);

  // Upload any deferred offline blob before persisting table record
  const blobResult = await uploadPendingBlobIfPresent(client, item);
  if (blobResult.errorMessage) {
    if (isTransientNetworkFailure({ message: blobResult.errorMessage })) {
      throw new Error(blobResult.errorMessage);
    }
    return { status: 'failed', errorMessage: blobResult.errorMessage };
  }
  if (blobResult.pathField && blobResult.storagePath) {
    payload[blobResult.pathField] = blobResult.storagePath;
  }

  if (item.operation === 'INSERT') {
    if (item.table_name === 'organization_settings') {
      const { data, error } = await client
        .from('organization_settings')
        .upsert(
          { ...payload, organization_id: item.organization_id },
          { onConflict: 'organization_id,setting_key' }
        )
        .select('*')
        .single();
      if (error) {
        if (isTransientNetworkFailure(error)) throw error;
        const mapped = mapGymDatabaseError(error, 'Failed to sync setting.');
        return {
          status: 'failed',
          errorCode: mapped.code,
          errorMessage: mapped.message,
          errorDetails: mapped.details ?? null,
        };
      }
      if (data && data.id !== item.record_id) {
        await db.organization_settings.delete(item.record_id);
      }
      await markQueueItemCompleted(db, item, data as Record<string, unknown>);
      return { status: 'completed' };
    }

    const insertRow: Record<string, unknown> = {
      ...payload,
      id: item.record_id,
    };
    if (item.table_name !== 'organizations') {
      insertRow.organization_id = item.organization_id;
    }
    if (!TABLES_WITHOUT_CREATED_BY_DEVICE.has(item.table_name)) {
      insertRow.created_by_device = item.created_by_device;
    }

    const { data, error } = await client
      .from(item.table_name)
      .upsert(insertRow, { onConflict: 'id' })
      .select('*')
      .single();

    if (error) {
      if (isTransientNetworkFailure(error)) throw error;
      const mapped = mapGymDatabaseError(
        error,
        `Failed to sync ${item.table_name} insert.`
      );
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    await markQueueItemCompleted(db, item, data as Record<string, unknown>);
    return { status: 'completed' };
  }

  if (item.operation === 'UPDATE') {
    const remoteCurrent = await fetchCanonicalRow(
      client,
      item.table_name,
      item.organization_id,
      item.record_id
    );

    if (remoteCurrent && item.base_version !== null && item.base_version !== undefined) {
      const localRecord =
        ((await db.getDomainTable(item.table_name).get(item.record_id)) as
          | Record<string, unknown>
          | undefined) ?? { ...remoteCurrent, ...payload };

      const evaluation = evaluateSyncConflict({
        tableName: item.table_name,
        localRecord,
        remoteRecord: remoteCurrent,
        baseVersion: item.base_version,
      });

      if (evaluation.hasConflict) {
        await recordConflictAndMarkQueue(db, {
          queueItem: item,
          remoteSnapshot: remoteCurrent,
          evaluation,
        });
        return { status: 'conflict', errorMessage: evaluation.summary };
      }
    }

    const updatePayload: Record<string, unknown> = {
      ...payload,
    };
    if (!TABLES_WITHOUT_CREATED_BY_DEVICE.has(item.table_name)) {
      updatePayload.created_by_device = item.created_by_device;
    }

    const updateQuery = client
      .from(item.table_name)
      .update(updatePayload)
      .eq('id', item.record_id);

    const scopedUpdate =
      item.table_name === 'organizations'
        ? updateQuery
        : updateQuery.eq('organization_id', item.organization_id);

    const { data, error } = await scopedUpdate.select('*').single();

    if (error) {
      if (isTransientNetworkFailure(error)) throw error;
      const mapped = mapGymDatabaseError(
        error,
        `Failed to sync ${item.table_name} update.`
      );
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    await markQueueItemCompleted(db, item, data as Record<string, unknown>);
    return { status: 'completed' };
  }

  if (item.operation === 'DELETE') {
    const deleteQuery = client.from(item.table_name).delete().eq('id', item.record_id);
    const scopedDelete =
      item.table_name === 'organizations'
        ? deleteQuery
        : deleteQuery.eq('organization_id', item.organization_id);

    const { error } = await scopedDelete;
    if (error) {
      if (isTransientNetworkFailure(error)) throw error;
      const mapped = mapGymDatabaseError(
        error,
        `Failed to sync ${item.table_name} delete.`
      );
      return {
        status: 'failed',
        errorCode: mapped.code,
        errorMessage: mapped.message,
        errorDetails: mapped.details ?? null,
      };
    }

    await db.transaction(
      'rw',
      [db.sync_queue, db.getDomainTable(item.table_name)],
      async () => {
        await db.sync_queue.delete(item.id);
        await db.getDomainTable(item.table_name).delete(item.record_id);
      }
    );
    return { status: 'completed' };
  }

  return { status: 'failed', errorMessage: `Unsupported operation: ${item.operation}` };
}

export async function runPushSync(
  db: AtlasGymLocalDB,
  client: SupabaseClient,
  organizationId: string,
  options?: { includeDueFailed?: boolean }
): Promise<PushSyncSummary> {
  const summary: PushSyncSummary = {
    pushedCount: 0,
    failedCount: 0,
    conflictCount: 0,
    stoppedByNetwork: false,
    errors: [],
  };

  const items = await getOrderedPendingQueueItems(
    db,
    organizationId,
    options?.includeDueFailed ?? true
  );

  for (const item of items) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      summary.stoppedByNetwork = true;
      break;
    }

    try {
      await db.sync_queue.update(item.id, {
        status: 'processing',
        updated_at: new Date().toISOString(),
      });

      const outcome =
        item.operation === 'RPC'
          ? await executeRpcQueueItem(db, client, item)
          : await executeCrudQueueItem(db, client, item);

      if (outcome.status === 'completed') {
        summary.pushedCount += 1;
      } else if (outcome.status === 'conflict') {
        summary.conflictCount += 1;
        if (outcome.errorMessage) summary.errors.push(outcome.errorMessage);
      } else {
        const msg = outcome.errorMessage || 'Synchronization failed.';
        await markQueueItemFailed(db, item, msg, {
          errorCode: outcome.errorCode ?? null,
          errorDetails: outcome.errorDetails ?? null,
        });
        summary.failedCount += 1;
        summary.errors.push(msg);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err && 'message' in err
            ? String((err as { message?: unknown }).message)
            : 'Network error while syncing.';

      if (isTransientNetworkFailure(err)) {
        await db.sync_queue.update(item.id, {
          status: 'pending',
          last_error: msg,
          updated_at: new Date().toISOString(),
        });
        summary.stoppedByNetwork = true;
        summary.errors.push(msg);
        break;
      }

      await markQueueItemFailed(db, item, msg);
      summary.failedCount += 1;
      summary.errors.push(msg);
    }
  }

  return summary;
}
