import type { AtlasGymLocalDB } from './localDatabase';

const DEVICE_META_KEY = '__device_identity__';
const DEVICE_ID_FALLBACK_KEY = 'atlasgym_device_identity_v1';

let inMemoryDeviceId: string | null = null;

function generateDeviceId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  return `dev-${randomPart}`;
}

export function getSyncDeviceIdSync(): string {
  if (inMemoryDeviceId) return inMemoryDeviceId;

  if (typeof window !== 'undefined') {
    try {
      const cached = window.localStorage.getItem(DEVICE_ID_FALLBACK_KEY);
      if (cached && cached.trim()) {
        inMemoryDeviceId = cached.trim();
        return inMemoryDeviceId;
      }
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }

  const generated = generateDeviceId();
  inMemoryDeviceId = generated;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEVICE_ID_FALLBACK_KEY, generated);
    } catch {
      // Ignore storage access errors
    }
  }
  return generated;
}

export async function getOrCreateDeviceId(db?: AtlasGymLocalDB | null): Promise<string> {
  if (inMemoryDeviceId) {
    return inMemoryDeviceId;
  }

  if (db) {
    try {
      const existing = await db.sync_metadata.get(DEVICE_META_KEY);
      if (existing?.value) {
        inMemoryDeviceId = existing.value;
        return existing.value;
      }
    } catch {
      // Fall back cleanly if IndexedDB read fails during init
    }
  }

  const deviceId = getSyncDeviceIdSync();

  if (db) {
    try {
      await db.sync_metadata.put({
        key: DEVICE_META_KEY,
        organization_id: '__global__',
        table_name: '__device__',
        last_synced_at: null,
        last_pull_count: 0,
        updated_at: new Date().toISOString(),
        value: deviceId,
      });
    } catch {
      // Non-fatal
    }
  }

  return deviceId;
}

export function resetCachedDeviceIdForTests(): void {
  inMemoryDeviceId = null;
}
