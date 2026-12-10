import type {
  MemberAccountStatus,
  MembershipBalanceRecord,
  MembershipRecord,
  MembershipStatus,
} from '../../../core/types/database';

export type MemberEffectiveStatus = 'active' | 'expired' | 'inactive' | 'no_membership';

export interface ExpiryAlertConfig {
  primaryDays: number;
  secondaryDays: number;
}

export const DEFAULT_EXPIRY_ALERT_CONFIG: ExpiryAlertConfig = {
  primaryDays: 7,
  secondaryDays: 15,
};

export interface CategorizedExpiryItem<T extends Pick<MembershipRecord, 'id' | 'member_id' | 'start_date' | 'expiry_date' | 'status' | 'renewed_from_membership_id'>> {
  membership: T;
  computedStatus: MembershipStatus;
  daysRemaining: number;
}

export interface CategorizedExpiryAlerts<T extends Pick<MembershipRecord, 'id' | 'member_id' | 'start_date' | 'expiry_date' | 'status' | 'renewed_from_membership_id'>> {
  expiringPrimary: Array<CategorizedExpiryItem<T>>;
  expiringSecondary: Array<CategorizedExpiryItem<T>>;
  expired: Array<CategorizedExpiryItem<T>>;
}

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

export function getTodayIsoDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = padTwo(now.getMonth() + 1);
  const day = padTwo(now.getDate());
  return `${year}-${month}-${day}`;
}

