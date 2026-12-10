import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import type {
  AttendanceRecord,
  ExpenseRecord,
  GymMemberRecord,
  MembershipBalanceRecord,
  PaymentRecord,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import {
  addDaysToIsoDate,
  categorizeExpiryAlerts,
  computeMembershipStatus,
  deriveMemberEffectiveStatus,
  diffDaysBetweenIsoDates,
  getTodayIsoDate,
} from '../utils/membershipCalculations';
import {
  extractLocalIsoDate,
  isPaymentConfirmedSynced,
} from '../utils/paymentCalculations';
import { mapGymDatabaseError } from './errorMapper';
import {
  ensureHydratedTables,
  resolveLocalContext,
  type LocalServiceOptions,
} from './localFirstHelper';

export type ReportDateRange = '7d' | '30d' | '90d' | 'ytd' | 'all';

export interface FinancialReportSummary {
  dailyRevenue: number;
  weeklyRevenue: number;
  monthlyRevenue: number;
  annualRevenue: number;
  monthlyExpenses: number;
  annualExpenses: number;
  netProfit: number;
  rangeRevenue: number;
  rangeExpenses: number;
  rangeNetProfit: number;
}

export interface MembershipReportSummary {
  activeCount: number;
  expiredCount: number;
  upcomingExpiryCount: number;
  newRegistrationsCount: number;
  planPopularity: Array<{ planName: string; count: number; revenueShare: number }>;
}

export interface AttendanceReportSummary {
  todaysAttendance: number;
  monthlyAttendance: number;
  rangeAttendance: number;
  averageDailyCheckIns: number;
  frequentAttendees: Array<{ memberName: string; memberCode: string | null; visitCount: number }>;
  absentMembers: Array<{ memberId: string; fullName: string; phone: string; daysAbsent: number }>;
}

export interface ComprehensiveReportData {
  dateRange: ReportDateRange;
  financial: FinancialReportSummary;
  membership: MembershipReportSummary;
  attendance: AttendanceReportSummary;
  statementRows: Array<{
    period: string;
    revenue: number;
    expenses: number;
    net: number;
    activeMembers: number;
  }>;
}

type PaymentWithMemberJoin = PaymentRecord & {
  gym_members?: { full_name?: string | null } | null;
};

type AttendanceWithMemberJoin = AttendanceRecord & {
  gym_members?: { full_name?: string | null; member_code?: string | null } | null;
};

function resolveDateRangeWindow(
  dateRange: ReportDateRange,
  todayIso: string,
  allDatesIso: string[]
): { startIso: string | null; dayCount: number; statementMonths: number } {
  const currentYear = todayIso.slice(0, 4);
  if (dateRange === '7d') {
    return {
      startIso: addDaysToIsoDate(todayIso, -6),
      dayCount: 7,
      statementMonths: 1,
    };
  }
  if (dateRange === '30d') {
    return {
      startIso: addDaysToIsoDate(todayIso, -29),
      dayCount: 30,
      statementMonths: 2,
    };
  }
  if (dateRange === '90d') {
    return {
      startIso: addDaysToIsoDate(todayIso, -89),
      dayCount: 90,
      statementMonths: 3,
    };
  }
  if (dateRange === 'ytd') {
    const startIso = `${currentYear}-01-01`;
    const dayCount = Math.max(1, diffDaysBetweenIsoDates(startIso, todayIso) + 1);
    const currentMonthNum = Number(todayIso.slice(5, 7));
    return {
      startIso,
      dayCount,
      statementMonths: Math.max(1, currentMonthNum),
    };
  }

  const validDates = allDatesIso.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const earliest = validDates[0] ?? todayIso;
  const span = Math.max(1, diffDaysBetweenIsoDates(earliest, todayIso) + 1);
  return {
    startIso: null,
    dayCount: span,
    statementMonths: 12,
  };
}

export function computeComprehensiveReportFromRows(input: {
  members: GymMemberRecord[];
  balances: MembershipBalanceRecord[];
  payments: PaymentWithMemberJoin[];
  attendance: AttendanceWithMemberJoin[];
  expenses: ExpenseRecord[];
  dateRange: ReportDateRange;
  referenceDate?: Date;
}): ComprehensiveReportData {
  const refDate = input.referenceDate ?? new Date();
  const todayIso = getTodayIsoDate(refDate);
  const currentYear = todayIso.slice(0, 4);
  const currentMonthPrefix = todayIso.slice(0, 7);
  const weekAgoIso = addDaysToIsoDate(todayIso, -6);

  const nonDeletedMembers = input.members.filter((m) => !m.deleted_at);
  const memberById = new Map<string, GymMemberRecord>();
  for (const m of nonDeletedMembers) {
    memberById.set(m.id, m);
  }

  const validBalances = input.balances.filter((b) => memberById.has(b.member_id));

  const allAttendanceDates = input.attendance.map((a) =>
    extractLocalIsoDate(a.attendance_date || a.check_in_time)
  );
  const window = resolveDateRangeWindow(input.dateRange, todayIso, allAttendanceDates);

  const inRange = (isoDate: string): boolean => {
    if (!isoDate) return false;
    if (window.startIso && isoDate < window.startIso) return false;
    return isoDate <= todayIso;
  };

  let dailyRev = 0;
  let weeklyRev = 0;
  let monthlyRev = 0;
  let annualRev = 0;
  let rangeRev = 0;
  let monthlyExp = 0;
  let annualExp = 0;
  let rangeExp = 0;

  for (const p of input.payments) {
    if (
      p.payment_status === 'completed' &&
      !p.voided_at &&
      isPaymentConfirmedSynced(p)
    ) {
      const pDate = extractLocalIsoDate(p.payment_date);
      const amt = Number(p.amount || 0);
      if (pDate === todayIso) dailyRev += amt;
      if (pDate >= weekAgoIso && pDate <= todayIso) weeklyRev += amt;
      if (pDate.startsWith(currentMonthPrefix)) monthlyRev += amt;
      if (pDate.startsWith(currentYear)) annualRev += amt;
      if (inRange(pDate)) rangeRev += amt;
    }
  }

  for (const e of input.expenses) {
    const eDate = extractLocalIsoDate(e.expense_date);
    const amt = Number(e.amount || 0);
    if (eDate.startsWith(currentMonthPrefix)) monthlyExp += amt;
    if (eDate.startsWith(currentYear)) annualExp += amt;
    if (inRange(eDate)) rangeExp += amt;
  }

  const rangeNetProfit = rangeRev - rangeExp;
  const financial: FinancialReportSummary = {
    dailyRevenue: Number(dailyRev.toFixed(2)),
    weeklyRevenue: Number(weeklyRev.toFixed(2)),
    monthlyRevenue: Number(monthlyRev.toFixed(2)),
    annualRevenue: Number(annualRev.toFixed(2)),
    monthlyExpenses: Number(monthlyExp.toFixed(2)),
    annualExpenses: Number(annualExp.toFixed(2)),
    netProfit: Number(rangeNetProfit.toFixed(2)),
    rangeRevenue: Number(rangeRev.toFixed(2)),
    rangeExpenses: Number(rangeExp.toFixed(2)),
    rangeNetProfit: Number(rangeNetProfit.toFixed(2)),
  };

  const balancesByMember = new Map<string, MembershipBalanceRecord[]>();
  for (const b of validBalances) {
    const list = balancesByMember.get(b.member_id) ?? [];
    list.push(b);
    balancesByMember.set(b.member_id, list);
  }

  let activeCount = 0;
  let expiredCount = 0;
  let newRegCount = 0;

  const activeMemberList: GymMemberRecord[] = [];

  for (const m of nonDeletedMembers) {
    const jDate = extractLocalIsoDate(m.joining_date || m.created_at);
    if (inRange(jDate)) {
      newRegCount += 1;
    }

    const memBalances = balancesByMember.get(m.id) ?? [];
    const effective = deriveMemberEffectiveStatus(m.status, memBalances, todayIso);
    if (effective === 'active') {
      activeCount += 1;
      activeMemberList.push(m);
    } else if (effective === 'expired') {
      expiredCount += 1;
    }
  }

  const alerts = categorizeExpiryAlerts(
    validBalances.map((b) => ({
      id: b.membership_id,
      member_id: b.member_id,
      start_date: b.start_date,
      expiry_date: b.expiry_date,
      status: b.status,
      renewed_from_membership_id: b.renewed_from_membership_id ?? null,
    })),
    { primaryDays: 7, secondaryDays: 14 },
    todayIso
  );
  const upcomingExpiryCount = alerts.expiringPrimary.length + alerts.expiringSecondary.length;

  const planRevMap = new Map<string, { count: number; rev: number }>();
  for (const b of validBalances) {
    const liveStatus = computeMembershipStatus(b, todayIso);
    if (liveStatus === 'active' || liveStatus === 'upcoming') {
      const pName = b.plan_name_snapshot || 'Standard Plan';
      const existing = planRevMap.get(pName) || { count: 0, rev: 0 };
      planRevMap.set(pName, {
        count: existing.count + 1,
        rev: existing.rev + Number(b.net_fee || 0),
      });
    }
  }

  const totalPlanRev = Array.from(planRevMap.values()).reduce((acc, x) => acc + x.rev, 0);
  const planPopularity = Array.from(planRevMap.entries()).map(([planName, data]) => ({
    planName,
    count: data.count,
    revenueShare: totalPlanRev > 0 ? Number(((data.rev / totalPlanRev) * 100).toFixed(1)) : 0,
  }));

  const membership: MembershipReportSummary = {
    activeCount,
    expiredCount,
    upcomingExpiryCount,
    newRegistrationsCount: newRegCount,
    planPopularity,
  };

  const todaysAttendanceCount = input.attendance.filter(
    (a) => extractLocalIsoDate(a.attendance_date || a.check_in_time) === todayIso
  ).length;

  const monthlyAttendanceCount = input.attendance.filter((a) =>
    extractLocalIsoDate(a.attendance_date || a.check_in_time).startsWith(currentMonthPrefix)
  ).length;

  const rangeAttendanceRecords = input.attendance.filter((a) =>
    inRange(extractLocalIsoDate(a.attendance_date || a.check_in_time))
  );

  const visitCounts = new Map<string, { name: string; code: string | null; count: number }>();
  for (const a of rangeAttendanceRecords) {
    const mId = a.member_id;
    const memberInfo = memberById.get(mId);
    const mName = a.gym_members?.full_name || memberInfo?.full_name || 'Member';
    const mCode = a.gym_members?.member_code || memberInfo?.member_code || null;
    const existing = visitCounts.get(mId) || { name: mName, code: mCode, count: 0 };
    visitCounts.set(mId, { ...existing, count: existing.count + 1 });
  }

  const frequentAttendees = Array.from(visitCounts.values())
    .map((d) => ({ memberName: d.name, memberCode: d.code, visitCount: d.count }))
    .sort((a, b) => b.visitCount - a.visitCount)
    .slice(0, 10);

  const absentMembers: Array<{
    memberId: string;
    fullName: string;
    phone: string;
    daysAbsent: number;
  }> = [];
  for (const mem of activeMemberList) {
    const memAtts = input.attendance.filter((a) => a.member_id === mem.id);
    if (memAtts.length === 0) {
      const joinIso = extractLocalIsoDate(mem.joining_date || mem.created_at);
      const days = Math.max(0, diffDaysBetweenIsoDates(joinIso, todayIso));
      if (days >= 7) {
        absentMembers.push({
          memberId: mem.id,
          fullName: mem.full_name,
          phone: mem.phone,
          daysAbsent: days,
        });
      }
    } else {
      let latestIso = extractLocalIsoDate(memAtts[0].attendance_date || memAtts[0].check_in_time);
      for (const att of memAtts) {
        const dIso = extractLocalIsoDate(att.attendance_date || att.check_in_time);
        if (dIso > latestIso) latestIso = dIso;
      }
      const diffDays = diffDaysBetweenIsoDates(latestIso, todayIso);
      if (diffDays >= 7) {
        absentMembers.push({
          memberId: mem.id,
          fullName: mem.full_name,
          phone: mem.phone,
          daysAbsent: diffDays,
        });
      }
    }
  }
  absentMembers.sort((a, b) => b.daysAbsent - a.daysAbsent);

  const attendanceReport: AttendanceReportSummary = {
    todaysAttendance: todaysAttendanceCount,
    monthlyAttendance: monthlyAttendanceCount,
    rangeAttendance: rangeAttendanceRecords.length,
    averageDailyCheckIns: Number(
      (rangeAttendanceRecords.length / Math.max(1, window.dayCount)).toFixed(1)
    ),
    frequentAttendees,
    absentMembers: absentMembers.slice(0, 10),
  };

  const monthKeys: string[] = [];
  for (let i = window.statementMonths - 1; i >= 0; i--) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth() - i, 1);
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    monthKeys.push(`${y}-${mo}`);
  }

  const statementRows = monthKeys.map((k) => {
    const [y, mo] = k.split('-');
    const rev = input.payments
      .filter(
        (p) =>
          p.payment_status === 'completed' &&
          !p.voided_at &&
          isPaymentConfirmedSynced(p) &&
          extractLocalIsoDate(p.payment_date).startsWith(k) &&
          inRange(extractLocalIsoDate(p.payment_date))
      )
      .reduce((acc, x) => acc + Number(x.amount || 0), 0);

    const exp = input.expenses
      .filter(
        (e) =>
          extractLocalIsoDate(e.expense_date).startsWith(k) &&
          inRange(extractLocalIsoDate(e.expense_date))
      )
      .reduce((acc, x) => acc + Number(x.amount || 0), 0);

    const periodLabel = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
    });

    return {
      period: periodLabel,
      revenue: Number(rev.toFixed(2)),
      expenses: Number(exp.toFixed(2)),
      net: Number((rev - exp).toFixed(2)),
      activeMembers: activeCount,
    };
  });

  return {
    dateRange: input.dateRange,
    financial,
    membership,
    attendance: attendanceReport,
    statementRows,
  };
}

