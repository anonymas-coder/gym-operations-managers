import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CreditCard,
  QrCode,
  MoreHorizontal,
  DollarSign,
  TrendingUp,
  Bell,
  Settings,
  Shield,
  Dumbbell,
  CalendarDays
} from 'lucide-react';
import type { NavigationItem } from '../../core/types/platform';

interface MobileBottomNavProps {
  activeNavId: string;
  onSelectNav: (id: string) => void;
  navigation: NavigationItem[];
}

export function MobileBottomNav({
  activeNavId,
  onSelectNav,
  navigation,
}: MobileBottomNavProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);

  const primaryIds = ['dashboard', 'members', 'attendance', 'payments'];
  const primaryItems = navigation.filter((item) => primaryIds.includes(item.id));
  const moreItems = navigation.filter((item) => !primaryIds.includes(item.id));

  const isMoreActive = moreItems.some((item) => item.id === activeNavId);

  const getIcon = (id: string) => {
    switch (id) {
      case 'dashboard':
        return <LayoutDashboard className="w-5 h-5" />;
      case 'members':
        return <Users className="w-5 h-5" />;
      case 'attendance':
        return <QrCode className="w-5 h-5" />;
      case 'payments':
        return <CreditCard className="w-5 h-5" />;
      case 'memberships':
        return <CalendarDays className="w-5 h-5" />;
      case 'trainers':
        return <Dumbbell className="w-5 h-5" />;
      case 'expenses':
        return <DollarSign className="w-5 h-5" />;
      case 'reports':
        return <TrendingUp className="w-5 h-5" />;
      case 'notifications':
        return <Bell className="w-5 h-5" />;
      case 'settings':
        return <Settings className="w-5 h-5" />;
      default:
        return <Shield className="w-5 h-5" />;
    }
  };

  return (
    <>
      {/* Spacer for bottom nav on mobile */}
      <div className="h-16 lg:hidden" aria-hidden="true" />

      {/* Fixed Bottom Navigation Bar for Mobile */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-2 py-1.5 flex items-center justify-around shadow-lg"
      >
        {primaryItems.map((item) => {
          const isActive = activeNavId === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setIsMoreOpen(false);
                onSelectNav(item.id);
              }}
              className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-colors cursor-pointer ${
                isActive
                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
              }`}
            >
              <span className="p-1 rounded-lg">{getIcon(item.id)}</span>
              <span className="text-[10px] tracking-tight truncate max-w-[64px]">{item.label}</span>
            </button>
          );
        })}

        <button
          onClick={() => setIsMoreOpen((prev) => !prev)}
          className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-xl transition-colors cursor-pointer ${
            isMoreActive || isMoreOpen
              ? 'text-emerald-600 dark:text-emerald-400 font-bold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
          }`}
        >
          <span className="p-1 rounded-lg">
            <MoreHorizontal className="w-5 h-5" />
          </span>
          <span className="text-[10px] tracking-tight">More</span>
        </button>
      </nav>

      {/* More Menu Drawer/Modal for Mobile */}
      {isMoreOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div
            className="absolute inset-0"
            onClick={() => setIsMoreOpen(false)}
            aria-hidden="true"
          />
          <div className="relative bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Additional Modules
              </h3>
              <button
                onClick={() => setIsMoreOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {moreItems.map((item) => {
                const isActive = activeNavId === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setIsMoreOpen(false);
                      onSelectNav(item.id);
                    }}
                    className={`flex items-center gap-3 p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      isActive
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="p-2 rounded-xl bg-white dark:bg-slate-800 shadow-xs text-emerald-600 dark:text-emerald-400">
                      {getIcon(item.id)}
                    </span>
                    <span className="text-xs font-medium truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
