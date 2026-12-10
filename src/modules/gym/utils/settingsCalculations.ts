import type {
  ActivityLogRecord,
  ExpenseCategory,
  GymMemberRecord,
  OrganizationRecord,
  OrganizationSettingRecord,
  PaymentMethod,
} from '../../../core/types/database';
import {
  validateConfirmPassword,
  validateEmail,
  validatePassword,
  validatePhone,
  validateRequiredText,
} from '../../../core/validation/validators';
import type { ComprehensiveReportData } from '../services/reportsService';
import {
  DEFAULT_EXPIRY_ALERT_CONFIG,
  type ExpiryAlertConfig,
} from './membershipCalculations';

export type DashboardDateRangePreference = '7d' | '30d' | '90d' | 'ytd' | 'all';

export interface BusinessProfileSettings {
  registrationNumber: string;
  taxId: string;
  website: string;
  operatingHours: string;
  tagline: string;
  businessNotes: string;
}

export interface DashboardPreferencesSettings {
  defaultDateRange: DashboardDateRangePreference;
  showRevenueCharts: boolean;
  showAttendanceTrend: boolean;
  showMembershipGrowth: boolean;
  showExpiryAlerts: boolean;
}

export interface ReceiptCustomizationSettings {
  receiptPrefix: string;
  headerSubtitle: string;
  footerMessage: string;
  showLogo: boolean;
  showAddress: boolean;
  showTaxId: boolean;
  showSignatureLine: boolean;
}

export interface DefaultMembershipSettings {
  allowPartialPayments: boolean;
  defaultDiscountAmount: number;
  gracePeriodDays: number;
  autoMarkExpired: boolean;
}

export interface PaymentMethodSettingItem {
  code: PaymentMethod;
  label: string;
  enabled: boolean;
}

export interface ExpenseCategorySettingItem {
  code: ExpenseCategory;
  label: string;
  enabled: boolean;
}

export interface GymApplicationSettings {
  businessProfile: BusinessProfileSettings;
  dashboardPreferences: DashboardPreferencesSettings;
  expiryReminderPeriods: ExpiryAlertConfig;
  receiptCustomization: ReceiptCustomizationSettings;
  defaultMembershipSettings: DefaultMembershipSettings;
  paymentMethods: PaymentMethodSettingItem[];
  expenseCategories: ExpenseCategorySettingItem[];
}

export interface GymInfoUpdatePayload {
  name: string;
  address?: string | null;
  contact_number?: string | null;
  email?: string | null;
  currency: string;
  timezone: string;
  businessProfile: BusinessProfileSettings;
}

export interface OwnerProfileUpdatePayload {
  full_name: string;
  phone?: string | null;
}

export interface PasswordChangePayload {
  newPassword: string;
  confirmPassword: string;
}

export const SETTING_KEYS = {
  BUSINESS_PROFILE: 'business_profile',
  DASHBOARD_PREFERENCES: 'dashboard_preferences',
  EXPIRY_REMINDER_PERIODS: 'membership_expiry_alert_days',
  RECEIPT_CUSTOMIZATION: 'receipt_customization',
  BILLING_RULES: 'billing_rules',
  DEFAULT_MEMBERSHIP_SETTINGS: 'default_membership_settings',
  PAYMENT_METHODS_CONFIG: 'payment_methods_config',
  EXPENSE_CATEGORIES_CONFIG: 'expense_categories_config',
} as const;

export const SUPPORTED_CURRENCIES: Array<{ code: string; label: string }> = [
  { code: 'USD', label: 'USD — US Dollar ($)' },
  { code: 'PKR', label: 'PKR — Pakistani Rupee (Rs)' },
  { code: 'EUR', label: 'EUR — Euro (€)' },
  { code: 'GBP', label: 'GBP — British Pound (£)' },
  { code: 'AED', label: 'AED — UAE Dirham' },
  { code: 'SAR', label: 'SAR — Saudi Riyal' },
  { code: 'INR', label: 'INR — Indian Rupee (₹)' },
  { code: 'CAD', label: 'CAD — Canadian Dollar' },
  { code: 'AUD', label: 'AUD — Australian Dollar' },
];

