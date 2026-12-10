import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSupabasePublicEnv,
  isSafePublishableKey,
  isValidSupabaseUrl,
  setRuntimeSupabaseEnv,
} from './env';

test('getSupabasePublicEnv reports SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY when unset', () => {
  setRuntimeSupabaseEnv({ supabaseUrl: null, supabasePublishableKey: null });
  const env = getSupabasePublicEnv();
  assert.equal(env.isConfigured, false);
  assert.deepEqual(env.missingVars, [
    'SUPABASE_URL',
    'SUPABASE_PUBLISHABLE_KEY',
  ]);
});

test('getSupabasePublicEnv validates URL format and rejects placeholder strings', () => {
  setRuntimeSupabaseEnv({
    supabaseUrl: 'https://your-project-ref.supabase.co',
    supabasePublishableKey: 'your-supabase-publishable-key',
  });
  const placeholderEnv = getSupabasePublicEnv();
  assert.equal(placeholderEnv.isConfigured, false);

  setRuntimeSupabaseEnv({
    supabaseUrl: 'https://dugyfjesvqwmmpgrunfy.supabase.co',
    supabasePublishableKey: 'sb_publishable_example_key',
  });
  const validEnv = getSupabasePublicEnv();
  assert.equal(validEnv.isConfigured, true);
  assert.equal(validEnv.source, 'runtime_endpoint');
  assert.deepEqual(validEnv.missingVars, []);
});

test('isSafePublishableKey rejects sb_secret_ keys and service_role JWTs while accepting anon/publishable keys', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const anonPayload = Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url');
  const servicePayload = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');

  assert.equal(isSafePublishableKey('sb_publishable_abc123'), true);
  assert.equal(isSafePublishableKey(`${header}.${anonPayload}.sig`), true);
  assert.equal(isSafePublishableKey('sb_secret_abc123'), false);
  assert.equal(isSafePublishableKey(`${header}.${servicePayload}.sig`), false);

  setRuntimeSupabaseEnv({
    supabaseUrl: 'https://dugyfjesvqwmmpgrunfy.supabase.co',
    supabasePublishableKey: 'sb_secret_must_never_be_exposed',
  });
  const rejected = getSupabasePublicEnv();
  assert.equal(rejected.isConfigured, false);
  assert.match(rejected.configError ?? '', /non-public secret/i);
});

test('isValidSupabaseUrl accepts supabase.co and localhost URLs only', () => {
  assert.equal(isValidSupabaseUrl('https://abcxyz.supabase.co'), true);
  assert.equal(isValidSupabaseUrl('http://localhost:54321'), true);
  assert.equal(isValidSupabaseUrl('http://evil.example.com'), false);
  assert.equal(isValidSupabaseUrl(null), false);
});

