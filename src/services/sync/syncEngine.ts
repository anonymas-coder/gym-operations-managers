import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../lib/supabaseClient';
import type { SyncEntityTable } from '../../database/databaseSchema';
import { getLocalDatabase, type AtlasGymLocalDB } from '../../database/localDatabase';
import { runPullSync } from './pullSync';
import { runPushSync } from './pushSync';
import {
  getQueueAndConflictStats,
  retryAllFailedQueueItems,
} from './syncQueue';
import { syncStatusStore } from './syncStatus';

export interface SyncRunResult {
  ok: boolean;
  pushedCount: number;
  pulledCount: number;
  failedCount: number;
  conflictCount: number;
  errors: string[];
}

export function createSyncEngine(deps?: {
  resolveClient?: () => SupabaseClient | null;
  resolveDb?: () => AtlasGymLocalDB | null;
}) {
  const resolveClient = deps?.resolveClient ?? getSupabaseClient;
  const resolveDb = deps?.resolveDb ?? getLocalDatabase;

  let activeOrganizationId: string | null = null;
  let inFlightPromise: Promise<SyncRunResult> | null = null;
  let rerunPending = false;
  let nextRunNeedsFullRefresh = false;
  let scheduledTimer: ReturnType<typeof setTimeout> | null = null;
  let windowListenersAttached = false;

  async function refreshStatusCounts(orgId: string): Promise<void> {
    const db = resolveDb();
    if (!db) return;
    const stats = await getQueueAndConflictStats(db, orgId);
    syncStatusStore.update({
      activeOrganizationId: orgId,
      pendingCount: stats.pendingCount,
      failedCount: stats.failedCount,
      conflictCount: stats.conflictCount,
      syncErrors: stats.errors,
    });
  }

  const handleOnline = () => {
    syncStatusStore.update({ isOnline: true });
    if (activeOrganizationId) {
      void syncNow({ fullRefresh: true });
    }
  };

  const handleOffline = () => {
    syncStatusStore.update({ isOnline: false, isSyncing: false });
  };

  const handleVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      activeOrganizationId &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      void syncNow();
    }
  };

  function attachBrowserListeners(): void {
    if (windowListenersAttached || typeof window === 'undefined') return;
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    windowListenersAttached = true;
  }

  function detachBrowserListeners(): void {
    if (!windowListenersAttached || typeof window === 'undefined') return;
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    windowListenersAttached = false;
  }

  async function executeSyncCycle(options?: {
    fullRefresh?: boolean;
    tables?: readonly SyncEntityTable[];
    retryFailed?: boolean;
  }): Promise<SyncRunResult> {
    const orgId = activeOrganizationId;
    const db = resolveDb();
    const client = resolveClient();

    if (!orgId || !db) {
      return {
        ok: true,
        pushedCount: 0,
        pulledCount: 0,
        failedCount: 0,
        conflictCount: 0,
        errors: [],
      };
    }

    const isOnline =
      typeof navigator === 'undefined' || navigator.onLine !== false;
    if (!isOnline || !client) {
      syncStatusStore.update({
        isOnline: Boolean(isOnline),
        isSyncing: false,
      });
      await refreshStatusCounts(orgId);
      return {
        ok: false,
        pushedCount: 0,
        pulledCount: 0,
        failedCount: 0,
        conflictCount: 0,
        errors: [
          !isOnline ? 'Device is offline. Changes queued locally.' : 'Supabase client is unavailable.',
        ],
      };
    }

    syncStatusStore.update({
      isOnline: true,
      isSyncing: true,
      lastError: null,
    });

    try {
      if (options?.retryFailed) {
        await retryAllFailedQueueItems(db, orgId);
      }

      const pushRes = await runPushSync(db, client, orgId, {
        includeDueFailed: true,
      });

      let pullRes = {
        pulledCount: 0,
        conflictCount: 0,
        tablesSynced: 0,
        errors: [] as string[],
      };

      if (!pushRes.stoppedByNetwork) {
        pullRes = await runPullSync(db, client, orgId, {
          fullRefresh: options?.fullRefresh,
          tables: options?.tables,
        });
      }

      const stats = await getQueueAndConflictStats(db, orgId);
      const combinedErrors = [...pushRes.errors, ...pullRes.errors];
      const nowIso = new Date().toISOString();

      syncStatusStore.update({
        isOnline: !pushRes.stoppedByNetwork,
        isSyncing: false,
        lastSyncedAt:
          !pushRes.stoppedByNetwork && pullRes.errors.length === 0
            ? nowIso
            : syncStatusStore.getSnapshot().lastSyncedAt,
        pendingCount: stats.pendingCount,
        failedCount: stats.failedCount,
        conflictCount: stats.conflictCount,
        syncErrors: stats.errors,
        lastError: combinedErrors[0] ?? null,
      });

      return {
        ok: combinedErrors.length === 0 && !pushRes.stoppedByNetwork,
        pushedCount: pushRes.pushedCount,
        pulledCount: pullRes.pulledCount,
        failedCount: stats.failedCount,
        conflictCount: stats.conflictCount,
        errors: combinedErrors,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Synchronization failed.';
      await refreshStatusCounts(orgId);
      syncStatusStore.update({
        isSyncing: false,
        lastError: msg,
      });
      return {
        ok: false,
        pushedCount: 0,
        pulledCount: 0,
        failedCount: syncStatusStore.getSnapshot().failedCount,
        conflictCount: syncStatusStore.getSnapshot().conflictCount,
        errors: [msg],
      };
    }
  }

  async function syncNow(options?: {
    fullRefresh?: boolean;
    tables?: readonly SyncEntityTable[];
    retryFailed?: boolean;
  }): Promise<SyncRunResult> {
    if (inFlightPromise) {
      rerunPending = true;
      if (options?.fullRefresh) {
        nextRunNeedsFullRefresh = true;
      }
      return inFlightPromise;
    }

    inFlightPromise = (async () => {
      let lastResult = await executeSyncCycle(options);
      while (rerunPending) {
        rerunPending = false;
        const doFull = nextRunNeedsFullRefresh;
        nextRunNeedsFullRefresh = false;
        lastResult = await executeSyncCycle({
          fullRefresh: doFull,
        });
      }
      return lastResult;
    })();

    try {
      return await inFlightPromise;
    } finally {
      inFlightPromise = null;
    }
  }

  function scheduleSync(delayMs = 200): void {
    if (scheduledTimer) {
      clearTimeout(scheduledTimer);
    }
    scheduledTimer = setTimeout(() => {
      scheduledTimer = null;
      void syncNow();
    }, delayMs);
  }

  async function start(organizationId: string): Promise<void> {
    const isNewOrg = activeOrganizationId !== organizationId;
    activeOrganizationId = organizationId;
    attachBrowserListeners();

    const db = resolveDb();
    let hasCursor = false;
    if (db) {
      const existingMeta = await db.sync_metadata
        .where('organization_id')
        .equals(organizationId)
        .first();
      hasCursor = Boolean(existingMeta?.last_synced_at);
      await refreshStatusCounts(organizationId);
    }

    syncStatusStore.update({
      activeOrganizationId: organizationId,
      isOnline:
        typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    });

    await syncNow({ fullRefresh: isNewOrg && !hasCursor });
  }

  function stop(): void {
    if (scheduledTimer) {
      clearTimeout(scheduledTimer);
      scheduledTimer = null;
    }
    rerunPending = false;
    nextRunNeedsFullRefresh = false;
    activeOrganizationId = null;
    detachBrowserListeners();
    syncStatusStore.reset(null);
  }

  return {
    start,
    stop,
    syncNow,
    scheduleSync,
    refreshStatusCounts: async () => {
      if (activeOrganizationId) {
        await refreshStatusCounts(activeOrganizationId);
      }
    },
    getActiveOrganizationId: () => activeOrganizationId,
  };
}

export const syncEngine = createSyncEngine();
