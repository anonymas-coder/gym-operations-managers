import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle,
  Clock,
  DollarSign,
  Download,
  Dumbbell,
  Edit,
  Eye,
  LogOut,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../../../core/contexts/AuthContext';
import { formatIsoDate } from '../../../core/utils/formatters';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import {
  Button,
  Card,
  ConfirmationDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FilterDropdown,
  LoadingState,
  PageHeader,
  StatCard,
  type DataTableColumn,
} from '../../../components/ui';
import type {
  GymMemberRecord,
  TrainerRecord,
  TrainerSalaryPaymentRecord,
  TrainerStatus,
} from '../../../core/types/database';
import {
  trainerService,
  type TrainerAttendanceItem,
  type TrainerDetailProfile,
  type TrainerSalaryPaymentItem,
} from '../services/trainerService';
import {
  buildTrainerAttendanceCsv,
  buildTrainerPayrollCsv,
  buildTrainersRosterCsv,
  computeTrainerDashboardMetrics,
  formatSalaryType,
  formatTrainerStatus,
  type TrainerDashboardMetrics,
  type TrainerFormPayload,
  type TrainerSalaryPaymentPayload,
  type TrainerWithMeta,
} from '../utils/trainerCalculations';
import { formatTimeAmPm } from '../utils/attendanceCalculations';
import { TrainerFormDialog } from '../components/TrainerFormDialog';
import { TrainerProfileModal } from '../components/TrainerProfileModal';
import { TrainerSalaryDialog } from '../components/TrainerSalaryDialog';
import { TrainerCheckInDialog } from '../components/TrainerCheckInDialog';
import { AssignMembersDialog } from '../components/AssignMembersDialog';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';

type TrainerTab = 'roster' | 'assignments' | 'attendance' | 'payroll';

