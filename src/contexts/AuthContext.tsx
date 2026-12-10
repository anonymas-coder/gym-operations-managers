import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import {
  getSupabasePublicEnv,
  loadRuntimeSupabaseEnv,
  type SupabasePublicEnv,
} from '../core/config/env';
import { verifySupabaseConnection } from '../lib/supabaseClient';
import { authService } from '../services/authService';
import { realtimeService } from '../services/realtime/subscriptionManager';
import { syncEngine } from '../services/sync/syncEngine';
import { organizationService } from '../core/services/organizationService';
import { slugifyName } from '../core/utils/formatters';
import type {
  OrganizationMembershipRecord,
  OrganizationRecord,
  RoleCode,
} from '../core/types/database';

interface AuthContextValue {
  env: SupabasePublicEnv;
  session: Session | null;
  user: User | null;
  memberships: OrganizationMembershipRecord[];
  ownerMemberships: OrganizationMembershipRecord[];
  activeOrganization: OrganizationRecord | null;
  activeRole: RoleCode | null;
  isAuthorizedOwner: boolean;
  isLoading: boolean;
  isLoadingOrganizations: boolean;
  error: string | null;
  connectionError: string | null;
  recheckConnection: () => Promise<void>;
  isPasswordRecoveryMode: boolean;
  clearPasswordRecoveryMode: () => void;
  selectOrganization: (organizationId: string) => void;
  refreshOrganizations: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function detectRecoveryParams(): {
  isRecoveryUrl: boolean;
  tokenHash: string | null;
} {
  if (typeof window === 'undefined') {
    return { isRecoveryUrl: false, tokenHash: null };
  }
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(
    window.location.hash.replace(/^#/, '')
  );

  const type = searchParams.get('type') ?? hashParams.get('type');
  const tokenHash = searchParams.get('token_hash');

  return {
    isRecoveryUrl: type === 'recovery',
    tokenHash: type === 'recovery' ? tokenHash : null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [env, setEnv] = useState<SupabasePublicEnv>(() => getSupabasePublicEnv());
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<OrganizationMembershipRecord[]>(
    []
  );
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingOrganizations, setIsLoadingOrganizations] =
    useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isPasswordRecoveryMode, setIsPasswordRecoveryMode] = useState<boolean>(
    () => detectRecoveryParams().isRecoveryUrl
  );

  const loadOrganizations = useCallback(async (userObj: User) => {
    setIsLoadingOrganizations(true);
    setError(null);

    let result = await organizationService.listUserOrganizations(userObj.id);

    // If a verified owner signed up with gym_name metadata while email confirmation
    // was required and DB trigger 0003 was not active, auto-provision their org on first sign-in.
    const pendingGymName =
      typeof userObj.user_metadata?.gym_name === 'string'
        ? userObj.user_metadata.gym_name.trim()
        : '';

    if (
      result.ok &&
      result.data &&
      result.data.length === 0 &&
      pendingGymName.length >= 2
    ) {
      const baseSlug = slugifyName(pendingGymName) || 'gym';
      const suffix = userObj.id.slice(0, 6);
      const provisionResult =
        await organizationService.createOrganizationWithOwner({
          name: pendingGymName,
          slug: `${baseSlug}-${suffix}`,
          industryType: 'gym',
          currency: 'USD',
          timezone: 'UTC',
          contactNumber:
            typeof userObj.user_metadata?.phone === 'string'
              ? userObj.user_metadata.phone
              : undefined,
          email: userObj.email,
        });
      if (provisionResult.ok) {
        result = await organizationService.listUserOrganizations(userObj.id);
      }
    }

    if (!result.ok || !result.data) {
      setError(result.error?.message ?? 'Unable to load organizations.');
      setMemberships([]);
    } else {
      setMemberships(result.data);
      const ownerOrgs = result.data.filter((m) => m.role === 'owner');
      setActiveOrgId((prev) => {
        if (prev && ownerOrgs.some((m) => m.organization_id === prev)) {
          return prev;
        }
        return ownerOrgs[0]?.organization_id ?? null;
      });
    }
    setIsLoadingOrganizations(false);
  }, []);

  useEffect(() => {
    let mounted = true;
    let unsubscribe = () => {};

    async function bootstrapAuth() {
      const resolvedEnv = await loadRuntimeSupabaseEnv();
      if (!mounted) return;
      setEnv(resolvedEnv);

      if (!resolvedEnv.isConfigured) {
        setConnectionError(
          resolvedEnv.configError ??
            `Missing Supabase configuration: ${resolvedEnv.missingVars.join(', ')}.`
        );
        setIsLoading(false);
        return;
      }

      const dbCheck = await verifySupabaseConnection();
      if (!mounted) return;
      if (!dbCheck.connected) {
        setConnectionError(
          dbCheck.message ?? 'Unable to verify connection to Supabase database.'
        );
        setIsLoading(false);
        return;
      }
      setConnectionError(null);

      const { isRecoveryUrl, tokenHash } = detectRecoveryParams();
      if (tokenHash) {
        const recoveryResult = await authService.verifyRecoveryToken(tokenHash);
        if (!mounted) return;
        if (recoveryResult.ok) {
          setIsPasswordRecoveryMode(true);
          setSession(recoveryResult.data);
        } else {
          setError(
            recoveryResult.error?.message ??
              'This password recovery link is invalid or expired.'
          );
        }
      } else if (isRecoveryUrl) {
        setIsPasswordRecoveryMode(true);
      }

      const sessionResult = await authService.getSession();
      if (!mounted) return;
      if (!sessionResult.ok) {
        setError(
          sessionResult.error?.message ?? 'Failed to restore authentication session.'
        );
      } else {
        setSession(sessionResult.data);
        if (sessionResult.data?.user) {
          await loadOrganizations(sessionResult.data.user);
        }
      }

      setIsLoading(false);

      unsubscribe = authService.onAuthStateChange((event, nextSession) => {
        if (!mounted) return;
        setSession(nextSession);

        if (event === 'PASSWORD_RECOVERY') {
          setIsPasswordRecoveryMode(true);
        }

        if (event === 'SIGNED_OUT') {
          setIsPasswordRecoveryMode(false);
          setMemberships([]);
          setActiveOrgId(null);
          return;
        }

        if (nextSession?.user) {
          void loadOrganizations(nextSession.user);
        } else {
          setMemberships([]);
          setActiveOrgId(null);
        }
      });
    }

    const onHashChange = () => {
      if (detectRecoveryParams().isRecoveryUrl) {
        setIsPasswordRecoveryMode(true);
      }
    };
    window.addEventListener('hashchange', onHashChange);

    void bootstrapAuth();

    return () => {
      mounted = false;
      window.removeEventListener('hashchange', onHashChange);
      unsubscribe();
    };
  }, [loadOrganizations]);

  const refreshOrganizations = useCallback(async () => {
    if (session?.user) {
      await loadOrganizations(session.user);
    }
  }, [session?.user, loadOrganizations]);

  const selectOrganization = useCallback(
    (organizationId: string) => {
      const isOwned = memberships.some(
        (m) => m.organization_id === organizationId && m.role === 'owner'
      );
      if (isOwned) {
        setActiveOrgId(organizationId);
      }
    },
    [memberships]
  );

  const signOut = useCallback(async () => {
    syncEngine.stop();
    await realtimeService.stop();
    await authService.signOut();
    setSession(null);
    setMemberships([]);
    setActiveOrgId(null);
    setIsPasswordRecoveryMode(false);
  }, []);

  const clearPasswordRecoveryMode = useCallback(() => {
    setIsPasswordRecoveryMode(false);
  }, []);

  const ownerMemberships = useMemo(
    () =>
      memberships.filter((m) => m.role === 'owner' && Boolean(m.organization)),
    [memberships]
  );

  const activeMembership = useMemo(
    () =>
      ownerMemberships.find((m) => m.organization_id === activeOrgId) ??
      ownerMemberships[0] ??
      null,
    [ownerMemberships, activeOrgId]
  );

  const isAuthorizedOwner = Boolean(
    session?.user &&
      activeMembership &&
      activeMembership.role === 'owner' &&
      activeMembership.organization
  );

  const activeOrgIdForSync = activeMembership?.organization_id ?? null;

  useEffect(() => {
    if (isAuthorizedOwner && activeOrgIdForSync) {
      void syncEngine.start(activeOrgIdForSync);
      void realtimeService.start(activeOrgIdForSync);
    } else {
      syncEngine.stop();
      void realtimeService.stop();
    }

    return () => {
      syncEngine.stop();
      void realtimeService.stop();
    };
  }, [isAuthorizedOwner, activeOrgIdForSync]);

  const recheckConnection = useCallback(async () => {
    const resolvedEnv = await loadRuntimeSupabaseEnv();
    setEnv(resolvedEnv);
    if (!resolvedEnv.isConfigured) {
      setConnectionError(
        resolvedEnv.configError ??
          `Missing Supabase configuration: ${resolvedEnv.missingVars.join(', ')}.`
      );
      return;
    }
    const dbCheck = await verifySupabaseConnection();
    setConnectionError(dbCheck.connected ? null : dbCheck.message);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      env,
      session,
      user: session?.user ?? null,
      memberships,
      ownerMemberships,
      activeOrganization: activeMembership?.organization ?? null,
      activeRole: activeMembership?.role ?? null,
      isAuthorizedOwner,
      isLoading,
      isLoadingOrganizations,
      error,
      connectionError,
      recheckConnection,
      isPasswordRecoveryMode,
      clearPasswordRecoveryMode,
      selectOrganization,
      refreshOrganizations,
      signOut,
    }),
    [
      env,
      session,
      memberships,
      ownerMemberships,
      activeMembership,
      isAuthorizedOwner,
      isLoading,
      isLoadingOrganizations,
      error,
      connectionError,
      recheckConnection,
      isPasswordRecoveryMode,
      clearPasswordRecoveryMode,
      selectOrganization,
      refreshOrganizations,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
