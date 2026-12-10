import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PLACEHOLDER_PATTERNS = [
  'your-project-ref',
  'your-supabase-anon',
  'your-supabase-publishable',
  'MY_',
  'example.supabase.co',
];

function sanitizePublicValue(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (PLACEHOLDER_PATTERNS.some((pattern) => trimmed.includes(pattern))) {
    return null;
  }
  return trimmed;
}

function isSafePublishableKey(key: string | null): boolean {
  if (!key) return false;
  if (key.startsWith('sb_secret_')) return false;

  // Reject JWTs carrying a privileged service_role claim
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload.role && payload.role !== 'anon') {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function getResolvedEnvConfig() {
  const detectedVariables: string[] = [];
  if (sanitizePublicValue(process.env.SUPABASE_URL)) {
    detectedVariables.push('SUPABASE_URL');
  }
  if (sanitizePublicValue(process.env.SUPABASE_PUBLISHABLE_KEY)) {
    detectedVariables.push('SUPABASE_PUBLISHABLE_KEY');
  }
  if (sanitizePublicValue(process.env.VITE_SUPABASE_URL)) {
    detectedVariables.push('VITE_SUPABASE_URL');
  }
  if (sanitizePublicValue(process.env.VITE_SUPABASE_PUBLISHABLE_KEY)) {
    detectedVariables.push('VITE_SUPABASE_PUBLISHABLE_KEY');
  }

  const supabaseUrl =
    sanitizePublicValue(process.env.SUPABASE_URL) ??
    sanitizePublicValue(process.env.VITE_SUPABASE_URL);

  const rawKey =
    sanitizePublicValue(process.env.SUPABASE_PUBLISHABLE_KEY) ??
    sanitizePublicValue(process.env.VITE_SUPABASE_PUBLISHABLE_KEY);

  const rejectedSecretInPublishable = Boolean(rawKey && !isSafePublishableKey(rawKey));
  const supabasePublishableKey = isSafePublishableKey(rawKey) ? rawKey : null;

  return {
    supabaseUrl,
    supabasePublishableKey,
    detectedVariables,
    rejectedSecretInPublishable,
  };
}

function getPublicSupabaseConfig() {
  const { supabaseUrl, supabasePublishableKey } = getResolvedEnvConfig();
  return {
    supabaseUrl,
    supabasePublishableKey,
  };
}

async function verifyServerSupabaseHealth() {
  const {
    supabaseUrl,
    supabasePublishableKey,
    detectedVariables,
    rejectedSecretInPublishable,
  } = getResolvedEnvConfig();

  if (rejectedSecretInPublishable) {
    return {
      configured: false,
      detectedVariables,
      authConnected: false,
      databaseConnected: false,
      error:
        'A privileged secret or service-role key was placed in SUPABASE_PUBLISHABLE_KEY and was blocked. Configure a public anon/publishable key instead.',
    };
  }

  if (!supabaseUrl || !supabasePublishableKey) {
    return {
      configured: false,
      detectedVariables,
      authConnected: false,
      databaseConnected: false,
      error: 'SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must both be configured.',
    };
  }

  const baseUrl = supabaseUrl.replace(/\/+$/, '');
  let authConnected = false;
  let databaseConnected = false;
  let errorMessage: string | null = null;

  try {
    const authRes = await fetch(`${baseUrl}/auth/v1/settings`, {
      method: 'GET',
      headers: { apikey: supabasePublishableKey },
      signal: AbortSignal.timeout(5000),
    });
    authConnected = authRes.ok;
    if (!authRes.ok) {
      errorMessage = `Supabase Auth check returned HTTP ${authRes.status}.`;
    }
  } catch (err) {
    errorMessage =
      err instanceof Error
        ? `Supabase Auth connection failed: ${err.message}`
        : 'Supabase Auth connection failed.';
  }

  try {
    const dbRes = await fetch(`${baseUrl}/rest/v1/organizations?select=id`, {
      method: 'HEAD',
      headers: {
        apikey: supabasePublishableKey,
        Authorization: `Bearer ${supabasePublishableKey}`,
        Prefer: 'count=exact',
      },
      signal: AbortSignal.timeout(5000),
    });
    databaseConnected = dbRes.ok;
    if (!dbRes.ok && !errorMessage) {
      errorMessage = `Supabase Database query returned HTTP ${dbRes.status}.`;
    }
  } catch (err) {
    if (!errorMessage) {
      errorMessage =
        err instanceof Error
          ? `Supabase Database connection failed: ${err.message}`
          : 'Supabase Database connection failed.';
    }
  }

  return {
    configured: true,
    detectedVariables,
    authConnected,
    databaseConnected,
    error: errorMessage,
  };
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT ?? 3000);
  const isProduction = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');

  // Public runtime config endpoint: exposes ONLY SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.
  // Secret/service-role keys, database passwords, and private credentials are never returned.
  app.get('/api/public-config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPublicSupabaseConfig());
  });

  // Non-secret health diagnostic: reports detected variable names and live Auth/DB reachability without values.
  app.get('/api/supabase-health', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = await verifyServerSupabaseHealth();
    res.status(status.configured && status.authConnected && status.databaseConnected ? 200 : 503).json(status);
  });

  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`AtlasGym server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
