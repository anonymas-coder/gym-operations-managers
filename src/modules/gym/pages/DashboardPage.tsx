import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../../core/contexts/AuthContext';
import { formatCurrencyCents, formatIsoDate } from '../../../core/utils/formatters';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  ChartCard,
  DataTable,
  PageHeader,
  StatCard,
  type DataTableColumn,
} from '../../../components/ui';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import {
  dashboardService,
  type GymDashboardData,
  type DashboardRecentMember,
  type DashboardRecentPayment,
  type DashboardRecentAttendance,
  type DashboardRecentExpense,
  type DashboardUpcomingExpiry,
} from '../services/dashboardService';

interface DashboardPageProps {
  onNavigate: (navId: string) => void;
  onOpenChecklist: () => void;
}

export function DashboardPage({
  onNavigate,
  onOpenChecklist: _onOpenChecklist,
}: DashboardPageProps) {
  const { activeOrganization } = useAuth();
  const orgId = activeOrganization?.id;
  const currency = activeOrganization?.currency ?? 'USD';

  const [data, setData] = useState<GymDashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const liveSignal = useLocalTableSignal(
    [
      'gym_members',
      'memberships',
      'payments',
      'attendance',
      'expenses',
      'membership_plans',
      'organization_settings',
    ],
    orgId
  );

  const loadData = useCallback(
    async (silent = false) => {
      if (!orgId) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError(null);

      const res = await dashboardService.getDashboardData(orgId);
      if (res.ok && res.data) {
        setData(res.data);
      } else {
        setError(res.error?.message || 'Failed to load dashboard metrics.');
      }
      if (!silent) {
        setIsLoading(false);
      }
    },
    [orgId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadData(true);
    }
  }, [liveSignal, loadData]);

  const metrics = data?.metrics;

  const paymentColumns: DataTableColumn<DashboardRecentPayment>[] = [
    { key: 'memberName', header: 'Member', render: (r) => r.memberName },
    { key: 'paymentDate', header: 'Date', render: (r) => r.paymentDate },
    {
      key: 'paymentMethod',
      header: 'Method',
      render: (r) => (
        <div className="flex items-center gap-2">
          <span className="uppercase text-xs font-medium">{r.paymentMethod}</span>
          {r.localSyncStatus && r.localSyncStatus !== 'synced' ? (
            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              Pending Sync
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (r) => formatCurrencyCents(Math.round(r.amount * 100), currency),
    },
  ];

  const memberColumns: DataTableColumn<DashboardRecentMember>[] = [
    { key: 'memberCode', header: 'ID', render: (r) => r.memberCode || '—' },
    { key: 'fullName', header: 'Full Name', render: (r) => <span className="font-semibold">{r.fullName}</span> },
    { key: 'phone', header: 'Phone', render: (r) => r.phone },
    { key: 'joiningDate', header: 'Joined', render: (r) => r.joiningDate },
  ];

  const attendanceColumns: DataTableColumn<DashboardRecentAttendance>[] = [
    { key: 'memberName', header: 'Member', render: (r) => r.memberName },
    { key: 'attendanceDate', header: 'Date', render: (r) => r.attendanceDate },
    {
      key: 'checkInTime',
      header: 'Check-In',
      align: 'right',
      render: (r) => new Date(r.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ];

  const expiryColumns: DataTableColumn<DashboardUpcomingExpiry>[] = [
    { key: 'memberName', header: 'Member', render: (r) => <span className="font-semibold">{r.memberName}</span> },
    { key: 'planName', header: 'Plan', render: (r) => r.planName },
    { key: 'expiryDate', header: 'Expiry Date', render: (r) => r.expiryDate },
    {
      key: 'daysRemaining',
      header: 'Days Left',
      align: 'right',
      render: (r) => (
        <span className={`inline-flex px-2 py-0.5 rounded text-xs font-semibold ${r.daysRemaining <= 3 ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}`}>
          {r.daysRemaining === 0 ? 'Expires Today' : `${r.daysRemaining} days`}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gym Management Dashboard"
        description="Real-time operational metrics, financial cash-flow, attendance tracking, and expiry monitoring."
        metadata={[activeOrganization?.name || 'Gym', 'Live Supabase Data']}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('reports')}
            >
              View Reports & P&L
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate('members')}
              leftIcon={<UserPlus className="h-4 w-4" />}
            >
              Manage Members
            </Button>
          </div>
        }
      />

      {/* 8 KPI Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Members"
          value={String(metrics?.totalMembers ?? 0)}
          contextText="All registered members"
          icon={<Users className="h-4 w-4 text-blue-500" />}
        />
        <StatCard
          label="Active Members"
          value={String(metrics?.activeMembers ?? 0)}
          contextText="Valid current membership"
          icon={<UserCheck className="h-4 w-4 text-emerald-500" />}
        />
        <StatCard
          label="Expired Memberships"
          value={String(metrics?.expiredMemberships ?? 0)}
          contextText="Requires renewal"
          icon={<AlertTriangle className="h-4 w-4 text-rose-500" />}
        />
        <StatCard
          label="New Members (Month)"
          value={String(metrics?.newMembersThisMonth ?? 0)}
          contextText="Registered this month"
          icon={<UserPlus className="h-4 w-4 text-indigo-500" />}
        />
        <StatCard
          label="Today's Attendance"
          value={String(metrics?.todaysAttendance ?? 0)}
          contextText="Floor check-ins today"
          icon={<CalendarCheck className="h-4 w-4 text-violet-500" />}
        />
        <StatCard
          label="Monthly Revenue"
          value={formatCurrencyCents(Math.round((metrics?.monthlyRevenue ?? 0) * 100), currency)}
          contextText="Cash-basis collections"
          icon={<DollarSign className="h-4 w-4 text-emerald-600" />}
        />
        <StatCard
          label="Pending Payments"
          value={formatCurrencyCents(Math.round((metrics?.pendingPaymentsTotal ?? 0) * 100), currency)}
          contextText="Outstanding balances"
          icon={<CreditCard className="h-4 w-4 text-amber-500" />}
        />
        <StatCard
          label="Expiry Alerts"
          value={String(metrics?.expiryAlertsCount ?? 0)}
          contextText="Expiring within 7 days"
          icon={<Activity className="h-4 w-4 text-amber-600" />}
        />
      </div>

      {/* 6 Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
        <ChartCard
          title="Monthly Revenue"
          description="Cash-basis collections over the last 6 months"
          data={data?.revenueTrend || []}
          dataKey="value"
          chartType="area"
          accentColor="#059669"
          isLoading={isLoading}
          error={error}
        />
        <ChartCard
          title="Monthly Expense"
          description="Operating expenses over the last 6 months"
          data={data?.expenseTrend || []}
          dataKey="value"
          chartType="bar"
          accentColor="#dc2626"
          isLoading={isLoading}
          error={error}
        />
        <ChartCard
          title="Profit / Loss Trend"
          description="Revenue minus operating expenses"
          data={data?.profitTrend || []}
          dataKey="value"
          chartType="area"
          accentColor="#2563eb"
          isLoading={isLoading}
          error={error}
        />
        <ChartCard
          title="Membership Growth"
          description="New registrations per month"
          data={data?.membershipGrowth || []}
          dataKey="value"
          chartType="bar"
          accentColor="#7c3aed"
          isLoading={isLoading}
          error={error}
        />
        <ChartCard
          title="Attendance Trend"
          description="Daily check-in volume over the last 7 days"
          data={data?.attendanceTrend || []}
          dataKey="value"
          chartType="area"
          accentColor="#d97706"
          isLoading={isLoading}
          error={error}
        />
        <ChartCard
          title="Plan Distribution"
          description="Active memberships across plans"
          data={data?.planDistribution || []}
          dataKey="value"
          chartType="bar"
          accentColor="#0891b2"
          isLoading={isLoading}
          error={error}
        />
      </div>

      {/* Tables / Activity Feeds */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Membership Expiry Alerts"
            description="Active memberships nearing expiry date."
          />
          <CardContent>
            <DataTable
              rows={data?.upcomingExpiries || []}
              columns={expiryColumns}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              enablePagination={false}
              emptyTitle="No expiry alerts"
              emptyDescription="All active memberships are up to date."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Latest Payments"
            description="Recent successful cash-basis transactions."
          />
          <CardContent>
            <DataTable
              rows={data?.recentPayments || []}
              columns={paymentColumns}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              enablePagination={false}
              emptyTitle="No payment records"
              emptyDescription="Payments recorded against memberships will list here."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Recently Registered Members"
            description="Newest member signups."
          />
          <CardContent>
            <DataTable
              rows={data?.recentMembers || []}
              columns={memberColumns}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              enablePagination={false}
              emptyTitle="No members found"
              emptyDescription="Registered gym members will appear here."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Recent Attendance Activity"
            description="Latest gym floor check-ins."
          />
          <CardContent>
            <DataTable
              rows={data?.recentAttendance || []}
              columns={attendanceColumns}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              enablePagination={false}
              emptyTitle="No attendance logs"
              emptyDescription="Member check-ins on the gym floor will record here."
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
