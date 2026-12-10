import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Eye,
  Plus,
  Power,
  RefreshCw,
  Settings2,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import {
  Button,
  Card,
  ConfirmationDialog,
  DataTable,
  FilterDropdown,
  FormDialog,
  FormInput,
  Modal,
  PageHeader,
  StatCard,
  StatusText,
  type DataTableColumn,
  type SemanticTone,
} from '../../../components/ui';
import type {
  GymMemberRecord,
  MembershipPlanRecord,
  MembershipStatus,
} from '../../../core/types/database';
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import { MembershipFormDialog } from '../components/MembershipFormDialog';
import { PlanFormDialog } from '../components/PlanFormDialog';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import { memberService } from '../services/memberService';
import {
  membershipService,
  type MembershipWithMember,
} from '../services/membershipService';
import {
  categorizeExpiryAlerts,
  DEFAULT_EXPIRY_ALERT_CONFIG,
  type CategorizedExpiryItem,
  type ExpiryAlertConfig,
} from '../utils/membershipCalculations';

function getMembershipBadge(status: MembershipStatus): {
  label: string;
  tone: SemanticTone;
} {
  switch (status) {
    case 'active':
      return { label: 'Active', tone: 'success' };
    case 'upcoming':
      return { label: 'Upcoming', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'danger' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'frozen':
      return { label: 'Frozen', tone: 'warning' };
    case 'pending':
      return { label: 'Pending', tone: 'warning' };
  }
}

type ExpiryAlertRow = CategorizedExpiryItem<MembershipWithMember> & {
  bucketLabel: string;
  bucketTone: SemanticTone;
};

export function MembershipsPage() {
  const { activeOrganization } = useAuth();
  const organizationId = activeOrganization?.id ?? '';
  const currency = activeOrganization?.currency ?? 'USD';

  const [activeTab, setActiveTab] = useState<'plans' | 'memberships' | 'alerts'>('plans');
  const [plans, setPlans] = useState<MembershipPlanRecord[]>([]);
  const [memberships, setMemberships] = useState<MembershipWithMember[]>([]);
  const [members, setMembers] = useState<GymMemberRecord[]>([]);
  const [alertConfig, setAlertConfig] = useState<ExpiryAlertConfig>(
    DEFAULT_EXPIRY_ALERT_CONFIG
  );

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSeedingDefaults, setIsSeedingDefaults] = useState(false);

  // Filters
  const [planStatusFilter, setPlanStatusFilter] = useState('all');
  const [membershipStatusFilter, setMembershipStatusFilter] = useState('all');
  const [alertBucketFilter, setAlertBucketFilter] = useState('all');

  // Plan dialogs
  const [isPlanDialogOpen, setIsPlanDialogOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<MembershipPlanRecord | null>(null);
  const [viewingPlan, setViewingPlan] = useState<MembershipPlanRecord | null>(null);

  // Membership assignment/renewal dialog
  const [membershipDialog, setMembershipDialog] = useState<{
    isOpen: boolean;
    renewingMembership: MembershipWithMember | null;
  }>({
    isOpen: false,
    renewingMembership: null,
  });

  // Cancel confirmation
  const [cancellingMembership, setCancellingMembership] =
    useState<MembershipWithMember | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // Expiry reminder settings dialog
  const [isAlertSettingsOpen, setIsAlertSettingsOpen] = useState(false);
  const [primaryDaysInput, setPrimaryDaysInput] = useState('7');
  const [secondaryDaysInput, setSecondaryDaysInput] = useState('15');
  const [alertSettingsError, setAlertSettingsError] = useState<string | null>(null);
  const [isSavingAlertSettings, setIsSavingAlertSettings] = useState(false);

  const liveSignal = useLocalTableSignal(
    [
      'membership_plans',
      'memberships',
      'gym_members',
      'payments',
      'organization_settings',
    ],
    organizationId
  );

  const loadData = useCallback(
    async (silent = false) => {
      if (!organizationId) {
        setIsLoading(false);
        return;
      }

      if (!silent) {
        setIsLoading(true);
      }
      setLoadError(null);

      const [plansRes, membershipsRes, membersRes, alertCfgRes] = await Promise.all([
        membershipService.listPlans(organizationId),
        membershipService.listMemberships(organizationId),
        memberService.listMembers(organizationId),
        membershipService.getExpiryAlertConfig(organizationId),
      ]);

      if (!silent) {
        setIsLoading(false);
      }

      if (!plansRes.ok || !plansRes.data) {
        setLoadError(plansRes.error?.message || 'Unable to load membership plans.');
        return;
      }
      if (!membershipsRes.ok || !membershipsRes.data) {
        setLoadError(membershipsRes.error?.message || 'Unable to load memberships.');
        return;
      }

      setPlans(plansRes.data);
      setMemberships(membershipsRes.data);
      if (membersRes.ok && membersRes.data) {
        setMembers(membersRes.data.map((item) => item.member));
      }
      if (alertCfgRes.ok && alertCfgRes.data) {
        setAlertConfig(alertCfgRes.data);
      }
    },
    [organizationId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadData(true);
    }
  }, [liveSignal, loadData]);

  const planEnrollmentCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of memberships) {
      if (m.computedStatus === 'active' || m.computedStatus === 'upcoming') {
        map.set(m.plan_id, (map.get(m.plan_id) ?? 0) + 1);
      }
    }
    return map;
  }, [memberships]);

  const filteredPlans = useMemo(() => {
    if (planStatusFilter === 'active') return plans.filter((p) => p.is_active);
    if (planStatusFilter === 'inactive') return plans.filter((p) => !p.is_active);
    return plans;
  }, [plans, planStatusFilter]);

  const filteredMemberships = useMemo(() => {
    if (membershipStatusFilter === 'all') return memberships;
    return memberships.filter((m) => m.computedStatus === membershipStatusFilter);
  }, [memberships, membershipStatusFilter]);

  const categorizedAlerts = useMemo(
    () => categorizeExpiryAlerts(memberships, alertConfig),
    [memberships, alertConfig]
  );

  const combinedAlertRows = useMemo<ExpiryAlertRow[]>(() => {
    const primaryRows: ExpiryAlertRow[] = categorizedAlerts.expiringPrimary.map((item) => ({
      ...item,
      bucketLabel:
        item.daysRemaining === 0
          ? 'Expires today'
          : `In ${item.daysRemaining} day${item.daysRemaining === 1 ? '' : 's'}`,
      bucketTone: 'warning',
    }));
    const secondaryRows: ExpiryAlertRow[] = categorizedAlerts.expiringSecondary.map((item) => ({
      ...item,
      bucketLabel: `In ${item.daysRemaining} days`,
      bucketTone: 'neutral',
    }));
    const expiredRows: ExpiryAlertRow[] = categorizedAlerts.expired.map((item) => ({
      ...item,
      bucketLabel: `Expired ${Math.abs(item.daysRemaining)} day${
        Math.abs(item.daysRemaining) === 1 ? '' : 's'
      } ago`,
      bucketTone: 'danger',
    }));

    if (alertBucketFilter === 'primary') return primaryRows;
    if (alertBucketFilter === 'secondary') return secondaryRows;
    if (alertBucketFilter === 'expired') return expiredRows;
    return [...primaryRows, ...secondaryRows, ...expiredRows];
  }, [categorizedAlerts, alertBucketFilter]);

  const totalAlertsCount =
    categorizedAlerts.expiringPrimary.length +
    categorizedAlerts.expiringSecondary.length +
    categorizedAlerts.expired.length;

  const handleSeedDefaultPlans = async () => {
    if (!organizationId) return;
    setActionError(null);
    setBannerNotice(null);
    setIsSeedingDefaults(true);
    const res = await membershipService.seedDefaultPlans(organizationId);
    setIsSeedingDefaults(false);

    if (!res.ok || !res.data) {
      setActionError(res.error?.message || 'Unable to create default plans.');
      return;
    }

    setPlans(res.data);
    setBannerNotice(
      'Default gym plans (Monthly 30d, 3 Months 90d, 6 Months 180d, Yearly 365d) are ready.'
    );
  };

  const handleTogglePlanActive = async (plan: MembershipPlanRecord) => {
    if (!organizationId) return;
    setActionError(null);
    const res = await membershipService.togglePlanActive(
      organizationId,
      plan.id,
      !plan.is_active
    );
    if (!res.ok) {
      setActionError(res.error?.message || 'Unable to change plan status.');
      return;
    }
    setBannerNotice(
      `${plan.plan_name} is now ${!plan.is_active ? 'active' : 'inactive'}.`
    );
    await loadData();
  };

  const handleConfirmCancelMembership = async () => {
    if (!organizationId || !cancellingMembership) return;
    setIsCancelling(true);
    setActionError(null);
    const res = await membershipService.cancelMembership(
      organizationId,
      cancellingMembership.id,
      'Cancelled by gym owner'
    );
    setIsCancelling(false);

    if (!res.ok) {
      setActionError(res.error?.message || 'Unable to cancel membership.');
      setCancellingMembership(null);
      return;
    }

    setBannerNotice(
      `Cancelled ${cancellingMembership.plan_name_snapshot} for ${cancellingMembership.memberName}.`
    );
    setCancellingMembership(null);
    await loadData();
  };

  const handleOpenAlertSettings = () => {
    setPrimaryDaysInput(String(alertConfig.primaryDays));
    setSecondaryDaysInput(String(alertConfig.secondaryDays));
    setAlertSettingsError(null);
    setIsAlertSettingsOpen(true);
  };

  const handleSaveAlertSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!organizationId) return;
    setAlertSettingsError(null);

    const primaryDays = Number.parseInt(primaryDaysInput, 10);
    const secondaryDays = Number.parseInt(secondaryDaysInput, 10);

    setIsSavingAlertSettings(true);
    const res = await membershipService.saveExpiryAlertConfig(organizationId, {
      primaryDays,
      secondaryDays,
    });
    setIsSavingAlertSettings(false);

    if (!res.ok || !res.data) {
      setAlertSettingsError(res.error?.message || 'Unable to save reminder settings.');
      return;
    }

    setAlertConfig(res.data);
    setIsAlertSettingsOpen(false);
    setBannerNotice(
      `Updated expiry alert windows to ${res.data.primaryDays} days and ${res.data.secondaryDays} days.`
    );
  };

  const planColumns: DataTableColumn<MembershipPlanRecord>[] = useMemo(
    () => [
      {
        key: 'planName',
        header: 'Plan Name',
        sortable: true,
        sortValue: (p) => p.plan_name.toLowerCase(),
        render: (p) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {p.plan_name}
            </p>
            {p.description ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                {p.description}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        key: 'duration',
        header: 'Duration',
        align: 'right',
        sortable: true,
        sortValue: (p) => p.duration_days,
        render: (p) => <span>{p.duration_days} days</span>,
      },
      {
        key: 'price',
        header: 'Price',
        align: 'right',
        sortable: true,
        sortValue: (p) => Number(p.price),
        render: (p) => (
          <span className="font-medium text-slate-900 dark:text-slate-100">
            {formatCurrencyAmount(p.price, currency)}
          </span>
        ),
      },
      {
        key: 'enrolled',
        header: 'Active Members',
        align: 'right',
        sortable: true,
        sortValue: (p) => planEnrollmentCounts.get(p.id) ?? 0,
        render: (p) => <span>{planEnrollmentCounts.get(p.id) ?? 0}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        sortValue: (p) => (p.is_active ? 'active' : 'inactive'),
        render: (p) => (
          <StatusText
            label={p.is_active ? 'Active' : 'Inactive'}
            tone={p.is_active ? 'success' : 'neutral'}
          />
        ),
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (p) => (
          <div className="inline-flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setViewingPlan(p)}
              aria-label={`View details for ${p.plan_name}`}
              title="View Plan Details"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingPlan(p);
                setIsPlanDialogOpen(true);
              }}
              aria-label={`Edit ${p.plan_name}`}
              title="Edit Plan"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 dark:text-slate-400 dark:hover:text-emerald-400 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer"
            >
              <Edit3 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void handleTogglePlanActive(p)}
              aria-label={`${p.is_active ? 'Deactivate' : 'Activate'} ${p.plan_name}`}
              title={p.is_active ? 'Deactivate Plan' : 'Activate Plan'}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 dark:text-slate-400 dark:hover:text-amber-400 dark:hover:bg-amber-950/50 transition-colors cursor-pointer"
            >
              <Power className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ),
      },
    ],
    [currency, planEnrollmentCounts]
  );

  const membershipColumns: DataTableColumn<MembershipWithMember>[] = useMemo(
    () => [
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (m) => m.memberName.toLowerCase(),
        render: (m) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {m.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {m.memberCode || m.memberPhone}
              {m.memberDeleted ? ' · Archived' : ''}
            </p>
          </div>
        ),
      },
      {
        key: 'plan',
        header: 'Plan',
        sortable: true,
        sortValue: (m) => m.plan_name_snapshot.toLowerCase(),
        render: (m) => (
          <div>
            <p className="font-medium text-slate-800 dark:text-slate-200">
              {m.plan_name_snapshot}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {m.duration_days_snapshot} days
              {m.renewed_from_membership_id ? ' · Renewal' : ''}
            </p>
          </div>
        ),
      },
      {
        key: 'startDate',
        header: 'Start Date',
        sortable: true,
        sortValue: (m) => m.start_date,
        render: (m) => (
          <span className="text-xs whitespace-nowrap">{formatIsoDate(m.start_date)}</span>
        ),
      },
      {
        key: 'expiryDate',
        header: 'Expiry Date',
        sortable: true,
        sortValue: (m) => m.expiry_date,
        render: (m) => (
          <span className="text-xs whitespace-nowrap">{formatIsoDate(m.expiry_date)}</span>
        ),
      },
      {
        key: 'netFee',
        header: 'Net Fee',
        align: 'right',
        sortable: true,
        sortValue: (m) => m.netFee,
        render: (m) => <span>{formatCurrencyAmount(m.netFee, currency)}</span>,
      },
      {
        key: 'balance',
        header: 'Balance',
        align: 'right',
        sortable: true,
        sortValue: (m) => m.remainingBalance,
        render: (m) => (
          <span
            className={
              m.remainingBalance > 0
                ? 'text-amber-700 dark:text-amber-400 font-medium'
                : 'text-emerald-700 dark:text-emerald-400'
            }
          >
            {formatCurrencyAmount(m.remainingBalance, currency)}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        sortValue: (m) => m.computedStatus,
        render: (m) => {
          const badge = getMembershipBadge(m.computedStatus);
          return <StatusText label={badge.label} tone={badge.tone} />;
        },
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (m) => (
          <div className="inline-flex items-center justify-end gap-1">
            {!m.memberDeleted ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() =>
                  setMembershipDialog({
                    isOpen: true,
                    renewingMembership: m,
                  })
                }
              >
                Renew
              </Button>
            ) : null}
            {m.computedStatus !== 'cancelled' && m.computedStatus !== 'expired' ? (
              <button
                type="button"
                onClick={() => setCancellingMembership(m)}
                aria-label={`Cancel membership for ${m.memberName}`}
                title="Cancel Membership"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ),
      },
    ],
    [currency]
  );

  const alertColumns: DataTableColumn<ExpiryAlertRow>[] = useMemo(
    () => [
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (r) => r.membership.memberName.toLowerCase(),
        render: (r) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {r.membership.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {r.membership.memberCode || '—'} · {r.membership.memberPhone}
            </p>
          </div>
        ),
      },
      {
        key: 'plan',
        header: 'Plan',
        sortable: true,
        sortValue: (r) => r.membership.plan_name_snapshot.toLowerCase(),
        render: (r) => <span>{r.membership.plan_name_snapshot}</span>,
      },
      {
        key: 'expiryDate',
        header: 'Expiry Date',
        sortable: true,
        sortValue: (r) => r.membership.expiry_date,
        render: (r) => (
          <span className="text-xs whitespace-nowrap">
            {formatIsoDate(r.membership.expiry_date)}
          </span>
        ),
      },
      {
        key: 'alertWindow',
        header: 'Alert Status',
        sortable: true,
        sortValue: (r) => r.daysRemaining,
        render: (r) => (
          <StatusText label={r.bucketLabel} tone={r.bucketTone} />
        ),
      },
      {
        key: 'actions',
        header: 'Action',
        align: 'right',
        render: (r) =>
          !r.membership.memberDeleted ? (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() =>
                setMembershipDialog({
                  isOpen: true,
                  renewingMembership: r.membership,
                })
              }
            >
              Renew Now
            </Button>
          ) : (
            <span className="text-xs text-slate-400">Archived</span>
          ),
      },
    ],
    []
  );

  const activeMembershipsCount = useMemo(
    () => memberships.filter((m) => m.computedStatus === 'active').length,
    [memberships]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Memberships & Plans"
        description="Configure membership tiers, assign subscriptions, preserve renewal history, and monitor expiry alerts."
        metadata={[
          activeOrganization?.name || 'Gym Organization',
          `${plans.length} Plans`,
          `${activeMembershipsCount} Active`,
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {plans.length === 0 ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Sparkles className="h-4 w-4" />}
                isLoading={isSeedingDefaults}
                onClick={handleSeedDefaultPlans}
                disabled={!organizationId}
              >
                Load Default Plans
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => {
                setEditingPlan(null);
                setIsPlanDialogOpen(true);
              }}
              disabled={!organizationId}
            >
              Create Plan
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<CalendarClock className="h-4 w-4" />}
              onClick={() =>
                setMembershipDialog({
                  isOpen: true,
                  renewingMembership: null,
                })
              }
              disabled={!organizationId || plans.length === 0 || members.length === 0}
            >
              Assign Membership
            </Button>
          </div>
        }
      />

      {bannerNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bannerNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="text-xs font-medium underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-medium underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800"
          role="tablist"
          aria-label="Membership view switcher"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'plans'}
            onClick={() => setActiveTab('plans')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'plans'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Membership Plans ({plans.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'memberships'}
            onClick={() => setActiveTab('memberships')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'memberships'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Member Memberships ({memberships.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'alerts'}
            onClick={() => setActiveTab('alerts')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'alerts'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Expiry Alerts ({totalAlertsCount})
          </button>
        </div>

        {activeTab === 'alerts' ? (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Settings2 className="h-4 w-4" />}
            onClick={handleOpenAlertSettings}
          >
            Configure Alert Windows ({alertConfig.primaryDays}d /{' '}
            {alertConfig.secondaryDays}d)
          </Button>
        ) : null}
      </div>

      {activeTab === 'alerts' ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard
            label={`Expiring Within ${alertConfig.primaryDays} Days`}
            value={String(categorizedAlerts.expiringPrimary.length)}
            contextText="Immediate renewal priority"
            trend={categorizedAlerts.expiringPrimary.length > 0 ? 'down' : 'neutral'}
            icon={<AlertTriangle className="h-4 w-4" />}
          />
          <StatCard
            label={`Expiring Within ${alertConfig.secondaryDays} Days`}
            value={String(categorizedAlerts.expiringSecondary.length)}
            contextText={`Days ${alertConfig.primaryDays + 1}–${alertConfig.secondaryDays} window`}
            icon={<CalendarClock className="h-4 w-4" />}
          />
          <StatCard
            label="Already Expired"
            value={String(categorizedAlerts.expired.length)}
            contextText="Unrenewed expired memberships"
            trend={categorizedAlerts.expired.length > 0 ? 'down' : 'neutral'}
            icon={<Ban className="h-4 w-4" />}
          />
        </div>
      ) : null}

      <Card>
        {activeTab === 'plans' ? (
          <DataTable
            rows={filteredPlans}
            columns={planColumns}
            getRowKey={(p) => p.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={() => void loadData(false)}
            searchPlaceholder="Search plans by name or description..."
            searchFilter={(p, q) =>
              p.plan_name.toLowerCase().includes(q) ||
              (p.description || '').toLowerCase().includes(q)
            }
            filterSlot={
              <FilterDropdown
                id="plan-status-filter"
                label="Filter plans by status"
                value={planStatusFilter}
                onChange={setPlanStatusFilter}
                options={[
                  { value: 'all', label: 'All Plans' },
                  { value: 'active', label: 'Active Only' },
                  { value: 'inactive', label: 'Inactive Only' },
                ]}
              />
            }
            toolbarSlot={
              plans.length > 0 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Sparkles className="h-3.5 w-3.5" />}
                  isLoading={isSeedingDefaults}
                  onClick={handleSeedDefaultPlans}
                >
                  Ensure Default Plans
                </Button>
              ) : undefined
            }
            emptyTitle="No membership plans configured"
            emptyDescription="Load the standard Monthly, 3 Months, 6 Months, and Yearly plans or create a custom plan."
            emptyActionLabel="Load Default Plans"
            onEmptyAction={handleSeedDefaultPlans}
          />
        ) : activeTab === 'memberships' ? (
          <DataTable
            rows={filteredMemberships}
            columns={membershipColumns}
            getRowKey={(m) => m.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={loadData}
            searchPlaceholder="Search by member, ID, phone, or plan..."
            searchFilter={(m, q) =>
              m.memberName.toLowerCase().includes(q) ||
              (m.memberCode || '').toLowerCase().includes(q) ||
              m.memberPhone.toLowerCase().includes(q) ||
              m.plan_name_snapshot.toLowerCase().includes(q)
            }
            filterSlot={
              <FilterDropdown
                id="membership-status-filter"
                label="Filter memberships by status"
                value={membershipStatusFilter}
                onChange={setMembershipStatusFilter}
                options={[
                  { value: 'all', label: 'All Statuses' },
                  { value: 'active', label: 'Active' },
                  { value: 'upcoming', label: 'Upcoming' },
                  { value: 'expired', label: 'Expired' },
                  { value: 'cancelled', label: 'Cancelled' },
                ]}
              />
            }
            emptyTitle="No member memberships yet"
            emptyDescription="Assign a membership plan to a member to track validity, renewals, and balances."
            emptyActionLabel={
              plans.length > 0 && members.length > 0 ? 'Assign Membership' : undefined
            }
            onEmptyAction={
              plans.length > 0 && members.length > 0
                ? () =>
                    setMembershipDialog({
                      isOpen: true,
                      renewingMembership: null,
                    })
                : undefined
            }
          />
        ) : (
          <DataTable
            rows={combinedAlertRows}
            columns={alertColumns}
            getRowKey={(r) => r.membership.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={loadData}
            searchPlaceholder="Search expiring members..."
            searchFilter={(r, q) =>
              r.membership.memberName.toLowerCase().includes(q) ||
              (r.membership.memberCode || '').toLowerCase().includes(q) ||
              r.membership.plan_name_snapshot.toLowerCase().includes(q)
            }
            filterSlot={
              <FilterDropdown
                id="expiry-alert-filter"
                label="Filter expiry alerts"
                value={alertBucketFilter}
                onChange={setAlertBucketFilter}
                options={[
                  { value: 'all', label: 'All Alerts' },
                  {
                    value: 'primary',
                    label: `Within ${alertConfig.primaryDays} Days`,
                  },
                  {
                    value: 'secondary',
                    label: `Within ${alertConfig.secondaryDays} Days`,
                  },
                  { value: 'expired', label: 'Already Expired' },
                ]}
              />
            }
            emptyTitle="No expiry alerts right now"
            emptyDescription={`No memberships are expiring within ${alertConfig.secondaryDays} days or awaiting renewal.`}
          />
        )}
      </Card>

      {organizationId ? (
        <>
          <PlanFormDialog
            isOpen={isPlanDialogOpen}
            onClose={() => setIsPlanDialogOpen(false)}
            organizationId={organizationId}
            currency={currency}
            initialPlan={editingPlan}
            onSaved={(savedPlan) => {
              setBannerNotice(
                editingPlan
                  ? `Updated plan ${savedPlan.plan_name}.`
                  : `Created membership plan ${savedPlan.plan_name}.`
              );
              void loadData();
            }}
          />

          <Modal
            isOpen={Boolean(viewingPlan)}
            onClose={() => setViewingPlan(null)}
            title={viewingPlan?.plan_name || 'Plan Details'}
            description="Membership plan configuration and enrollment summary"
            maxWidthClass="max-w-md"
            footer={
              viewingPlan ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setViewingPlan(null)}
                  >
                    Close
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                    onClick={() => {
                      const target = viewingPlan;
                      setViewingPlan(null);
                      setEditingPlan(target);
                      setIsPlanDialogOpen(true);
                    }}
                  >
                    Edit Plan
                  </Button>
                </>
              ) : undefined
            }
          >
            {viewingPlan ? (
              <dl className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500 dark:text-slate-400">Status</dt>
                  <dd>
                    <StatusText
                      label={viewingPlan.is_active ? 'Active' : 'Inactive'}
                      tone={viewingPlan.is_active ? 'success' : 'neutral'}
                    />
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500 dark:text-slate-400">Duration</dt>
                  <dd className="font-medium">{viewingPlan.duration_days} days</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500 dark:text-slate-400">Price</dt>
                  <dd className="font-semibold font-mono-data">
                    {formatCurrencyAmount(viewingPlan.price, currency)}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-500 dark:text-slate-400">
                    Active Enrollments
                  </dt>
                  <dd className="font-medium">
                    {planEnrollmentCounts.get(viewingPlan.id) ?? 0} member(s)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400 mb-1">
                    Description
                  </dt>
                  <dd className="text-slate-800 dark:text-slate-200">
                    {viewingPlan.description || 'No description provided.'}
                  </dd>
                </div>
              </dl>
            ) : null}
          </Modal>

          <MembershipFormDialog
            isOpen={membershipDialog.isOpen}
            onClose={() =>
              setMembershipDialog({
                isOpen: false,
                renewingMembership: null,
              })
            }
            organizationId={organizationId}
            currency={currency}
            members={members}
            plans={plans}
            renewingMembership={membershipDialog.renewingMembership}
            onSaved={() => {
              setBannerNotice(
                membershipDialog.renewingMembership
                  ? 'Membership renewed cleanly with previous record preserved.'
                  : 'Membership assigned to member.'
              );
              void loadData();
            }}
          />

          <ConfirmationDialog
            isOpen={Boolean(cancellingMembership)}
            onClose={() => setCancellingMembership(null)}
            onConfirm={handleConfirmCancelMembership}
            title="Cancel Membership"
            description={
              cancellingMembership
                ? `Cancel ${cancellingMembership.plan_name_snapshot} for ${cancellingMembership.memberName}? The record and any completed payments remain preserved in history.`
                : ''
            }
            confirmLabel="Cancel Membership"
            variant="danger"
            isLoading={isCancelling}
          />

          <FormDialog
            isOpen={isAlertSettingsOpen}
            onClose={() => setIsAlertSettingsOpen(false)}
            onSubmit={handleSaveAlertSettings}
            title="Configure Expiry Alert Windows"
            description="Customize reminder thresholds stored in your gym organization settings."
            submitLabel="Save Thresholds"
            isSubmitting={isSavingAlertSettings}
            formError={alertSettingsError}
            maxWidthClass="max-w-md"
          >
            <FormInput
              id="alert-primary-days"
              label="Primary Alert Window (Days) *"
              type="number"
              min="1"
              max="90"
              value={primaryDaysInput}
              onChange={(e) => setPrimaryDaysInput(e.target.value)}
              hint="Default: 7 days before expiry."
              required
            />
            <FormInput
              id="alert-secondary-days"
              label="Secondary Alert Window (Days) *"
              type="number"
              min="2"
              max="180"
              value={secondaryDaysInput}
              onChange={(e) => setSecondaryDaysInput(e.target.value)}
              hint="Must be greater than primary window. Default: 15 days."
              required
            />
          </FormDialog>
        </>
      ) : null}
    </div>
  );
}