export const SUPPORTED_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
  { value: 'Asia/Karachi', label: 'Asia/Karachi (PKT, UTC+5)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+4)' },
  { value: 'Asia/Riyadh', label: 'Asia/Riyadh (AST, UTC+3)' },
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+5:30)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (CET/CEST)' },
  { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
  { value: 'America/Chicago', label: 'America/Chicago (CST/CDT)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PST/PDT)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT, UTC+8)' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney (AEST/AEDT)' },
];

export const DEFAULT_PAYMENT_METHODS: PaymentMethodSettingItem[] = [
  { code: 'cash', label: 'Cash', enabled: true },
  { code: 'bank_transfer', label: 'Bank Transfer', enabled: true },
  { code: 'card', label: 'Card', enabled: true },
  { code: 'upi', label: 'UPI / Mobile Wallet', enabled: false },
  { code: 'online', label: 'Online Transfer', enabled: false },
  { code: 'other', label: 'Other', enabled: true },
];

export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategorySettingItem[] = [
  { code: 'utilities', label: 'Electricity / Utilities', enabled: true },
  { code: 'rent', label: 'Facility Rent', enabled: true },
  { code: 'equipment', label: 'Equipment Purchases & Leasing', enabled: true },
  { code: 'maintenance', label: 'Equipment Maintenance & Cleaning', enabled: true },
  { code: 'salaries', label: 'Trainer & Staff Salaries', enabled: true },
  { code: 'marketing', label: 'Marketing & Promotions', enabled: true },
  { code: 'supplies', label: 'Supplies & Consumables', enabled: true },
  { code: 'other', label: 'Other Expenses', enabled: true },
];

export function createDefaultApplicationSettings(): GymApplicationSettings {
  return {
    businessProfile: {
      registrationNumber: '',
      taxId: '',
      website: '',
      operatingHours: 'Mon–Sat · 6:00 AM – 10:00 PM',
      tagline: '',
      businessNotes: '',
    },
    dashboardPreferences: {
      defaultDateRange: '30d',
      showRevenueCharts: true,
      showAttendanceTrend: true,
      showMembershipGrowth: true,
      showExpiryAlerts: true,
    },
    expiryReminderPeriods: {
      primaryDays: DEFAULT_EXPIRY_ALERT_CONFIG.primaryDays,
      secondaryDays: DEFAULT_EXPIRY_ALERT_CONFIG.secondaryDays,
    },
    receiptCustomization: {
      receiptPrefix: 'RCP',
      headerSubtitle: 'Official Membership Fee Receipt',
      footerMessage: 'Thank you for training with us!',
      showLogo: true,
      showAddress: true,
      showTaxId: false,
      showSignatureLine: true,
    },
    defaultMembershipSettings: {
      allowPartialPayments: true,
      defaultDiscountAmount: 0,
      gracePeriodDays: 3,
      autoMarkExpired: true,
    },
    paymentMethods: DEFAULT_PAYMENT_METHODS.map((m) => ({ ...m })),
    expenseCategories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
  };
}

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function readString(obj: Record<string, unknown>, key: string, fallback = ''): string {
  const val = obj[key];
  return typeof val === 'string' ? val : fallback;
}

function readBoolean(obj: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const val = obj[key];
  return typeof val === 'boolean' ? val : fallback;
}

export function normalizeOrganizationSettings(
  rows: Array<Pick<OrganizationSettingRecord, 'setting_key' | 'setting_value'>>
): GymApplicationSettings {
  const defaults = createDefaultApplicationSettings();
  const byKey = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    byKey.set(row.setting_key, asObject(row.setting_value));
  }

  const businessRaw = byKey.get(SETTING_KEYS.BUSINESS_PROFILE) ?? {};
  const businessProfile: BusinessProfileSettings = {
    registrationNumber: readString(businessRaw, 'registrationNumber', defaults.businessProfile.registrationNumber),
    taxId: readString(businessRaw, 'taxId', defaults.businessProfile.taxId),
    website: readString(businessRaw, 'website', defaults.businessProfile.website),
    operatingHours: readString(businessRaw, 'operatingHours', defaults.businessProfile.operatingHours),
    tagline: readString(businessRaw, 'tagline', defaults.businessProfile.tagline),
    businessNotes: readString(businessRaw, 'businessNotes', defaults.businessProfile.businessNotes),
  };

  const dashRaw = byKey.get(SETTING_KEYS.DASHBOARD_PREFERENCES) ?? {};
  const rawRange = readString(dashRaw, 'defaultDateRange', defaults.dashboardPreferences.defaultDateRange);
  const validRanges: ReadonlySet<string> = new Set(['7d', '30d', '90d', 'ytd', 'all']);
  const dashboardPreferences: DashboardPreferencesSettings = {
    defaultDateRange: validRanges.has(rawRange)
      ? (rawRange as DashboardDateRangePreference)
      : defaults.dashboardPreferences.defaultDateRange,
    showRevenueCharts: readBoolean(dashRaw, 'showRevenueCharts', defaults.dashboardPreferences.showRevenueCharts),
    showAttendanceTrend: readBoolean(dashRaw, 'showAttendanceTrend', defaults.dashboardPreferences.showAttendanceTrend),
    showMembershipGrowth: readBoolean(dashRaw, 'showMembershipGrowth', defaults.dashboardPreferences.showMembershipGrowth),
    showExpiryAlerts: readBoolean(dashRaw, 'showExpiryAlerts', defaults.dashboardPreferences.showExpiryAlerts),
  };

  const expiryRaw = byKey.get(SETTING_KEYS.EXPIRY_REMINDER_PERIODS) ?? {};
  const rawPrimary = Number(expiryRaw.days);
  const rawSecondary = Number(expiryRaw.secondary_days);
  const primaryDays =
    Number.isFinite(rawPrimary) && rawPrimary >= 1 && rawPrimary <= 90
      ? Math.trunc(rawPrimary)
      : defaults.expiryReminderPeriods.primaryDays;
  const secondaryDays =
    Number.isFinite(rawSecondary) && rawSecondary > primaryDays && rawSecondary <= 180
      ? Math.trunc(rawSecondary)
      : Math.max(primaryDays + 1, defaults.expiryReminderPeriods.secondaryDays);

  const receiptRaw = byKey.get(SETTING_KEYS.RECEIPT_CUSTOMIZATION) ?? {};
  const receiptCustomization: ReceiptCustomizationSettings = {
    receiptPrefix: readString(receiptRaw, 'receiptPrefix', defaults.receiptCustomization.receiptPrefix) || 'RCP',
    headerSubtitle: readString(receiptRaw, 'headerSubtitle', defaults.receiptCustomization.headerSubtitle),
    footerMessage: readString(receiptRaw, 'footerMessage', defaults.receiptCustomization.footerMessage),
    showLogo: readBoolean(receiptRaw, 'showLogo', defaults.receiptCustomization.showLogo),
    showAddress: readBoolean(receiptRaw, 'showAddress', defaults.receiptCustomization.showAddress),
    showTaxId: readBoolean(receiptRaw, 'showTaxId', defaults.receiptCustomization.showTaxId),
    showSignatureLine: readBoolean(receiptRaw, 'showSignatureLine', defaults.receiptCustomization.showSignatureLine),
  };

  const billingRaw = byKey.get(SETTING_KEYS.BILLING_RULES) ?? {};
  const membershipRaw = byKey.get(SETTING_KEYS.DEFAULT_MEMBERSHIP_SETTINGS) ?? {};
  const rawDiscount = Number(membershipRaw.defaultDiscountAmount);
  const rawGrace = Number(membershipRaw.gracePeriodDays);
  const defaultMembershipSettings: DefaultMembershipSettings = {
    allowPartialPayments:
      typeof membershipRaw.allowPartialPayments === 'boolean'
        ? membershipRaw.allowPartialPayments
        : readBoolean(
            billingRaw,
            'allow_partial_payments',
            defaults.defaultMembershipSettings.allowPartialPayments
          ),
    defaultDiscountAmount:
      Number.isFinite(rawDiscount) && rawDiscount >= 0
        ? Number(rawDiscount.toFixed(2))
        : defaults.defaultMembershipSettings.defaultDiscountAmount,
    gracePeriodDays:
      Number.isFinite(rawGrace) && rawGrace >= 0 && rawGrace <= 60
        ? Math.trunc(rawGrace)
        : defaults.defaultMembershipSettings.gracePeriodDays,
    autoMarkExpired: readBoolean(
      membershipRaw,
      'autoMarkExpired',
      defaults.defaultMembershipSettings.autoMarkExpired
    ),
  };

  const methodsRaw = byKey.get(SETTING_KEYS.PAYMENT_METHODS_CONFIG);
  const paymentMethods = mergeOptionSettings<PaymentMethod, PaymentMethodSettingItem>(
    defaults.paymentMethods,
    methodsRaw?.items
  );

  const categoriesRaw = byKey.get(SETTING_KEYS.EXPENSE_CATEGORIES_CONFIG);
  const expenseCategories = mergeOptionSettings<ExpenseCategory, ExpenseCategorySettingItem>(
    defaults.expenseCategories,
    categoriesRaw?.items
  );

  return {
    businessProfile,
    dashboardPreferences,
    expiryReminderPeriods: { primaryDays, secondaryDays },
    receiptCustomization,
    defaultMembershipSettings,
    paymentMethods,
    expenseCategories,
  };
}

