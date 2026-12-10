import type { IndustryType } from './database';

export type ThemeMode = 'light' | 'dark';

export interface ServiceError {
  code: string;
  message: string;
  details?: string;
}

export interface ServiceResult<T> {
  ok: boolean;
  data: T | null;
  error: ServiceError | null;
}

export type ModuleImplementationStatus = 'foundation' | 'planned' | 'active';

export interface NavigationItem {
  id: string;
  label: string;
  section: 'operations' | 'finance' | 'analytics' | 'administration';
  iconName:
    | 'layout-dashboard'
    | 'users'
    | 'credit-card'
    | 'receipt'
    | 'calendar-check'
    | 'dumbbell'
    | 'wallet'
    | 'bell'
    | 'bar-chart-3'
    | 'settings';
  description: string;
  status: ModuleImplementationStatus;
  requiredPermission?: string;
}

export interface IndustryModuleDefinition {
  id: IndustryType;
  displayName: string;
  tagline: string;
  isAvailableInCurrentRelease: boolean;
  navigation: NavigationItem[];
}

export interface ChartSeriesPoint {
  label: string;
  revenue: number;
  expenses: number;
  checkIns: number;
}
