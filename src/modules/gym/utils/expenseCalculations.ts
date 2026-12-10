import type { ExpenseCategory, ExpenseRecord, PaymentMethod } from '../../../core/types/database';
import { validatePositiveAmountCents, validateRequiredText } from '../../../core/validation/validators';
import { parseIsoDateParts, getTodayIsoDate } from './membershipCalculations';
import { extractLocalIsoDate, roundCurrency } from './paymentCalculations';

export interface ExpenseFormPayload {
  title: string;
  category: ExpenseCategory;
  amount: number;
  expense_date: string;
  payment_method: PaymentMethod;
  description?: string | null;
}

export interface ExpenseCategorySummary {
  category: ExpenseCategory;
  totalAmount: number;
  count: number;
}

export interface MonthlyExpenseTrend {
  monthKey: string; // YYYY-MM
  monthLabel: string; // e.g. Jan 2026
  totalAmount: number;
  count: number;
}

export interface ExpenseCsvRow {
  expenseDate: string;
  title: string;
  category: string;
  amount: number;
  paymentMethod: string;
  description: string;
  isSalaryPayroll: boolean;
}

const VALID_EXPENSE_CATEGORIES: ReadonlySet<ExpenseCategory> = new Set([
  'rent',
  'utilities',
  'equipment',
  'salaries',
  'maintenance',
  'marketing',
  'supplies',
  'other',
]);

const VALID_PAYMENT_METHODS: ReadonlySet<PaymentMethod> = new Set([
  'cash',
  'card',
  'bank_transfer',
  'upi',
  'online',
  'other',
]);

export function validateExpensePayload(payload: ExpenseFormPayload): string | null {
  const titleCheck = validateRequiredText(payload.title, 'Expense title');
  if (!titleCheck.valid) {
    return titleCheck.error;
  }

  if (!VALID_EXPENSE_CATEGORIES.has(payload.category)) {
    return 'Select a valid expense category.';
  }

  const cents = Math.round(Number(payload.amount || 0) * 100);
  const amountCheck = validatePositiveAmountCents(cents);
  if (!amountCheck.valid) {
    return amountCheck.error || 'Expense amount must be greater than zero.';
  }

  if (!parseIsoDateParts(payload.expense_date)) {
    return 'Expense date must be a valid date (YYYY-MM-DD).';
  }

  if (!VALID_PAYMENT_METHODS.has(payload.payment_method)) {
    return 'Select a valid payment method.';
  }

  return null;
}

export function computeExpenseMetrics(
  expenses: ExpenseRecord[],
  referenceDate: Date = new Date()
) {
  const todayIso = getTodayIsoDate(referenceDate);
  const currentMonthPrefix = todayIso.slice(0, 7); // YYYY-MM
  const currentYearPrefix = todayIso.slice(0, 4); // YYYY

  let todayTotal = 0;
  let monthTotal = 0;
  let annualTotal = 0;
  const categoryMap = new Map<ExpenseCategory, { total: number; count: number }>();

  for (const exp of expenses) {
    const expDate = extractLocalIsoDate(exp.expense_date);
    const amt = Number(exp.amount || 0);

    if (expDate.startsWith(currentYearPrefix)) {
      annualTotal += amt;
    }

    if (expDate.startsWith(currentMonthPrefix)) {
      monthTotal += amt;
    }

    if (expDate === todayIso) {
      todayTotal += amt;
    }

    const cat = exp.category || 'other';
    const existing = categoryMap.get(cat) || { total: 0, count: 0 };
    categoryMap.set(cat, {
      total: roundCurrency(existing.total + amt),
      count: existing.count + 1,
    });
  }

  const categoryBreakdown: ExpenseCategorySummary[] = Array.from(categoryMap.entries()).map(
    ([category, data]) => ({
      category,
      totalAmount: roundCurrency(data.total),
      count: data.count,
    })
  );

  categoryBreakdown.sort((a, b) => b.totalAmount - a.totalAmount);

  return {
    todayTotal: roundCurrency(todayTotal),
    monthTotal: roundCurrency(monthTotal),
    annualTotal: roundCurrency(annualTotal),
    categoryBreakdown,
  };
}

export function computeMonthlyExpenseTrends(
  expenses: ExpenseRecord[],
  limitMonths = 6
): MonthlyExpenseTrend[] {
  const map = new Map<string, { total: number; count: number }>();

  for (const exp of expenses) {
    const dateStr = extractLocalIsoDate(exp.expense_date);
    const monthKey = dateStr.slice(0, 7); // YYYY-MM
    if (!monthKey || monthKey.length < 7) continue;

    const amt = Number(exp.amount || 0);
    const existing = map.get(monthKey) || { total: 0, count: 0 };
    map.set(monthKey, {
      total: roundCurrency(existing.total + amt),
      count: existing.count + 1,
    });
  }

  const sortedKeys = Array.from(map.keys()).sort().slice(-limitMonths);

  return sortedKeys.map((key) => {
    const data = map.get(key)!;
    const [year, month] = key.split('-');
    const dateObj = new Date(Number(year), Number(month) - 1, 1);
    const monthLabel = dateObj.toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
    });

    return {
      monthKey: key,
      monthLabel,
      totalAmount: data.total,
      count: data.count,
    };
  });
}

export function formatExpensesCsv(expenses: ExpenseRecord[]): string {
  const headers = [
    'Expense Date',
    'Title',
    'Category',
    'Amount',
    'Payment Method',
    'Description',
    'Is Salary Payroll',
  ];

  const rows = expenses.map((exp) => [
    `"${extractLocalIsoDate(exp.expense_date)}"`,
    `"${(exp.title || '').replace(/"/g, '""')}"`,
    `"${exp.category}"`,
    exp.amount,
    `"${exp.payment_method}"`,
    `"${(exp.description || '').replace(/"/g, '""')}"`,
    exp.source_salary_payment_id ? 'Yes' : 'No',
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
