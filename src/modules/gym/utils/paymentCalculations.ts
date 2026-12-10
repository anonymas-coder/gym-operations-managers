import type {
  LocalSyncStatus,
  MembershipBalanceRecord,
  PaymentMethod,
  PaymentRecord,
  PaymentState,
  PaymentStatus,
} from '../../../core/types/database';
import { getTodayIsoDate } from './membershipCalculations';

export function isPaymentConfirmedSynced(
  payment: { local_sync_status?: LocalSyncStatus } | null | undefined
): boolean {
  if (!payment) return false;
  return !payment.local_sync_status || payment.local_sync_status === 'synced';
}

export interface ReceiptBalanceBreakdown {
  totalFee: number;
  discount: number;
  netFee: number;
  previousPaid: number;
  previousBalance: number;
  amountReceived: number;
  remainingBalance: number;
  resultingPaymentState: PaymentState;
}

export interface FinancialSummaryMetrics {
  collectedToday: number;
  collectedThisMonth: number;
  collectedFiltered: number;
  outstandingTotal: number;
  outstandingCount: number;
  partialCount: number;
  partialRemainingTotal: number;
  paidCount: number;
  unpaidCount: number;
}

export interface PaymentCsvRow {
  receiptNumber: string;
  paymentDate: string;
  memberName: string;
  memberCode: string;
  planName: string;
  paymentMethod: string;
  referenceNumber: string;
  paymentStatus: string;
  amount: number;
  previousBalance: number;
  remainingBalance: number;
  notes: string;
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(2));
}

export function computeMembershipPaymentState(
  netFee: number,
  totalCompletedPaid: number
): PaymentState {
  const safeNet = roundCurrency(Math.max(0, netFee));
  const safePaid = roundCurrency(Math.max(0, totalCompletedPaid));

  if (safeNet === 0) {
    return 'paid';
  }
  if (safePaid <= 0) {
    return 'unpaid';
  }
  if (safePaid >= safeNet) {
    return 'paid';
  }
  return 'partial';
}

export function calculateRemainingBalance(
  netFee: number,
  totalCompletedPaid: number
): number {
  const safeNet = roundCurrency(Math.max(0, netFee));
  const safePaid = roundCurrency(Math.max(0, totalCompletedPaid));
  return roundCurrency(Math.max(0, safeNet - safePaid));
}

export function extractLocalIsoDate(timestampOrDate: string): string {
  const trimmed = (timestampOrDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed.slice(0, 10);
  }
  return getTodayIsoDate(parsed);
}

export function isIncomeGeneratingStatus(status: PaymentStatus): boolean {
  return status === 'completed';
}

export function calculateReceiptBalances(
  totalFee: number,
  discount: number,
  membershipPayments: Array<
    Pick<
      PaymentRecord,
      'id' | 'amount' | 'payment_status' | 'payment_date' | 'created_at' | 'local_sync_status'
    >
  >,
  targetPaymentId: string
): ReceiptBalanceBreakdown {
  const safeTotal = roundCurrency(Math.max(0, Number(totalFee) || 0));
  const safeDiscount = roundCurrency(
    Math.max(0, Math.min(Number(discount) || 0, safeTotal))
  );
  const netFee = roundCurrency(Math.max(0, safeTotal - safeDiscount));

  const sorted = [...membershipPayments].sort((a, b) => {
    const dateDiff = a.payment_date.localeCompare(b.payment_date);
    if (dateDiff !== 0) return dateDiff;
    const createdDiff = a.created_at.localeCompare(b.created_at);
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });

  const target = sorted.find((p) => p.id === targetPaymentId);
  let previousPaid = 0;

  for (const entry of sorted) {
    if (entry.id === targetPaymentId) {
      break;
    }
    if (entry.payment_status === 'completed' && isPaymentConfirmedSynced(entry)) {
      previousPaid = roundCurrency(previousPaid + Number(entry.amount || 0));
    }
  }

  const previousBalance = calculateRemainingBalance(netFee, previousPaid);
  const targetAmount = target ? roundCurrency(Math.max(0, Number(target.amount) || 0)) : 0;
  const countsAsReceived = target
    ? isIncomeGeneratingStatus(target.payment_status) && isPaymentConfirmedSynced(target)
    : false;

  const amountReceived = countsAsReceived ? targetAmount : 0;
  const cumulativePaid = roundCurrency(previousPaid + amountReceived);
  const remainingBalance = calculateRemainingBalance(netFee, cumulativePaid);

  return {
    totalFee: safeTotal,
    discount: safeDiscount,
    netFee,
    previousPaid,
    previousBalance,
    amountReceived,
    remainingBalance,
    resultingPaymentState: computeMembershipPaymentState(netFee, cumulativePaid),
  };
}

