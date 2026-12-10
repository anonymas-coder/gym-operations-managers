import test from 'node:test';
import assert from 'node:assert';
import {
  validateExpensePayload,
  computeExpenseMetrics,
  computeMonthlyExpenseTrends,
  formatExpensesCsv,
  type ExpenseFormPayload,
} from './expenseCalculations';
import type { ExpenseRecord } from '../../../core/types/database';

test('validateExpensePayload checks valid and invalid expense data', () => {
  const validPayload: ExpenseFormPayload = {
    title: 'Monthly Electricity Bill',
    category: 'utilities',
    amount: 350.0,
    expense_date: '2026-06-15',
    payment_method: 'bank_transfer',
    description: 'June power bill',
  };

  assert.strictEqual(validateExpensePayload(validPayload), null);

  const emptyTitle: ExpenseFormPayload = { ...validPayload, title: '' };
  assert.notStrictEqual(validateExpensePayload(emptyTitle), null);

  const invalidAmount: ExpenseFormPayload = { ...validPayload, amount: -10 };
  assert.notStrictEqual(validateExpensePayload(invalidAmount), null);

  const invalidDate: ExpenseFormPayload = { ...validPayload, expense_date: 'invalid-date' };
  assert.notStrictEqual(validateExpensePayload(invalidDate), null);
});

test('computeExpenseMetrics calculates totals and category breakdowns correctly', () => {
  const mockExpenses: ExpenseRecord[] = [
    {
      id: 'exp-1',
      organization_id: 'org-1',
      category: 'rent',
      title: 'Warehouse Rent',
      description: null,
      amount: 1500,
      expense_date: '2026-06-01',
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-01T00:00:00Z',
      updated_at: '2026-06-01T00:00:00Z',
    },
    {
      id: 'exp-2',
      organization_id: 'org-1',
      category: 'utilities',
      title: 'Electricity',
      description: null,
      amount: 300,
      expense_date: '2026-06-05',
      payment_method: 'cash',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-05T00:00:00Z',
      updated_at: '2026-06-05T00:00:00Z',
    },
    {
      id: 'exp-3',
      organization_id: 'org-1',
      category: 'utilities',
      title: 'Water',
      description: null,
      amount: 100,
      expense_date: '2026-06-05',
      payment_method: 'cash',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-05T00:00:00Z',
      updated_at: '2026-06-05T00:00:00Z',
    },
  ];

  const metrics = computeExpenseMetrics(mockExpenses, new Date('2026-06-05'));
  assert.strictEqual(metrics.annualTotal, 1900);
  assert.strictEqual(metrics.monthTotal, 1900);
  assert.strictEqual(metrics.todayTotal, 400); // Electricity (300) + Water (100) on 2026-06-05

  assert.strictEqual(metrics.categoryBreakdown.length, 2);
  assert.strictEqual(metrics.categoryBreakdown[0].category, 'rent');
  assert.strictEqual(metrics.categoryBreakdown[0].totalAmount, 1500);
  assert.strictEqual(metrics.categoryBreakdown[1].category, 'utilities');
  assert.strictEqual(metrics.categoryBreakdown[1].totalAmount, 400);
});

test('computeExpenseMetrics restricts annualTotal to current reference year', () => {
  const mixedYears: ExpenseRecord[] = [
    {
      id: 'exp-prev',
      organization_id: 'org-1',
      category: 'rent',
      title: 'Prior Year Rent',
      description: null,
      amount: 5000,
      expense_date: '2025-12-15',
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2025-12-15T00:00:00Z',
      updated_at: '2025-12-15T00:00:00Z',
    },
    {
      id: 'exp-curr',
      organization_id: 'org-1',
      category: 'utilities',
      title: 'Current Year Utility',
      description: null,
      amount: 450,
      expense_date: '2026-02-10',
      payment_method: 'cash',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-02-10T00:00:00Z',
      updated_at: '2026-02-10T00:00:00Z',
    },
  ];

  const metrics = computeExpenseMetrics(mixedYears, new Date(2026, 5, 5));
  assert.strictEqual(metrics.annualTotal, 450);
  assert.strictEqual(metrics.monthTotal, 0);
  assert.strictEqual(metrics.todayTotal, 0);
});

test('computeMonthlyExpenseTrends groups and formats monthly trends', () => {
  const mockExpenses: ExpenseRecord[] = [
    {
      id: 'exp-1',
      organization_id: 'org-1',
      category: 'rent',
      title: 'Rent May',
      description: null,
      amount: 1000,
      expense_date: '2026-05-01',
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-05-01T00:00:00Z',
      updated_at: '2026-05-01T00:00:00Z',
    },
    {
      id: 'exp-2',
      organization_id: 'org-1',
      category: 'rent',
      title: 'Rent June',
      description: null,
      amount: 1200,
      expense_date: '2026-06-01',
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-01T00:00:00Z',
      updated_at: '2026-06-01T00:00:00Z',
    },
  ];

  const trends = computeMonthlyExpenseTrends(mockExpenses, 2);
  assert.strictEqual(trends.length, 2);
  assert.strictEqual(trends[0].monthKey, '2026-05');
  assert.strictEqual(trends[0].totalAmount, 1000);
  assert.strictEqual(trends[1].monthKey, '2026-06');
  assert.strictEqual(trends[1].totalAmount, 1200);
});

test('formatExpensesCsv formats records into CSV text', () => {
  const mockExpenses: ExpenseRecord[] = [
    {
      id: 'exp-1',
      organization_id: 'org-1',
      category: 'utilities',
      title: 'Power Bill',
      description: 'Main gym',
      amount: 250,
      expense_date: '2026-06-10',
      payment_method: 'cash',
      receipt_url: null,
      source_salary_payment_id: null,
      created_at: '2026-06-10T00:00:00Z',
      updated_at: '2026-06-10T00:00:00Z',
    },
  ];

  const csv = formatExpensesCsv(mockExpenses);
  assert.ok(csv.includes('Expense Date,Title,Category'));
  assert.ok(csv.includes('Power Bill'));
  assert.ok(csv.includes('utilities'));
  assert.ok(csv.includes('250'));
});
