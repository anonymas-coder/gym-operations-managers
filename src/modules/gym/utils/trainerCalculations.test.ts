import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  ExpenseRecord,
  TrainerAttendanceRecord,
  TrainerMemberAssignmentRecord,
  TrainerRecord,
  TrainerSalaryPaymentRecord,
} from '../../../core/types/database';
import {
  buildTrainerAttendanceCsv,
  buildTrainerPayrollCsv,
  buildTrainersRosterCsv,
  computeCombinedExpensesWithoutDoubleCounting,
  computeTrainerDashboardMetrics,
  formatSalaryType,
  formatTrainerStatus,
  validateSalaryPaymentPayload,
  validateTrainerPayload,
} from './trainerCalculations';

test('validateTrainerPayload enforces valid name, phone, email, salary and status bounds', () => {
  const valid = validateTrainerPayload({
    full_name: 'Morgan Vance',
    phone: '+92 300 1234567',
    email: 'morgan@gym.pk',
    specialization: 'Strength & Conditioning',
    salary_type: 'fixed',
    salary_amount: 50000,
    joining_date: '2026-11-01',
    status: 'active',
  });
  assert.equal(valid, null);

  const shortName = validateTrainerPayload({
    full_name: 'M',
    phone: '+92 300 1234567',
    salary_type: 'fixed',
    salary_amount: 50000,
    joining_date: '2026-11-01',
    status: 'active',
  });
  assert.match(shortName || '', /at least 2 characters/i);

  const shortPhone = validateTrainerPayload({
    full_name: 'Morgan Vance',
    phone: '123',
    salary_type: 'fixed',
    salary_amount: 50000,
    joining_date: '2026-11-01',
    status: 'active',
  });
  assert.match(shortPhone || '', /at least 5 characters/i);

  const badEmail = validateTrainerPayload({
    full_name: 'Morgan Vance',
    phone: '+92 300 1234567',
    email: 'not-an-email',
    salary_type: 'fixed',
    salary_amount: 50000,
    joining_date: '2026-11-01',
    status: 'active',
  });
  assert.match(badEmail || '', /valid email/i);

  const negSalary = validateTrainerPayload({
    full_name: 'Morgan Vance',
    phone: '+92 300 1234567',
    salary_type: 'fixed',
    salary_amount: -500,
    joining_date: '2026-11-01',
    status: 'active',
  });
  assert.match(negSalary || '', /cannot be negative/i);
});

test('validateSalaryPaymentPayload guards against zero or negative payroll and invalid UUIDs', () => {
  const valid = validateSalaryPaymentPayload({
    trainer_id: '11111111-1111-4111-8111-111111111111',
    amount: 50000,
    payment_date: '2026-12-09',
    payment_period: 'December 2026',
    payment_method: 'bank_transfer',
    notes: 'December monthly base',
  });
  assert.equal(valid, null);

  const invalidUuid = validateSalaryPaymentPayload({
    trainer_id: 'bad-uuid',
    amount: 50000,
    payment_date: '2026-12-09',
    payment_period: 'December 2026',
    payment_method: 'bank_transfer',
  });
  assert.match(invalidUuid || '', /valid trainer/i);

  const zeroAmount = validateSalaryPaymentPayload({
    trainer_id: '11111111-1111-4111-8111-111111111111',
    amount: 0,
    payment_date: '2026-12-09',
    payment_period: 'December 2026',
    payment_method: 'cash',
  });
  assert.match(zeroAmount || '', /greater than zero/i);

  const missingPeriod = validateSalaryPaymentPayload({
    trainer_id: '11111111-1111-4111-8111-111111111111',
    amount: 5000,
    payment_date: '2026-12-09',
    payment_period: ' ',
    payment_method: 'cash',
  });
  assert.match(missingPeriod || '', /payment period/i);
});