function mergeOptionSettings<TCode extends string, TItem extends { code: TCode; label: string; enabled: boolean }>(
  defaults: TItem[],
  rawList: unknown
): TItem[] {
  if (!Array.isArray(rawList)) {
    return defaults.map((d) => ({ ...d }));
  }

  const incoming = new Map<string, { label?: string; enabled?: boolean }>();
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.code === 'string') {
      incoming.set(rec.code, {
        label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : undefined,
        enabled: typeof rec.enabled === 'boolean' ? rec.enabled : undefined,
      });
    }
  }

  return defaults.map((def) => {
    const match = incoming.get(def.code);
    return {
      ...def,
      label: match?.label ?? def.label,
      enabled: match?.enabled ?? def.enabled,
    };
  });
}

export function validateGymInfoPayload(payload: GymInfoUpdatePayload): string | null {
  const nameCheck = validateRequiredText(payload.name, 'Gym name', 2);
  if (!nameCheck.valid) {
    return nameCheck.error;
  }
  if (payload.name.trim().length > 100) {
    return 'Gym name must be 100 characters or fewer.';
  }

  const emailTrimmed = payload.email?.trim() || '';
  if (emailTrimmed) {
    const emailCheck = validateEmail(emailTrimmed);
    if (!emailCheck.valid) {
      return emailCheck.error;
    }
  }

  const phoneTrimmed = payload.contact_number?.trim() || '';
  if (phoneTrimmed) {
    const phoneCheck = validatePhone(phoneTrimmed);
    if (!phoneCheck.valid) {
      return phoneCheck.error;
    }
  }

  const currencyTrimmed = (payload.currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyTrimmed)) {
    return 'Currency must be a valid 3-letter ISO code (e.g., USD, PKR, EUR).';
  }

  const tzTrimmed = (payload.timezone || '').trim();
  if (!tzTrimmed || tzTrimmed.length < 2) {
    return 'Please choose a valid timezone.';
  }

  const websiteTrimmed = payload.businessProfile.website.trim();
  if (websiteTrimmed && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(websiteTrimmed)) {
    return 'Business website must start with http:// or https://.';
  }

  return null;
}

