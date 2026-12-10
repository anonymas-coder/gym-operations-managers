import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import type {
  AttendanceRecord,
  ExpenseRecord,
  GymMemberRecord,
  MembershipBalanceRecord,
  MembershipPlanRecord,
  OrganizationSettingRecord,
  PaymentRecord,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import {
  categorizeExpiryAlerts,
  computeMembershipStatus,
  computeTotalOutstandingBalance,
  deriveMemberEffectiveStatus,
  getTodayIsoDate,
  parseIsoDateParts,
} from '../utils/membershipCalculations';
import {
  extractLocalIsoDate,
  isPaymentConfirmedSynced,
} from '../utils/paymentCalculations';
import { normalizeOrganizationSettings } from '../utils/settingsCalculations';
import { mapGymDatabaseError } from './errorMapper';
import {
  ensureHydratedTables,
  resolveLocalContext,
  type LocalServiceOptions,
} from './localFirstHelper';
import type { ChartDataPoint } from '../../../components/ui';

export interface DashboardSummaryMetrics {
  totalMembers: number;
  activeMembers: number;
  expiredMemberships: number;
  newMembersThisMonth: number;
  todaysAttendance: number;
  monthlyRevenue: number;
  monthlyExpenses: number;
  netProfit: number;
  pendingPaymentsTotal: number;
  expiryAlertsCount: number;
}

export interface DashboardRecentMember {
  id: string;
  memberCode: string | null;
  fullName: string;
  phone: string;
  joiningDate: string;
  status: string;
}

export interface DashboardRecentPayment {
  id: string;
  memberName: string;
  amount: number;
  paymentMethod: string;
  paymentDate: string;
  paymentStatus: string;
  localSyncStatus?: PaymentRecord['local_sync_status'];
}

export interface DashboardRecentAttendance {
  id: string;
  memberName: string;
  memberCode: string | null;
  checkInTime: string;
  checkOutTime: string | null;
  attendanceDate: string;
}

export interface DashboardRecentExpense {
  id: string;
  title: string;
  category: string;
  amount: number;
  expenseDate: string;
}

export interface DashboardUpcomingExpiry {
  id: string;
  memberName: string;
  memberPhone: string;
  planName: string;
  expiryDate: string;
  daysRemaining: number;
}

export interface GymDashboardData {
  metrics: DashboardSummaryMetrics;
  revenueTrend: ChartDataPoint[];
  expenseTrend: ChartDataPoint[];
  profitTrend: ChartDataPoint[];
  membershipGrowth: ChartDataPoint[];
  attendanceTrend: ChartDataPoint[];
  planDistribution: ChartDataPoint[];
  recentMembers: DashboardRecentMember[];
  recentPayments: DashboardRecentPayment[];
  recentAttendance: DashboardRecentAttendance[];
  recentExpenses: DashboardRecentExpense[];
  upcomingExpiries: DashboardUpcomingExpiry[];
}

type PaymentWithMemberJoin = PaymentRecord & {
  gym_members?: { full_name?: string | null } | null;
};

type AttendanceWithMemberJoin = AttendanceRecord & {
  gym_members?: { full_name?: string | null; member_code?: string | null } | null;
};

function formatLocalIsoLabel(isoDate: string, options: Intl.DateTimeFormatOptions): string {
  const parts = parseIsoDateParts(isoDate);
  const dt = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date(isoDate);
  return dt.toLocaleDateString(undefined, options);
}

export function computeDashboardDataFromRows(input: {
  members: GymMemberRecord[];
  balances: MembershipBalanceRecord[];
  payments: PaymentWithMemberJoin[];
  attendance: AttendanceWithMemberJoin[];
  expenses: ExpenseRecord[];
  plans: MembershipPlanRecord[];
  settingsRows?: Array<Pick<OrganizationSettingRecord, 'setting_key' | 'setting_value'>>;
  referenceDate?: Date;
}): GymDashboardData {
  const refDate = input.referenceDate ?? new Date();
  const todayIso = getTodayIsoDate(refDate);
  const currentMonthPrefix = todayIso.slice(0, 7);

  const nonDeletedMembers = input.members.filter((m) => !m.deleted_at);
  const memberById = new Map<string, GymMemberRecord>();
  for (const m of nonDeletedMembers) {
    memberById.set(m.id, m);
  }

  const validBalances = input.balances.filter((b) => memberById.has(b.member_id));
  const balancesByMember = new Map<string, MembershipBalanceRecord[]>();
  for (const b of validBalances) {
    const list = balancesByMember.get(b.member_id) ?? [];
    list.push({
      ...b,
      start_date: b.start_date,
      expiry_date: b.expiry_date,
    });
    balancesByMember.set(b.member_id, list);
  }

  const appSettings = normalizeOrganizationSettings(input.settingsRows ?? []);

  let activeMembersCount = 0;
  let expiredMembershipsCount = 0;
  let newMembersThisMonth = 0;
  let monthlyRevenue = 0;
  let monthlyExpenses = 0;

  for (const m of nonDeletedMembers) {
    const joinDate = extractLocalIsoDate(m.joining_date || m.created_at);
    if (joinDate.startsWith(currentMonthPrefix)) {
      newMembersThisMonth += 1;
    }

    const memberBalances = balancesByMember.get(m.id) ?? [];
    const effective = deriveMemberEffectiveStatus(m.status, memberBalances, todayIso);
    if (effective === 'active') {
      activeMembersCount += 1;
    } else if (effective === 'expired') {
      expiredMembershipsCount += 1;
    }
  }

  const pendingPaymentsTotal = computeTotalOutstandingBalance(validBalances);

  const balanceAsMemberships = validBalances.map((b) => ({
    id: b.membership_id,
    member_id: b.member_id,
    plan_name_snapshot: b.plan_name_snapshot,
    start_date: b.start_date,
    expiry_date: b.expiry_date,
    status: b.status,
    renewed_from_membership_id: b.renewed_from_membership_id ?? null,
  }));

  const expiryAlerts = categorizeExpiryAlerts(
    balanceAsMemberships,
    appSettings.expiryReminderPeriods,
    todayIso
  );

  // Strict financial safeguard: only server-confirmed ('synced') completed, non-voided payments count as confirmed revenue
  for (const p of input.payments) {
    if (
      p.payment_status === 'completed' &&
      !p.voided_at &&
      isPaymentConfirmedSynced(p)
    ) {
      const pDate = extractLocalIsoDate(p.payment_date);
      if (pDate.startsWith(currentMonthPrefix)) {
        monthlyRevenue += Number(p.amount || 0);
      }
    }
  }

  for (const e of input.expenses) {
    const eDate = extractLocalIsoDate(e.expense_date);
    if (eDate.startsWith(currentMonthPrefix)) {
      monthlyExpenses += Number(e.amount || 0);
    }
  }

  const todaysAttendanceCount = input.attendance.filter(
    (a) => extractLocalIsoDate(a.attendance_date || a.check_in_time) === todayIso
  ).length;

  const netProfit = monthlyRevenue - monthlyExpenses;

  const metrics: DashboardSummaryMetrics = {
    totalMembers: nonDeletedMembers.length,
    activeMembers: activeMembersCount,
    expiredMemberships: expiredMembershipsCount,
    newMembersThisMonth,
    todaysAttendance: todaysAttendanceCount,
    monthlyRevenue: Number(monthlyRevenue.toFixed(2)),
    monthlyExpenses: Number(monthlyExpenses.toFixed(2)),
    netProfit: Number(netProfit.toFixed(2)),
    pendingPaymentsTotal,
    expiryAlertsCount: expiryAlerts.expiringPrimary.length,
  };

  // 2. Trend Charts (Last 6 months anchored to referenceDate)
  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth() - i, 1);
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    monthKeys.push(`${y}-${mo}`);
  }

  const revenueTrendMap = new Map<string, number>();
  const expenseTrendMap = new Map<string, number>();
  const membershipGrowthMap = new Map<string, number>();

  for (const k of monthKeys) {
    revenueTrendMap.set(k, 0);
    expenseTrendMap.set(k, 0);
    membershipGrowthMap.set(k, 0);
  }

  for (const p of input.payments) {
    if (
      p.payment_status === 'completed' &&
      !p.voided_at &&
      isPaymentConfirmedSynced(p)
    ) {
      const k = extractLocalIsoDate(p.payment_date).slice(0, 7);
      if (revenueTrendMap.has(k)) {
        revenueTrendMap.set(k, revenueTrendMap.get(k)! + Number(p.amount || 0));
      }
    }
  }

  for (const e of input.expenses) {
    const k = extractLocalIsoDate(e.expense_date).slice(0, 7);
    if (expenseTrendMap.has(k)) {
      expenseTrendMap.set(k, expenseTrendMap.get(k)! + Number(e.amount || 0));
    }
  }

  for (const m of nonDeletedMembers) {
    const k = extractLocalIsoDate(m.joining_date || m.created_at).slice(0, 7);
    if (membershipGrowthMap.has(k)) {
      membershipGrowthMap.set(k, membershipGrowthMap.get(k)! + 1);
    }
  }

  const last7Days: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() - i);
    last7Days.push(getTodayIsoDate(d));
  }
  const attMap = new Map<string, number>();
  for (const d of last7Days) attMap.set(d, 0);
  for (const a of input.attendance) {
    const d = extractLocalIsoDate(a.attendance_date || a.check_in_time);
    if (attMap.has(d)) {
      attMap.set(d, attMap.get(d)! + 1);
    }
  }

  const revenueTrend: ChartDataPoint[] = monthKeys.map((k) => {
    const [y, mo] = k.split('-');
    const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString(undefined, {
      month: 'short',
    });
    return { label, value: Number((revenueTrendMap.get(k) || 0).toFixed(2)) };
  });

  const expenseTrend: ChartDataPoint[] = monthKeys.map((k) => {
    const [y, mo] = k.split('-');
    const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString(undefined, {
      month: 'short',
    });
    return { label, value: Number((expenseTrendMap.get(k) || 0).toFixed(2)) };
  });

  const profitTrend: ChartDataPoint[] = monthKeys.map((k) => {
    const [y, mo] = k.split('-');
    const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString(undefined, {
      month: 'short',
    });
    const rev = revenueTrendMap.get(k) || 0;
    const exp = expenseTrendMap.get(k) || 0;
    return { label, value: Number((rev - exp).toFixed(2)) };
  });

  const membershipGrowth: ChartDataPoint[] = monthKeys.map((k) => {
    const [y, mo] = k.split('-');
    const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString(undefined, {
      month: 'short',
    });
    return { label, value: membershipGrowthMap.get(k) || 0 };
  });

  const attendanceTrend: ChartDataPoint[] = last7Days.map((d) => ({
    label: formatLocalIsoLabel(d, { weekday: 'short', month: 'numeric', day: 'numeric' }),
    value: attMap.get(d) || 0,
  }));

  const planCountMap = new Map<string, number>();
  for (const p of input.plans) planCountMap.set(p.plan_name, 0);
  for (const b of validBalances) {
    const liveStatus = computeMembershipStatus(b, todayIso);
    if ((liveStatus === 'active' || liveStatus === 'upcoming') && b.plan_name_snapshot) {
      planCountMap.set(
        b.plan_name_snapshot,
        (planCountMap.get(b.plan_name_snapshot) || 0) + 1
      );
    }
  }
  const planDistribution: ChartDataPoint[] = Array.from(planCountMap.entries()).map(
    ([name, count]) => ({
      label: name,
      value: count,
    })
  );

  const recentMembers: DashboardRecentMember[] = nonDeletedMembers.slice(0, 5).map((m) => {
    const memberBalances = balancesByMember.get(m.id) ?? [];
    const effectiveStatus = deriveMemberEffectiveStatus(m.status, memberBalances, todayIso);
    return {
      id: m.id,
      memberCode: m.member_code,
      fullName: m.full_name,
      phone: m.phone,
      joiningDate: extractLocalIsoDate(m.joining_date || m.created_at),
      status: effectiveStatus,
    };
  });

  const recentPayments: DashboardRecentPayment[] = input.payments.slice(0, 5).map((p) => ({
    id: p.id,
    memberName: p.gym_members?.full_name || 'Member',
    amount: Number(p.amount || 0),
    paymentMethod: p.payment_method,
    paymentDate: extractLocalIsoDate(p.payment_date),
    paymentStatus: p.payment_status,
    localSyncStatus: p.local_sync_status,
  }));

  const recentAttendance: DashboardRecentAttendance[] = input.attendance.slice(0, 5).map((a) => ({
    id: a.id,
    memberName: a.gym_members?.full_name || 'Member',
    memberCode: a.gym_members?.member_code || null,
    checkInTime: a.check_in_time,
    checkOutTime: a.check_out_time,
    attendanceDate: extractLocalIsoDate(a.attendance_date || a.check_in_time),
  }));

  const recentExpenses: DashboardRecentExpense[] = input.expenses.slice(0, 5).map((e) => ({
    id: e.id,
    title: e.title,
    category: e.category,
    amount: Number(e.amount || 0),
    expenseDate: extractLocalIsoDate(e.expense_date),
  }));

  const upcomingExpiries: DashboardUpcomingExpiry[] = [
    ...expiryAlerts.expiringPrimary,
    ...expiryAlerts.expiringSecondary,
  ]
    .sort((a, b) => a.daysRemaining - b.daysRemaining)
    .slice(0, 5)
    .map((item) => {
      const mem = memberById.get(item.membership.member_id);
      return {
        id: item.membership.id,
        memberName: mem?.full_name || 'Member',
        memberPhone: mem?.phone || '',
        planName: item.membership.plan_name_snapshot,
        expiryDate: item.membership.expiry_date,
        daysRemaining: item.daysRemaining,
      };
    });

  return {
    metrics,
    revenueTrend,
    expenseTrend,
    profitTrend,
    membershipGrowth,
    attendanceTrend,
    planDistribution,
    recentMembers,
    recentPayments,
    recentAttendance,
    recentExpenses,
    upcomingExpiries,
  };
}