export function TrainersPage() {
  const { activeOrganization } = useAuth();
  const organizationId = activeOrganization?.id ?? '';
  const currency = activeOrganization?.currency ?? 'USD';

  const [activeTab, setActiveTab] = useState<TrainerTab>('roster');
  const [trainers, setTrainers] = useState<TrainerWithMeta[]>([]);
  const [attendanceLogs, setAttendanceLogs] = useState<TrainerAttendanceItem[]>([]);
  const [salaryPayments, setSalaryPayments] = useState<TrainerSalaryPaymentItem[]>([]);
  const [availableMembers, setAvailableMembers] = useState<GymMemberRecord[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Filters & Search
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTrainer, setEditingTrainer] = useState<TrainerRecord | null>(null);
  const [editingTrainerPhotoUrl, setEditingTrainerPhotoUrl] = useState<string | null>(null);

  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [profileData, setProfileData] = useState<TrainerDetailProfile | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(false);

  const [isSalaryOpen, setIsSalaryOpen] = useState(false);
  const [salaryTrainerId, setSalaryTrainerId] = useState<string | null>(null);

  const [isCheckInOpen, setIsCheckInOpen] = useState(false);
  const [checkInTrainerId, setCheckInTrainerId] = useState<string | null>(null);

  const [isAssignOpen, setIsAssignOpen] = useState(false);
  const [assignTrainer, setAssignTrainer] = useState<TrainerRecord | null>(null);

  // Deactivate confirmation dialog
  const [deactivateTrainerId, setDeactivateTrainerId] = useState<string | null>(null);
  const [deactivateStatus, setDeactivateStatus] = useState<TrainerStatus>('inactive');
  const [isDeactivating, setIsDeactivating] = useState(false);

  const liveSignal = useLocalTableSignal(
    [
      'trainers',
      'trainer_member_assignments',
      'trainer_attendance',
      'trainer_salary_payments',
    ],
    organizationId
  );

  const loadData = useCallback(
    async (silent = false) => {
      if (!organizationId) {
        setIsLoading(false);
        return;
      }

      try {
        if (!silent) {
          setIsLoading(true);
        }
        setError(null);

        const [trainersRes, attRes, salaryRes] = await Promise.all([
          trainerService.listTrainers(organizationId, {
            status: statusFilter !== 'all' ? statusFilter : undefined,
          }),
          trainerService.listTrainerAttendance(organizationId),
          trainerService.listSalaryPayments(organizationId),
        ]);

        if (!trainersRes.ok) {
          setError(trainersRes.error?.message || 'Failed to load trainer roster.');
          return;
        }

        setTrainers(trainersRes.data || []);
        setAttendanceLogs(attRes.ok ? attRes.data || [] : []);
        setSalaryPayments(salaryRes.ok ? salaryRes.data || [] : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'An unexpected error occurred.');
      } finally {
        if (!silent) {
          setIsLoading(false);
        }
      }
    },
    [organizationId, statusFilter]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadData(true);
    }
  }, [liveSignal, loadData]);

  // Compute Dashboard Metrics
  const metrics: TrainerDashboardMetrics = useMemo(() => {
    const todayIso = getTodayIsoDate();
    const todayAtt = attendanceLogs.filter(
      (a) => a.attendance_date === todayIso
    );
    const mockAssignments = trainers.flatMap((t) =>
      Array.from({ length: t.assignedMembersCount }, (_, i) => ({
        id: `${t.id}-${i}`,
        organization_id: organizationId,
        trainer_id: t.id,
        member_id: `m-${i}`,
        assigned_at: t.joining_date,
      }))
    );
    return computeTrainerDashboardMetrics(trainers, todayAtt, mockAssignments, salaryPayments);
  }, [trainers, attendanceLogs, salaryPayments, organizationId]);

  // Open Trainer Profile
  const handleOpenProfile = useCallback(
    async (trainerId: string) => {
      setIsProfileOpen(true);
      setIsLoadingProfile(true);
      try {
        const res = await trainerService.getTrainerDetails(organizationId, trainerId);
        if (res.ok && res.data) {
          setProfileData(res.data);
        } else {
          setActionError(res.error?.message || 'Unable to load trainer profile details.');
        }
      } finally {
        setIsLoadingProfile(false);
      }
    },
    [organizationId]
  );

  const handleOpenAdd = () => {
    setFormError(null);
    setActionError(null);
    setEditingTrainer(null);
    setEditingTrainerPhotoUrl(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (trainer: TrainerRecord, signedPhotoUrl?: string | null) => {
    setFormError(null);
    setActionError(null);
    const resolvedPhotoUrl =
      signedPhotoUrl ??
      trainers.find((item) => item.id === trainer.id)?.photoSignedUrl ??
      null;
    setEditingTrainer(trainer);
    setEditingTrainerPhotoUrl(resolvedPhotoUrl);
    setIsFormOpen(true);
  };

  const handleFormSubmit = async (
    payload: TrainerFormPayload,
    photoFile?: File | null,
    removePhoto = false
  ): Promise<boolean> => {
    if (!organizationId) return false;
    setFormError(null);
    setActionError(null);

    const res = editingTrainer
      ? await trainerService.updateTrainer(
          organizationId,
          editingTrainer.id,
          payload,
          photoFile,
          removePhoto
        )
      : await trainerService.createTrainer(organizationId, payload, photoFile);

    if (res.ok) {
      await loadData();
      if (isProfileOpen && editingTrainer) {
        await handleOpenProfile(editingTrainer.id);
      }
      return true;
    }

    const msg = res.error?.message || 'Unable to save trainer record.';
    setFormError(msg);
    setActionError(msg);
    return false;
  };

  // Check In Handler
  const handleOpenCheckIn = useCallback((tId?: string) => {
    setActionError(null);
    setCheckInTrainerId(tId || null);
    setIsCheckInOpen(true);
  }, []);

  const handleCheckInSubmit = async (tId: string, notes?: string): Promise<boolean> => {
    setActionError(null);
    const res = await trainerService.checkInTrainer(organizationId, tId, notes);
    if (res.ok) {
      await loadData();
      if (isProfileOpen && profileData?.trainer.id === tId) {
        await handleOpenProfile(tId);
      }
      return true;
    }
    setActionError(res.error?.message || 'Failed to check in trainer.');
    return false;
  };

  // Check Out Handler
  const handleCheckOutSubmit = async (attId: string, notes?: string): Promise<boolean> => {
    setActionError(null);
    const res = await trainerService.checkOutTrainer(organizationId, attId, notes);
    if (res.ok) {
      await loadData();
      if (isProfileOpen && profileData) {
        await handleOpenProfile(profileData.trainer.id);
      }
      return true;
    }
    setActionError(res.error?.message || 'Failed to record trainer check-out.');
    return false;
  };

  const handleCheckOutSession = useCallback(
    async (tId: string) => {
      setActionError(null);
      const res = await trainerService.checkOutTrainerSession(organizationId, tId);
      if (res.ok) {
        await loadData();
        if (isProfileOpen && profileData?.trainer.id === tId) {
          await handleOpenProfile(tId);
        }
      } else {
        setActionError(res.error?.message || 'Failed to check out active trainer session.');
      }
    },
    [organizationId, loadData, isProfileOpen, profileData?.trainer.id, handleOpenProfile]
  );

  // Salary Handler
  const handleOpenSalary = useCallback((tId?: string) => {
    setActionError(null);
    setSalaryTrainerId(tId || null);
    setIsSalaryOpen(true);
  }, []);

  const handleSalarySubmit = async (payload: TrainerSalaryPaymentPayload): Promise<boolean> => {
    setActionError(null);
    const res = await trainerService.recordSalaryPayment(organizationId, payload);
    if (res.ok) {
      await loadData();
      if (isProfileOpen && profileData?.trainer.id === payload.trainer_id) {
        await handleOpenProfile(payload.trainer_id);
      }
      return true;
    }
    setActionError(res.error?.message || 'Failed to record trainer salary payment.');
    return false;
  };

  // Assign Members Handler
  const handleOpenAssign = async (trainer: TrainerRecord) => {
    setActionError(null);
    setAssignTrainer(trainer);
    const availableRes = await trainerService.listAvailableMembersForAssignment(
      organizationId,
      trainer.id
    );
    if (!availableRes.ok) {
      setActionError(availableRes.error?.message || 'Unable to load available members.');
    }
    setAvailableMembers(availableRes.ok ? availableRes.data || [] : []);
    setIsAssignOpen(true);
  };

  const handleAssignSubmit = async (tId: string, memberIds: string[]): Promise<boolean> => {
    setActionError(null);
    const res = await trainerService.assignMembers(organizationId, tId, memberIds);
    if (res.ok) {
      await loadData();
      if (isProfileOpen && profileData?.trainer.id === tId) {
        await handleOpenProfile(tId);
      }
      return true;
    }
    setActionError(res.error?.message || 'Failed to assign members to trainer.');
    return false;
  };

  const handleUnassignMember = async (tId: string, memberId: string): Promise<boolean> => {
    setActionError(null);
    const res = await trainerService.unassignMember(organizationId, tId, memberId);
    if (res.ok) {
      await loadData();
      if (isProfileOpen && profileData?.trainer.id === tId) {
        await handleOpenProfile(tId);
      }
      return true;
    }
    setActionError(res.error?.message || 'Failed to unassign member from trainer.');
    return false;
  };

  // Status Toggle (prompts ConfirmationDialog before committing)
  const handleToggleStatus = async (tId: string, currentStatus: string): Promise<boolean> => {
    const nextStatus: TrainerStatus = currentStatus === 'active' ? 'inactive' : 'active';
    setDeactivateTrainerId(tId);
    setDeactivateStatus(nextStatus);
    return true;
  };

  const handleConfirmToggleStatus = async () => {
    if (!organizationId || !deactivateTrainerId) return;
    setActionError(null);
    setIsDeactivating(true);
    const res = await trainerService.deactivateTrainer(
      organizationId,
      deactivateTrainerId,
      deactivateStatus
    );
    setIsDeactivating(false);

    if (res.ok) {
      const targetId = deactivateTrainerId;
      setDeactivateTrainerId(null);
      await loadData();
      if (isProfileOpen && profileData?.trainer.id === targetId) {
        await handleOpenProfile(targetId);
      }
    } else {
      setActionError(res.error?.message || 'Failed to change trainer status.');
      setDeactivateTrainerId(null);
    }
  };

  // Filtered Roster Rows
  const filteredTrainers = useMemo(() => {
    return trainers.filter((t) => {
      const matchSearch =
        !searchQuery ||
        t.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        t.phone.includes(searchQuery) ||
        (t.specialization && t.specialization.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchStatus = statusFilter === 'all' || t.status === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [trainers, searchQuery, statusFilter]);

  // CSV Exports
  const handleExportRoster = () => {
    const csv = buildTrainersRosterCsv(filteredTrainers, currency);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trainers_roster_${getTodayIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPayroll = () => {
    const csv = buildTrainerPayrollCsv(
      salaryPayments.map((p) => ({
        id: p.id,
        trainerName: p.trainerName,
        trainerPhone: p.trainerPhone,
        amount: Number(p.amount) || 0,
        paymentDate: p.payment_date,
        paymentPeriod: p.payment_period,
        paymentMethod: p.paymentMethod,
        notes: p.notes,
      })),
      currency
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trainer_payroll_${getTodayIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportAttendance = () => {
    const csv = buildTrainerAttendanceCsv(
      attendanceLogs.map((att) => ({
        trainerName: att.trainerName,
        attendanceDate: att.attendance_date,
        checkInTime: att.check_in_time,
        checkOutTime: att.check_out_time,
        durationFormatted: att.durationFormatted,
        notes: att.notes,
      }))
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trainer_attendance_${getTodayIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Columns for Trainers Roster Table
  const rosterColumns: DataTableColumn<TrainerWithMeta>[] = useMemo(
    () => [
      {
        key: 'trainer',
        header: 'Trainer',
        sortable: true,
        sortValue: (r) => r.full_name.toLowerCase(),
        render: (r) => (
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
              {r.photoSignedUrl ? (
                <img
                  src={r.photoSignedUrl}
                  alt={r.full_name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-4 w-4 text-slate-400" />
              )}
            </div>
            <div>
              <p className="font-medium text-slate-900 dark:text-slate-100">
                {r.full_name}
              </p>
              <p className="text-xs text-slate-500 font-mono-data">{r.phone}</p>
            </div>
          </div>
        ),
      },
      {
        key: 'specialization',
        header: 'Specialization',
        sortable: true,
        sortValue: (r) => r.specialization || '',
        render: (r) => (
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {r.specialization || 'General Fitness'}
          </span>
        ),
      },
      {
        key: 'compensation',
        header: 'Compensation',
        render: (r) => (
          <div>
            <span className="font-mono-data font-semibold text-xs text-slate-900 dark:text-slate-100">
              {r.salary_amount} {currency}
            </span>
            <p className="text-[11px] text-slate-500">{formatSalaryType(r.salary_type)}</p>
          </div>
        ),
      },
      {
        key: 'assignedMembers',
        header: 'Coaching Roster',
        align: 'right',
        sortable: true,
        sortValue: (r) => r.assignedMembersCount,
        render: (r) => (
          <div className="flex items-center justify-end gap-1 font-mono-data text-xs">
            <Users className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {r.assignedMembersCount}
            </span>
            <span className="text-[11px] text-slate-500">members</span>
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Employment',
        render: (r) => (
          <span
            className={`text-[11px] font-semibold px-2 py-0.5 ${
              r.status === 'active'
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                : r.status === 'on_leave'
                ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
            }`}
          >
            {formatTrainerStatus(r.status)}
          </span>
        ),
      },
      {
        key: 'floorStatus',
        header: 'Today on Floor',
        render: (r) => {
          if (r.isOnFloor) {
            return (
              <span className="text-[11px] font-semibold px-2 py-0.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400 border border-indigo-200">
                Active On Floor
              </span>
            );
          }
          if (r.todaySession) {
            return <span className="text-[11px] text-slate-500">Shift Completed</span>;
          }
          return <span className="text-[11px] text-slate-400">Not In Today</span>;
        },
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (r) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleOpenProfile(r.id)}
              leftIcon={<Eye className="h-3.5 w-3.5" />}
            >
              Profile
            </Button>
            {r.isOnFloor ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleCheckOutSession(r.id)}
                leftIcon={<LogOut className="h-3.5 w-3.5 text-amber-600" />}
              >
                Check Out
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleOpenCheckIn(r.id)}
                leftIcon={<Clock className="h-3.5 w-3.5" />}
              >
                Check In
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleOpenSalary(r.id)}
              leftIcon={<DollarSign className="h-3.5 w-3.5 text-emerald-600" />}
            >
              Pay
            </Button>
          </div>
        ),
      },
    ],
    [currency, handleOpenProfile, handleCheckOutSession, handleOpenCheckIn, handleOpenSalary]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainer Management"
        description="Manage trainer profiles, compensation structures, daily check-in floor attendance, member coaching cohorts, and synchronized payroll disbursements."
        metadata={['Gym Staff', 'Payroll & Scheduling']}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Clock className="h-4 w-4" />}
              onClick={() => handleOpenCheckIn()}
            >
              Trainer Check-In
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<DollarSign className="h-4 w-4" />}
              onClick={() => handleOpenSalary()}
            >
              Disburse Salary
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={handleOpenAdd}
            >
              Add Trainer
            </Button>
          </div>
        }
      />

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

      {/* 5 KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label="Total Trainers"
          value={String(metrics.totalTrainers)}
          contextText={`${metrics.activeTrainers} active staff`}
          icon={<Dumbbell className="h-4 w-4" />}
        />
        <StatCard
          label="Active Trainers"
          value={String(metrics.activeTrainers)}
          contextText={`${metrics.onLeaveTrainers} on leave`}
          icon={<UserCheck className="h-4 w-4 text-emerald-600" />}
        />
        <StatCard
          label="Today's Floor Attendance"
          value={String(metrics.todayAttendanceCount)}
          contextText={`${metrics.currentlyOnFloorCount} currently on floor`}
          icon={<Clock className="h-4 w-4 text-indigo-600" />}
        />
        <StatCard
          label="Coached Members"
          value={String(metrics.totalAssignedMembers)}
          contextText="Active member assignments"
          icon={<Users className="h-4 w-4 text-sky-600" />}
        />
        <StatCard
          label="Monthly Salary Outflow"
          value={`${metrics.salaryPaidThisMonth.toLocaleString()} ${currency}`}
          contextText="Synchronized with expenses"
          icon={<DollarSign className="h-4 w-4 text-emerald-600" />}
        />
      </div>

      {/* Main Container */}
      <Card>
        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-700 px-4 pt-2 overflow-x-auto">
          {[
            { id: 'roster', label: `Trainers Roster (${trainers.length})`, icon: Dumbbell },
            { id: 'assignments', label: 'Member Coaching Cohorts', icon: Users },
            { id: 'attendance', label: `Floor Attendance (${attendanceLogs.length})`, icon: Clock },
            { id: 'payroll', label: `Salary & Payroll History (${salaryPayments.length})`, icon: DollarSign },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as TrainerTab)}
                className={`flex items-center gap-2 py-3 px-4 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 dark:border-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab 1: Trainers Roster */}
        {activeTab === 'roster' && (
          <div className="p-4 space-y-4">
            <DataTable
              rows={filteredTrainers}
              columns={rosterColumns}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              error={error}
              onRetry={() => void loadData(false)}
              searchPlaceholder="Search trainers by name, phone, or specialization..."
              searchValue={searchQuery}
              onSearchChange={setSearchQuery}
              filterSlot={
                <FilterDropdown
                  id="roster-status-filter"
                  label="Filter status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: 'all', label: 'All Statuses' },
                    { value: 'active', label: 'Active Staff Only' },
                    { value: 'on_leave', label: 'On Leave' },
                    { value: 'inactive', label: 'Inactive' },
                  ]}
                />
              }
              toolbarSlot={
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void loadData(false)}
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  >
                    Refresh
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleExportRoster}
                    leftIcon={<Download className="h-3.5 w-3.5" />}
                  >
                    Export CSV
                  </Button>
                </div>
              }
              emptyTitle="No trainers found"
              emptyDescription="Register your certified trainers to assign member coaching rosters and track daily attendance."
              emptyActionLabel="Add New Trainer"
              onEmptyAction={handleOpenAdd}
            />
          </div>
        )}

        {/* Tab 2: Member Coaching Cohorts */}
        {activeTab === 'assignments' && (
          <div className="p-4 space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <p className="text-xs text-slate-500">
                Member coaching rosters across certified trainers. Assign members to personalize training programs.
              </p>
              <Button
                variant="primary"
                size="sm"
                onClick={() => trainers.length > 0 && handleOpenAssign(trainers[0])}
                leftIcon={<UserPlus className="h-3.5 w-3.5" />}
              >
                Assign Members
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {trainers.map((t) => (
                <div
                  key={t.id}
                  className="p-4 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 space-y-3"
                >
                  <div className="flex justify-between items-start">
                    <div className="flex items-center gap-2.5">
                      <div className="h-10 w-10 bg-slate-100 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center overflow-hidden">
                        {t.photoSignedUrl ? (
                          <img
                            src={t.photoSignedUrl}
                            alt={t.full_name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <User className="h-5 w-5 text-slate-400" />
                        )}
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {t.full_name}
                        </h4>
                        <p className="text-xs text-slate-500">
                          {t.specialization || 'General Fitness'}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-semibold px-2 py-0.5 bg-slate-100 dark:bg-slate-700 font-mono-data">
                      {t.assignedMembersCount} Coached
                    </span>
                  </div>

                  <div className="text-xs text-slate-500 flex justify-between pt-1 border-t border-slate-100 dark:border-slate-700">
                    <span>{t.phone}</span>
                    <span className="capitalize">{t.status}</span>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenAssign(t)}
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                    >
                      Add Members
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleOpenProfile(t.id)}
                      leftIcon={<Eye className="h-3.5 w-3.5" />}
                    >
                      View Roster
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 3: Floor Attendance Log */}
        {activeTab === 'attendance' && (
          <div className="p-4 space-y-4">
            <DataTable
              rows={attendanceLogs}
              columns={[
                {
                  key: 'date',
                  header: 'Date',
                  sortable: true,
                  sortValue: (r) => r.attendance_date,
                  render: (r) => formatIsoDate(r.attendance_date),
                },
                {
                  key: 'trainerName',
                  header: 'Trainer',
                  sortable: true,
                  sortValue: (r) => r.trainerName.toLowerCase(),
                  render: (r) => (
                    <div>
                      <p className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                        {r.trainerName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono-data">
                        {r.trainerPhone}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'checkIn',
                  header: 'Check In',
                  render: (r) => (
                    <span className="font-mono-data text-xs">
                      {formatTimeAmPm(r.check_in_time)}
                    </span>
                  ),
                },
                {
                  key: 'checkOut',
                  header: 'Check Out',
                  render: (r) => (
                    <span className="font-mono-data text-xs">
                      {r.check_out_time ? formatTimeAmPm(r.check_out_time) : 'Active On Floor'}
                    </span>
                  ),
                },
                {
                  key: 'duration',
                  header: 'Duration',
                  render: (r) => (
                    <span className="font-mono-data text-xs">{r.durationFormatted}</span>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (r) =>
                    r.isOnFloor ? (
                      <span className="text-[11px] font-semibold px-2 py-0.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200">
                        On Floor
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">Completed Shift</span>
                    ),
                },
                {
                  key: 'actions',
                  header: 'Action',
                  align: 'right',
                  render: (r) =>
                    r.isOnFloor ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleCheckOutSubmit(r.id)}
                        leftIcon={<LogOut className="h-3.5 w-3.5 text-amber-600" />}
                      >
                        Check Out
                      </Button>
                    ) : (
                      <span className="text-[11px] text-slate-400">Archived</span>
                    ),
                },
              ]}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              error={error}
              onRetry={() => void loadData(false)}
              searchPlaceholder="Search attendance logs..."
              toolbarSlot={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleExportAttendance}
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                >
                  Export CSV
                </Button>
              }
              emptyTitle="No attendance records recorded"
              emptyDescription="Trainer daily floor attendance records will appear here as staff check in and check out."
              emptyActionLabel="Record Trainer Check-In"
              onEmptyAction={() => handleOpenCheckIn()}
            />
          </div>
        )}

        {/* Tab 4: Salary & Payroll */}
        {activeTab === 'payroll' && (
          <div className="p-4 space-y-4">
            <DataTable
              rows={salaryPayments}
              columns={[
                {
                  key: 'paymentDate',
                  header: 'Disbursement Date',
                  sortable: true,
                  sortValue: (r) => r.payment_date,
                  render: (r) => formatIsoDate(r.payment_date),
                },
                {
                  key: 'trainerName',
                  header: 'Trainer',
                  sortable: true,
                  sortValue: (r) => r.trainerName.toLowerCase(),
                  render: (r) => (
                    <div>
                      <p className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                        {r.trainerName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono-data">
                        {r.trainerPhone} • {r.specialization || 'General'}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'period',
                  header: 'Payroll Period',
                  render: (r) => (
                    <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                      {r.payment_period}
                    </span>
                  ),
                },
                {
                  key: 'amount',
                  header: 'Amount Paid',
                  align: 'right',
                  sortable: true,
                  sortValue: (r) => Number(r.amount),
                  render: (r) => (
                    <span className="font-mono-data font-bold text-xs text-slate-900 dark:text-slate-100">
                      {r.amount} {currency}
                    </span>
                  ),
                },
                {
                  key: 'method',
                  header: 'Method',
                  render: (r) => (
                    <span className="text-xs capitalize">
                      {r.paymentMethod.replace(/_/g, ' ')}
                    </span>
                  ),
                },
                {
                  key: 'financialSync',
                  header: 'Expense Integration',
                  render: (r) =>
                    r.local_sync_status && r.local_sync_status !== 'synced' ? (
                      <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                        Pending Sync
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                        <CheckCircle className="h-3.5 w-3.5" />
                        <span>Synced to Expenses</span>
                      </div>
                    ),
                },
                {
                  key: 'notes',
                  header: 'Notes',
                  render: (r) => (
                    <span className="text-xs text-slate-500 max-w-xs truncate block">
                      {r.notes || '—'}
                    </span>
                  ),
                },
              ]}
              getRowKey={(r) => r.id}
              isLoading={isLoading}
              error={error}
              onRetry={() => void loadData(false)}
              searchPlaceholder="Search salary disbursements..."
              toolbarSlot={
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleExportPayroll}
                    leftIcon={<Download className="h-3.5 w-3.5" />}
                  >
                    Export CSV
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleOpenSalary()}
                    leftIcon={<DollarSign className="h-4 w-4" />}
                  >
                    Disburse Salary
                  </Button>
                </div>
              }
              emptyTitle="No salary payments disbursed"
              emptyDescription="Recorded payroll disbursements are immutable and automatically integrated into gym expenses."
              emptyActionLabel="Disburse Trainer Salary"
              onEmptyAction={() => handleOpenSalary()}
            />
          </div>
        )}
      </Card>

      {/* Dialogs */}
      <TrainerFormDialog
        isOpen={isFormOpen}
        onClose={() => {
          setFormError(null);
          setIsFormOpen(false);
        }}
        onSubmit={handleFormSubmit}
        initialTrainer={editingTrainer}
        initialPhotoSignedUrl={editingTrainerPhotoUrl}
        currency={currency}
        externalError={formError}
      />

      <TrainerProfileModal
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        profile={profileData}
        isLoading={isLoadingProfile}
        currency={currency}
        onEdit={(trainer) => {
          setIsProfileOpen(false);
          handleOpenEdit(trainer, profileData?.photoSignedUrl ?? null);
        }}
        onCheckIn={(tId) => {
          setIsProfileOpen(false);
          handleOpenCheckIn(tId);
        }}
        onCheckOutSession={handleCheckOutSession}
        onPaySalary={(tId) => {
          setIsProfileOpen(false);
          handleOpenSalary(tId);
        }}
        onOpenAssignMembers={handleOpenAssign}
        onUnassignMember={handleUnassignMember}
        onToggleStatus={handleToggleStatus}
      />

      <TrainerSalaryDialog
        isOpen={isSalaryOpen}
        onClose={() => setIsSalaryOpen(false)}
        onSubmit={handleSalarySubmit}
        trainers={trainers}
        preselectedTrainerId={salaryTrainerId}
        currency={currency}
      />

      <TrainerCheckInDialog
        isOpen={isCheckInOpen}
        onClose={() => setIsCheckInOpen(false)}
        trainers={trainers}
        selectedTrainerId={checkInTrainerId}
        onCheckIn={handleCheckInSubmit}
        onCheckOut={handleCheckOutSubmit}
      />

      <AssignMembersDialog
        isOpen={isAssignOpen}
        onClose={() => setIsAssignOpen(false)}
        trainer={assignTrainer}
        availableMembers={availableMembers}
        onAssign={handleAssignSubmit}
      />

      <ConfirmationDialog
        isOpen={Boolean(deactivateTrainerId)}
        onClose={() => setDeactivateTrainerId(null)}
        onConfirm={handleConfirmToggleStatus}
        title={deactivateStatus === 'inactive' ? 'Deactivate Trainer' : 'Reactivate Trainer'}
        description={
          deactivateStatus === 'inactive'
            ? 'Deactivating this trainer preserves all salary disbursement records, attendance logs, and historical assignments while disabling active floor check-ins.'
            : 'Reactivate this trainer to resume floor check-ins and coaching roster assignments.'
        }
        confirmLabel={deactivateStatus === 'inactive' ? 'Deactivate Trainer' : 'Reactivate Trainer'}
        variant={deactivateStatus === 'inactive' ? 'danger' : 'primary'}
        isLoading={isDeactivating}
      />
    </div>
  );
}
