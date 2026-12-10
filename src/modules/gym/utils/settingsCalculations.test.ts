import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActivityLogRecord, GymMemberRecord } from '../../../core/types/database';
import {
  buildComprehensiveReportCsv,
  buildMembersCsv,
  createDefaultApplicationSettings,
  filterActivityLogs,
  formatActivityActionLabel,
  normalizeOrganizationSettings,
  SETTING_KEYS,
  validateDefaultMembershipSettings,
  validateExpenseCategoriesSettings,
  validateExpiryAlertConfig,
  validateGymInfoPayload,
  validateOwnerProfilePayload,
  validatePasswordChangePayload,
  validatePaymentMethodsSettings,
  validateReceiptCustomization,
} from './settingsCalculations';

test('normalizeOrganizationSettings merges persisted keys with defaults cleanly', () => {
  const normalized = normalizeOrganizationSettings([
    {
      setting_key: SETTING_KEYS.EXPIRY_REMINDER_PERIODS,
      setting_value: { days: 5, secondary_days: 20 },
    },
    {
      setting_key: SETTING_KEYS.BILLING_RULES,
      setting_value: { allow_partial_payments: false },
    },
    {
      setting_key: SETTING_KEYS.RECEIPT_CUSTOMIZATION,
      setting_value: {
        receiptPrefix: 'FIT',
        footerMessage: 'Stay strong!',
        showTaxId: true,
      },
    },
    {
      setting_key: SETTING_KEYS.DASHBOARD_PREFERENCES,
      setting_value: {
        defaultDateRange: '90d',
        showExpiryAlerts: false,
      },
    },
  ]);

  assert.equal(normalized.expiryReminderPeriods.primaryDays, 5);
  assert.equal(normalized.expiryReminderPeriods.secondaryDays, 20);
  assert.equal(normalized.defaultMembershipSettings.allowPartialPayments, false);
  assert.equal(normalized.receiptCustomization.receiptPrefix, 'FIT');
  assert.equal(normalized.receiptCustomization.footerMessage, 'Stay strong!');
  assert.equal(normalized.receiptCustomization.showTaxId, true);
  assert.equal(normalized.dashboardPreferences.defaultDateRange, '90d');
  assert.equal(normalized.dashboardPreferences.showExpiryAlerts, false);
  assert.equal(normalized.paymentMethods.length, 6);
  assert.equal(normalized.expenseCategories.length, 8);
});

test('validateGymInfoPayload validates required name, ISO currency, email, phone, and website', () => {
  const defaults = createDefaultApplicationSettings();

  assert.match(
    validateGymInfoPayload({
      name: ' ',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      businessProfile: defaults.businessProfile,
    }) ?? '',
    /Gym name/i
  );

  assert.match(
    validateGymInfoPayload({
      name: 'Iron Forge Gym',
      currency: 'US',
      timezone: 'UTC',
      businessProfile: defaults.businessProfile,
    }) ?? '',
    /3-letter ISO/i
  );

  assert.match(
    validateGymInfoPayload({
      name: 'Iron Forge Gym',
      email: 'bad-email',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      businessProfile: defaults.businessProfile,
    }) ?? '',
    /valid email/i
  );

  assert.match(
    validateGymInfoPayload({
      name: 'Iron Forge Gym',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      businessProfile: { ...defaults.businessProfile, website: 'ftp://invalid.com' },
    }) ?? '',
    /http:\/\/ or https:\/\//i
  );

  assert.equal(
    validateGymInfoPayload({
      name: 'Iron Forge Gym',
      email: 'owner@ironforge.pk',
      contact_number: '+92 300 1234567',
      address: 'Lahore',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      businessProfile: { ...defaults.businessProfile, website: 'https://ironforge.pk' },
    }),
    null
  );
});

test('validateExpiryAlertConfig and membership/receipt/payment/expense validators enforce bounds', () => {
  assert.match(
    validateExpiryAlertConfig({ primaryDays: 0, secondaryDays: 10 }) ?? '',
    /between 1 and 90/i
  );
  assert.match(
    validateExpiryAlertConfig({ primaryDays: 14, secondaryDays: 14 }) ?? '',
    /greater than the primary window/i
  );
  assert.equal(validateExpiryAlertConfig({ primaryDays: 7, secondaryDays: 15 }), null);

  assert.match(
    validateReceiptCustomization({
      ...createDefaultApplicationSettings().receiptCustomization,
      receiptPrefix: '!',
    }) ?? '',
    /2–10 alphanumeric/i
  );

  assert.match(
    validateDefaultMembershipSettings({
      allowPartialPayments: true,
      defaultDiscountAmount: -5,
      gracePeriodDays: 3,
      autoMarkExpired: true,
    }) ?? '',
    /cannot be negative/i
  );

  const allDisabledMethods = createDefaultApplicationSettings().paymentMethods.map((m) => ({
    ...m,
    enabled: false,
  }));
  assert.match(validatePaymentMethodsSettings(allDisabledMethods) ?? '', /At least one/i);

  const emptyCategoryLabel = createDefaultApplicationSettings().expenseCategories.map((c, idx) =>
    idx === 0 ? { ...c, label: '   ' } : c
  );
  assert.match(validateExpenseCategoriesSettings(emptyCategoryLabel) ?? '', /cannot be empty/i);
});

