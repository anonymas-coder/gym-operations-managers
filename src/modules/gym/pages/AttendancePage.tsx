import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Download,
  LogOut,
  TrendingUp,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import {
  Button,
  Card,
  ChartCard,
  DataTable,
  FilterDropdown,
  PageHeader,
  StatCard,
  StatusText,
  type DataTableColumn,
  type SemanticTone,
} from '../../../components/ui';
import type {
  GymMemberRecord,
  MembershipPlanRecord,
  MembershipRecord,
} from '../../../core/types/database';
import { formatIsoDate } from '../../../core/utils/formatters';
import { CheckInDialog } from '../components/CheckInDialog';
import { MembershipFormDialog } from '../components/MembershipFormDialog';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import { memberService } from '../services/memberService';
import { membershipService } from '../services/membershipService';
import {
  attendanceService,
} from '../services/attendanceService';
import {
  addDaysToIsoDate,
  getTodayIsoDate,
} from '../utils/membershipCalculations';
import {
  buildAbsentMembersCsv,
  buildAttendanceCsv,
  buildHourlyDistributionData,
  buildTrendChartData,
  computeAbsentMembers,
  computeDailyAttendanceMetrics,
  computeMemberAttendanceRankings,
  formatDurationFromMinutes,
  formatTimeAmPm,
  type AbsentMemberItem,
  type AttendanceItemWithMember,
  type MemberAttendanceSummary,
} from '../utils/attendanceCalculations';

