import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPaymentsCsv,
  calculateReceiptBalances,
  calculateRemainingBalance,
  computeFinancialSummary,
  computeMembershipPaymentState,
} from './paymentCalculations';

test('computeMembershipPaymentState and calculateRemainingBalance handle unpaid, partial, and paid states', () => {
  assert.equal(computeMembershipPaymentState(5000, 0), 'unpaid');
  assert.equal(calculateRemainingBalance(5000, 0), 5000);

  assert.equal(computeMembershipPaymentState(5000, 2000), 'partial');
  assert.equal(calculateRemainingBalance(5000, 2000), 3000);

  assert.equal(computeMembershipPaymentState(5000, 5000), 'paid');
  assert.equal(calculateRemainingBalance(5000, 5000), 0);
});

test('calculateReceiptBalances matches exact multi-payment partial scenario and ignores failed/voided payments', () => {
  const payments = [
    {
      id: 'p1',
      amount: 2000,
      payment_status: 'completed' as const,
      payment_date: '2026-12-01T10:00:00Z',
      created_at: '2026-12-01T10:00:00Z',
    },
    {
      id: 'p-failed',
      amount: 3000,
      payment_status: 'failed' as const,
      payment_date: '2026-12-02T10:00:00Z',
      created_at: '2026-12-02T10:00:00Z',
    },
    {
      id: 'p-voided',
      amount: 1500,
      payment_status: 'voided' as const,
      payment_date: '2026-12-02T12:00:00Z',
      created_at: '2026-12-02T12:00:00Z',
    },
    {
      id: 'p2',
      amount: 1000,
      payment_status: 'completed' as const,
      payment_date: '2026-12-03T10:00:00Z',
      created_at: '2026-12-03T10:00:00Z',
    },
    {
      id: 'p3',
      amount: 2000,
      payment_status: 'completed' as const,
      payment_date: '2026-12-09T10:00:00Z',
      created_at: '2026-12-09T10:00:00Z',
    },
  ];

  const r1 = calculateReceiptBalances(5000, 0, payments, 'p1');
  assert.equal(r1.previousBalance, 5000);
  assert.equal(r1.amountReceived, 2000);
  assert.equal(r1.remainingBalance, 3000);
  assert.equal(r1.resultingPaymentState, 'partial');

  const rFailed = calculateReceiptBalances(5000, 0, payments, 'p-failed');
  assert.equal(rFailed.previousBalance, 3000);
  assert.equal(rFailed.amountReceived, 0);
  assert.equal(rFailed.remainingBalance, 3000);

  const r2 = calculateReceiptBalances(5000, 0, payments, 'p2');
  assert.equal(r2.previousBalance, 3000);
  assert.equal(r2.amountReceived, 1000);
  assert.equal(r2.remainingBalance, 2000);
  assert.equal(r2.resultingPaymentState, 'partial');

  const r3 = calculateReceiptBalances(5000, 0, payments, 'p3');
  assert.equal(r3.previousBalance, 2000);
  assert.equal(r3.amountReceived, 2000);
  assert.equal(r3.remainingBalance, 0);
  assert.equal(r3.resultingPaymentState, 'paid');
});

test('computeFinancialSummary counts only completed payments and non-cancelled balances', () => {
  const summary = computeFinancialSummary(
    [
      { amount: 2000, payment_date: '2026-12-09', payment_status: 'completed' },
      { amount: 1500, payment_date: '2026-12-02', payment_status: 'completed' },
      { amount: 9000, payment_date: '2026-12-09', payment_status: 'voided' },
      { amount: 4000, payment_date: '2026-12-09', payment_status: 'failed' },
      { amount: 1000, payment_date: '2026-11-20', payment_status: 'completed' },
    ],
    [
      { status: 'active', remaining_balance: 2000, payment_state: 'partial' },
      { status: 'active', remaining_balance: 5000, payment_state: 'unpaid' },
      { status: 'active', remaining_balance: 0, payment_state: 'paid' },
      { status: 'cancelled', remaining_balance: 3000, payment_state: 'unpaid' },
    ],
    '2026-12-09',
    '2026-12-01',
    '2026-12-09'
  );

  assert.equal(summary.collectedToday, 2000);
  assert.equal(summary.collectedThisMonth, 3500);
  assert.equal(summary.collectedFiltered, 3500);
  assert.equal(summary.outstandingTotal, 7000);
  assert.equal(summary.outstandingCount, 2);
  assert.equal(summary.partialCount, 1);
  assert.equal(summary.partialRemainingTotal, 2000);
  assert.equal(summary.paidCount, 1);
  assert.equal(summary.unpaidCount, 1);
});

test('buildPaymentsCsv generates properly escaped CSV export', () => {
  const csv = buildPaymentsCsv(
    [
      {
        receiptNumber: 'RCP-2026-0001',
        paymentDate: '2026-12-09',
        memberName: 'Rivera, Alex',
        memberCode: 'MEM-1001',
        planName: 'Monthly',
        paymentMethod: 'Cash',
        referenceNumber: '',
        paymentStatus: 'Completed',
        amount: 2000,
        previousBalance: 5000,
        remainingBalance: 3000,
        notes: 'First "partial" payment',
      },
    ],
    'PKR'
  );

  assert.match(csv, /^Receipt Number,Payment Date,/);
  assert.match(csv, /"Rivera, Alex"/);
  assert.match(csv, /"First ""partial"" payment"/);
  assert.match(csv, /2000\.00,5000\.00,3000\.00/);
});
