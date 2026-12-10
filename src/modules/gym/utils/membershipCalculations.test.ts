import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIsoDate,
  calculateNetPayable,
  categorizeExpiryAlerts,
  computeMembershipStatus,
  computeTotalOutstandingBalance,
  deriveMemberEffectiveStatus,
  diffDaysBetweenIsoDates,
  pickCurrentMembership,
  suggestRenewalStartDate,
} from './membershipCalculations';

test('addDaysToIsoDate calculates exact calendar days across months and years', () => {
  assert.equal(addDaysToIsoDate('2026-01-15', 30), '2026-02-14');
  assert.equal(addDaysToIsoDate('2026-01-01', 90), '2026-04-01');
  assert.equal(addDaysToIsoDate('2026-01-01', 180), '2026-06-30');
  assert.equal(addDaysToIsoDate('2026-03-01', 365), '2027-03-01');
});

test('diffDaysBetweenIsoDates computes signed day differences accurately', () => {
  assert.equal(diffDaysBetweenIsoDates('2026-05-10', '2026-05-17'), 7);
  assert.equal(diffDaysBetweenIsoDates('2026-05-10', '2026-05-10'), 0);
  assert.equal(diffDaysBetweenIsoDates('2026-05-10', '2026-05-05'), -5);
});

test('computeMembershipStatus determines upcoming, active, expired, and cancelled states', () => {
  const today = '2026-05-10';
  assert.equal(
    computeMembershipStatus(
      { start_date: '2026-05-15', expiry_date: '2026-06-14', status: 'active' },
      today
    ),
    'upcoming'
  );
  assert.equal(
    computeMembershipStatus(
      { start_date: '2026-05-10', expiry_date: '2026-06-09', status: 'active' },
      today
    ),
    'active'
  );
  assert.equal(
    computeMembershipStatus(
      { start_date: '2026-04-01', expiry_date: '2026-05-10', status: 'active' },
      today
    ),
    'active'
  );
  assert.equal(
    computeMembershipStatus(
      { start_date: '2026-04-01', expiry_date: '2026-05-09', status: 'active' },
      today
    ),
    'expired'
  );
  assert.equal(
    computeMembershipStatus(
      { start_date: '2026-05-01', expiry_date: '2026-06-01', status: 'cancelled' },
      today
    ),
    'cancelled'
  );
});

test('deriveMemberEffectiveStatus resolves active, expired, inactive, and no_membership', () => {
  const today = '2026-05-10';
  assert.equal(deriveMemberEffectiveStatus('inactive', [], today), 'inactive');
  assert.equal(deriveMemberEffectiveStatus('active', [], today), 'no_membership');
  assert.equal(
    deriveMemberEffectiveStatus(
      'active',
      [
        {
          start_date: '2026-03-01',
          expiry_date: '2026-04-01',
          status: 'expired',
          created_at: '2026-03-01T00:00:00Z',
        },
      ],
      today
    ),
    'expired'
  );
  assert.equal(
    deriveMemberEffectiveStatus(
      'active',
      [
        {
          start_date: '2026-05-12',
          expiry_date: '2026-06-11',
          status: 'upcoming',
          created_at: '2026-05-01T00:00:00Z',
        },
      ],
      today
    ),
    'active'
  );
});

test('pickCurrentMembership prioritizes active over upcoming and expired', () => {
  const today = '2026-05-10';
  const picked = pickCurrentMembership(
    [
      {
        id: 'old',
        start_date: '2026-01-01',
        expiry_date: '2026-02-01',
        status: 'expired',
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'current',
        start_date: '2026-05-01',
        expiry_date: '2026-05-31',
        status: 'active',
        created_at: '2026-05-01T00:00:00Z',
      },
    ],
    today
  );
  assert.equal(picked?.id, 'current');
});

test('suggestRenewalStartDate continues seamlessly after active expiry or starts today when already expired', () => {
  assert.equal(suggestRenewalStartDate('2026-05-20', '2026-05-10'), '2026-05-21');
  assert.equal(suggestRenewalStartDate('2026-05-01', '2026-05-10'), '2026-05-10');
  assert.equal(suggestRenewalStartDate(null, '2026-05-10'), '2026-05-10');
});

test('calculateNetPayable and computeTotalOutstandingBalance clamp balances accurately', () => {
  assert.equal(calculateNetPayable(120, 20), 100);
  assert.equal(calculateNetPayable(100, 150), 0);
  assert.equal(
    computeTotalOutstandingBalance([
      { status: 'active', remaining_balance: 45.5 },
      { status: 'cancelled', remaining_balance: 99 },
      { status: 'expired', remaining_balance: 14.5 },
    ]),
    60
  );
});

test('categorizeExpiryAlerts separates primary, secondary, and unrenewed expired records', () => {
  const today = '2026-05-10';
  const alerts = categorizeExpiryAlerts(
    [
      {
        id: 'm1',
        member_id: 'mem-1',
        start_date: '2026-04-15',
        expiry_date: '2026-05-15', // 5 days -> primary
        status: 'active',
        renewed_from_membership_id: null,
      },
      {
        id: 'm2',
        member_id: 'mem-2',
        start_date: '2026-04-22',
        expiry_date: '2026-05-22', // 12 days -> secondary
        status: 'active',
        renewed_from_membership_id: null,
      },
      {
        id: 'm3-old',
        member_id: 'mem-3',
        start_date: '2026-03-01',
        expiry_date: '2026-04-01', // expired, but renewed by m3-new -> skipped
        status: 'expired',
        renewed_from_membership_id: null,
      },
      {
        id: 'm3-new',
        member_id: 'mem-3',
        start_date: '2026-05-01',
        expiry_date: '2026-08-01',
        status: 'active',
        renewed_from_membership_id: 'm3-old',
      },
      {
        id: 'm4',
        member_id: 'mem-4',
        start_date: '2026-04-01',
        expiry_date: '2026-05-05', // expired 5 days ago -> expired
        status: 'active',
        renewed_from_membership_id: null,
      },
      {
        id: 'm5',
        member_id: 'mem-5',
        start_date: '2026-05-01',
        expiry_date: '2026-05-12',
        status: 'cancelled', // cancelled -> excluded
        renewed_from_membership_id: null,
      },
    ],
    { primaryDays: 7, secondaryDays: 15 },
    today
  );

  assert.deepEqual(
    alerts.expiringPrimary.map((i) => i.membership.id),
    ['m1']
  );
  assert.deepEqual(
    alerts.expiringSecondary.map((i) => i.membership.id),
    ['m2']
  );
  assert.deepEqual(
    alerts.expired.map((i) => i.membership.id),
    ['m4']
  );
});
