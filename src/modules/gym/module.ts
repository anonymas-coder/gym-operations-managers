import { registerIndustryModule } from '../../core/modules/registry';
import type { IndustryModuleDefinition } from '../../core/types/platform';

export const GYM_MODULE_DEFINITION: IndustryModuleDefinition = {
  id: 'gym',
  displayName: 'Gym Management',
  tagline: 'Memberships, billing, attendance, trainers, expenses, and analytics.',
  isAvailableInCurrentRelease: true,
  navigation: [
    {
      id: 'dashboard',
      label: 'Dashboard',
      section: 'analytics',
      iconName: 'layout-dashboard',
      description:
        'Executive KPI overview, revenue and membership trends, attendance, and recent activity.',
      status: 'foundation',
    },
    {
      id: 'members',
      label: 'Members',
      section: 'operations',
      iconName: 'users',
      description:
        'Member directory, profiles, emergency contacts, and trainer assignments.',
      status: 'planned',
    },
    {
      id: 'memberships',
      label: 'Memberships',
      section: 'operations',
      iconName: 'credit-card',
      description:
        'Membership plans, billing cycles, active subscriptions, freezes, and renewals.',
      status: 'planned',
    },
    {
      id: 'payments',
      label: 'Payments',
      section: 'finance',
      iconName: 'receipt',
      description:
        'Member invoices, atomic payment recording, and immutable payment ledger.',
      status: 'planned',
    },
    {
      id: 'attendance',
      label: 'Attendance',
      section: 'operations',
      iconName: 'calendar-check',
      description:
        'Daily member check-in/check-out logs and attendance frequency history.',
      status: 'planned',
    },
    {
      id: 'trainers',
      label: 'Trainers',
      section: 'operations',
      iconName: 'dumbbell',
      description:
        'Trainer profiles, specialties, hourly rates, and assigned member rosters.',
      status: 'planned',
    },
    {
      id: 'expenses',
      label: 'Expenses',
      section: 'finance',
      iconName: 'wallet',
      description:
        'Operating expenses, vendor bills, receipt tracking, and cost categories.',
      status: 'planned',
    },
    {
      id: 'reports',
      label: 'Reports & Analytics',
      section: 'analytics',
      iconName: 'bar-chart-3',
      description:
        'Revenue vs. expense statements, membership retention, and attendance analytics.',
      status: 'planned',
    },
    {
      id: 'notifications',
      label: 'Notifications',
      section: 'administration',
      iconName: 'bell',
      description:
        'Membership expiry alerts, overdue fee reminders, and owner notification logs.',
      status: 'planned',
    },
    {
      id: 'settings',
      label: 'Settings',
      section: 'administration',
      iconName: 'settings',
      description:
        'Organization profile, theme preferences, multi-industry registry, and security.',
      status: 'foundation',
    },
  ],
};

registerIndustryModule(GYM_MODULE_DEFINITION);
