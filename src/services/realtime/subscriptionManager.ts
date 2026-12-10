import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../lib/supabaseClient';
import { ALL_SYNC_TABLES } from '../../database/databaseSchema';
import { getLocalDatabase, type AtlasGymLocalDB } from '../../database/localDatabase';
import { syncEngine } from '../sync/syncEngine';
import { syncStatusStore } from '../sync/syncStatus';
import {
  reconcileRealtimeEvent,
  type RealtimePostgresChangePayload,
} from './realtimeService';

export function createRealtimeSubscriptionManager(deps?: {
  resolveClient?: () => SupabaseClient | null;
  resolveDb?: () => AtlasGymLocalDB | null;
  onCatchUpSync?: () => Promise<unknown>;
}) {
  const resolveClient = deps?.resolveClient ?? getSupabaseClient;
  const resolveDb = deps?.resolveDb ?? getLocalDatabase;
  const onCatchUpSync = deps?.onCatchUpSync ?? (() => syncEngine.syncNow());

  let activeOrganizationId: string | null = null;
  let activeChannel: RealtimeChannel | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;
  let isStopped = true;
  let hadDisconnectedState = false;
  let onlineListenerAttached = false;

  const clearReconnectTimer = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const detachOnlineListener = () => {
    if (!onlineListenerAttached || typeof window === 'undefined') return;
    window.removeEventListener('online', handleWindowOnline);
    onlineListenerAttached = false;
  };

  const handleWindowOnline = () => {
    if (!isStopped && activeOrganizationId && !activeChannel) {
      void connectChannel(activeOrganizationId);
    }
  };

  const attachOnlineListener = () => {
    if (onlineListenerAttached || typeof window === 'undefined') return;
    window.addEventListener('online', handleWindowOnline);
    onlineListenerAttached = true;
  };

  const teardownChannel = async () => {
    clearReconnectTimer();
    const client = resolveClient();
    const channelToRemove = activeChannel;
    activeChannel = null;

    if (client && channelToRemove) {
      try {
        await client.removeChannel(channelToRemove);
      } catch {
        // Ignore teardown errors when socket already closed
      }
    }
  };

  const scheduleReconnect = (organizationId: string) => {
    if (isStopped || activeOrganizationId !== organizationId) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    clearReconnectTimer();
    retryAttempt += 1;
    const delayMs = Math.min(30_000, 1000 * Math.pow(2, Math.min(retryAttempt, 5)));
    hadDisconnectedState = true;
    syncStatusStore.update({ realtimeStatus: 'reconnecting' });

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!isStopped && activeOrganizationId === organizationId) {
        void connectChannel(organizationId);
      }
    }, delayMs);
  };

  const connectChannel = async (organizationId: string) => {
    if (isStopped || activeOrganizationId !== organizationId) return;

    const client = resolveClient();
    const db = resolveDb();
    if (!client || !db) {
      syncStatusStore.update({ realtimeStatus: 'disconnected' });
      return;
    }

    // Verify authenticated session before opening organization Realtime channel
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session?.user) {
      syncStatusStore.update({ realtimeStatus: 'disconnected' });
      return;
    }

    if (isStopped || activeOrganizationId !== organizationId) return;

    await teardownChannel();
    syncStatusStore.update({ realtimeStatus: 'connecting' });

    const channelName = `org-realtime-${organizationId}`;
    let channel = client.channel(channelName);

    for (const tableName of ALL_SYNC_TABLES) {
      const filter =
        tableName === 'organizations'
          ? `id=eq.${organizationId}`
          : `organization_id=eq.${organizationId}`;

      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: tableName,
          filter,
        },
        (payload) => {
          if (isStopped || activeOrganizationId !== organizationId) return;
          const activeDb = resolveDb();
          if (!activeDb) return;

          const typedPayload: RealtimePostgresChangePayload = {
            schema: payload.schema,
            table: payload.table || tableName,
            eventType: payload.eventType,
            new: (payload.new as Record<string, unknown> | null) ?? null,
            old: (payload.old as Record<string, unknown> | null) ?? null,
            commit_timestamp: payload.commit_timestamp,
          };

          void reconcileRealtimeEvent(activeDb, organizationId, typedPayload);
        }
      );
    }

    activeChannel = channel;

    channel.subscribe((status) => {
      if (isStopped || activeOrganizationId !== organizationId || activeChannel !== channel) {
        return;
      }

      if (status === 'SUBSCRIBED') {
        retryAttempt = 0;
        syncStatusStore.update({ realtimeStatus: 'subscribed' });
        if (hadDisconnectedState) {
          hadDisconnectedState = false;
          void onCatchUpSync();
        }
        return;
      }

      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        syncStatusStore.update({ realtimeStatus: 'error' });
        void teardownChannel().then(() => scheduleReconnect(organizationId));
        return;
      }

      if (status === 'CLOSED') {
        if (!isStopped) {
          void teardownChannel().then(() => scheduleReconnect(organizationId));
        }
      }
    });
  };

  async function start(organizationId: string): Promise<void> {
    if (!isStopped && activeOrganizationId === organizationId && activeChannel) {
      return;
    }
    if (activeOrganizationId && activeOrganizationId !== organizationId) {
      await teardownChannel();
      hadDisconnectedState = false;
    }

    activeOrganizationId = organizationId;
    isStopped = false;
    retryAttempt = 0;
    attachOnlineListener();
    await connectChannel(organizationId);
  }

  async function stop(): Promise<void> {
    isStopped = true;
    activeOrganizationId = null;
    hadDisconnectedState = false;
    retryAttempt = 0;
    detachOnlineListener();
    await teardownChannel();
    syncStatusStore.update({ realtimeStatus: 'disconnected' });
  }

  return {
    start,
    stop,
    getActiveOrganizationId: () => activeOrganizationId,
  };
}

export const realtimeService = createRealtimeSubscriptionManager();