export function computeFinancialSummary(
  payments: Array<
    Pick<PaymentRecord, 'amount' | 'payment_date' | 'payment_status' | 'local_sync_status'>
  >,
  balances: Array<Pick<MembershipBalanceRecord, 'status' | 'remaining_balance' | 'payment_state'>>,
  todayIso = getTodayIsoDate(),
  dateFrom?: string,
  dateTo?: string
): FinancialSummaryMetrics {
  const monthPrefix = todayIso.slice(0, 7);

  let collectedToday = 0;
  let collectedThisMonth = 0;
  let collectedFiltered = 0;

  for (const payment of payments) {
    if (!isIncomeGeneratingStatus(payment.payment_status) || !isPaymentConfirmedSynced(payment)) {
      continue;
    }
    const amount = Number(payment.amount || 0);
    const payDate = extractLocalIsoDate(payment.payment_date);

    if (payDate === todayIso) {
      collectedToday = roundCurrency(collectedToday + amount);
    }
    if (payDate.startsWith(monthPrefix)) {
      collectedThisMonth = roundCurrency(collectedThisMonth + amount);
    }

    const afterFrom = !dateFrom || payDate >= dateFrom;
    const beforeTo = !dateTo || payDate <= dateTo;
    if (afterFrom && beforeTo) {
      collectedFiltered = roundCurrency(collectedFiltered + amount);
    }
  }

  let outstandingTotal = 0;
  let outstandingCount = 0;
  let partialCount = 0;
  let partialRemainingTotal = 0;
  let paidCount = 0;
  let unpaidCount = 0;

  for (const balance of balances) {
    if (balance.status === 'cancelled') {
      continue;
    }
    const remaining = roundCurrency(Math.max(0, Number(balance.remaining_balance || 0)));

    if (remaining > 0) {
      outstandingTotal = roundCurrency(outstandingTotal + remaining);
      outstandingCount += 1;
    }

    if (balance.payment_state === 'partial') {
      partialCount += 1;
      partialRemainingTotal = roundCurrency(partialRemainingTotal + remaining);
    } else if (balance.payment_state === 'paid') {
      paidCount += 1;
    } else {
      unpaidCount += 1;
    }
  }

  return {
    collectedToday,
    collectedThisMonth,
    collectedFiltered,
    outstandingTotal,
    outstandingCount,
    partialCount,
    partialRemainingTotal,
    paidCount,
    unpaidCount,
  };
}

export function formatPaymentMethodLabel(method: PaymentMethod | string): string {
  switch (method) {
    case 'cash':
      return 'Cash';
    case 'bank_transfer':
      return 'Bank Transfer';
    case 'card':
      return 'Card';
    case 'upi':
      return 'UPI';
    case 'online':
      return 'Online';
    case 'other':
      return 'Other';
    default:
      return method;
  }
}

export function formatPaymentStatusLabel(status: PaymentStatus | string): string {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'pending':
      return 'Pending';
    case 'failed':
      return 'Failed';
    case 'refunded':
      return 'Refunded';
    case 'voided':
      return 'Voided';
    default:
      return status;
  }
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildPaymentsCsv(
  rows: PaymentCsvRow[],
  currency = 'USD'
): string {
  const headers = [
    'Receipt Number',
    'Payment Date',
    'Member Name',
    'Member ID',
    'Membership Plan',
    'Payment Method',
    'Reference Number',
    'Status',
    `Amount (${currency})`,
    `Previous Balance (${currency})`,
    `Remaining Balance (${currency})`,
    'Notes',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [
        row.receiptNumber,
        row.paymentDate,
        row.memberName,
        row.memberCode,
        row.planName,
        row.paymentMethod,
        row.referenceNumber,
        row.paymentStatus,
        row.amount.toFixed(2),
        row.previousBalance.toFixed(2),
        row.remainingBalance.toFixed(2),
        row.notes,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}
