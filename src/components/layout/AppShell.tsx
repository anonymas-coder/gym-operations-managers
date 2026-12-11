import { useState, type ReactNode } from 'react';
import type { NavigationItem } from '../../core/types/platform';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { MobileBottomNav } from './MobileBottomNav';

interface AppShellProps {
  navigation: NavigationItem[];
  activeNavId: string;
  onSelectNav: (id: string) => void;
  organizationId?: string | null;
  organizationName: string;
  userDisplayName: string;
  userSubtitle: string;
  isAuthenticated: boolean;
  onSignOut: () => void;
  onOpenAuth: () => void;
  children: ReactNode;
}

export function AppShell({
  navigation,
  activeNavId,
  onSelectNav,
  organizationId,
  organizationName,
  userDisplayName,
  userSubtitle,
  isAuthenticated,
  onSignOut,
  onOpenAuth,
  children,
}: AppShellProps) {
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const activeItem =
    navigation.find((item) => item.id === activeNavId) ?? navigation[0];

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <Sidebar
        navigation={navigation}
        activeNavId={activeNavId}
        onSelectNav={onSelectNav}
        organizationName={organizationName}
        userDisplayName={userDisplayName}
        userSubtitle={userSubtitle}
        isAuthenticated={isAuthenticated}
        isMobileOpen={isMobileOpen}
        onCloseMobile={() => setIsMobileOpen(false)}
        onSignOut={onSignOut}
        onOpenAuth={onOpenAuth}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <Topbar
          sectionTitle={organizationName}
          pageTitle={activeItem?.label ?? 'Dashboard'}
          organizationId={organizationId}
          userDisplayName={userDisplayName}
          userSubtitle={userSubtitle}
          isAuthenticated={isAuthenticated}
          onOpenMobileMenu={() => setIsMobileOpen(true)}
          onNavigateNotifications={() => onSelectNav('notifications')}
          onOpenAuth={onOpenAuth}
          onOpenSettings={() => onSelectNav('settings')}
        />

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      <MobileBottomNav
        activeNavId={activeNavId}
        onSelectNav={onSelectNav}
        navigation={navigation}
      />
    </div>
  );
}