export function validateExpiryAlertConfig(config: ExpiryAlertConfig): string | null {
  const primary = Math.trunc(config.primaryDays);
  const secondary = Math.trunc(config.secondaryDays);

  if (!Number.isFinite(primary) || primary < 1 || primary > 90) {
    return 'Primary reminder window must be between 1 and 90 days.';
  }
  if (!Number.isFinite(secondary) || secondary <= primary || secondary > 180) {
    return 'Secondary reminder window must be greater than the primary window and at most 180 days.';
  }
  return null;
}

export function validateReceiptCustomization(settings: ReceiptCustomizationSettings): string | null {
  const prefix = settings.receiptPrefix.trim();
  if (!prefix || !/^[A-Za-z0-9-]{2,10}$/.test(prefix)) {
    return 'Receipt prefix must be 2–10 alphanumeric or hyphen characters.';
  }
  if (settings.headerSubtitle.trim().length > 120) {
    return 'Receipt subtitle must be 120 characters or fewer.';
  }
  if (settings.footerMessage.trim().length > 240) {
    return 'Receipt footer message must be 240 characters or fewer.';
  }
  return null;
}

export function validateDefaultMembershipSettings(settings: DefaultMembershipSettings): string | null {
  if (!Number.isFinite(settings.defaultDiscountAmount) || settings.defaultDiscountAmount < 0) {
    return 'Default discount amount cannot be negative.';
  }
  if (!Number.isInteger(settings.gracePeriodDays) || settings.gracePeriodDays < 0 || settings.gracePeriodDays > 60) {
    return 'Grace period must be between 0 and 60 days.';
  }
  return null;
}