test('owner profile and password change validators check names, phones, length, and confirmation', () => {
  assert.match(validateOwnerProfilePayload({ full_name: 'A' }) ?? '', /at least 2/i);
  assert.match(validateOwnerProfilePayload({ full_name: 'Zara Khan', phone: '12' }) ?? '', /phone/i);
  assert.equal(validateOwnerProfilePayload({ full_name: 'Zara Khan', phone: '+92 301 5551234' }), null);

  assert.match(
    validatePasswordChangePayload({ newPassword: 'short', confirmPassword: 'short' }) ?? '',
    /at least 8/i
  );
  assert.match(
    validatePasswordChangePayload({ newPassword: 'StrongPassword1', confirmPassword: 'DifferentPassword2' }) ?? '',
    /do not match/i
  );
  assert.equal(
    validatePasswordChangePayload({ newPassword: 'StrongPassword1', confirmPassword: 'StrongPassword1' }),
    null
  );
});

test('buildMembersCsv and buildComprehensiveReportCsv format headers and escape commas and quotes cleanly', () => {
  const members: GymMemberRecord[] = [
    {
      id: 'm1',
      organization_id: 'org1',
      member_code: 'GYM-001',
      full_name: 'Ali, "The Rock" Raza',
      phone: '+923001112233',
      email: 'ali@example.com',
      gender: 'male',
      date_of_birth: '1994-03-15',
      address: 'Block B, Gulberg',
      photo_url: null,
      emergency_contact: '03009998877',
      joining_date: '2026-01-10',
      status: 'active',
      notes: 'Line 1\nLine 2',
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
      deleted_at: null,
    },
  ];
  const csv = buildMembersCsv(members, new Map([['m1', 'active']]));
  assert.match(csv, /Member ID,Full Name,Phone/);
  assert.match(csv, /"Ali, ""The Rock"" Raza"/);
  assert.match(csv, /"Line 1\nLine 2"/);

  const reportCsv = buildComprehensiveReportCsv(
    { name: 'Iron Forge', currency: 'PKR' },
    {
      dateRange: '30d',
      financial: {
        dailyRevenue: 5000,
        weeklyRevenue: 15000,
        monthlyRevenue: 120000,
        annualRevenue: 950000,
        monthlyExpenses: 45000,
        annualExpenses: 400000,
        netProfit: 75000,
        rangeRevenue: 120000,
        rangeExpenses: 45000,
        rangeNetProfit: 75000,
      },
      membership: {
        activeCount: 42,
        expiredCount: 5,
        upcomingExpiryCount: 3,
        newRegistrationsCount: 6,
        planPopularity: [{ planName: 'Monthly', count: 30, revenueShare: 72.5 }],
      },
      attendance: {
        todaysAttendance: 18,
        monthlyAttendance: 410,
        rangeAttendance: 410,
        averageDailyCheckIns: 14,
        frequentAttendees: [],
        absentMembers: [],
      },
      statementRows: [
        { period: 'Nov 2026', revenue: 120000, expenses: 45000, net: 75000, activeMembers: 42 },
      ],
    },
    '2026-12-10T00:00:00Z'
  );

  assert.match(reportCsv, /Value \/ Revenue \(PKR\)/);
  assert.match(reportCsv, /Iron Forge/);
  assert.match(reportCsv, /Monthly Statement,Nov 2026,120000\.00,45000\.00/);
});

test('filterActivityLogs and formatActivityActionLabel work accurately', () => {
  assert.equal(formatActivityActionLabel('gym_info_updated'), 'Gym Information Updated');
  const logs: ActivityLogRecord[] = [
    {
      id: 'l1',
      organization_id: 'o1',
      user_id: 'u1',
      action: 'gym_info_updated',
      entity_type: 'organization',
      entity_id: 'o1',
      description: 'Updated currency to PKR and timezone to Asia/Karachi',
      metadata: {},
      created_at: '2026-12-09T10:00:00Z',
    },
    {
      id: 'l2',
      organization_id: 'o1',
      user_id: 'u1',
      action: 'owner_password_changed',
      entity_type: 'owner_account',
      entity_id: 'u1',
      description: 'Owner updated login password',
      metadata: {},
      created_at: '2026-12-09T11:00:00Z',
    },
  ];

  assert.equal(filterActivityLogs(logs, '', 'all').length, 2);
  assert.equal(filterActivityLogs(logs, '', 'owner_account').length, 1);
  assert.equal(filterActivityLogs(logs, 'PKR', 'all').length, 1);
});
