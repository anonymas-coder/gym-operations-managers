import { useEffect, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { OrganizationOnboarding } from '../../features/auth/OrganizationOnboarding';
import { Button, Card, CardContent, LoadingState } from '../ui';
import { evaluateRouteAccess } from './authGuard';

interface ProtectedRouteProps {
  onRedirectToLogin: () => void;
  onRedirectToRecovery: () => void;
  children: ReactNode;
}

export function ProtectedRoute({
  onRedirectToLogin,
  onRedirectToRecovery,
  children,
}: ProtectedRouteProps) {
  const {
    session,
    user,
    memberships,
    activeOrganization,
    isLoading,
    isLoadingOrganizations,
    connectionError,
    recheckConnection,
    isPasswordRecoveryMode,
    signOut,
  } = useAuth();

  const decision = evaluateRouteAccess({
    isLoading,
    isLoadingOrganizations,
    hasSession: Boolean(session && user),
    isPasswordRecoveryMode,
    memberships,
    activeOrganizationId: activeOrganization?.id ?? null,
  });

  useEffect(() => {
    if (decision === 'redirect_login') {
      onRedirectToLogin();
    } else if (decision === 'redirect_recovery') {
      onRedirectToRecovery();
    }
  }, [decision, onRedirectToLogin, onRedirectToRecovery]);

  if (
    decision === 'loading' ||
    decision === 'redirect_login' ||
    decision === 'redirect_recovery'
  ) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-3">
            {decision === 'loading'
              ? 'Verifying Supabase session and owner access...'
              : 'Redirecting to authentication...'}
          </p>
          <LoadingState rows={3} />
        </div>
      </div>
    );
  }

  if (connectionError) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <Card>
            <CardContent className="p-8 text-center space-y-4">
              <div className="mx-auto h-12 w-12 rounded-full bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center">
                <ShieldAlert className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Database Connection Error
              </h1>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {connectionError}
              </p>
              <Button
                variant="primary"
                size="md"
                onClick={() => void recheckConnection()}
                className="w-full"
              >
                Retry Connection
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  if (decision === 'onboarding') {
    return <OrganizationOnboarding />;
  }

  if (decision === 'unauthorized') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <Card>
            <CardContent className="p-8 text-center space-y-4">
              <div className="mx-auto h-12 w-12 rounded-full bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center">
                <ShieldAlert className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Owner Authorization Required
              </h1>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Your account does not hold an authorized owner membership for any active gym organization. Contact your organization owner or sign in with an owner account.
              </p>
              <Button
                variant="danger"
                size="md"
                onClick={() => void signOut()}
                className="w-full"
              >
                Sign Out
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