export function validatePaymentMethodsSettings(items: PaymentMethodSettingItem[]): string | null {
  const enabledCount = items.filter((i) => i.enabled).length;
  if (enabledCount === 0) {
    return 'At least one payment method must remain enabled.';
  }
  for (const item of items) {
    if (!item.label.trim()) {
      return `Display label for payment method "${item.code}" cannot be empty.`;
    }
  }
  return null;
}

export function validateExpenseCategoriesSettings(items: ExpenseCategorySettingItem[]): string | null {
  const enabledCount = items.filter((i) => i.enabled).length;
  if (enabledCount === 0) {
    return 'At least one expense category must remain enabled.';
  }
  for (const item of items) {
    if (!item.label.trim()) {
      return `Display label for expense category "${item.code}" cannot be empty.`;
    }
  }
  return null;
}

export function validateOwnerProfilePayload(payload: OwnerProfileUpdatePayload): string | null {
  const nameCheck = validateRequiredText(payload.full_name, 'Full name', 2);
  if (!nameCheck.valid) {
    return nameCheck.error;
  }
  if (payload.full_name.trim().length > 100) {
    return 'Full name must be 100 characters or fewer.';
  }

  const phoneTrimmed = payload.phone?.trim() || '';
  if (phoneTrimmed) {
    const phoneCheck = validatePhone(phoneTrimmed);
    if (!phoneCheck.valid) {
      return phoneCheck.error;
    }
  }
  return null;
}

export function validatePasswordChangePayload(payload: PasswordChangePayload): string | null {
  const passCheck = validatePassword(payload.newPassword);
  if (!passCheck.valid) {
    return passCheck.error;
  }
  const confirmCheck = validateConfirmPassword(payload.newPassword, payload.confirmPassword);
  if (!confirmCheck.valid) {
    return confirmCheck.error;
  }
  return null;
}