export function parseIsoDateParts(isoDate: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() + 1 !== month ||
    utcCheck.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function addDaysToIsoDate(startDateIso: string, durationDays: number): string {
  const parts = parseIsoDateParts(startDateIso);
  if (!parts || !Number.isFinite(durationDays)) {
    return startDateIso;
  }
  const utcMillis = Date.UTC(parts.year, parts.month - 1, parts.day) + Math.trunc(durationDays) * 86_400_000;
  const result = new Date(utcMillis);
  return `${result.getUTCFullYear()}-${padTwo(result.getUTCMonth() + 1)}-${padTwo(result.getUTCDate())}`;
}

export function diffDaysBetweenIsoDates(fromDateIso: string, toDateIso: string): number {
  const fromParts = parseIsoDateParts(fromDateIso);
  const toParts = parseIsoDateParts(toDateIso);
  if (!fromParts || !toParts) {
    return 0;
  }
  const fromUtc = Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day);
  const toUtc = Date.UTC(toParts.year, toParts.month - 1, toParts.day);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

export function computeMembershipStatus(
  membership: Pick<MembershipRecord, 'start_date' | 'expiry_date' | 'status'>,
  todayIso = getTodayIsoDate()
): MembershipStatus {
  if (membership.status === 'cancelled') {
    return 'cancelled';
  }
  if (membership.status === 'frozen') {
    return 'frozen';
  }
  if (todayIso < membership.start_date) {
    return 'upcoming';
  }
  if (todayIso > membership.expiry_date) {
    return 'expired';
  }
  return 'active';
}

export function pickCurrentMembership<
  T extends Pick<MembershipRecord, 'start_date' | 'expiry_date' | 'status'> & { created_at?: string }
>(memberships: T[], todayIso = getTodayIsoDate()): T | null {
  if (memberships.length === 0) {
    return null;
  }

  const priority: Record<MembershipStatus, number> = {
    active: 5,
    upcoming: 4,
    frozen: 3,
    pending: 2,
    expired: 1,
    cancelled: 0,
  };

  const sorted = [...memberships].sort((a, b) => {
    const aStatus = computeMembershipStatus(a, todayIso);
    const bStatus = computeMembershipStatus(b, todayIso);
    const priorityDiff = priority[bStatus] - priority[aStatus];
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    if (b.start_date !== a.start_date) {
      return b.start_date.localeCompare(a.start_date);
    }
    return (b.created_at ?? '').localeCompare(a.created_at ?? '');
  });

  return sorted[0] ?? null;
}

export function deriveMemberEffectiveStatus(
  accountStatus: MemberAccountStatus,
  memberships: Array<Pick<MembershipRecord, 'start_date' | 'expiry_date' | 'status'> & { created_at?: string }>,
  todayIso = getTodayIsoDate()
): MemberEffectiveStatus {
  if (accountStatus === 'inactive') {
    return 'inactive';
  }
  const nonCancelled = memberships.filter((item) => item.status !== 'cancelled');
  if (nonCancelled.length === 0) {
    return 'no_membership';
  }
  const hasActiveOrUpcoming = nonCancelled.some((item) => {
    const computed = computeMembershipStatus(item, todayIso);
    return computed === 'active' || computed === 'upcoming';
  });
  if (hasActiveOrUpcoming) {
    return 'active';
  }
  return 'expired';
}

export function suggestRenewalStartDate(
  previousExpiryDate: string | null | undefined,
  todayIso = getTodayIsoDate()
): string {
  if (!previousExpiryDate) {
    return todayIso;
  }
  const dayAfterExpiry = addDaysToIsoDate(previousExpiryDate, 1);
  return dayAfterExpiry >= todayIso ? dayAfterExpiry : todayIso;
}

export function calculateNetPayable(totalFee: number, discount: number): number {
  const safeTotal = Number.isFinite(totalFee) ? Math.max(0, totalFee) : 0;
  const safeDiscount = Number.isFinite(discount) ? Math.max(0, Math.min(discount, safeTotal)) : 0;
  return Number((safeTotal - safeDiscount).toFixed(2));
}

export function computeTotalOutstandingBalance(
  balances: Array<Pick<MembershipBalanceRecord, 'status' | 'remaining_balance'>>
): number {
  const total = balances
    .filter((balance) => balance.status !== 'cancelled')
    .reduce((sum, item) => sum + Math.max(0, Number(item.remaining_balance || 0)), 0);
  return Number(total.toFixed(2));
}

export function categorizeExpiryAlerts<
  T extends Pick<MembershipRecord, 'id' | 'member_id' | 'start_date' | 'expiry_date' | 'status' | 'renewed_from_membership_id'>
>(
  memberships: T[],
  config: ExpiryAlertConfig = DEFAULT_EXPIRY_ALERT_CONFIG,
  todayIso = getTodayIsoDate()
): CategorizedExpiryAlerts<T> {
  const primaryDays = Math.max(1, Math.trunc(config.primaryDays));
  const secondaryDays = Math.max(primaryDays + 1, Math.trunc(config.secondaryDays));

  // Memberships that were already superseded by a non-cancelled renewal do not trigger stale alerts
  const renewedSourceIds = new Set(
    memberships
      .filter((item) => item.status !== 'cancelled' && item.renewed_from_membership_id)
      .map((item) => item.renewed_from_membership_id as string)
  );

  // Also skip expired alerts if member currently has an active or upcoming membership
  const membersWithActiveOrUpcoming = new Set(
    memberships
      .filter((item) => {
        const st = computeMembershipStatus(item, todayIso);
        return st === 'active' || st === 'upcoming';
      })
      .map((item) => item.member_id)
  );

  const expiringPrimary: Array<CategorizedExpiryItem<T>> = [];
  const expiringSecondary: Array<CategorizedExpiryItem<T>> = [];
  const expired: Array<CategorizedExpiryItem<T>> = [];

  for (const membership of memberships) {
    if (membership.status === 'cancelled' || renewedSourceIds.has(membership.id)) {
      continue;
    }

    const computedStatus = computeMembershipStatus(membership, todayIso);
    const daysRemaining = diffDaysBetweenIsoDates(todayIso, membership.expiry_date);

    if (computedStatus === 'active') {
      if (daysRemaining >= 0 && daysRemaining <= primaryDays) {
        expiringPrimary.push({ membership, computedStatus, daysRemaining });
      } else if (daysRemaining > primaryDays && daysRemaining <= secondaryDays) {
        expiringSecondary.push({ membership, computedStatus, daysRemaining });
      }
    } else if (
      computedStatus === 'expired' &&
      !membersWithActiveOrUpcoming.has(membership.member_id)
    ) {
      expired.push({ membership, computedStatus, daysRemaining });
    }
  }

  expiringPrimary.sort((a, b) => a.daysRemaining - b.daysRemaining);
  expiringSecondary.sort((a, b) => a.daysRemaining - b.daysRemaining);
  expired.sort((a, b) => b.daysRemaining - a.daysRemaining); // most recently expired first

  return {
    expiringPrimary,
    expiringSecondary,
    expired,
  };
}
