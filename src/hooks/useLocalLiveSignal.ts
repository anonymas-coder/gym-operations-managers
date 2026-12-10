import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { SyncEntityTable } from '../database/databaseSchema';
import { getLocalDatabase } from '../database/localDatabase';

/**
 * Watches specified Dexie IndexedDB tables via useLiveQuery for the active organization
 * and emits an incrementing revision number (coalesced over a short debounce window) whenever
 * local mutations, incremental pulls, or Supabase Realtime events update local storage.
 */
export function useLocalTableSignal(
  tables: readonly SyncEntityTable[],
  organizationId?: string | null,
  debounceMs = 80
): number {
  const tableKey = tables.join('|');
  const [signal, setSignal] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasMountedFingerprintRef = useRef(false);

  const fingerprint = useLiveQuery(
    async (): Promise<string> => {
      const db = getLocalDatabase();
      if (!db || !organizationId) return '';

      const parts = await Promise.all(
        tables.map(async (tableName) => {
          const table = db.getDomainTable(tableName);
          const rows =
            tableName === 'organizations'
              ? await table.where('id').equals(organizationId).toArray()
              : await table.where('organization_id').equals(organizationId).toArray();

          let maxUpdated = '';
          let statusHash = 0;
          for (const row of rows) {
            const updated = String(row.updated_at || row.created_at || '');
            if (updated > maxUpdated) maxUpdated = updated;
            const syncTag = String(row.local_sync_status || 'synced');
            if (syncTag !== 'synced') statusHash += 1;
            if (tableName === 'notifications' && row.is_read) statusHash += 1000;
          }
          return `${tableName}:${rows.length}:${maxUpdated}:${statusHash}`;
        })
      );

      return parts.join(';');
    },
    [organizationId, tableKey],
    ''
  );

  useEffect(() => {
    hasMountedFingerprintRef.current = false;
  }, [organizationId]);

  useEffect(() => {
    if (!organizationId || !fingerprint) return;

    if (!hasMountedFingerprintRef.current) {
      hasMountedFingerprintRef.current = true;
      return;
    }

    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setSignal((prev) => prev + 1);
    }, debounceMs);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [fingerprint, organizationId, debounceMs]);

  return signal;
}
