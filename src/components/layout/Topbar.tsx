import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, Menu, Moon, Sun, User } from 'lucide-react';
import { useTheme } from '../../core/contexts/ThemeContext';
import { useLocalTableSignal } from '../../hooks/useLocalLiveSignal';
import { notificationService, type NotificationItem } from '../../modules/gym/services/notificationService';
import { SyncIndicator } from '../sync/SyncIndicator';
import { InstallPwaBanner } from '../pwa/InstallPwaBanner';
import { Button } from '../ui/Button';

interface TopbarProps {
  sectionTitle: string;
  pageTitle: string;
  organizationId?: string | null;
  userDisplayName: string;
  userSubtitle: string;
  isAuthenticated: boolean;
  onOpenMobileMenu: () => void;
  onNavigateNotifications: () => void;
  onOpenAuth: () => void;
  onOpenSettings: () => void;
}

export function Topbar({
  sectionTitle,
  pageTitle,
  organizationId,
  userDisplayName,
  userSubtitle,
  isAuthenticated,
  onOpenMobileMenu,
  onNavigateNotifications,
  onOpenAuth,
  onOpenSettings,
}: TopbarProps) {
  const { theme, toggleTheme } = useTheme();
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [unreadItems, setUnreadItems] = useState<NotificationItem[]>([]);
  const [isLoadingNotifs, setIsLoadingNotifs] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const localNotificationsSignal = useLocalTableSignal(
    ['notifications'],
    isAuthenticated ? organizationId : null
  );

  const fetchUnreadNotifications = useCallback(async (silent = false) => {
    if (!isAuthenticated || !organizationId) {
      setUnreadItems([]);
      return;
    }
    if (!silent) {
      setIsLoadingNotifs(true);
    }
    const res = await notificationService.listNotifications(organizationId, {
      unreadOnly: true,
    });
    if (!silent) {
      setIsLoadingNotifs(false);
    }
    if (res.ok && res.data) {
      setUnreadItems(res.data);
    }
  }, [isAuthenticated, organizationId]);

  useEffect(() => {
    void fetchUnreadNotifications(localNotificationsSignal > 0);
  }, [fetchUnreadNotifications, localNotificationsSignal]);

  useEffect(() => {
    if (!isNotifOpen) return;
    void fetchUnreadNotifications();
    const handleOutside = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setIsNotifOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isNotifOpen, fetchUnreadNotifications]);

  const handleMarkItemRead = async (id: string) => {
    if (!organizationId) return;
    const res = await notificationService.markAsRead(organizationId, id);
    if (res.ok) {
      setUnreadItems((prev) => prev.filter((item) => item.id !== id));
    }
  };

  const unreadCount = unreadItems.length;

  return (
    <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:inline">
            {sectionTitle}
          </span>
          <span
            className="text-slate-300 dark:text-slate-700 hidden sm:inline"
            aria-hidden="true"
          >
            /
          </span>
          <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
            {pageTitle}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <SyncIndicator
          organizationId={organizationId}
          isAuthenticated={isAuthenticated}
        />

        <InstallPwaBanner />

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => setIsNotifOpen((prev) => !prev)}
            aria-label={`Notifications (${unreadCount} unread)`}
            aria-expanded={isNotifOpen}
            className="relative h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {unreadCount > 0 ? (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums"
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            ) : null}
          </button>

          {isNotifOpen ? (
            <div
              role="region"
              aria-label="Notifications panel"
              className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg p-4 z-40"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Notifications
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {unreadCount} unread
                </span>
              </div>

              {isLoadingNotifs && unreadItems.length === 0 ? (
                <p className="py-5 text-xs text-center text-slate-500 dark:text-slate-400">
                  Checking reminders...
                </p>
              ) : unreadItems.length === 0 ? (
                <p className="py-5 text-xs text-center text-slate-500 dark:text-slate-400 leading-relaxed">
                  You are all caught up. No unread reminders right now.
                </p>
              ) : (
                <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {unreadItems.slice(0, 5).map((item) => (
                    <li key={item.id} className="py-2.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 mt-0.5">
                          {item.message}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleMarkItemRead(item.id)}
                        title="Mark as read"
                        aria-label={`Mark "${item.title}" as read`}
                        className="h-6 w-6 shrink-0 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    setIsNotifOpen(false);
                    onNavigateNotifications();
                  }}
                >
                  Open Notifications View
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={isAuthenticated ? onOpenSettings : onOpenAuth}
          className="h-9 pl-2.5 pr-3 inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <span className="h-6 w-6 rounded-full bg-emerald-600/10 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center shrink-0">
            <User className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="hidden md:flex flex-col items-start text-left leading-none">
            <span className="text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {userDisplayName}
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap mt-0.5">
              {userSubtitle}
            </span>
          </span>
        </button>
      </div>
    </header>
  );
}