export function createReportsService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient,
  serviceOptions?: LocalServiceOptions
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        ),
      };
    }
    const client = resolveClient();
    if (!client) {
      return {
        error: errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase client is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.'
        ),
      };
    }
    return { client };
  }

  return {
    async getComprehensiveReports(
      organizationId: string,
      dateRange: ReportDateRange = '30d'
    ): Promise<ServiceResult<ComprehensiveReportData>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'gym_members',
          'memberships',
          'payments',
          'attendance',
          'expenses',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [members, balances, payments, attendance, expenses] = await Promise.all([
          repo.listMembers(organizationId),
          repo.listMembershipBalances(organizationId),
          repo.listPayments(organizationId),
          repo.listAttendance(organizationId),
          repo.listExpenses(organizationId),
        ]);

        const memberLookup = new Map<string, GymMemberRecord>();
        for (const m of members) {
          memberLookup.set(m.id, m);
        }

        const joinedPayments: PaymentWithMemberJoin[] = payments.map((p) => ({
          ...p,
          gym_members: memberLookup.get(p.member_id)
            ? { full_name: memberLookup.get(p.member_id)!.full_name }
            : null,
        }));

        const joinedAttendance: AttendanceWithMemberJoin[] = attendance.map((a) => ({
          ...a,
          gym_members: memberLookup.get(a.member_id)
            ? {
                full_name: memberLookup.get(a.member_id)!.full_name,
                member_code: memberLookup.get(a.member_id)!.member_code,
              }
            : null,
        }));

        const data = computeComprehensiveReportFromRows({
          members,
          balances,
          payments: joinedPayments,
          attendance: joinedAttendance,
          expenses,
          dateRange,
        });

        return okResult(data);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [membersRes, balancesRes, paymentsRes, attendanceRes, expensesRes] =
        await Promise.all([
          directClient
            .from('gym_members')
            .select('*')
            .eq('organization_id', organizationId)
            .is('deleted_at', null),
          directClient
            .from('membership_balances')
            .select('*')
            .eq('organization_id', organizationId),
          directClient
            .from('payments')
            .select('*, gym_members(full_name)')
            .eq('organization_id', organizationId),
          directClient
            .from('attendance')
            .select('*, gym_members(full_name, member_code)')
            .eq('organization_id', organizationId),
          directClient.from('expenses').select('*').eq('organization_id', organizationId),
        ]);

      const queryError =
        membersRes.error ||
        balancesRes.error ||
        paymentsRes.error ||
        attendanceRes.error ||
        expensesRes.error;

      if (queryError) {
        const mapped = mapGymDatabaseError(
          queryError,
          'Failed to generate comprehensive reports.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const data = computeComprehensiveReportFromRows({
        members: (membersRes.data ?? []) as GymMemberRecord[],
        balances: (balancesRes.data ?? []) as MembershipBalanceRecord[],
        payments: (paymentsRes.data ?? []) as PaymentWithMemberJoin[],
        attendance: (attendanceRes.data ?? []) as AttendanceWithMemberJoin[],
        expenses: (expensesRes.data ?? []) as ExpenseRecord[],
        dateRange,
      });

      return okResult(data);
    },
  };
}

export const reportsService = createReportsService();
