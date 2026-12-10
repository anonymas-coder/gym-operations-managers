import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Moon, RotateCcw, Save, Sun } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../../../components/ui';
import { useTheme } from '../../../../core/contexts/ThemeContext';
import { settingsService } from '../../services/settingsService';
import {
  createDefaultApplicationSettings,
  type DashboardDateRangePreference,
  type GymApplicationSettings,
} from '../../utils/settingsCalculations';

interface AppPreferencesSettingsPanelProps {
  organizationId: string;
  organizationName: string;
  currency: string;
  userId: string | null;
  initialSettings: GymApplicationSettings;
  onSettingsSaved: (nextSettings: GymApplicationSettings) => void;
}

export function AppPreferencesSettingsPanel({
  organizationId,
  organizationName,
  currency,
  userId,
  initialSettings,
  onSettingsSaved,
}: AppPreferencesSettingsPanelProps) {
  const { theme, setTheme } = useTheme();
  const [draft, setDraft] = useState<GymApplicationSettings>(initialSettings);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(initialSettings);
  }, [initialSettings]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSaving(true);

    const res = await settingsService.updateApplicationSettings(
      organizationId,
      userId,
      draft,
      'Application Preferences, Expiry Alerts, Receipts & Categories'
    );

    setIsSaving(false);

    if (!res.ok || !res.data) {
      setErrorMsg(res.error?.message || 'Unable to save application settings.');
      return;
    }

    setDraft(res.data);
    setSuccessMsg(
      'Application preferences saved. Expiry alerts, billing rules, receipts, and categories updated.'
    );
    onSettingsSaved(res.data);
  };

  const handleResetDefaults = () => {
    setDraft(createDefaultApplicationSettings());
    setErrorMsg(null);
    setSuccessMsg(
      'Form fields reset to recommended defaults. Click Save Application Settings to apply.'
    );
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* 1. Light & Dark Theme */}
      <Card>
        <CardHeader
          title="Workspace Appearance"
          description="Switch immediately between crisp daylight and low-glare dark mode across this device."
        />
        <CardContent>
          <div
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800"
            role="group"
            aria-label="Workspace color theme"
          >
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              Light Mode
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                theme === 'dark'
                  ? 'bg-slate-900 text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              Dark Mode
            </button>
          </div>
        </CardContent>
      </Card>

      {/* 2. Default Dashboard Preferences */}
      <Card>
        <CardHeader
          title="Default Dashboard Preferences"
          description="Choose default analytics date ranges and visible KPI/chart sections for your gym dashboard."
        />
        <CardContent className="space-y-4">
          <div className="max-w-sm">
            <FormSelect
              id="default-dashboard-range"
              label="Default Reporting Date Window"
              value={draft.dashboardPreferences.defaultDateRange}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  dashboardPreferences: {
                    ...prev.dashboardPreferences,
                    defaultDateRange: e.target.value as DashboardDateRangePreference,
                  },
                }))
              }
            >
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="ytd">Year to Date</option>
              <option value="all">All Time</option>
            </FormSelect>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {(
              [
                {
                  key: 'showRevenueCharts',
                  label: 'Show Monthly Revenue & Profit Charts',
                },
                {
                  key: 'showAttendanceTrend',
                  label: 'Show Daily Attendance Trend Chart',
                },
                {
                  key: 'showMembershipGrowth',
                  label: 'Show Membership Growth Chart',
                },
                {
                  key: 'showExpiryAlerts',
                  label: 'Show Membership Expiry Alerts Panel',
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={draft.dashboardPreferences[opt.key]}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      dashboardPreferences: {
                        ...prev.dashboardPreferences,
                        [opt.key]: e.target.checked,
                      },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-sm text-slate-700 dark:text-slate-200">
                  {opt.label}
                </span>
              </label>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 3. Expiry Reminders & Default Membership Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Membership Expiry Reminder Periods"
            description="Controls expiry alerts in Memberships and automated in-app expiry reminders."
          />
          <CardContent className="space-y-4">
            <FormInput
              id="expiry-primary-days"
              label="Urgent Reminder Window (Days Before Expiry)"
              type="number"
              min={1}
              max={90}
              value={draft.expiryReminderPeriods.primaryDays}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  expiryReminderPeriods: {
                    ...prev.expiryReminderPeriods,
                    primaryDays: Number(e.target.value || 1),
                  },
                }))
              }
              hint="Default: 7 days before membership expiration."
            />
            <FormInput
              id="expiry-secondary-days"
              label="Early Reminder Window (Days Before Expiry)"
              type="number"
              min={2}
              max={180}
              value={draft.expiryReminderPeriods.secondaryDays}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  expiryReminderPeriods: {
                    ...prev.expiryReminderPeriods,
                    secondaryDays: Number(e.target.value || 15),
                  },
                }))
              }
              hint="Must be greater than urgent window (default: 15 days)."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Default Membership & Fee Rules"
            description="Sets default billing rules, partial payment allowances, and expiration grace periods."
          />
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormInput
                id="default-discount-amount"
                label={`Default Discount (${currency})`}
                type="number"
                min={0}
                step="0.01"
                value={draft.defaultMembershipSettings.defaultDiscountAmount}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    defaultMembershipSettings: {
                      ...prev.defaultMembershipSettings,
                      defaultDiscountAmount: Number(e.target.value || 0),
                    },
                  }))
                }
              />
              <FormInput
                id="grace-period-days"
                label="Check-In Grace Period (Days)"
                type="number"
                min={0}
                max={60}
                value={draft.defaultMembershipSettings.gracePeriodDays}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    defaultMembershipSettings: {
                      ...prev.defaultMembershipSettings,
                      gracePeriodDays: Number(e.target.value || 0),
                    },
                  }))
                }
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.defaultMembershipSettings.allowPartialPayments}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      defaultMembershipSettings: {
                        ...prev.defaultMembershipSettings,
                        allowPartialPayments: e.target.checked,
                      },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-sm text-slate-700 dark:text-slate-200">
                  Allow partial / installment fee payments on memberships
                </span>
              </label>

              <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.defaultMembershipSettings.autoMarkExpired}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      defaultMembershipSettings: {
                        ...prev.defaultMembershipSettings,
                        autoMarkExpired: e.target.checked,
                      },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-sm text-slate-700 dark:text-slate-200">
                  Flag lapsed memberships as expired automatically
                </span>
              </label>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 4. Receipt Customization */}
      <Card>
        <CardHeader
          title="Receipt Customization"
          description="Configure official fee receipt prefixes, headings, footer disclosures, and visible details."
        />
        <CardContent className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormInput
                id="receipt-prefix"
                label="Receipt Number Prefix"
                value={draft.receiptCustomization.receiptPrefix}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    receiptCustomization: {
                      ...prev.receiptCustomization,
                      receiptPrefix: e.target.value.toUpperCase(),
                    },
                  }))
                }
                placeholder="RCP"
                hint="2–10 alphanumeric chars"
              />
              <FormInput
                id="receipt-subtitle"
                label="Receipt Header Subtitle"
                value={draft.receiptCustomization.headerSubtitle}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    receiptCustomization: {
                      ...prev.receiptCustomization,
                      headerSubtitle: e.target.value,
                    },
                  }))
                }
                placeholder="Official Membership Fee Receipt"
              />
            </div>

            <FormTextarea
              id="receipt-footer-message"
              label="Footer Message / Terms"
              value={draft.receiptCustomization.footerMessage}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  receiptCustomization: {
                    ...prev.receiptCustomization,
                    footerMessage: e.target.value,
                  },
                }))
              }
              placeholder="e.g., Fees are non-refundable after 7 days. Thank you for training with us!"
            />

            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  { key: 'showLogo', label: 'Show Gym Logo' },
                  { key: 'showAddress', label: 'Show Gym Address' },
                  { key: 'showTaxId', label: 'Show Tax / Reg ID' },
                  { key: 'showSignatureLine', label: 'Show Signature Line' },
                ] as const
              ).map((toggle) => (
                <label
                  key={toggle.key}
                  className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={draft.receiptCustomization[toggle.key]}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        receiptCustomization: {
                          ...prev.receiptCustomization,
                          [toggle.key]: e.target.checked,
                        },
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span>{toggle.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Live Receipt Layout Preview */}
          <div className="lg:col-span-5">
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Receipt Layout Preview
              </p>
              <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-slate-100">
                      {organizationName}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {draft.receiptCustomization.headerSubtitle ||
                        'Official Payment Receipt'}
                    </p>
                  </div>
                  <span className="font-mono-data font-semibold text-emerald-700 dark:text-emerald-400">
                    {draft.receiptCustomization.receiptPrefix || 'RCP'}-2026-001
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Sample Fee Paid</span>
                  <span className="font-mono-data font-semibold">
                    5,000.00 {currency}
                  </span>
                </div>
                {draft.receiptCustomization.footerMessage ? (
                  <p className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 italic">
                    {draft.receiptCustomization.footerMessage}
                  </p>
                ) : null}
                {draft.receiptCustomization.showSignatureLine ? (
                  <div className="pt-2 text-right text-[10px] text-slate-400">
                    ____________________ Authorized Signature
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 5. Payment Methods & Expense Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Accepted Payment Methods"
            description="Enable/disable payment channels and customize their display labels."
          />
          <CardContent className="space-y-3">
            {draft.paymentMethods.map((method, idx) => (
              <div
                key={method.code}
                className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800"
              >
                <input
                  id={`pm-enabled-${method.code}`}
                  type="checkbox"
                  checked={method.enabled}
                  aria-label={`Enable ${method.code} payment method`}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft((prev) => ({
                      ...prev,
                      paymentMethods: prev.paymentMethods.map((m, i) =>
                        i === idx ? { ...m, enabled: checked } : m
                      ),
                    }));
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 shrink-0"
                />
                <input
                  type="text"
                  value={method.label}
                  aria-label={`Label for ${method.code}`}
                  onChange={(e) => {
                    const label = e.target.value;
                    setDraft((prev) => ({
                      ...prev,
                      paymentMethods: prev.paymentMethods.map((m, i) =>
                        i === idx ? { ...m, label } : m
                      ),
                    }));
                  }}
                  className="flex-1 h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                />
                <span className="text-[11px] font-mono-data text-slate-400 shrink-0">
                  {method.code}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Operating Expense Categories"
            description="Manage active expense categories mapped to your PostgreSQL financial ledger."
          />
          <CardContent className="space-y-3">
            {draft.expenseCategories.map((cat, idx) => (
              <div
                key={cat.code}
                className="flex items-center gap-3 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800"
              >
                <input
                  id={`ec-enabled-${cat.code}`}
                  type="checkbox"
                  checked={cat.enabled}
                  aria-label={`Enable ${cat.code} expense category`}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft((prev) => ({
                      ...prev,
                      expenseCategories: prev.expenseCategories.map((c, i) =>
                        i === idx ? { ...c, enabled: checked } : c
                      ),
                    }));
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 shrink-0"
                />
                <input
                  type="text"
                  value={cat.label}
                  aria-label={`Label for ${cat.code}`}
                  onChange={(e) => {
                    const label = e.target.value;
                    setDraft((prev) => ({
                      ...prev,
                      expenseCategories: prev.expenseCategories.map((c, i) =>
                        i === idx ? { ...c, label } : c
                      ),
                    }));
                  }}
                  className="flex-1 h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                />
                <span className="text-[11px] font-mono-data text-slate-400 shrink-0">
                  {cat.code}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
        >
          {errorMsg}
        </div>
      ) : null}

      {successMsg ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button
          type="button"
          variant="secondary"
          size="md"
          leftIcon={<RotateCcw className="h-4 w-4" />}
          onClick={handleResetDefaults}
        >
          Reset to Defaults
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="md"
          isLoading={isSaving}
          leftIcon={<Save className="h-4 w-4" />}
        >
          Save Application Settings
        </Button>
      </div>
    </form>
  );
}
