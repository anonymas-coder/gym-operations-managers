import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './core/contexts/ThemeContext';
import { AppShell } from './components/layout/AppShell';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { ForgotPassword } from './pages/auth/ForgotPassword';
import { Login } from './pages/auth/Login';
import { Register } from './pages/auth/Register';
import { GymWorkspace } from './modules/gym/components/GymWorkspace';
import { GYM_MODULE_DEFINITION } from './modules/gym/module';

type AuthRoute = 'login' | 'register' | 'forgot-password';

const PRIVATE_NAV_IDS = new Set(
  GYM_MODULE_DEFINITION.navigation.map((item) => item.id)
);

function parseLocationRoute(): {
  kind: 'auth' | 'private';
  authRoute?: AuthRoute;
  navId?: string;
} {
  if (typeof window === 'undefined') {
    return { kind: 'auth', authRoute: 'login' };
  }
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/login') {
    return { kind: 'auth', authRoute: 'login' };
  }
  if (path === '/register') {
    return { kind: 'auth', authRoute: 'register' };
  }
  if (path === '/forgot-password' || path === '/reset-password') {
    return { kind: 'auth', authRoute: 'forgot-password' };
  }
  const segment = path.slice(1);
  if (PRIVATE_NAV_IDS.has(segment)) {
    return { kind: 'private', navId: segment };
  }
  return { kind: 'private', navId: 'dashboard' };
}

function WorkspaceRouter() {
  const {
    user,
    activeOrganization,
    activeRole,
    isLoading,
    isPasswordRecoveryMode,
    signOut,
  } = useAuth();

  const [routeState, setRouteState] = useState(() => parseLocationRoute());

  const navigateToPath = useCallback((nextPath: string, replace = false) => {
    if (typeof window !== 'undefined') {
      const normalized = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
      if (window.location.pathname !== normalized) {
        if (replace) {
          window.history.replaceState({}, '', normalized);
        } else {
          window.history.pushState({}, '', normalized);
        }
      }
    }
    setRouteState(parseLocationRoute());
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRouteState(parseLocationRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Redirect authenticated owners away from public login/register pages into /dashboard
  useEffect(() => {
    if (isLoading) return;
    if (isPasswordRecoveryMode) {
      if (
        routeState.kind !== 'auth' ||
        routeState.authRoute !== 'forgot-password'
      ) {
        navigateToPath('/forgot-password', true);
      }
      return;
    }
    if (
      user &&
      routeState.kind === 'auth' &&
      (routeState.authRoute === 'login' || routeState.authRoute === 'register')
    ) {
      navigateToPath('/dashboard', true);
    }
  }, [
    isLoading,
    user,
    isPasswordRecoveryMode,
    routeState,
    navigateToPath,
  ]);

  const handleRedirectToLogin = useCallback(() => {
    navigateToPath('/login', true);
  }, [navigateToPath]);

  const handleRedirectToRecovery = useCallback(() => {
    navigateToPath('/forgot-password', true);
  }, [navigateToPath]);

  if (routeState.kind === 'auth') {
    if (routeState.authRoute === 'register') {
      return (
        <Register
          onNavigateLogin={() => navigateToPath('/login')}
          onRegistrationSuccess={() => navigateToPath('/dashboard', true)}
        />
      );
    }

    if (routeState.authRoute === 'forgot-password') {
      return (
        <ForgotPassword
          onNavigateLogin={() => navigateToPath('/login')}
          onPasswordUpdated={() =>
            navigateToPath(user ? '/dashboard' : '/login', true)
          }
        />
      );
    }

    return (
      <Login
        onNavigateRegister={() => navigateToPath('/register')}
        onNavigateForgotPassword={() => navigateToPath('/forgot-password')}
        onLoginSuccess={() => navigateToPath('/dashboard', true)}
      />
    );
  }

  const activeNavId = routeState.navId ?? 'dashboard';
  const organizationName = activeOrganization?.name ?? 'Gym Management';
  const userDisplayName =
    (user?.user_metadata?.full_name as string | undefined) ||
    user?.email ||
    'Gym Owner';
  const formattedRole = activeRole
    ? activeRole.charAt(0).toUpperCase() + activeRole.slice(1)
    : 'Owner';

  return (
    <ProtectedRoute
      onRedirectToLogin={handleRedirectToLogin}
      onRedirectToRecovery={handleRedirectToRecovery}
    >
      <AppShell
        navigation={GYM_MODULE_DEFINITION.navigation}
        activeNavId={activeNavId}
        onSelectNav={(navId) => navigateToPath(`/${navId}`)}
        organizationId={activeOrganization?.id ?? null}
        organizationName={organizationName}
        userDisplayName={userDisplayName}
        userSubtitle={formattedRole}
        isAuthenticated={Boolean(user)}
        onSignOut={async () => {
          await signOut();
          navigateToPath('/login', true);
        }}
        onOpenAuth={() => navigateToPath('/login')}
      >
        <GymWorkspace
          activeNavId={activeNavId}
          onSelectNav={(navId) => navigateToPath(`/${navId}`)}
          onOpenAuth={() => navigateToPath('/login')}
        />
      </AppShell>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <WorkspaceRouter />
      </AuthProvider>
    </ThemeProvider>
  );
}