export function formatActivityActionLabel(action: string): string {
  const normalized = (action || '').toLowerCase();
  const labels: Record<string, string> = {
    gym_info_updated: 'Gym Information Updated',
    gym_logo_updated: 'Gym Logo Updated',
    gym_logo_removed: 'Gym Logo Removed',
    app_settings_updated: 'Application Settings Updated',
    owner_profile_updated: 'Owner Profile Updated',
    owner_password_changed: 'Password Changed',
    password_reset_requested: 'Password Reset Requested',
    data_exported_csv: 'Data Exported (CSV)',
  };
  if (labels[normalized]) {
    return labels[normalized];
  }
  return action
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function filterActivityLogs(
  logs: ActivityLogRecord[],
  query: string,
  entityFilter: string
): ActivityLogRecord[] {
  const q = query.trim().toLowerCase();
  return logs.filter((log) => {
    if (entityFilter && entityFilter !== 'all' && log.entity_type !== entityFilter) {
      return false;
    }
    if (!q) return true;
    const hay = `${log.action} ${log.entity_type} ${log.description}`.toLowerCase();
    return hay.includes(q);
  });
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildMembersCsv(
  members: GymMemberRecord[],
  latestStatusByMember: Map<string, string> = new Map()
): string {
  const headers = [
    'Member ID',
    'Full Name',
    'Phone',
    'Email',
    'Gender',
    'Date of Birth',
    'Joining Date',
    'Account Status',
    'Latest Membership Status',
    'Emergency Contact',
    'Address',
    'Notes',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...members.map((m) =>
      [
        m.member_code || '',
        m.full_name,
        m.phone,
        m.email || '',
        m.gender || '',
        m.date_of_birth || '',
        m.joining_date,
        m.status,
        latestStatusByMember.get(m.id) || 'None',
        m.emergency_contact || '',
        m.address || '',
        m.notes || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}

export function buildComprehensiveReportCsv(
  organization: Pick<OrganizationRecord, 'name' | 'currency'>,
  report: ComprehensiveReportData,
  generatedAtIso = new Date().toISOString()
): string {
  const lines: string[] = [];

  lines.push(
    [
      'Section',
      'Metric / Period',
      `Value / Revenue (${organization.currency})`,
      `Secondary / Expenses (${organization.currency})`,
      `Net / Details`,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  lines.push(
    ['Metadata', 'Organization', organization.name, 'Generated At', generatedAtIso]
      .map(escapeCsvCell)
      .join(',')
  );
  lines.push(
    ['Financial Summary', 'Daily Revenue', report.financial.dailyRevenue.toFixed(2), '', '']
      .map(escapeCsvCell)
      .join(',')
  );
  lines.push(
    ['Financial Summary', 'Weekly Revenue', report.financial.weeklyRevenue.toFixed(2), '', '']
      .map(escapeCsvCell)
      .join(',')
  );
  lines.push(
    [
      'Financial Summary',
      'Current Month Revenue vs Expenses',
      report.financial.monthlyRevenue.toFixed(2),
      report.financial.monthlyExpenses.toFixed(2),
      report.financial.netProfit.toFixed(2),
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  lines.push(
    [
      'Financial Summary',
      'Annual Revenue vs Expenses',
      report.financial.annualRevenue.toFixed(2),
      report.financial.annualExpenses.toFixed(2),
      (report.financial.annualRevenue - report.financial.annualExpenses).toFixed(2),
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  lines.push(
    [
      'Membership Summary',
      'Active / Expired / Expiring Soon / New This Month',
      report.membership.activeCount,
      report.membership.expiredCount,
      `Expiring <=14d: ${report.membership.upcomingExpiryCount}; New: ${report.membership.newRegistrationsCount}`,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  lines.push(
    [
      'Attendance Summary',
      "Today / Monthly / Daily Avg",
      report.attendance.todaysAttendance,
      report.attendance.monthlyAttendance,
      `Avg check-ins/day: ${report.attendance.averageDailyCheckIns}`,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const row of report.statementRows) {
    lines.push(
      [
        'Monthly Statement',
        row.period,
        row.revenue.toFixed(2),
        row.expenses.toFixed(2),
        `Net: ${row.net.toFixed(2)}; Active Members: ${row.activeMembers}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  for (const plan of report.membership.planPopularity) {
    lines.push(
      [
        'Plan Popularity',
        plan.planName,
        plan.count,
        `${plan.revenueShare}%`,
        'Active Subscribers & Revenue Share',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return lines.join('\r\n');
}
