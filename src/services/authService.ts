import type {
  AuthChangeEvent,
  Session,
  SupabaseClient,
  User,
} from '@supabase/supabase-js';
import { getSupabaseClient } from '../lib/supabaseClient';
import { errorResult, okResult } from '../core/services/baseRepository';
import type { ServiceResult } from '../core/types/platform';
import { slugifyName } from '../core/utils/formatters';
import {
  validateConfirmPassword,
  validateEmail,
  validatePassword,
  validatePhone,
  validateRequiredText,
} from '../core/validation/validators';

export interface SignInPayload {
  email: string;
  password: string;
}

export interface RegisterOwnerPayload {
  fullName: string;
  gymName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

export interface RegisterOwnerResult {
  user: User | null;
  session: Session | null;
  requiresEmailConfirmation: boolean;
  organizationId: string | null;
}

export function mapAuthErrorMessage(
  rawMessage: string | undefined,
  fallback: string
): string {
  if (!rawMessage) return fallback;
  const lower = rawMessage.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email address or password. Please try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please verify your email address using the confirmation link before signing in.';
  }
  if (lower.includes('user already registered')) {
    return 'An owner account with this email address already exists.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (lower.includes('auth session missing') || lower.includes('session_not_found')) {
    return 'Your password recovery link is invalid or has expired. Please request a new recovery link.';
  }
  return rawMessage;
}

