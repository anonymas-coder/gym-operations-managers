import test from 'node:test';
import assert from 'node:assert/strict';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { createAuthService } from './authService';

function createStubUser(id = 'user-1'): User {
  return {
    id,
    email: 'owner@ironpeak.com',
    app_metadata: {},
    user_metadata: { full_name: 'Jordan Mercer', gym_name: 'Iron Peak' },
    aud: 'authenticated',
    created_at: new Date().toISOString(),
  } as User;
}

function createStubSession(user = createStubUser()): Session {
  return {
    access_token: 'access-token-stub',
    refresh_token: 'refresh-token-stub',
    expires_in: 3600,
    token_type: 'bearer',
    user,
  };
}

test('authService returns SUPABASE_NOT_CONFIGURED when client is null', async () => {
  const service = createAuthService(() => null);
  const sessionRes = await service.getSession();
  assert.equal(sessionRes.ok, false);
  assert.equal(sessionRes.error?.code, 'SUPABASE_NOT_CONFIGURED');

  const signInRes = await service.signIn({
    email: 'owner@ironpeak.com',
    password: 'Password123',
  });
  assert.equal(signInRes.ok, false);
  assert.equal(signInRes.error?.code, 'SUPABASE_NOT_CONFIGURED');
});

test('registerOwner rejects mismatched passwords before calling Supabase', async () => {
  let signUpCalled = false;
  const stubClient = {
    auth: {
      signUp: async () => {
        signUpCalled = true;
        return { data: { user: null, session: null }, error: null };
      },
    },
  } as unknown as SupabaseClient;

  const service = createAuthService(() => stubClient);
  const res = await service.registerOwner({
    fullName: 'Jordan Mercer',
    gymName: 'Iron Peak Athletics',
    email: 'owner@ironpeak.com',
    phone: '+1 555 0192',
    password: 'Password123!',
    confirmPassword: 'DifferentPassword',
  });

  assert.equal(res.ok, false);
  assert.equal(res.error?.code, 'VALIDATION_ERROR');
  assert.equal(signUpCalled, false);
});

test('registerOwner provisions auth user without client role metadata and falls back to RPC org creation', async () => {
  let capturedMetadata: Record<string, unknown> | undefined;
  let profileUpserted = false;
  let rpcCalled = false;
  const user = createStubUser();
  const session = createStubSession(user);

  const stubClient = {
    auth: {
      signUp: async (args: { options?: { data?: Record<string, unknown> } }) => {
        capturedMetadata = args.options?.data;
        return { data: { user, session }, error: null };
      },
    },
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          upsert: async () => {
            profileUpserted = true;
            return { error: null };
          },
        };
      }
      if (table === 'organization_memberships') {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async (fnName: string) => {
      assert.equal(fnName, 'create_organization_with_owner');
      rpcCalled = true;
      return { data: 'org-123', error: null };
    },
  } as unknown as SupabaseClient;

  const service = createAuthService(() => stubClient);
  const res = await service.registerOwner({
    fullName: 'Jordan Mercer',
    gymName: 'Iron Peak Athletics',
    email: 'owner@ironpeak.com',
    phone: '+1 555 234 5678',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });

  assert.equal(res.ok, true);
  assert.equal(res.data?.organizationId, 'org-123');
  assert.equal(res.data?.requiresEmailConfirmation, false);
  assert.equal(profileUpserted, true);
  assert.equal(rpcCalled, true);
  assert.equal(capturedMetadata?.role, undefined);
  assert.equal(capturedMetadata?.gym_name, 'Iron Peak Athletics');
});

test('signIn, password recovery, session restore, and signOut operate cleanly', async () => {
  const session = createStubSession();
  let updatedPassword = '';
  let signedOut = false;

  const stubClient = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      signInWithPassword: async () => ({ data: { session }, error: null }),
      resetPasswordForEmail: async () => ({ error: null }),
      verifyOtp: async () => ({ data: { session }, error: null }),
      updateUser: async (attrs: { password: string }) => {
        updatedPassword = attrs.password;
        return { data: { user: session.user }, error: null };
      },
      signOut: async () => {
        signedOut = true;
        return { error: null };
      },
    },
  } as unknown as SupabaseClient;

  const service = createAuthService(() => stubClient);

  const loginRes = await service.signIn({
    email: 'owner@ironpeak.com',
    password: 'Password123!',
  });
  assert.equal(loginRes.ok, true);
  assert.equal(loginRes.data?.access_token, 'access-token-stub');

  const restoreRes = await service.getSession();
  assert.equal(restoreRes.ok, true);
  assert.equal(restoreRes.data?.user.id, 'user-1');

  const resetReqRes = await service.sendPasswordReset('owner@ironpeak.com');
  assert.equal(resetReqRes.ok, true);

  const verifyRes = await service.verifyRecoveryToken('hash-123');
  assert.equal(verifyRes.ok, true);

  const updateRes = await service.updatePassword(
    'NewSecurePass123!',
    'NewSecurePass123!'
  );
  assert.equal(updateRes.ok, true);
  assert.equal(updatedPassword, 'NewSecurePass123!');

  const logoutRes = await service.signOut();
  assert.equal(logoutRes.ok, true);
  assert.equal(signedOut, true);
});
