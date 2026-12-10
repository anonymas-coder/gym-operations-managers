import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  DollarSign,
  Download,
  Printer,
  TrendingDown,
  TrendingUp,
  Users,
  ShieldAlert,
  Clock,
} from 'lucide-react';
import { useAuth } from '../../../core/contexts/AuthContext';
import { formatCurrencyCents } from '../../../core/utils/formatters';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  ChartCard,
  DataTable,
  FilterDropdown,
  PageHeader,
  StatCard,
  type DataTableColumn,
} from '../../../components/ui';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import {
  reportsService,
  type ComprehensiveReportData,
} from '../services/reportsService';
import { getTodayIsoDate } from '../utils/membershipCalculations';

export function ReportsPage() {
  const { activeOrganization } = useAuth();
  const orgId = activeOrganization?.id;
  const currency = activeOrganization?.currency ?? 'USD';

  const [dateRange, setDateRange] = useState<'7d' | '30d' | '90d' | 'ytd' | 'all'>('30d');
  const [reportData, setReportData] = useState<ComprehensiveReportData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const liveSignal = useLocalTableSignal(
    ['payments', 'expenses', 'memberships', 'gym_members', 'attendance'],
    orgId
  );

  const loadReports = useCallback(
    async (silent = false) => {
      if (!orgId) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError(null);

      const res = await reportsService.getComprehensiveReports(orgId, dateRange);
      if (res.ok && res.data) {
        setReportData(res.data);
      } else {
        setError(res.error?.message || 'Failed to generate comprehensive reports.');
      }
      if (!silent) {
        setIsLoading(false);
      }
    },
    [orgId, dateRange]
  );

  useEffect(() => {
    void loadReports(false);
  }, [loadReports]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadReports(true);
    }
  }, [liveSignal, loadReports]);

  const financial = reportData?.financial;
  const membership = reportData?.membership;
  const attendance = reportData?.attendance;

  const statementColumns: DataTableColumn<any>[] = [
    { key: 'period', header: 'Period', render: (r) => <span className="font-semibold">{r.period}</span> },
    {
      key: 'revenue',
      header: 'Cash Revenue',
      align: 'right',
      render: (r) => formatCurrencyCents(Math.round(r.revenue * 100), currency),
    },
    {
      key: 'expenses',
      header: 'Operating Expenses',
      align: 'right',
      render: (r) => formatCurrencyCents(Math.round(r.expenses * 100), currency),
    },
    {
      key: 'net',
      header: 'Net Profit',
      align: 'right',
      render: (r) => (
        <span className={r.net >= 0 ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
          {formatCurrencyCents(Math.round(r.net * 100), currency)}
        </span>
      ),
    },
    { key: 'activeMembers', header: 'Active Members', align: 'right', render: (r) => r.activeMembers },
  ];

  const planColumns: DataTableColumn<any>[] = [
    { key: 'planName', header: 'Membership Plan', render: (r) => <span className="font-semibold">{r.planName}</span> },
    { key: 'count', header: 'Active Subscribers', align: 'right', render: (r) => r.count },
    { key: 'revenueShare', header: 'Revenue Share', align: 'right', render: (r) => `${r.revenueShare}%` },
  ];

  const frequentColumns: DataTableColumn<any>[] = [
    { key: 'memberName', header: 'Member Name', render: (r) => <span className="font-semibold">{r.memberName}</span> },
    { key: 'memberCode', header: 'ID', render: (r) => r.memberCode || '—' },
    { key: 'visitCount', header: 'Total Check-Ins', align: 'right', render: (r) => r.visitCount },
  ];

  const absentColumns: DataTableColumn<any>[] = [
    { key: 'fullName', header: 'Member Name', render: (r) => <span className="font-semibold">{r.fullName}</span> },
    { key: 'phone', header: 'Phone', render: (r) => r.phone },
    {
      key: 'daysAbsent',
      header: 'Days Absent',
      align: 'right',
      render: (r) => (
        <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
          {r.daysAbsent} days
        </span>
      ),
    },
  ];

  const rangeLabel =
    dateRange === '7d'
      ? 'Last 7 Days'
      : dateRange === '30d'
      ? 'Last 30 Days'
      : dateRange === '90d'
      ? 'Last 90 Days'
      : dateRange === 'ytd'
      ? 'Year to Date'
      : 'All Time';

  const handleExportCsv = () => {
    if (!reportData) return;
    const rows = [
      ['Report Category', 'Metric', 'Value'],
      ['Financial', `${rangeLabel} Revenue`, financial?.rangeRevenue || 0],
      ['Financial', `${rangeLabel} Expenses`, financial?.rangeExpenses || 0],
      ['Financial', `${rangeLabel} Net Profit`, financial?.rangeNetProfit || 0],
      ['Financial', 'Daily Revenue', financial?.dailyRevenue || 0],
      ['Financial', 'Weekly Revenue', financial?.weeklyRevenue || 0],
      ['Financial', 'Monthly Revenue', financial?.monthlyRevenue || 0],
      ['Financial', 'Annual Revenue', financial?.annualRevenue || 0],
      ['Financial', 'Monthly Expenses', financial?.monthlyExpenses || 0],
      ['Financial', 'Annual Expenses', financial?.annualExpenses || 0],
      ['Membership', 'Active Members', membership?.activeCount || 0],
      ['Membership', 'Expired Memberships', membership?.expiredCount || 0],
      ['Membership', 'Upcoming Expirations', membership?.upcomingExpiryCount || 0],
      ['Attendance', "Today's Attendance", attendance?.todaysAttendance || 0],
      ['Attendance', 'Monthly Attendance', attendance?.monthlyAttendance || 0],
      ['Attendance', `${rangeLabel} Attendance`, attendance?.rangeAttendance || 0],
    ];

    const csvContent = rows.map((e) => e.join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `gym-comprehensive-report-${getTodayIsoDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Analytics"
        description="Cash-basis financial P&L statements, membership distribution, plan popularity, and attendance insights."
        metadata={['Financials', 'Supabase Analytics']}
        actions={
          <div className="flex items-center gap-2">
            <FilterDropdown
              id="report-range-filter"
              label="Date range"
              value={dateRange}
              onChange={(val) => setDateRange(val as any)}
              options={[
                { value: '7d', label: 'Last 7 days' },
                { value: '30d', label: 'Last 30 days' },
                { value: '90d', label: 'Last 90 days' },
                { value: 'ytd', label: 'Year to date' },
                { value: 'all', label: 'All time' },
              ]}
            />
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Printer className="h-4 w-4" />}
              onClick={handlePrint}
            >
              Print
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Download className="h-4 w-4" />}
              onClick={handleExportCsv}
            >
              Export CSV
            </Button>
          </div>
        }
      />

      {/* Financial P&L Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={`Revenue (${rangeLabel})`}
          value={formatCurrencyCents(Math.round((financial?.rangeRevenue ?? 0) * 100), currency)}
          contextText="Cash-basis collections"
          icon={<DollarSign className="h-4 w-4 text-emerald-500" />}
        />
        <StatCard
          label={`Expenses (${rangeLabel})`}
          value={formatCurrencyCents(Math.round((financial?.rangeExpenses ?? 0) * 100), currency)}
          contextText="Operating disbursements"
          icon={<TrendingDown className="h-4 w-4 text-rose-500" />}
        />
        <StatCard
          label={`Net Profit (${rangeLabel})`}
          value={formatCurrencyCents(Math.round((financial?.rangeNetProfit ?? 0) * 100), currency)}
          contextText="Revenue minus Expenses"
          icon={<TrendingUp className="h-4 w-4 text-blue-500" />}
        />
        <StatCard
          label="Annual Revenue"
          value={formatCurrencyCents(Math.round((financial?.annualRevenue ?? 0) * 100), currency)}
          contextText="Year-to-date inflows"
          icon={<BarChart3 className="h-4 w-4 text-indigo-500" />}
        />
      </div>

      {/* Financial Statement Table */}
      <Card>
        <CardHeader
          title="Monthly Profit & Loss Statement"
          description="Cash-basis revenue compared against operating expenses."
        />
        <CardContent>
          <DataTable
            rows={reportData?.statementRows || []}
            columns={statementColumns}
            getRowKey={(r) => r.period}
            isLoading={isLoading}
            error={error}
            enablePagination={false}
          />
        </CardContent>
      </Card>

      {/* Membership & Attendance Reports Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Membership Plan Popularity"
            description="Active subscriber count and revenue share per plan."
          />
          <CardContent>
            <DataTable
              rows={membership?.planPopularity || []}
              columns={planColumns}
              getRowKey={(r) => r.planName}
              isLoading={isLoading}
              enablePagination={false}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Member Attendance Frequency"
            description="Most frequent gym visitors in the current period."
          />
          <CardContent>
            <DataTable
              rows={attendance?.frequentAttendees || []}
              columns={frequentColumns}
              getRowKey={(r) => r.memberName}
              isLoading={isLoading}
              enablePagination={false}
            />
          </CardContent>
        </Card>
      </div>

      {/* Absent Members Report */}
      <Card>
        <CardHeader
          title="Absent Members Report"
          description="Active members with no check-ins for 7+ days."
        />
        <CardContent>
          <DataTable
            rows={attendance?.absentMembers || []}
            columns={absentColumns}
            getRowKey={(r) => r.memberId}
            isLoading={isLoading}
            enablePagination={false}
            emptyTitle="No absent members"
            emptyDescription="All active members have checked in recently."
          />
        </CardContent>
      </Card>
    </div>
  );
}
