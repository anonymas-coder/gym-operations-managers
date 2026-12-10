import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabasePublicEnv,
  loadRuntimeSupabaseEnv,
} from '../core/config/env';

let cachedClient: SupabaseClient | null = null;
let cachedKeySignature: string | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  const env = getSupabasePublicEnv();
  if (!env.isConfigured || !env.url || !env.publishableKey) {
    return null;
  }

  const signature = `${env.url}::${env.publishableKey}`;
  if (!cachedClient || cachedKeySignature !== signature) {
    cachedClient = createClient(env.url, env.publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });
    cachedKeySignature = signature;
  }

  return cachedClient;
}

export async function ensureSupabaseClient(): Promise<SupabaseClient | null> {
  await loadRuntimeSupabaseEnv();
  return getSupabaseClient();
}

export function isSupabaseReady(): boolean {
  return getSupabasePublicEnv().isConfigured;
}

export interface SupabaseConnectionCheckResult {
  connected: boolean;
  code: string | null;
  message: string | null;
}

export async function verifySupabaseConnection(
  clientOverride?: SupabaseClient | null
): Promise<SupabaseConnectionCheckResult> {
  const client =
    clientOverride !== undefined ? clientOverride : getSupabaseClient();

  if (!client) {
    const env = getSupabasePublicEnv();
    const detail = env.configError
      ? env.configError
      : `Missing or invalid configuration: ${env.missingVars.join(', ')}.`;
    return {
      connected: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: detail,
    };
  }

  try {
    const { error } = await client
      .from('organizations')
      .select('id', { count: 'exact', head: true });

    if (error) {
      const rawMsg = error.message || 'Database connection check failed.';
      const lower = rawMsg.toLowerCase();
      if (lower.includes('invalid api key') || lower.includes('jwt')) {
        return {
          connected: false,
          code: error.code ?? 'SUPABASE_INVALID_KEY',
          message:
            'Supabase rejected SUPABASE_PUBLISHABLE_KEY. Verify the Publishable Key in Settings > Secrets.',
        };
      }
      if (
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        lower.includes('does not exist')
      ) {
        return {
          connected: false,
          code: error.code ?? 'SCHEMA_NOT_APPLIED',
          message:
            'Connected to Supabase, but required gym database tables are missing. Apply the SQL migrations in supabase/migrations/.',
        };
      }
      return {
        connected: false,
        code: error.code ?? 'SUPABASE_DB_ERROR',
        message: `Supabase database connection failed: ${rawMsg}`,
      };
    }

    return {
      connected: true,
      code: null,
      message: null,
    };
  } catch (err) {
    return {
      connected: false,
      code: 'SUPABASE_NETWORK_ERROR',
      message:
        err instanceof Error
          ? `Unable to reach Supabase database: ${err.message}`
          : 'Unable to reach Supabase database.',
    };
  }
}