export function createDashboardService(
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
    async getDashboardData(organizationId: string): Promise<ServiceResult<GymDashboardData>> {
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
          'membership_plans',
          'organization_settings',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [members, balances, payments, attendance, expenses, plans, settingsRows] =
          await Promise.all([
            repo.listMembers(organizationId),
            repo.listMembershipBalances(organizationId),
            repo.listPayments(organizationId),
            repo.listAttendance(organizationId),
            repo.listExpenses(organizationId),
            repo.listPlans(organizationId),
            repo.listOrganizationSettings(organizationId),
          ]);

        const memberLookup = new Map<string, GymMemberRecord>();
        for (const m of members) {
          memberLookup.set(m.id, m);
        }

        const joinedPayments: PaymentWithMemberJoin[] = payments.map((p) => {
          const m = memberLookup.get(p.member_id);
          return {
            ...p,
            gym_members: m ? { full_name: m.full_name } : null,
          };
        });

        const joinedAttendance: AttendanceWithMemberJoin[] = attendance.map((a) => {
          const m = memberLookup.get(a.member_id);
          return {
            ...a,
            gym_members: m ? { full_name: m.full_name, member_code: m.member_code } : null,
          };
        });

        const data = computeDashboardDataFromRows({
          members,
          balances,
          payments: joinedPayments,
          attendance: joinedAttendance,
          expenses,
          plans,
          settingsRows,
        });

        return okResult(data);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [
        membersRes,
        balancesRes,
        paymentsRes,
        attendanceRes,
        expensesRes,
        plansRes,
        settingsRes,
      ] = await Promise.all([
        directClient
          .from('gym_members')
          .select('*')
          .eq('organization_id', organizationId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        directClient
          .from('membership_balances')
          .select('*')
          .eq('organization_id', organizationId),
        directClient
          .from('payments')
          .select('*, gym_members(full_name)')
          .eq('organization_id', organizationId)
          .order('payment_date', { ascending: false }),
        directClient
          .from('attendance')
          .select('*, gym_members(full_name, member_code)')
          .eq('organization_id', organizationId)
          .order('check_in_time', { ascending: false }),
        directClient
          .from('expenses')
          .select('*')
          .eq('organization_id', organizationId)
          .order('expense_date', { ascending: false }),
        directClient
          .from('membership_plans')
          .select('*')
          .eq('organization_id', organizationId),
        directClient
          .from('organization_settings')
          .select('setting_key, setting_value')
          .eq('organization_id', organizationId),
      ]);

      const queryError =
        membersRes.error ||
        balancesRes.error ||
        paymentsRes.error ||
        attendanceRes.error ||
        expensesRes.error ||
        plansRes.error ||
        settingsRes.error;

      if (queryError) {
        const mapped = mapGymDatabaseError(queryError, 'Failed to load dashboard metrics.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const data = computeDashboardDataFromRows({
        members: (membersRes.data ?? []) as GymMemberRecord[],
        balances: (balancesRes.data ?? []) as MembershipBalanceRecord[],
        payments: (paymentsRes.data ?? []) as PaymentWithMemberJoin[],
        attendance: (attendanceRes.data ?? []) as AttendanceWithMemberJoin[],
        expenses: (expensesRes.data ?? []) as ExpenseRecord[],
        plans: (plansRes.data ?? []) as MembershipPlanRecord[],
        settingsRows: (settingsRes.data ?? []) as Array<
          Pick<OrganizationSettingRecord, 'setting_key' | 'setting_value'>
        >,
      });

      return okResult(data);
    },
  };
}

export const dashboardService = createDashboardService();
