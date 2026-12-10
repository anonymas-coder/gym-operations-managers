export type SyncEngineDisplayState =
  | 'offline'
  | 'syncing'
  | 'synchronized'
  | 'pending_changes'
  | 'sync_failed'
  | 'online';

export type RealtimeConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'subscribed'
  | 'reconnecting'
  | 'error';

export interface SyncErrorSummary {
  id: string;
  tableName: string;
  recordId: string;
  message: string;
  updatedAt: string;
}

export interface SyncStatusSnapshot {
  isOnline: boolean;
  isSyncing: boolean;
  realtimeStatus: RealtimeConnectionState;
  displayState: SyncEngineDisplayState;
  lastSyncedAt: string | null;
  pendingCount: number;
  failedCount: number;
  conflictCount: number;
  lastError: string | null;
  activeOrganizationId: string | null;
  syncErrors: SyncErrorSummary[];
}

export function deriveSyncDisplayState(input: {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  failedCount: number;
  conflictCount: number;
  lastSyncedAt: string | null;
}): SyncEngineDisplayState {
  if (!input.isOnline) {
    return 'offline';
  }
  if (input.isSyncing) {
    return 'syncing';
  }
  if (input.failedCount > 0 || input.conflictCount > 0) {
    return 'sync_failed';
  }
  if (input.pendingCount > 0) {
    return 'pending_changes';
  }
  if (input.lastSyncedAt) {
    return 'synchronized';
  }
  return 'online';
}

function getInitialOnlineState(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

class SyncStatusStore {
  private snapshot: SyncStatusSnapshot = {
    isOnline: getInitialOnlineState(),
    isSyncing: false,
    realtimeStatus: 'disconnected',
    displayState: getInitialOnlineState() ? 'online' : 'offline',
    lastSyncedAt: null,
    pendingCount: 0,
    failedCount: 0,
    conflictCount: 0,
    lastError: null,
    activeOrganizationId: null,
    syncErrors: [],
  };

  private listeners = new Set<() => void>();

  getSnapshot = (): SyncStatusSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  update(patch: Partial<Omit<SyncStatusSnapshot, 'displayState'>>): void {
    const merged = {
      ...this.snapshot,
      ...patch,
    };
    const nextSnapshot: SyncStatusSnapshot = {
      ...merged,
      displayState: deriveSyncDisplayState(merged),
    };
    this.snapshot = nextSnapshot;
    for (const listener of this.listeners) {
      listener();
    }
  }

  reset(organizationId: string | null = null): void {
    const isOnline = getInitialOnlineState();
    this.snapshot = {
      isOnline,
      isSyncing: false,
      realtimeStatus: 'disconnected',
      displayState: isOnline ? 'online' : 'offline',
      lastSyncedAt: null,
      pendingCount: 0,
      failedCount: 0,
      conflictCount: 0,
      lastError: null,
      activeOrganizationId: organizationId,
      syncErrors: [],
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const syncStatusStore = new SyncStatusStore();

export function formatSyncDisplayLabel(state: SyncEngineDisplayState): string {
  switch (state) {
    case 'offline':
      return 'Offline';
    case 'syncing':
      return 'Syncing';
    case 'synchronized':
      return 'Synchronized';
    case 'pending_changes':
      return 'Pending Changes';
    case 'sync_failed':
      return 'Synchronization Failed';
    case 'online':
      return 'Online';
  }
}