test('computeTrainerDashboardMetrics aggregates rosters, on-floor attendance, and commitments', () => {
  const trainers: TrainerRecord[] = [
    {
      id: 't-1',
      organization_id: 'org-1',
      full_name: 'Alpha Trainer',
      phone: '+92 300 1111111',
      email: null,
      specialization: 'CrossFit',
      salary_type: 'fixed',
      salary_amount: 50000,
      joining_date: '2026-10-01',
      status: 'active',
      photo_url: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
    {
      id: 't-2',
      organization_id: 'org-1',
      full_name: 'Beta Trainer',
      phone: '+92 300 2222222',
      email: null,
      specialization: 'Yoga',
      salary_type: 'hourly',
      salary_amount: 2500,
      joining_date: '2026-10-01',
      status: 'active',
      photo_url: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
    {
      id: 't-3',
      organization_id: 'org-1',
      full_name: 'Gamma Trainer',
      phone: '+92 300 3333333',
      email: null,
      specialization: 'Rehab',
      salary_type: 'hybrid',
      salary_amount: 30000,
      joining_date: '2026-10-01',
      status: 'on_leave',
      photo_url: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
    {
      id: 't-4',
      organization_id: 'org-1',
      full_name: 'Delta Trainer',
      phone: '+92 300 4444444',
      email: null,
      specialization: 'Strength',
      salary_type: 'fixed',
      salary_amount: 40000,
      joining_date: '2026-10-01',
      status: 'inactive',
      photo_url: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    },
  ];

  const todayAttendance: TrainerAttendanceRecord[] = [
    {
      id: 'att-1',
      organization_id: 'org-1',
      trainer_id: 't-1',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T08:00:00Z',
      check_out_time: null, // Still on floor
      notes: null,
      created_at: '2026-12-09T08:00:00Z',
    },
    {
      id: 'att-2',
      organization_id: 'org-1',
      trainer_id: 't-2',
      attendance_date: '2026-12-09',
      check_in_time: '2026-12-09T07:00:00Z',
      check_out_time: '2026-12-09T10:00:00Z', // Completed
      notes: null,
      created_at: '2026-12-09T07:00:00Z',
    },
  ];

  const assignments: TrainerMemberAssignmentRecord[] = [
    {
      id: 'a-1',
      organization_id: 'org-1',
      trainer_id: 't-1',
      member_id: 'm-1',
      assigned_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'a-2',
      organization_id: 'org-1',
      trainer_id: 't-1',
      member_id: 'm-2',
      assigned_at: '2026-12-02T00:00:00Z',
    },
    {
      id: 'a-3',
      organization_id: 'org-1',
      trainer_id: 't-2',
      member_id: 'm-3',
      assigned_at: '2026-12-03T00:00:00Z',
    },
  ];

  const salaryPayments: TrainerSalaryPaymentRecord[] = [
    {
      id: 'p-1',
      organization_id: 'org-1',
      trainer_id: 't-1',
      amount: 50000,
      payment_date: '2026-12-05',
      payment_period: '2026-12',
      notes: null,
      created_at: '2026-12-05T00:00:00Z',
    },
    {
      id: 'p-2',
      organization_id: 'org-1',
      trainer_id: 't-2',
      amount: 20000,
      payment_date: '2026-11-28', // Previous month
      payment_period: '2026-11',
      notes: null,
      created_at: '2026-11-28T00:00:00Z',
    },
  ];

  const metrics = computeTrainerDashboardMetrics(
    trainers,
    todayAttendance,
    assignments,
    salaryPayments,
    '2026-12'
  );

  assert.equal(metrics.totalTrainers, 4);
  assert.equal(metrics.activeTrainers, 2);
  assert.equal(metrics.onLeaveTrainers, 1);
  assert.equal(metrics.inactiveTrainers, 1);
  assert.equal(metrics.todayAttendanceCount, 2);
  assert.equal(metrics.currentlyOnFloorCount, 1);
  assert.equal(metrics.totalAssignedMembers, 3);
  assert.equal(metrics.salaryPaidThisMonth, 50000);
  assert.equal(metrics.monthlyFixedCommitment, 50000); // Only t-1 is active fixed
});

test('computeCombinedExpensesWithoutDoubleCounting prevents double-counting between expenses and salary payroll', () => {
  const expenses: ExpenseRecord[] = [
    {
      id: 'exp-rent',
      organization_id: 'org-1',
      category: 'rent',
      title: 'Facility Rent',
      description: null,
      amount: 100000,
      expense_date: '2026-12-01',
      payment_method: 'bank_transfer',
      receipt_url: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'exp-sal-1',
      organization_id: 'org-1',
      category: 'salaries',
      title: 'Trainer Salary: Alpha',
      description: 'Synchronized payroll',
      amount: 50000,
      expense_date: '2026-12-05',
      payment_method: 'bank_transfer',
      receipt_url: null,
      source_salary_payment_id: 'sp-1',
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
    },
  ];

  const salaryPayments: TrainerSalaryPaymentRecord[] = [
    // Matches exp-sal-1
    {
      id: 'sp-1',
      organization_id: 'org-1',
      trainer_id: 't-1',
      amount: 50000,
      payment_date: '2026-12-05',
      payment_period: '2026-12',
      notes: null,
      created_at: '2026-12-05T00:00:00Z',
    },
    // Not yet in expenses (e.g. historical migration)
    {
      id: 'sp-2',
      organization_id: 'org-1',
      trainer_id: 't-2',
      amount: 25000,
      payment_date: '2026-12-06',
      payment_period: '2026-12',
      notes: null,
      created_at: '2026-12-06T00:00:00Z',
    },
  ];

  const combined = computeCombinedExpensesWithoutDoubleCounting(expenses, salaryPayments);

  // Total should be: Rent (100,000) + Salary 1 (50,000) + Salary 2 (25,000) = 175,000
  // NOT 100,000 + 50,000 + 50,000 + 25,000 (225,000)
  assert.equal(combined.totalDeduplicatedExpenses, 175000);
  assert.equal(combined.salaryExpensesTotal, 75000);
  assert.equal(combined.nonSalaryExpensesTotal, 100000);
});

test('CSV builders format rows and headers properly', () => {
  const rosterCsv = buildTrainersRosterCsv([
    {
      id: 't-1',
      organization_id: 'org-1',
      full_name: 'Morgan Vance',
      phone: '+92 300 1234567',
      email: 'morgan@gym.pk',
      specialization: 'Bodybuilding & Nutrition',
      salary_type: 'fixed',
      salary_amount: 50000,
      joining_date: '2026-11-01',
      status: 'active',
      photo_url: null,
      photoSignedUrl: null,
      notes: 'Head coach, level 3 certified',
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-01T00:00:00Z',
      assignedMembersCount: 8,
      todaySession: null,
      isOnFloor: false,
      totalSalaryPaidHistorical: 100000,
    },
  ]);

  assert.match(rosterCsv, /^Full Name,Phone,Email,/);
  assert.match(rosterCsv, /Morgan Vance,\+92 300 1234567/);
  assert.match(rosterCsv, /Fixed Monthly,50000\.00/);
  assert.match(rosterCsv, /Head coach/);

  const payrollCsv = buildTrainerPayrollCsv([
    {
      id: 'sp-1',
      trainerName: 'Morgan Vance',
      trainerPhone: '+92 300 1234567',
      amount: 50000,
      paymentDate: '2026-12-05',
      paymentPeriod: 'December 2026',
      paymentMethod: 'Bank Transfer',
      notes: 'Paid via IBFT',
    },
  ]);
  assert.match(payrollCsv, /^Trainer Name,Phone,Amount/);
  assert.match(payrollCsv, /December 2026/);

  const attCsv = buildTrainerAttendanceCsv([
    {
      trainerName: 'Morgan Vance',
      attendanceDate: '2026-12-09',
      checkInTime: '2026-12-09T08:00:00Z',
      checkOutTime: '2026-12-09T12:00:00Z',
      durationFormatted: '4 hrs',
      notes: 'Morning shift',
    },
  ]);
  assert.match(attCsv, /^Date,Trainer Name,Check In Time/);
  assert.match(attCsv, /4 hrs/);
});
