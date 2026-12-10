import {
  BarChart3,
  Bell,
  CalendarCheck,
  CreditCard,
  Dumbbell,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  Receipt,
  Settings,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { NavigationItem } from '../../core/types/platform';
import { useTheme } from '../../core/contexts/ThemeContext';

const ICON_MAP: Record<NavigationItem['iconName'], typeof LayoutDashboard> = {
  'layout-dashboard': LayoutDashboard,
  users: Users,
  'credit-card': CreditCard,
  receipt: Receipt,
  'calendar-check': CalendarCheck,
  dumbbell: Dumbbell,
  wallet: Wallet,
  bell: Bell,
  'bar-chart-3': BarChart3,
  settings: Settings,
};

const SECTION_LABELS: Record<NavigationItem['section'], string> = {
  analytics: 'Overview & Analytics',
  operations: 'Gym Operations',
  finance: 'Financials',
  administration: 'System',
};

const SECTION_ORDER: NavigationItem['section'][] = [
  'analytics',
  'operations',
  'finance',
  'administration',
];

interface SidebarProps {
  navigation: NavigationItem[];
  activeNavId: string;
  onSelectNav: (id: string) => void;
  organizationName: string;
  userDisplayName: string;
  userSubtitle: string;
  isAuthenticated: boolean;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  onSignOut: () => void;
  onOpenAuth: () => void;
}

export function Sidebar({
  navigation,
  activeNavId,
  onSelectNav,
  organizationName,
  userDisplayName,
  userSubtitle,
  isAuthenticated,
  isMobileOpen,
  onCloseMobile,
  onSignOut,
  onOpenAuth,
}: SidebarProps) {
  const { theme, toggleTheme } = useTheme();

  const initials = userDisplayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'GO';

  const renderSidebarBody = () => (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      <div className="flex items-center justify-between gap-3 h-16 px-5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-emerald-600 dark:bg-emerald-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
            <Dumbbell className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 font-display whitespace-nowrap">
              AtlasGym
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {organizationName}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <nav
        className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
        aria-label="Primary navigation"
      >
        {SECTION_ORDER.map((sectionKey) => {
          const items = navigation.filter((item) => item.section === sectionKey);
          if (items.length === 0) return null;
          return (
            <div key={sectionKey}>
              <div className="px-3 mb-1.5 text-xs font-medium text-slate-400 dark:text-slate-500">
                {SECTION_LABELS[sectionKey]}
              </div>
              <ul className="space-y-1">
                {items.map((item) => {
                  const Icon = ICON_MAP[item.iconName];
                  const isActive = item.id === activeNavId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectNav(item.id);
                          onCloseMobile();
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          isActive
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="whitespace-nowrap">
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </span>
        </button>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 px-2 py-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {userDisplayName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {userSubtitle}
              </div>
            </div>
          </div>

          {isAuthenticated ? (
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/40 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              aria-label="Sign in"
              title="Sign in"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40 transition-colors shrink-0 cursor-pointer"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {renderSidebarBody()}
      </aside>

      {isMobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full">
            {renderSidebarBody()}
          </aside>
        </div>
      ) : null}
    </>
  );
}
