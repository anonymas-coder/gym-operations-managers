import { useCallback, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { SyncConflictRecord, SyncQueueItem } from '../database/databaseSchema';
import { getLocalDatabase } from '../database/localDatabase';
import {
  resolveConflictAcceptRemote,
  resolveConflictKeepLocal,
} from '../services/sync/conflictHandler';
import { syncEngine } from '../services/sync/syncEngine';
import { discardQueueItem } from '../services/sync/syncQueue';
import { syncStatusStore } from '../services/sync/syncStatus';

export function useSyncStatus(overrideOrganizationId?: string | null) {
  const status = useSyncExternalStore(
    syncStatusStore.subscribe,
    syncStatusStore.getSnapshot,
    syncStatusStore.getSnapshot
  );

  const organizationId = overrideOrganizationId ?? status.activeOrganizationId;

  const liveDetails = useLiveQuery(
    async (): Promise<{
      openConflicts: SyncConflictRecord[];
      queueItems: SyncQueueItem[];
    }> => {
      const db = getLocalDatabase();
      if (!db || !organizationId) {
        return { openConflicts: [], queueItems: [] };
      }

      const [openConflicts, queueItems] = await Promise.all([
        db.sync_conflicts
          .where('[organization_id+resolution_status]')
          .equals([organizationId, 'open'])
          .toArray(),
        db.sync_queue.where('organization_id').equals(organizationId).toArray(),
      ]);

      openConflicts.sort((a, b) => b.created_at.localeCompare(a.created_at));
      queueItems.sort((a, b) => b.created_at.localeCompare(a.created_at));

      return { openConflicts, queueItems };
    },
    [organizationId],
    { openConflicts: [], queueItems: [] }
  );

  const syncNow = useCallback(async () => {
    return syncEngine.syncNow({ fullRefresh: false });
  }, []);

  const retryFailed = useCallback(async () => {
    return syncEngine.syncNow({ retryFailed: true });
  }, []);

  const removeQueueItem = useCallback(async (queueItemId: string) => {
    const db = getLocalDatabase();
    if (!db) return;
    await discardQueueItem(db, queueItemId);
    await syncEngine.refreshStatusCounts();
  }, []);

  const resolveKeepLocal = useCallback(async (conflictId: string) => {
    const db = getLocalDatabase();
    if (!db) return;
    await resolveConflictKeepLocal(db, conflictId);
    await syncEngine.refreshStatusCounts();
    await syncEngine.syncNow();
  }, []);

  const resolveAcceptRemote = useCallback(async (conflictId: string) => {
    const db = getLocalDatabase();
    if (!db) return;
    await resolveConflictAcceptRemote(db, conflictId);
    await syncEngine.refreshStatusCounts();
  }, []);

  const pendingQueueItems = liveDetails.queueItems.filter(
    (q) => q.status === 'pending' || q.status === 'processing'
  );
  const failedQueueItems = liveDetails.queueItems.filter(
    (q) => q.status === 'failed'
  );

  return {
    status,
    organizationId,
    openConflicts: liveDetails.openConflicts,
    queueItems: liveDetails.queueItems,
    pendingQueueItems,
    failedQueueItems,
    syncNow,
    retryFailed,
    discardQueueItem: removeQueueItem,
    resolveKeepLocal,
    resolveAcceptRemote,
  };
}
