export interface SupabasePublicEnv {
  url: string | null;
  publishableKey: string | null;
  isConfigured: boolean;
  missingVars: string[];
  source: 'vite' | 'runtime_endpoint' | 'none';
  configError: string | null;
}

const PLACEHOLDER_PATTERNS = [
  'your-project-ref',
  'your-supabase-anon',
  'your-supabase-publishable',
  'MY_',
  'example.supabase.co',
];

function sanitizeEnvValue(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (PLACEHOLDER_PATTERNS.some((pattern) => trimmed.includes(pattern))) {
    return null;
  }
  return trimmed;
}

export function isValidSupabaseUrl(url: string | null): boolean {
  if (!url) return false;
  return (
    /^https:\/\/[a-z0-9-]+\.supabase\.co(\/.*)?$/i.test(url) ||
    /^https?:\/\/localhost(:\d+)?(\/.*)?$/i.test(url) ||
    /^https?:\/\/127\.0\.0\.1(:\d+)?(\/.*)?$/i.test(url)
  );
}

export function isSafePublishableKey(key: string | null): boolean {
  if (!key) return false;
  if (key.startsWith('sb_secret_')) return false;

  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
      const json =
        typeof atob === 'function'
          ? atob(padded)
          : Buffer.from(padded, 'base64').toString('utf8');
      const payload = JSON.parse(json) as { role?: string };
      if (payload.role && payload.role !== 'anon') {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function readVitePublicEnv(): {
  url: string | null;
  publishableKey: string | null;
} {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    if (!metaEnv) {
      return { url: null, publishableKey: null };
    }
    const url = sanitizeEnvValue(metaEnv.VITE_SUPABASE_URL);
    const rawKey = sanitizeEnvValue(metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY);
    return {
      url: isValidSupabaseUrl(url) ? url : null,
      publishableKey: isSafePublishableKey(rawKey) ? rawKey : null,
    };
  } catch {
    return { url: null, publishableKey: null };
  }
}

const initialViteEnv = readVitePublicEnv();

let runtimeEnv: {
  url: string | null;
  publishableKey: string | null;
  source: 'vite' | 'runtime_endpoint' | 'none';
  configError: string | null;
} = {
  url: initialViteEnv.url,
  publishableKey: initialViteEnv.publishableKey,
  source:
    initialViteEnv.url && initialViteEnv.publishableKey ? 'vite' : 'none',
  configError: null,
};

export function setRuntimeSupabaseEnv(config: {
  supabaseUrl?: string | null;
  supabasePublishableKey?: string | null;
  source?: 'vite' | 'runtime_endpoint' | 'none';
  configError?: string | null;
}) {
  const sanitizedUrl = sanitizeEnvValue(config.supabaseUrl);
  const rawKey = sanitizeEnvValue(config.supabasePublishableKey);
  const secretKeyRejected = Boolean(rawKey && !isSafePublishableKey(rawKey));
  const safeKey = isSafePublishableKey(rawKey) ? rawKey : null;

  runtimeEnv = {
    url: sanitizedUrl,
    publishableKey: safeKey,
    source:
      config.source ??
      (sanitizedUrl && safeKey ? 'runtime_endpoint' : 'none'),
    configError: secretKeyRejected
      ? 'A non-public secret or service-role key was rejected. Configure SUPABASE_PUBLISHABLE_KEY with your public key.'
      : config.configError ?? null,
  };
}

export function getSupabasePublicEnv(): SupabasePublicEnv {
  const url = runtimeEnv.url;
  const publishableKey = runtimeEnv.publishableKey;

  const validUrl = isValidSupabaseUrl(url);

  const missingVars: string[] = [];
  if (!validUrl) missingVars.push('SUPABASE_URL');
  if (!publishableKey) missingVars.push('SUPABASE_PUBLISHABLE_KEY');

  return {
    url: validUrl ? url : null,
    publishableKey,
    isConfigured: Boolean(validUrl && publishableKey),
    missingVars,
    source: validUrl && publishableKey ? runtimeEnv.source : 'none',
    configError: runtimeEnv.configError,
  };
}

export async function loadRuntimeSupabaseEnv(): Promise<SupabasePublicEnv> {
  if (typeof fetch === 'undefined') {
    return getSupabasePublicEnv();
  }

  const viteFallback = readVitePublicEnv();

  try {
    const response = await fetch('/api/public-config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        supabaseUrl?: string | null;
        supabasePublishableKey?: string | null;
      };
      const serverUrl = sanitizeEnvValue(payload.supabaseUrl);
      const serverKey = sanitizeEnvValue(payload.supabasePublishableKey);

      if (serverUrl || serverKey) {
        setRuntimeSupabaseEnv({
          supabaseUrl: serverUrl ?? viteFallback.url,
          supabasePublishableKey: serverKey ?? viteFallback.publishableKey,
          source: serverUrl && serverKey ? 'runtime_endpoint' : 'vite',
          configError: null,
        });
      } else if (viteFallback.url && viteFallback.publishableKey) {
        setRuntimeSupabaseEnv({
          supabaseUrl: viteFallback.url,
          supabasePublishableKey: viteFallback.publishableKey,
          source: 'vite',
          configError: null,
        });
      } else {
        setRuntimeSupabaseEnv({
          supabaseUrl: null,
          supabasePublishableKey: null,
          source: 'none',
          configError:
            'Server did not return SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.',
        });
      }
    } else if (viteFallback.url && viteFallback.publishableKey) {
      setRuntimeSupabaseEnv({
        supabaseUrl: viteFallback.url,
        supabasePublishableKey: viteFallback.publishableKey,
        source: 'vite',
        configError: null,
      });
    } else {
      setRuntimeSupabaseEnv({
        supabaseUrl: null,
        supabasePublishableKey: null,
        source: 'none',
        configError: `Failed to load Supabase runtime configuration (HTTP ${response.status}).`,
      });
    }
  } catch (err) {
    if (viteFallback.url && viteFallback.publishableKey) {
      setRuntimeSupabaseEnv({
        supabaseUrl: viteFallback.url,
        supabasePublishableKey: viteFallback.publishableKey,
        source: 'vite',
        configError: null,
      });
    } else {
      setRuntimeSupabaseEnv({
        supabaseUrl: null,
        supabasePublishableKey: null,
        source: 'none',
        configError:
          err instanceof Error
            ? `Unable to reach runtime configuration endpoint: ${err.message}`
            : 'Unable to reach runtime configuration endpoint.',
      });
    }
  }

  return getSupabasePublicEnv();
}

