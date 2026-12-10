import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Download,
  Printer,
  Receipt,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import {
  Button,
  Card,
  DataTable,
  FilterDropdown,
  FormDialog,
  FormInput,
  PageHeader,
  StatCard,
  StatusText,
  type DataTableColumn,
  type SemanticTone,
} from '../../../components/ui';
import type { GymMemberRecord, PaymentState, PaymentStatus } from '../../../core/types/database';
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import { PaymentFormDialog } from '../components/PaymentFormDialog';
import { PaymentReceiptModal } from '../components/PaymentReceiptModal';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import { memberService } from '../services/memberService';
import {
  paymentService,
  type MembershipBalanceItem,
  type PaymentLedgerItem,
} from '../services/paymentService';
import { addDaysToIsoDate, getTodayIsoDate } from '../utils/membershipCalculations';
import {
  buildPaymentsCsv,
  computeFinancialSummary,
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  isPaymentConfirmedSynced,
} from '../utils/paymentCalculations';

function getPaymentStatusBadge(status: PaymentStatus): {
  label: string;
  tone: SemanticTone;
} {
  switch (status) {
    case 'completed':
      return { label: 'Completed', tone: 'success' };
    case 'pending':
      return { label: 'Pending', tone: 'warning' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'voided':
      return { label: 'Voided', tone: 'danger' };
    case 'refunded':
      return { label: 'Refunded', tone: 'neutral' };
  }
}

function getBalanceStateBadge(state: PaymentState): {
  label: string;
  tone: SemanticTone;
} {
  switch (state) {
    case 'paid':
      return { label: 'Paid', tone: 'success' };
    case 'partial':
      return { label: 'Partial', tone: 'warning' };
    case 'unpaid':
      return { label: 'Unpaid', tone: 'danger' };
  }
}

export function PaymentsPage() {
  const { activeOrganization } = useAuth();
  const organizationId = activeOrganization?.id ?? '';
  const currency = activeOrganization?.currency ?? 'USD';

  const [activeTab, setActiveTab] = useState<'ledger' | 'balances'>('ledger');
  const [payments, setPayments] = useState<PaymentLedgerItem[]>([]);
  const [balances, setBalances] = useState<MembershipBalanceItem[]>([]);
  const [members, setMembers] = useState<GymMemberRecord[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'month' | 'last30' | 'custom'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [balanceFilter, setBalanceFilter] = useState<'open' | 'unpaid' | 'partial' | 'paid' | 'all'>('open');

  // Modals
  const [paymentModalState, setPaymentModalState] = useState<{
    isOpen: boolean;
    memberId: string | null;
    membershipId: string | null;
  }>({
    isOpen: false,
    memberId: null,
    membershipId: null,
  });

  const [receiptPaymentId, setReceiptPaymentId] = useState<string | null>(null);

  const [voidingPayment, setVoidingPayment] = useState<PaymentLedgerItem | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [isVoiding, setIsVoiding] = useState(false);

  const liveSignal = useLocalTableSignal(
    ['payments', 'memberships', 'gym_members'],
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

      const [paymentsRes, balancesRes, membersRes] = await Promise.all([
        paymentService.listPayments(organizationId),
        paymentService.listMembershipBalances(organizationId),
        memberService.listMembers(organizationId),
      ]);

      if (!silent) {
        setIsLoading(false);
      }

      if (!paymentsRes.ok || !paymentsRes.data) {
        setLoadError(paymentsRes.error?.message || 'Unable to load payment records.');
        return;
      }
      if (!balancesRes.ok || !balancesRes.data) {
        setLoadError(balancesRes.error?.message || 'Unable to load membership balances.');
        return;
      }

      setPayments(paymentsRes.data);
      setBalances(balancesRes.data);
      if (membersRes.ok && membersRes.data) {
        setMembers(membersRes.data.map((m) => m.member));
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

  const effectiveDates = useMemo(() => {
    const today = getTodayIsoDate();
    if (datePreset === 'today') {
      return { from: today, to: today };
    }
    if (datePreset === 'month') {
      return { from: `${today.slice(0, 7)}-01`, to: today };
    }
    if (datePreset === 'last30') {
      return { from: addDaysToIsoDate(today, -30), to: today };
    }
    if (datePreset === 'custom') {
      return { from: dateFrom, to: dateTo };
    }
    return { from: '', to: '' };
  }, [datePreset, dateFrom, dateTo]);

  const summary = useMemo(
    () =>
      computeFinancialSummary(
        payments,
        balances,
        getTodayIsoDate(),
        effectiveDates.from || undefined,
        effectiveDates.to || undefined
      ),
    [payments, balances, effectiveDates]
  );

  const filteredPayments = useMemo(() => {
    return payments.filter((p) => {
      if (methodFilter !== 'all' && p.payment_method !== methodFilter) {
        return false;
      }
      if (statusFilter !== 'all' && p.payment_status !== statusFilter) {
        return false;
      }
      if (effectiveDates.from && p.paymentDateIso < effectiveDates.from) {
        return false;
      }
      if (effectiveDates.to && p.paymentDateIso > effectiveDates.to) {
        return false;
      }
      return true;
    });
  }, [payments, methodFilter, statusFilter, effectiveDates]);

  const filteredBalances = useMemo(() => {
    return balances.filter((b) => {
      if (b.status === 'cancelled') return false;
      if (balanceFilter === 'open') return b.remaining_balance > 0;
      if (balanceFilter === 'unpaid') return b.payment_state === 'unpaid';
      if (balanceFilter === 'partial') return b.payment_state === 'partial';
      if (balanceFilter === 'paid') return b.payment_state === 'paid';
      return true;
    });
  }, [balances, balanceFilter]);

  const unconfirmedPaymentsStats = useMemo(() => {
    let count = 0;
    let amount = 0;
    for (const p of payments) {
      if (
        p.payment_status === 'completed' &&
        !p.voided_at &&
        !isPaymentConfirmedSynced(p)
      ) {
        count += 1;
        amount += Number(p.amount || 0);
      }
    }
    return { count, amount };
  }, [payments]);

  const handleExportCsv = () => {
    const csv = buildPaymentsCsv(
      filteredPayments.map((p) => ({
        receiptNumber: p.receipt_number || p.id.slice(0, 8).toUpperCase(),
        paymentDate: p.paymentDateIso,
        memberName: p.memberName,
        memberCode: p.memberCode || '',
        planName: p.planName,
        paymentMethod: formatPaymentMethodLabel(p.payment_method),
        referenceNumber: p.reference_number || '',
        paymentStatus: formatPaymentStatusLabel(p.payment_status),
        amount: p.amount,
        previousBalance: p.receiptBreakdown.previousBalance,
        remainingBalance: p.receiptBreakdown.remainingBalance,
        notes: p.notes || '',
      })),
      currency
    );

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `atlasgym-payments-${getTodayIsoDate()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSubmitVoid = async (event: FormEvent) => {
    event.preventDefault();
    if (!organizationId || !voidingPayment) return;
    setVoidError(null);

    if (voidReason.trim().length < 3) {
      setVoidError('Enter an audit reason of at least 3 characters.');
      return;
    }

    setIsVoiding(true);
    const res = await paymentService.voidPayment(
      organizationId,
      voidingPayment.id,
      voidReason
    );
    setIsVoiding(false);

    if (!res.ok) {
      setVoidError(res.error?.message || 'Unable to void payment.');
      return;
    }

    setBannerNotice(
      `Voided receipt ${
        voidingPayment.receipt_number || voidingPayment.id.slice(0, 8)
      }. Record remains preserved in audit history.`
    );
    setVoidingPayment(null);
    setVoidReason('');
    await loadData();
  };

  const ledgerColumns: DataTableColumn<PaymentLedgerItem>[] = useMemo(
    () => [
      {
        key: 'receiptNumber',
        header: 'Receipt #',
        sortable: true,
        sortValue: (p) => p.receipt_number || p.id,
        render: (p) => (
          <span className="font-mono-data text-xs font-semibold text-slate-800 dark:text-slate-200">
            {p.receipt_number || `RCP-${p.id.slice(0, 6).toUpperCase()}`}
          </span>
        ),
      },
      {
        key: 'memberName',
        header: 'Member',
        sortable: true,
        sortValue: (p) => p.memberName.toLowerCase(),
        render: (p) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {p.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {p.memberCode || p.memberPhone}
            </p>
          </div>
        ),
      },
      {
        key: 'planName',
        header: 'Membership Plan',
        sortable: true,
        sortValue: (p) => p.planName.toLowerCase(),
        render: (p) => (
          <div>
            <p className="text-sm text-slate-800 dark:text-slate-200">{p.planName}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bal after: {formatCurrencyAmount(p.receiptBreakdown.remainingBalance, currency)}
            </p>
          </div>
        ),
      },
      {
        key: 'paymentDate',
        header: 'Date',
        sortable: true,
        sortValue: (p) => p.payment_date,
        render: (p) => (
          <span className="text-xs whitespace-nowrap">
            {formatIsoDate(p.payment_date)}
          </span>
        ),
      },
      {
        key: 'paymentMethod',
        header: 'Method',
        sortable: true,
        sortValue: (p) => p.payment_method,
        render: (p) => (
          <div>
            <span>{formatPaymentMethodLabel(p.payment_method)}</span>
            {p.reference_number ? (
              <span className="block text-[11px] font-mono-data text-slate-500">
                Ref: {p.reference_number}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        sortable: true,
        sortValue: (p) => p.amount,
        render: (p) => (
          <span
            className={`font-semibold ${
              p.payment_status === 'completed'
                ? 'text-slate-900 dark:text-slate-100'
                : 'line-through text-slate-400'
            }`}
          >
            {formatCurrencyAmount(p.amount, currency)}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        sortValue: (p) => p.payment_status,
        render: (p) => {
          const badge = getPaymentStatusBadge(p.payment_status);
          const syncState = p.local_sync_status;
          return (
            <div className="space-y-0.5">
              <StatusText label={badge.label} tone={badge.tone} />
              {syncState && syncState !== 'synced' ? (
                <span className="block text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                  {syncState === 'failed'
                    ? 'Sync Failed'
                    : syncState === 'conflict'
                      ? 'Sync Conflict'
                      : 'Pending Sync'}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (p) => (
          <div className="inline-flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setReceiptPaymentId(p.id)}
              aria-label={`View receipt for ${p.memberName}`}
              title="View / Print Receipt"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 dark:text-slate-400 dark:hover:text-emerald-400 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
            </button>
            {p.payment_status === 'completed' || p.payment_status === 'pending' ? (
              <button
                type="button"
                onClick={() => {
                  setVoidingPayment(p);
                  setVoidReason('');
                  setVoidError(null);
                }}
                aria-label={`Void payment for ${p.memberName}`}
                title="Void Payment (Audited)"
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

  const balanceColumns: DataTableColumn<MembershipBalanceItem>[] = useMemo(
    () => [
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (b) => b.memberName.toLowerCase(),
        render: (b) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {b.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {b.memberCode || b.memberPhone}
            </p>
          </div>
        ),
      },
      {
        key: 'plan',
        header: 'Membership Plan',
        sortable: true,
        sortValue: (b) => b.plan_name_snapshot.toLowerCase(),
        render: (b) => (
          <div>
            <p className="font-medium text-slate-800 dark:text-slate-200">
              {b.plan_name_snapshot}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatIsoDate(b.start_date)} → {formatIsoDate(b.expiry_date)}
            </p>
          </div>
        ),
      },
      {
        key: 'netFee',
        header: 'Total Fee',
        align: 'right',
        sortable: true,
        sortValue: (b) => b.net_fee,
        render: (b) => <span>{formatCurrencyAmount(b.net_fee, currency)}</span>,
      },
      {
        key: 'paidAmount',
        header: 'Paid',
        align: 'right',
        sortable: true,
        sortValue: (b) => b.paid_amount,
        render: (b) => (
          <div>
            <span className="text-emerald-700 dark:text-emerald-400">
              {formatCurrencyAmount(b.paid_amount, currency)}
            </span>
            {b.pending_local_amount && b.pending_local_amount > 0 ? (
              <span className="block text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Pending Sync: {formatCurrencyAmount(b.pending_local_amount, currency)}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'remainingBalance',
        header: 'Remaining',
        align: 'right',
        sortable: true,
        sortValue: (b) => b.remaining_balance,
        render: (b) => (
          <span
            className={
              b.remaining_balance > 0
                ? 'font-semibold text-amber-700 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }
          >
            {formatCurrencyAmount(b.remaining_balance, currency)}
          </span>
        ),
      },
      {
        key: 'paymentState',
        header: 'Payment Status',
        sortable: true,
        sortValue: (b) => b.payment_state,
        render: (b) => {
          const badge = getBalanceStateBadge(b.payment_state);
          return <StatusText label={badge.label} tone={badge.tone} />;
        },
      },
      {
        key: 'actions',
        header: 'Action',
        align: 'right',
        render: (b) =>
          b.remaining_balance > 0 && !b.memberDeleted ? (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Receipt className="h-3.5 w-3.5" />}
              onClick={() =>
                setPaymentModalState({
                  isOpen: true,
                  memberId: b.member_id,
                  membershipId: b.membership_id,
                })
              }
            >
              Collect Payment
            </Button>
          ) : (
            <span className="text-xs text-slate-400">
              {b.memberDeleted ? 'Archived' : 'Settled'}
            </span>
          ),
      },
    ],
    [currency]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees & Payments"
        description="Record full or partial fee payments, monitor outstanding balances, export reports, and print receipts."
        metadata={[activeOrganization?.name || 'Gym Organization', 'Immutable Ledger']}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="h-4 w-4" />}
              onClick={handleExportCsv}
              disabled={filteredPayments.length === 0}
            >
              Export CSV
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Receipt className="h-4 w-4" />}
              onClick={() =>
                setPaymentModalState({
                  isOpen: true,
                  memberId: null,
                  membershipId: null,
                })
              }
              disabled={!organizationId || balances.length === 0}
            >
              Record Payment
            </Button>
          </div>
        }
      />

      {/* 5 Financial Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label="Collected Today"
          value={formatCurrencyAmount(summary.collectedToday, currency)}
          contextText="Completed payments today"
          trend={summary.collectedToday > 0 ? 'up' : 'neutral'}
          icon={<DollarSign className="h-4 w-4" />}
        />
        <StatCard
          label="Collected This Month"
          value={formatCurrencyAmount(summary.collectedThisMonth, currency)}
          contextText={
            datePreset !== 'all'
              ? `Filtered: ${formatCurrencyAmount(summary.collectedFiltered, currency)}`
              : 'Month-to-date revenue'
          }
          trend={summary.collectedThisMonth > 0 ? 'up' : 'neutral'}
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatCard
          label="Outstanding Payments"
          value={formatCurrencyAmount(summary.outstandingTotal, currency)}
          contextText={`${summary.outstandingCount} open membership(s)`}
          trend={summary.outstandingTotal > 0 ? 'down' : 'neutral'}
          icon={<CreditCard className="h-4 w-4" />}
        />
        <StatCard
          label="Partial Payments"
          value={String(summary.partialCount)}
          contextText={`${formatCurrencyAmount(summary.partialRemainingTotal, currency)} remaining`}
          icon={<Receipt className="h-4 w-4" />}
        />
        <StatCard
          label="Fully Paid Plans"
          value={String(summary.paidCount)}
          contextText={`${summary.unpaidCount} unpaid plan(s)`}
          trend={summary.paidCount > 0 ? 'up' : 'neutral'}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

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

      {unconfirmedPaymentsStats.count > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-200"
        >
          <span>
            {unconfirmedPaymentsStats.count} local payment(s) totaling{' '}
            <strong className="font-mono-data tabular-nums">
              {formatCurrencyAmount(unconfirmedPaymentsStats.amount, currency)}
            </strong>{' '}
            marked <strong>Pending Sync</strong>. Queued local payments are excluded from confirmed revenue totals until verified by Supabase.
          </span>
        </div>
      ) : null}

      <div
        className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800"
        role="tablist"
        aria-label="Payment views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ledger'}
          onClick={() => setActiveTab('ledger')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            activeTab === 'ledger'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          All Payments ({payments.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'balances'}
          onClick={() => setActiveTab('balances')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            activeTab === 'balances'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          Outstanding Balances ({summary.outstandingCount})
        </button>
      </div>

      <Card>
        {activeTab === 'ledger' ? (
          <DataTable
            rows={filteredPayments}
            columns={ledgerColumns}
            getRowKey={(p) => p.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={() => void loadData(false)}
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Search by receipt #, ref #, member, or plan..."
            searchFilter={(p, q) =>
              (p.receipt_number || '').toLowerCase().includes(q) ||
              (p.reference_number || '').toLowerCase().includes(q) ||
              p.memberName.toLowerCase().includes(q) ||
              (p.memberCode || '').toLowerCase().includes(q) ||
              p.planName.toLowerCase().includes(q)
            }
            filterSlot={
              <div className="flex flex-wrap items-center gap-2">
                <FilterDropdown
                  id="payment-date-preset"
                  label="Filter by date range"
                  value={datePreset}
                  onChange={(v) =>
                    setDatePreset(
                      v as 'all' | 'today' | 'month' | 'last30' | 'custom'
                    )
                  }
                  options={[
                    { value: 'all', label: 'All Dates' },
                    { value: 'today', label: 'Today' },
                    { value: 'month', label: 'This Month' },
                    { value: 'last30', label: 'Last 30 Days' },
                    { value: 'custom', label: 'Custom Range' },
                  ]}
                />
                {datePreset === 'custom' ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      aria-label="From date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
                    />
                    <span className="text-xs text-slate-400">to</span>
                    <input
                      type="date"
                      aria-label="To date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
                    />
                  </div>
                ) : null}
                <FilterDropdown
                  id="payment-method-filter"
                  label="Filter by payment method"
                  value={methodFilter}
                  onChange={setMethodFilter}
                  options={[
                    { value: 'all', label: 'All Methods' },
                    { value: 'cash', label: 'Cash' },
                    { value: 'bank_transfer', label: 'Bank Transfer' },
                    { value: 'card', label: 'Card' },
                    { value: 'upi', label: 'UPI' },
                    { value: 'online', label: 'Online' },
                    { value: 'other', label: 'Other' },
                  ]}
                />
                <FilterDropdown
                  id="payment-status-filter"
                  label="Filter by payment status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: 'all', label: 'All Statuses' },
                    { value: 'completed', label: 'Completed' },
                    { value: 'pending', label: 'Pending' },
                    { value: 'failed', label: 'Failed' },
                    { value: 'voided', label: 'Voided' },
                  ]}
                />
              </div>
            }
            emptyTitle="No payment transactions yet"
            emptyDescription="Record full or partial membership payments to build your financial ledger and generate receipts."
            emptyActionLabel={balances.length > 0 ? 'Record Payment' : undefined}
            onEmptyAction={
              balances.length > 0
                ? () =>
                    setPaymentModalState({
                      isOpen: true,
                      memberId: null,
                      membershipId: null,
                    })
                : undefined
            }
          />
        ) : (
          <DataTable
            rows={filteredBalances}
            columns={balanceColumns}
            getRowKey={(b) => b.membership_id}
            isLoading={isLoading}
            error={loadError}
            onRetry={loadData}
            searchPlaceholder="Search members or plans..."
            searchFilter={(b, q) =>
              b.memberName.toLowerCase().includes(q) ||
              (b.memberCode || '').toLowerCase().includes(q) ||
              b.plan_name_snapshot.toLowerCase().includes(q)
            }
            filterSlot={
              <FilterDropdown
                id="balance-state-filter"
                label="Filter by balance status"
                value={balanceFilter}
                onChange={(v) =>
                  setBalanceFilter(
                    v as 'open' | 'unpaid' | 'partial' | 'paid' | 'all'
                  )
                }
                options={[
                  { value: 'open', label: 'Outstanding (Unpaid & Partial)' },
                  { value: 'unpaid', label: 'Unpaid Only' },
                  { value: 'partial', label: 'Partial Only' },
                  { value: 'paid', label: 'Fully Paid' },
                  { value: 'all', label: 'All Memberships' },
                ]}
              />
            }
            emptyTitle="No memberships matching filter"
            emptyDescription="Assign a membership plan to a member to track fee collection and balances."
          />
        )}
      </Card>

      {organizationId ? (
        <>
          <PaymentFormDialog
            isOpen={paymentModalState.isOpen}
            onClose={() =>
              setPaymentModalState({
                isOpen: false,
                memberId: null,
                membershipId: null,
              })
            }
            organizationId={organizationId}
            currency={currency}
            members={members}
            balances={balances}
            preselectedMemberId={paymentModalState.memberId}
            preselectedMembershipId={paymentModalState.membershipId}
            onRecorded={(newPaymentId) => {
              setBannerNotice('Payment recorded in ledger. Receipt ready to print.');
              setReceiptPaymentId(newPaymentId);
              void loadData();
            }}
          />

          <PaymentReceiptModal
            isOpen={Boolean(receiptPaymentId)}
            onClose={() => setReceiptPaymentId(null)}
            organizationId={organizationId}
            paymentId={receiptPaymentId}
          />

          <FormDialog
            isOpen={Boolean(voidingPayment)}
            onClose={() => setVoidingPayment(null)}
            onSubmit={handleSubmitVoid}
            title="Void Payment Record (Audited)"
            description={
              voidingPayment
                ? `Receipt ${
                    voidingPayment.receipt_number || voidingPayment.id.slice(0, 8)
                  } (${formatCurrencyAmount(
                    voidingPayment.amount,
                    currency
                  )}) will remain in audit history as Voided and will no longer count toward received income.`
                : ''
            }
            submitLabel="Confirm Void"
            isSubmitting={isVoiding}
            formError={voidError}
            maxWidthClass="max-w-md"
          >
            <FormInput
              id="void-reason-input"
              label="Audit Reason *"
              placeholder="e.g., Duplicate entry or bounced bank transfer"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              required
            />
          </FormDialog>
        </>
      ) : null}
    </div>
  );
}
