import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { setRuntimeSupabaseEnv } from '../core/config/env';
import { verifySupabaseConnection } from './supabaseClient';

test('verifySupabaseConnection reports SUPABASE_NOT_CONFIGURED when env variables are missing', async () => {
  setRuntimeSupabaseEnv({ supabaseUrl: null, supabasePublishableKey: null });
  const res = await verifySupabaseConnection(null);
  assert.equal(res.connected, false);
  assert.equal(res.code, 'SUPABASE_NOT_CONFIGURED');
  assert.match(res.message ?? '', /SUPABASE_URL/);
});

test('verifySupabaseConnection returns connected: true when database query succeeds', async () => {
  const mockClient = {
    from: () => ({
      select: async () => ({ error: null, count: 0 }),
    }),
  } as unknown as SupabaseClient;

  const res = await verifySupabaseConnection(mockClient);
  assert.equal(res.connected, true);
  assert.equal(res.code, null);
  assert.equal(res.message, null);
});

test('verifySupabaseConnection surfaces invalid API key, missing schema, and network errors clearly', async () => {
  const invalidKeyClient = {
    from: () => ({
      select: async () => ({
        error: { code: '401', message: 'Invalid API key' },
      }),
    }),
  } as unknown as SupabaseClient;

  const keyRes = await verifySupabaseConnection(invalidKeyClient);
  assert.equal(keyRes.connected, false);
  assert.match(keyRes.message ?? '', /SUPABASE_PUBLISHABLE_KEY/);

  const missingTableClient = {
    from: () => ({
      select: async () => ({
        error: {
          code: '42P01',
          message: 'relation "public.organizations" does not exist',
        },
      }),
    }),
  } as unknown as SupabaseClient;

  const schemaRes = await verifySupabaseConnection(missingTableClient);
  assert.equal(schemaRes.connected, false);
  assert.equal(schemaRes.code, '42P01');
  assert.match(schemaRes.message ?? '', /migrations/);

  const throwingClient = {
    from: () => ({
      select: async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      },
    }),
  } as unknown as SupabaseClient;

  const netRes = await verifySupabaseConnection(throwingClient);
  assert.equal(netRes.connected, false);
  assert.equal(netRes.code, 'SUPABASE_NETWORK_ERROR');
  assert.match(netRes.message ?? '', /ENOTFOUND/);
});