export function AttendancePage() {
  const { activeOrganization } = useAuth();
  const organizationId = activeOrganization?.id ?? '';
  const currency = activeOrganization?.currency ?? 'USD';

  const [activeTab, setActiveTab] = useState<'today' | 'history' | 'rankings' | 'absent'>('today');

  const [records, setRecords] = useState<AttendanceItemWithMember[]>([]);
  const [members, setMembers] = useState<GymMemberRecord[]>([]);
  const [plans, setPlans] = useState<MembershipPlanRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [historyDatePreset, setHistoryDatePreset] = useState<'today' | 'yesterday' | 'week' | 'month' | 'custom'>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  // Chart view toggle
  const [chartView, setChartView] = useState<'weeklyTrend' | 'hourlyDistribution'>('weeklyTrend');

  // Absent members filter
  const [absentWindowDays, setAbsentWindowDays] = useState<'7' | '14' | '30' | 'month'>('7');

  // Dialogs
  const [isCheckInOpen, setIsCheckInOpen] = useState(false);
  const [checkInPreselectedMemberId, setCheckInPreselectedMemberId] = useState<string | null>(null);

  // Membership renewal from expired warning
  const [renewalDialogState, setRenewalDialogState] = useState<{
    isOpen: boolean;
    memberId: string | null;
    previousMembership: MembershipRecord | null;
  }>({
    isOpen: false,
    memberId: null,
    previousMembership: null,
  });

  const liveSignal = useLocalTableSignal(
    ['attendance', 'gym_members', 'membership_plans', 'memberships'],
    organizationId
  );

  const loadData = useCallback(
    async (silent = false) => {
      if (!organizationId) {
        setIsLoading(false);
        return;
      }

      if (!silent) {
        setIsLoading(true);
      }
      setLoadError(null);

      const [attendanceRes, membersRes, plansRes] = await Promise.all([
        attendanceService.listAttendance(organizationId),
        memberService.listMembers(organizationId),
        membershipService.listPlans(organizationId),
      ]);

      if (!silent) {
        setIsLoading(false);
      }

      if (!attendanceRes.ok || !attendanceRes.data) {
        setLoadError(attendanceRes.error?.message || 'Unable to load attendance records.');
        return;
      }

      setRecords(attendanceRes.data);
      if (membersRes.ok && membersRes.data) {
        setMembers(membersRes.data.map((m) => m.member));
      }
      if (plansRes.ok && plansRes.data) {
        setPlans(plansRes.data);
      }
    },
    [organizationId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadData(true);
    }
  }, [liveSignal, loadData]);

  const todayIso = getTodayIsoDate();

  const dailyMetrics = useMemo(
    () => computeDailyAttendanceMetrics(records, todayIso),
    [records, todayIso]
  );

  const effectiveHistoryDates = useMemo(() => {
    if (historyDatePreset === 'today') {
      return { from: todayIso, to: todayIso };
    }
    if (historyDatePreset === 'yesterday') {
      const y = addDaysToIsoDate(todayIso, -1);
      return { from: y, to: y };
    }
    if (historyDatePreset === 'week') {
      return { from: addDaysToIsoDate(todayIso, -6), to: todayIso };
    }
    if (historyDatePreset === 'month') {
      return { from: `${todayIso.slice(0, 7)}-01`, to: todayIso };
    }
    if (historyDatePreset === 'custom') {
      return { from: customFrom, to: customTo };
    }
    return { from: '', to: '' };
  }, [historyDatePreset, customFrom, customTo, todayIso]);

  const filteredHistoryRecords = useMemo(() => {
    return records.filter((r) => {
      const rDate = r.attendance_date || r.check_in_time.slice(0, 10);
      if (effectiveHistoryDates.from && rDate < effectiveHistoryDates.from) {
        return false;
      }
      if (effectiveHistoryDates.to && rDate > effectiveHistoryDates.to) {
        return false;
      }
      if (methodFilter !== 'all' && r.check_in_method !== methodFilter) {
        return false;
      }
      if (statusFilter === 'active' && r.check_out_time !== null) {
        return false;
      }
      if (statusFilter === 'completed' && r.check_out_time === null) {
        return false;
      }
      return true;
    });
  }, [records, effectiveHistoryDates, methodFilter, statusFilter]);

  const todayRecords = useMemo(
    () => records.filter((r) => (r.attendance_date || r.check_in_time.slice(0, 10)) === todayIso),
    [records, todayIso]
  );

  const weeklyTrendData = useMemo(
    () => buildTrendChartData(records, 7, todayIso),
    [records, todayIso]
  );

  const hourlyDistributionData = useMemo(
    () => buildHourlyDistributionData(records, todayIso),
    [records, todayIso]
  );

  const membersLookup = useMemo(() => {
    const map = new Map<string, GymMemberRecord>();
    for (const m of members) {
      map.set(m.id, m);
    }
    return map;
  }, [members]);

  const frequencyRankings = useMemo(
    () => computeMemberAttendanceRankings(records, membersLookup),
    [records, membersLookup]
  );

  const absentReportingWindow = useMemo(() => {
    if (absentWindowDays === '7') {
      return { from: addDaysToIsoDate(todayIso, -6), to: todayIso, label: 'Past 7 Days' };
    }
    if (absentWindowDays === '14') {
      return { from: addDaysToIsoDate(todayIso, -13), to: todayIso, label: 'Past 14 Days' };
    }
    if (absentWindowDays === '30') {
      return { from: addDaysToIsoDate(todayIso, -29), to: todayIso, label: 'Past 30 Days' };
    }
    return {
      from: `${todayIso.slice(0, 7)}-01`,
      to: todayIso,
      label: 'This Month',
    };
  }, [absentWindowDays, todayIso]);

  const absentMembers = useMemo(
    () =>
      computeAbsentMembers(
        members,
        records,
        absentReportingWindow.from,
        absentReportingWindow.to,
        todayIso
      ),
    [members, records, absentReportingWindow, todayIso]
  );

  const handleCheckOut = useCallback(
    async (attendanceId: string, memberName: string) => {
      if (!organizationId) return;
      setActionError(null);
      const res = await attendanceService.checkOut(organizationId, attendanceId);
      if (!res.ok) {
        setActionError(res.error?.message || 'Unable to record check-out.');
        return;
      }
      setBannerNotice(`Checked out ${memberName}. Session closed.`);
      await loadData();
    },
    [organizationId, loadData]
  );

  const handleExportAttendanceCsv = () => {
    const csv = buildAttendanceCsv(filteredHistoryRecords);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `atlasgym-attendance-${todayIso}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportAbsentCsv = () => {
    const csv = buildAbsentMembersCsv(absentMembers);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `atlasgym-absent-members-${todayIso}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const todayColumns: DataTableColumn<AttendanceItemWithMember>[] = useMemo(
    () => [
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (r) => r.memberName.toLowerCase(),
        render: (r) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {r.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {r.memberCode ? `${r.memberCode} · ` : ''}
              {r.memberPhone}
            </p>
          </div>
        ),
      },
      {
        key: 'checkInTime',
        header: 'Check In',
        sortable: true,
        sortValue: (r) => r.check_in_time,
        render: (r) => (
          <span className="font-mono-data text-xs">
            {formatTimeAmPm(r.check_in_time)}
          </span>
        ),
      },
      {
        key: 'checkOutTime',
        header: 'Check Out',
        sortable: true,
        sortValue: (r) => r.check_out_time || '',
        render: (r) =>
          r.check_out_time ? (
            <span className="font-mono-data text-xs">
              {formatTimeAmPm(r.check_out_time)}
            </span>
          ) : (
            <StatusText label="On Floor" tone="success" />
          ),
      },
      {
        key: 'duration',
        header: 'Duration',
        render: (r) => (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {r.durationFormatted}
          </span>
        ),
      },
      {
        key: 'method',
        header: 'Method',
        render: (r) => (
          <div className="text-xs capitalize">
            <span>{r.check_in_method || 'manual'}</span>
            {r.is_override ? (
              <span className="block text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                Override
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'actions',
        header: 'Action',
        align: 'right',
        render: (r) =>
          !r.check_out_time ? (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<LogOut className="h-3.5 w-3.5" />}
              onClick={() => void handleCheckOut(r.id, r.memberName)}
            >
              Check Out
            </Button>
          ) : (
            <span className="text-xs text-slate-400">Completed</span>
          ),
      },
    ],
    [handleCheckOut]
  );

  const historyColumns: DataTableColumn<AttendanceItemWithMember>[] = useMemo(
    () => [
      {
        key: 'date',
        header: 'Date',
        sortable: true,
        sortValue: (r) => r.attendance_date,
        render: (r) => (
          <span className="text-xs whitespace-nowrap">
            {formatIsoDate(r.attendance_date)}
          </span>
        ),
      },
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (r) => r.memberName.toLowerCase(),
        render: (r) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {r.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {r.memberCode || r.memberPhone}
            </p>
          </div>
        ),
      },
      {
        key: 'checkInTime',
        header: 'In',
        sortable: true,
        sortValue: (r) => r.check_in_time,
        render: (r) => (
          <span className="font-mono-data text-xs">
            {formatTimeAmPm(r.check_in_time)}
          </span>
        ),
      },
      {
        key: 'checkOutTime',
        header: 'Out',
        sortable: true,
        sortValue: (r) => r.check_out_time || '',
        render: (r) =>
          r.check_out_time ? (
            <span className="font-mono-data text-xs">
              {formatTimeAmPm(r.check_out_time)}
            </span>
          ) : (
            <StatusText label="On Floor" tone="success" />
          ),
      },
      {
        key: 'duration',
        header: 'Duration',
        render: (r) => (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {r.durationFormatted}
          </span>
        ),
      },
      {
        key: 'method',
        header: 'Method',
        render: (r) => (
          <div className="text-xs capitalize">
            <span>{r.check_in_method || 'manual'}</span>
            {r.is_override ? (
              <span className="block text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                Override
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'notes',
        header: 'Notes',
        render: (r) => (
          <span className="text-xs text-slate-500 max-w-xs truncate block">
            {r.override_reason ? `[Override: ${r.override_reason}] ` : ''}
            {r.notes || '—'}
          </span>
        ),
      },
      {
        key: 'actions',
        header: 'Action',
        align: 'right',
        render: (r) =>
          !r.check_out_time ? (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<LogOut className="h-3.5 w-3.5" />}
              onClick={() => void handleCheckOut(r.id, r.memberName)}
            >
              Check Out
            </Button>
          ) : (
            <span className="text-xs text-slate-400">Completed</span>
          ),
      },
    ],
    [handleCheckOut]
  );

  const rankingsColumns: DataTableColumn<MemberAttendanceSummary>[] = useMemo(
    () => [
      {
        key: 'rank',
        header: '#',
        render: (r) => (
          <span className="font-mono-data text-xs font-semibold text-slate-500">
            {r.rank ?? '—'}
          </span>
        ),
      },
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (r) => r.memberName.toLowerCase(),
        render: (r) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {r.memberName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {r.memberCode || r.memberPhone}
            </p>
          </div>
        ),
      },
      {
        key: 'totalVisits',
        header: 'Total Visits',
        align: 'right',
        sortable: true,
        sortValue: (r) => r.totalVisits,
        render: (r) => (
          <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono-data">
            {r.totalVisits} visit{r.totalVisits === 1 ? '' : 's'}
          </span>
        ),
      },
      {
        key: 'avgDuration',
        header: 'Avg Duration',
        align: 'right',
        sortable: true,
        sortValue: (r) => r.avgDurationMinutes ?? 0,
        render: (r) => (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {formatDurationFromMinutes(r.avgDurationMinutes)}
          </span>
        ),
      },
      {
        key: 'lastVisit',
        header: 'Last Check-In',
        sortable: true,
        sortValue: (r) => r.lastCheckInTime || '',
        render: (r) => (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {r.lastCheckInTime
              ? `${formatIsoDate(r.lastVisitDate)} (${formatTimeAmPm(r.lastCheckInTime)})`
              : '—'}
          </span>
        ),
      },
      {
        key: 'action',
        header: 'Action',
        align: 'right',
        render: (r) => (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<CalendarCheck className="h-3.5 w-3.5" />}
            onClick={() => {
              setCheckInPreselectedMemberId(r.memberId);
              setIsCheckInOpen(true);
            }}
          >
            Check In
          </Button>
        ),
      },
    ],
    []
  );

  const absentColumns: DataTableColumn<AbsentMemberItem>[] = useMemo(
    () => [
      {
        key: 'member',
        header: 'Member',
        sortable: true,
        sortValue: (i) => i.member.full_name.toLowerCase(),
        render: (i) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {i.member.full_name}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {i.member.member_code ? `${i.member.member_code} · ` : ''}
              {i.member.phone}
            </p>
          </div>
        ),
      },
      {
        key: 'joiningDate',
        header: 'Joined',
        sortable: true,
        sortValue: (i) => i.member.joining_date,
        render: (i) => (
          <span className="text-xs">{formatIsoDate(i.member.joining_date)}</span>
        ),
      },
      {
        key: 'lastVisit',
        header: 'Last Visit Date',
        sortable: true,
        sortValue: (i) => i.lastVisitDate || '',
        render: (i) => (
          <span className="text-xs font-medium">
            {i.lastVisitDate ? formatIsoDate(i.lastVisitDate) : 'Never Visited'}
          </span>
        ),
      },
      {
        key: 'daysAbsent',
        header: 'Days Absent',
        align: 'right',
        sortable: true,
        sortValue: (i) => i.daysAbsent,
        render: (i) => (
          <span
            className={`font-semibold font-mono-data tabular-nums ${
              i.daysAbsent > 14
                ? 'text-red-700 dark:text-red-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {i.daysAbsent} day{i.daysAbsent === 1 ? '' : 's'}
          </span>
        ),
      },
      {
        key: 'actions',
        header: 'Action',
        align: 'right',
        render: (i) => (
          <Button
            variant="primary"
            size="sm"
            leftIcon={<CalendarCheck className="h-3.5 w-3.5" />}
            onClick={() => {
              setCheckInPreselectedMemberId(i.member.id);
              setIsCheckInOpen(true);
            }}
          >
            Check In
          </Button>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        description="Manage daily member check-ins, active floor occupancy, visit history, attendance trends, and retention reports."
        metadata={[
          activeOrganization?.name || 'Gym Organization',
          `${dailyMetrics.totalCheckInsToday} Today`,
          `${dailyMetrics.currentlyCheckedIn} Active On Floor`,
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'history' ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="h-4 w-4" />}
                onClick={handleExportAttendanceCsv}
                disabled={filteredHistoryRecords.length === 0}
              >
                Export CSV
              </Button>
            ) : null}
            {activeTab === 'absent' ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="h-4 w-4" />}
                onClick={handleExportAbsentCsv}
                disabled={absentMembers.length === 0}
              >
                Export Absent List
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              leftIcon={<CalendarCheck className="h-4 w-4" />}
              onClick={() => {
                setCheckInPreselectedMemberId(null);
                setIsCheckInOpen(true);
              }}
              disabled={!organizationId || members.length === 0}
            >
              Check In Member
            </Button>
          </div>
        }
      />

      {/* 4 Attendance KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Check-ins Today"
          value={String(dailyMetrics.totalCheckInsToday)}
          contextText={`${dailyMetrics.completedVisitsToday} completed visits`}
          trend={dailyMetrics.totalCheckInsToday > 0 ? 'up' : 'neutral'}
          icon={<CalendarCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Currently On Floor"
          value={String(dailyMetrics.currentlyCheckedIn)}
          contextText="Checked in without check-out"
          trend={dailyMetrics.currentlyCheckedIn > 0 ? 'up' : 'neutral'}
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="Avg Session Duration"
          value={formatDurationFromMinutes(dailyMetrics.avgDurationMinutesToday)}
          contextText={dailyMetrics.peakHourLabel ? `Peak: ${dailyMetrics.peakHourLabel}` : 'Today average'}
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          label="Absent Active Members"
          value={String(absentMembers.length)}
          contextText={`No visits in ${absentReportingWindow.label}`}
          trend={absentMembers.length > 0 ? 'down' : 'neutral'}
          icon={<UserX className="h-4 w-4" />}
        />
      </div>

      {bannerNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bannerNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="text-xs font-medium underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-medium underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Attendance Trend Chart */}
      <ChartCard
        title={chartView === 'weeklyTrend' ? '7-Day Attendance Trend' : "Today's Hourly Check-in Distribution"}
        description={
          chartView === 'weeklyTrend'
            ? 'Total unique visits recorded per day over the last week.'
            : 'Hourly check-in volume throughout operating hours today.'
        }
        data={chartView === 'weeklyTrend' ? weeklyTrendData : hourlyDistributionData}
        dataKey={chartView === 'weeklyTrend' ? 'visits' : 'checkIns'}
        chartType={chartView === 'weeklyTrend' ? 'area' : 'bar'}
        accentColor="#059669"
        action={
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setChartView('weeklyTrend')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                chartView === 'weeklyTrend'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              7-Day Trend
            </button>
            <button
              type="button"
              onClick={() => setChartView('hourlyDistribution')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                chartView === 'hourlyDistribution'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Today Hourly
            </button>
          </div>
        }
      />

      {/* Navigation Tabs */}
      <div
        className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800"
        role="tablist"
        aria-label="Attendance views"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'today'}
          onClick={() => setActiveTab('today')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            activeTab === 'today'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          Today's Floor ({dailyMetrics.totalCheckInsToday})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          onClick={() => setActiveTab('history')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            activeTab === 'history'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          Attendance History ({records.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'rankings'}
          onClick={() => setActiveTab('rankings')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            activeTab === 'rankings'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          Frequency Rankings ({frequencyRankings.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'absent'}
          onClick={() => setActiveTab('absent')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
            activeTab === 'absent'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          Absent Members ({absentMembers.length})
        </button>
      </div>

      <Card>
        {activeTab === 'today' ? (
          <DataTable
            rows={todayRecords}
            columns={todayColumns}
            getRowKey={(r) => r.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={() => void loadData(false)}
            searchPlaceholder="Search today's visits by member name, ID, or phone..."
            searchFilter={(r, q) =>
              r.memberName.toLowerCase().includes(q) ||
              (r.memberCode || '').toLowerCase().includes(q) ||
              r.memberPhone.toLowerCase().includes(q)
            }
            emptyTitle="No check-ins recorded today"
            emptyDescription="Use the Check In Member button to mark attendance as members arrive at the facility."
            emptyActionLabel="Check In First Member"
            onEmptyAction={() => {
              setCheckInPreselectedMemberId(null);
              setIsCheckInOpen(true);
            }}
          />
        ) : activeTab === 'history' ? (
          <DataTable
            rows={filteredHistoryRecords}
            columns={historyColumns}
            getRowKey={(r) => r.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={loadData}
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Search attendance history..."
            searchFilter={(r, q) =>
              r.memberName.toLowerCase().includes(q) ||
              (r.memberCode || '').toLowerCase().includes(q) ||
              r.memberPhone.toLowerCase().includes(q) ||
              (r.notes || '').toLowerCase().includes(q)
            }
            filterSlot={
              <div className="flex flex-wrap items-center gap-2">
                <FilterDropdown
                  id="attendance-history-date-preset"
                  label="Filter by date"
                  value={historyDatePreset}
                  onChange={(v) =>
                    setHistoryDatePreset(
                      v as 'today' | 'yesterday' | 'week' | 'month' | 'custom'
                    )
                  }
                  options={[
                    { value: 'today', label: 'Today' },
                    { value: 'yesterday', label: 'Yesterday' },
                    { value: 'week', label: 'Last 7 Days' },
                    { value: 'month', label: 'This Month' },
                    { value: 'custom', label: 'Custom Range' },
                  ]}
                />
                {historyDatePreset === 'custom' ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      aria-label="From date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
                    />
                    <span className="text-xs text-slate-400">to</span>
                    <input
                      type="date"
                      aria-label="To date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
                    />
                  </div>
                ) : null}
                <FilterDropdown
                  id="attendance-history-status"
                  label="Filter by status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: 'all', label: 'All Sessions' },
                    { value: 'active', label: 'Currently On Floor' },
                    { value: 'completed', label: 'Completed Visits' },
                  ]}
                />
                <FilterDropdown
                  id="attendance-history-method"
                  label="Filter by method"
                  value={methodFilter}
                  onChange={setMethodFilter}
                  options={[
                    { value: 'all', label: 'All Methods' },
                    { value: 'manual', label: 'Manual' },
                    { value: 'qr', label: 'QR Scan' },
                    { value: 'card', label: 'Keycard' },
                    { value: 'biometric', label: 'Biometric' },
                  ]}
                />
              </div>
            }
            emptyTitle="No attendance records in selected filter"
            emptyDescription="Try selecting a different date range or clearing your search."
          />
        ) : activeTab === 'rankings' ? (
          <DataTable
            rows={frequencyRankings}
            columns={rankingsColumns}
            getRowKey={(r) => r.memberId}
            isLoading={isLoading}
            error={loadError}
            onRetry={loadData}
            searchPlaceholder="Search member rankings..."
            searchFilter={(r, q) =>
              r.memberName.toLowerCase().includes(q) ||
              (r.memberCode || '').toLowerCase().includes(q)
            }
            emptyTitle="No attendance rankings available"
            emptyDescription="Member visit frequency and duration analytics will compile once attendance records are saved."
          />
        ) : (
          <DataTable
            rows={absentMembers}
            columns={absentColumns}
            getRowKey={(i) => i.member.id}
            isLoading={isLoading}
            error={loadError}
            onRetry={loadData}
            searchPlaceholder="Search absent members..."
            searchFilter={(i, q) =>
              i.member.full_name.toLowerCase().includes(q) ||
              (i.member.member_code || '').toLowerCase().includes(q) ||
              i.member.phone.toLowerCase().includes(q)
            }
            filterSlot={
              <FilterDropdown
                id="absent-window-filter"
                label="Absent reporting window"
                value={absentWindowDays}
                onChange={(v) =>
                  setAbsentWindowDays(v as '7' | '14' | '30' | 'month')
                }
                options={[
                  { value: '7', label: 'Absent in Past 7 Days' },
                  { value: '14', label: 'Absent in Past 14 Days' },
                  { value: '30', label: 'Absent in Past 30 Days' },
                  { value: 'month', label: 'Absent This Month' },
                ]}
              />
            }
            emptyTitle="No absent members in this window"
            emptyDescription="All active members in your gym have attended at least once during this reporting period."
          />
        )}
      </Card>

      {organizationId ? (
        <>
          <CheckInDialog
            isOpen={isCheckInOpen}
            onClose={() => setIsCheckInOpen(false)}
            organizationId={organizationId}
            members={members}
            preselectedMemberId={checkInPreselectedMemberId}
            onCheckedIn={(attendanceId, memberName) => {
              setBannerNotice(`Checked in ${memberName}. Attendance recorded in Supabase.`);
              void loadData();
            }}
            onCheckedOut={(attendanceId, memberName) => {
              setBannerNotice(`Checked out ${memberName}. Session closed.`);
              void loadData();
            }}
            onOpenRenewMembership={(memberId, previousMembership) => {
              setRenewalDialogState({
                isOpen: true,
                memberId,
                previousMembership,
              });
            }}
          />

          <MembershipFormDialog
            isOpen={renewalDialogState.isOpen}
            onClose={() =>
              setRenewalDialogState({
                isOpen: false,
                memberId: null,
                previousMembership: null,
              })
            }
            organizationId={organizationId}
            currency={currency}
            members={members}
            plans={plans}
            preselectedMemberId={renewalDialogState.memberId}
            renewingMembership={renewalDialogState.previousMembership}
            onSaved={() => {
              setBannerNotice('Membership renewed successfully.');
              void loadData();
            }}
          />
        </>
      ) : null}
    </div>
  );
}
