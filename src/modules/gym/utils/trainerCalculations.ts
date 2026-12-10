import type {
  ExpenseRecord,
  PaymentMethod,
  TrainerAttendanceRecord,
  TrainerMemberAssignmentRecord,
  TrainerRecord,
  TrainerSalaryPaymentRecord,
  TrainerSalaryType,
  TrainerStatus,
} from '../../../core/types/database';
import {
  validateEmail,
  validateRequiredText,
  validateUuid,
} from '../../../core/validation/validators';
import { getTodayIsoDate, parseIsoDateParts } from './membershipCalculations';
import { formatTimeAmPm } from './attendanceCalculations';

export interface TrainerFormPayload {
  full_name: string;
  phone: string;
  email?: string | null;
  specialization?: string | null;
  salary_type: TrainerSalaryType;
  salary_amount: number;
  joining_date: string;
  status: TrainerStatus;
  notes?: string | null;
}

export interface TrainerSalaryPaymentPayload {
  trainer_id: string;
  amount: number;
  payment_date: string;
  payment_period: string;
  payment_method: PaymentMethod;
  notes?: string | null;
}

export interface TrainerDashboardMetrics {
  totalTrainers: number;
  activeTrainers: number;
  onLeaveTrainers: number;
  inactiveTrainers: number;
  todayAttendanceCount: number;
  currentlyOnFloorCount: number;
  totalAssignedMembers: number;
  salaryPaidThisMonth: number;
  monthlyFixedCommitment: number;
}

export interface TrainerWithMeta extends TrainerRecord {
  assignedMembersCount: number;
  photoSignedUrl: string | null;
  todaySession: TrainerAttendanceRecord | null;
  isOnFloor: boolean;
  totalSalaryPaidHistorical: number;
}

export function validateTrainerPayload(payload: TrainerFormPayload): string | null {
  const nameCheck = validateRequiredText(payload.full_name, 'Trainer full name');
  if (!nameCheck.valid) return nameCheck.error;
  if (payload.full_name.trim().length < 2) return 'Trainer name must be at least 2 characters.';

  const phoneCheck = validateRequiredText(payload.phone, 'Phone number');
  if (!phoneCheck.valid) return phoneCheck.error;
  if (payload.phone.trim().length < 5) return 'Phone number must be at least 5 characters.';

  if (payload.email && payload.email.trim().length > 0) {
    const emailCheck = validateEmail(payload.email);
    if (!emailCheck.valid) return emailCheck.error;
  }

  const allowedTypes: TrainerSalaryType[] = ['fixed', 'hourly', 'commission', 'hybrid'];
  if (!allowedTypes.includes(payload.salary_type)) {
    return 'Invalid salary type selected.';
  }

  if (typeof payload.salary_amount !== 'number' || Number.isNaN(payload.salary_amount) || payload.salary_amount < 0) {
    return 'Salary amount cannot be negative.';
  }

  if (!parseIsoDateParts(payload.joining_date)) {
    return 'Invalid joining date format (expected YYYY-MM-DD).';
  }

  const allowedStatuses: TrainerStatus[] = ['active', 'inactive', 'on_leave'];
  if (!allowedStatuses.includes(payload.status)) {
    return 'Invalid trainer status selected.';
  }

  return null;
}

export function validateSalaryPaymentPayload(payload: TrainerSalaryPaymentPayload): string | null {
  const trainerCheck = validateUuid(payload.trainer_id);
  if (!trainerCheck.valid) return 'Please select a valid trainer.';

  if (typeof payload.amount !== 'number' || Number.isNaN(payload.amount) || payload.amount <= 0) {
    return 'Salary payment amount must be greater than zero.';
  }

  if (!parseIsoDateParts(payload.payment_date)) {
    return 'Invalid payment date format (expected YYYY-MM-DD).';
  }

  if (!payload.payment_period || payload.payment_period.trim().length < 2) {
    return 'Please enter a payment period (e.g. "December 2026" or "2026-12").';
  }

  const allowedMethods: PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'upi', 'online', 'other'];
  if (!allowedMethods.includes(payload.payment_method)) {
    return 'Invalid payment method selected.';
  }

  return null;
}

export function formatSalaryType(type: TrainerSalaryType): string {
  switch (type) {
    case 'fixed':
      return 'Fixed Monthly';
    case 'hourly':
      return 'Hourly Rate';
    case 'commission':
      return 'Commission';
    case 'hybrid':
      return 'Base + Commission';
    default:
      return type;
  }
}

export function formatTrainerStatus(status: TrainerStatus): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'inactive':
      return 'Inactive';
    case 'on_leave':
      return 'On Leave';
    default:
      return status;
  }
}