export function createAuthService(
  resolveClient: () => SupabaseClient | null
) {
  return {
    async getSession(): Promise<ServiceResult<Session | null>> {
      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase public environment variables are not configured.'
        );
      }

      const { data, error } = await client.auth.getSession();
      if (error) {
        return errorResult(
          error.code ?? 'AUTH_SESSION_ERROR',
          mapAuthErrorMessage(error.message, 'Failed to restore session.')
        );
      }
      return okResult(data.session ?? null);
    },

    async verifyRecoveryToken(
      tokenHash: string
    ): Promise<ServiceResult<Session | null>> {
      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase is not configured.'
        );
      }

      const { data, error } = await client.auth.verifyOtp({
        token_hash: tokenHash,
        type: 'recovery',
      });

      if (error) {
        return errorResult(
          error.code ?? 'AUTH_RECOVERY_TOKEN_INVALID',
          mapAuthErrorMessage(
            error.message,
            'This password recovery link is invalid or has expired.'
          )
        );
      }

      return okResult(data.session ?? null);
    },

    onAuthStateChange(
      callback: (event: AuthChangeEvent, session: Session | null) => void
    ): () => void {
      const client = resolveClient();
      if (!client) {
        return () => {};
      }
      const { data } = client.auth.onAuthStateChange(callback);
      return () => data.subscription.unsubscribe();
    },

    async signIn(payload: SignInPayload): Promise<ServiceResult<Session>> {
      const emailCheck = validateEmail(payload.email);
      if (!emailCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          emailCheck.error ?? 'Invalid email address.'
        );
      }
      if (!payload.password) {
        return errorResult('VALIDATION_ERROR', 'Password is required.');
      }

      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase is not configured. Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to sign in.'
        );
      }

      const { data, error } = await client.auth.signInWithPassword({
        email: payload.email.trim(),
        password: payload.password,
      });

      if (error || !data.session) {
        return errorResult(
          error?.code ?? 'AUTH_SIGNIN_FAILED',
          mapAuthErrorMessage(
            error?.message,
            'Unable to verify your credentials.'
          )
        );
      }

      return okResult(data.session);
    },

    async registerOwner(
      payload: RegisterOwnerPayload
    ): Promise<ServiceResult<RegisterOwnerResult>> {
      const nameCheck = validateRequiredText(payload.fullName, 'Owner full name');
      if (!nameCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          nameCheck.error ?? 'Owner full name is required.'
        );
      }

      const gymCheck = validateRequiredText(payload.gymName, 'Gym name');
      if (!gymCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          gymCheck.error ?? 'Gym name is required.'
        );
      }

      const emailCheck = validateEmail(payload.email);
      if (!emailCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          emailCheck.error ?? 'Invalid email address.'
        );
      }

      const phoneCheck = validatePhone(payload.phone);
      if (!phoneCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          phoneCheck.error ?? 'Invalid phone number.'
        );
      }

      const passwordCheck = validatePassword(payload.password);
      if (!passwordCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          passwordCheck.error ?? 'Invalid password.'
        );
      }

      const confirmCheck = validateConfirmPassword(
        payload.password,
        payload.confirmPassword
      );
      if (!confirmCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          confirmCheck.error ?? 'Passwords do not match.'
        );
      }

      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase is not configured. Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to register.'
        );
      }

      const cleanFullName = payload.fullName.trim();
      const cleanGymName = payload.gymName.trim();
      const cleanEmail = payload.email.trim();
      const cleanPhone = payload.phone.trim();

      const emailRedirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/login`
          : undefined;

      // Never pass any client-supplied role in metadata; the database always assigns 'owner'.
      const { data, error } = await client.auth.signUp({
        email: cleanEmail,
        password: payload.password,
        options: {
          emailRedirectTo,
          data: {
            full_name: cleanFullName,
            phone: cleanPhone,
            gym_name: cleanGymName,
          },
        },
      });

      if (error) {
        return errorResult(
          error.code ?? 'AUTH_SIGNUP_FAILED',
          mapAuthErrorMessage(error.message, 'Unable to create owner account.')
        );
      }

      const user = data.user ?? null;
      const session = data.session ?? null;

      if (!session || !user) {
        return okResult({
          user,
          session: null,
          requiresEmailConfirmation: true,
          organizationId: null,
        });
      }

      // Ensure owner profile row exists and is synced
      const { error: profileError } = await client.from('profiles').upsert(
        {
          id: user.id,
          full_name: cleanFullName,
          phone: cleanPhone,
        },
        { onConflict: 'id' }
      );

      if (profileError) {
        return errorResult(
          profileError.code ?? 'PROFILE_CREATE_FAILED',
          profileError.message
        );
      }

      // Check whether the DB signup trigger already created the owner's organization
      const { data: existingMemberships, error: membershipLookupError } =
        await client
          .from('organization_memberships')
          .select('organization_id, role')
          .eq('user_id', user.id)
          .eq('role', 'owner');

      if (membershipLookupError) {
        return errorResult(
          membershipLookupError.code ?? 'ORG_LOOKUP_FAILED',
          membershipLookupError.message
        );
      }

      let organizationId = existingMemberships?.[0]?.organization_id ?? null;

      // Fallback provisioning if trigger 0003 hasn't been applied yet
      if (!organizationId) {
        const baseSlug = slugifyName(cleanGymName) || 'gym';
        const uniqueSuffix = Math.random().toString(36).slice(2, 8);
        const { data: rpcOrgId, error: rpcError } = await client.rpc(
          'create_organization_with_owner',
          {
            p_name: cleanGymName,
            p_slug: `${baseSlug}-${uniqueSuffix}`,
            p_industry_type: 'gym',
            p_currency: 'USD',
            p_timezone: 'UTC',
            p_contact_number: cleanPhone,
            p_email: cleanEmail,
          }
        );

        if (rpcError || !rpcOrgId) {
          return errorResult(
            rpcError?.code ?? 'ORG_PROVISION_FAILED',
            rpcError?.message ??
              'Owner account was created, but gym organization setup failed.'
          );
        }
        organizationId = String(rpcOrgId);
      }

      return okResult({
        user,
        session,
        requiresEmailConfirmation: false,
        organizationId,
      });
    },

    async sendPasswordReset(email: string): Promise<ServiceResult<boolean>> {
      const emailCheck = validateEmail(email);
      if (!emailCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          emailCheck.error ?? 'Invalid email address.'
        );
      }

      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase is not configured. Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to send recovery emails.'
        );
      }

      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/forgot-password`
          : undefined;

      const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
        redirectTo,
      });

      if (error) {
        return errorResult(
          error.code ?? 'AUTH_RESET_FAILED',
          mapAuthErrorMessage(
            error.message,
            'Unable to send password recovery email.'
          )
        );
      }

      return okResult(true);
    },

    async updatePassword(
      newPassword: string,
      confirmPassword?: string
    ): Promise<ServiceResult<boolean>> {
      const passwordCheck = validatePassword(newPassword);
      if (!passwordCheck.valid) {
        return errorResult(
          'VALIDATION_ERROR',
          passwordCheck.error ?? 'Invalid password.'
        );
      }

      if (confirmPassword !== undefined) {
        const confirmCheck = validateConfirmPassword(
          newPassword,
          confirmPassword
        );
        if (!confirmCheck.valid) {
          return errorResult(
            'VALIDATION_ERROR',
            confirmCheck.error ?? 'Passwords do not match.'
          );
        }
      }

      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase is not configured.'
        );
      }

      const { error } = await client.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return errorResult(
          error.code ?? 'AUTH_UPDATE_PASSWORD_FAILED',
          mapAuthErrorMessage(error.message, 'Unable to update password.')
        );
      }

      return okResult(true);
    },

    async signOut(): Promise<ServiceResult<boolean>> {
      const client = resolveClient();
      if (!client) {
        return errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase is not configured.'
        );
      }

      const { error } = await client.auth.signOut();
      if (error) {
        return errorResult(
          error.code ?? 'AUTH_SIGNOUT_FAILED',
          mapAuthErrorMessage(error.message, 'Failed to sign out.')
        );
      }

      return okResult(true);
    },
  };
}

export const authService = createAuthService(getSupabaseClient);