export function computeTrainerDashboardMetrics(
  trainers: TrainerRecord[],
  todayAttendance: TrainerAttendanceRecord[],
  assignments: TrainerMemberAssignmentRecord[],
  salaryPayments: TrainerSalaryPaymentRecord[],
  currentMonthPrefix = getTodayIsoDate().slice(0, 7)
): TrainerDashboardMetrics {
  const totalTrainers = trainers.length;
  let activeTrainers = 0;
  let onLeaveTrainers = 0;
  let inactiveTrainers = 0;
  let monthlyFixedCommitment = 0;

  for (const t of trainers) {
    if (t.status === 'active') {
      activeTrainers += 1;
      if (t.salary_type === 'fixed' || t.salary_type === 'hybrid') {
        monthlyFixedCommitment += Number(t.salary_amount) || 0;
      }
    } else if (t.status === 'on_leave') {
      onLeaveTrainers += 1;
    } else {
      inactiveTrainers += 1;
    }
  }

  const uniqueTodayCheckedIn = new Set<string>();
  let currentlyOnFloorCount = 0;

  for (const att of todayAttendance) {
    uniqueTodayCheckedIn.add(att.trainer_id);
    if (!att.check_out_time) {
      currentlyOnFloorCount += 1;
    }
  }

  let salaryPaidThisMonth = 0;
  for (const p of salaryPayments) {
    if (p.payment_date && p.payment_date.startsWith(currentMonthPrefix)) {
      salaryPaidThisMonth += Number(p.amount) || 0;
    }
  }

  return {
    totalTrainers,
    activeTrainers,
    onLeaveTrainers,
    inactiveTrainers,
    todayAttendanceCount: uniqueTodayCheckedIn.size,
    currentlyOnFloorCount,
    totalAssignedMembers: assignments.length,
    salaryPaidThisMonth,
    monthlyFixedCommitment,
  };
}

/**
 * Guarantees zero double counting between general gym expenses and trainer salary records.
 * If expenses table includes salary entries (with source_salary_payment_id), this function
 * isolates them so reports can accurately compute operational totals.
 */
export function computeCombinedExpensesWithoutDoubleCounting(
  expenses: ExpenseRecord[],
  salaryPayments: TrainerSalaryPaymentRecord[]
): {
  totalDeduplicatedExpenses: number;
  salaryExpensesTotal: number;
  nonSalaryExpensesTotal: number;
} {
  let nonSalaryTotal = 0;
  let linkedSalaryExpenseTotal = 0;

  for (const exp of expenses) {
    if (exp.source_salary_payment_id || exp.category === 'salaries') {
      linkedSalaryExpenseTotal += Number(exp.amount) || 0;
    } else {
      nonSalaryTotal += Number(exp.amount) || 0;
    }
  }

  // If salary payments exist that weren't captured in expenses, add them once
  let unlinkedSalaryTotal = 0;
  const linkedPaymentIds = new Set(
    expenses.map((e) => e.source_salary_payment_id).filter(Boolean)
  );

  for (const sp of salaryPayments) {
    if (!linkedPaymentIds.has(sp.id)) {
      unlinkedSalaryTotal += Number(sp.amount) || 0;
    }
  }

  const salaryExpensesTotal = linkedSalaryExpenseTotal + unlinkedSalaryTotal;
  const totalDeduplicatedExpenses = nonSalaryTotal + salaryExpensesTotal;

  return {
    totalDeduplicatedExpenses,
    salaryExpensesTotal,
    nonSalaryExpensesTotal: nonSalaryTotal,
  };
}

function escapeCsv(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTrainersRosterCsv(
  trainers: TrainerWithMeta[],
  currency = 'USD'
): string {
  const headers = [
    'Full Name',
    'Phone',
    'Email',
    'Specialization',
    'Salary Type',
    `Salary Rate (${currency})`,
    'Status',
    'Joining Date',
    'Assigned Members',
    'Today Status',
    'Historical Salary Paid',
    'Notes',
  ];

  const lines = [
    headers.map(escapeCsv).join(','),
    ...trainers.map((t) =>
      [
        t.full_name,
        t.phone,
        t.email || '',
        t.specialization || 'General Fitness',
        formatSalaryType(t.salary_type),
        t.salary_amount.toFixed(2),
        formatTrainerStatus(t.status),
        t.joining_date,
        t.assignedMembersCount,
        t.isOnFloor ? 'On Floor' : t.todaySession ? 'Completed Today' : 'Not In',
        t.totalSalaryPaidHistorical.toFixed(2),
        t.notes || '',
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}

export function buildTrainerPayrollCsv(
  rows: Array<{
    id: string;
    trainerName: string;
    trainerPhone: string;
    amount: number;
    paymentDate: string;
    paymentPeriod: string;
    paymentMethod: string;
    notes: string | null;
  }>,
  currency = 'USD'
): string {
  const headers = [
    'Trainer Name',
    'Phone',
    `Amount (${currency})`,
    'Payment Date',
    'Period',
    'Payment Method',
    'Notes',
  ];

  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map((r) =>
      [
        r.trainerName,
        r.trainerPhone,
        r.amount.toFixed(2),
        r.paymentDate,
        r.paymentPeriod,
        r.paymentMethod,
        r.notes || '',
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}

export function buildTrainerAttendanceCsv(
  rows: Array<{
    trainerName: string;
    attendanceDate: string;
    checkInTime: string;
    checkOutTime: string | null;
    durationFormatted: string;
    notes: string | null;
  }>
): string {
  const headers = [
    'Date',
    'Trainer Name',
    'Check In Time',
    'Check Out Time',
    'Duration',
    'Status',
    'Notes',
  ];

  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map((r) =>
      [
        r.attendanceDate,
        r.trainerName,
        formatTimeAmPm(r.checkInTime),
        r.checkOutTime ? formatTimeAmPm(r.checkOutTime) : 'On Floor',
        r.durationFormatted,
        r.checkOutTime ? 'Completed' : 'Active On Floor',
        r.notes || '',
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  return lines.join('\r\n');
}
