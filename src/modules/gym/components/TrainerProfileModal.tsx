import { useState } from 'react';
import {
  Calendar,
  CheckCircle,
  Clock,
  DollarSign,
  Edit,
  LogOut,
  Mail,
  Phone,
  Plus,
  Shield,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { Button, Modal } from '../../../components/ui';
import type { TrainerRecord } from '../../../core/types/database';
import { formatCurrencyCents, formatIsoDate } from '../../../core/utils/formatters';
import type { TrainerDetailProfile } from '../services/trainerService';
import { formatSalaryType, formatTrainerStatus } from '../utils/trainerCalculations';
import { formatTimeAmPm } from '../utils/attendanceCalculations';

interface TrainerProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: TrainerDetailProfile | null;
  isLoading: boolean;
  currency?: string;
  onEdit: (trainer: TrainerRecord) => void;
  onCheckIn: (trainerId: string) => void;
  onCheckOutSession: (trainerId: string) => void;
  onPaySalary: (trainerId: string) => void;
  onOpenAssignMembers: (trainer: TrainerRecord) => void;
  onUnassignMember: (trainerId: string, memberId: string) => Promise<boolean>;
  onToggleStatus: (trainerId: string, currentStatus: string) => Promise<boolean>;
}

type ProfileTab = 'members' | 'attendance' | 'salary';

export function TrainerProfileModal({
  isOpen,
  onClose,
  profile,
  isLoading,
  currency = 'USD',
  onEdit,
  onCheckIn,
  onCheckOutSession,
  onPaySalary,
  onOpenAssignMembers,
  onUnassignMember,
  onToggleStatus,
}: TrainerProfileModalProps) {
  const [activeTab, setActiveTab] = useState<ProfileTab>('members');
  const [isProcessingAction, setIsProcessingAction] = useState(false);

  if (!isOpen) return null;

  const trainer = profile?.trainer;
  const isOnFloor = Boolean(profile?.todaySession && !profile.todaySession.check_out_time);

  const handleToggleStatusClick = async () => {
    if (!trainer) return;
    try {
      setIsProcessingAction(true);
      await onToggleStatus(trainer.id, trainer.status);
    } finally {
      setIsProcessingAction(false);
    }
  };

  const handleUnassignClick = async (memberId: string) => {
    if (!trainer) return;
    try {
      setIsProcessingAction(true);
      await onUnassignMember(trainer.id, memberId);
    } finally {
      setIsProcessingAction(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={trainer?.full_name || 'Trainer Profile'}
      description="Trainer credentials, assigned coaching cohort, attendance, and payroll records."
      maxWidthClass="max-w-4xl"
      footer={
        <div className="flex justify-between items-center w-full">
          <div className="flex gap-2">
            {trainer && (
              <Button
                variant={trainer.status === 'active' ? 'danger' : 'secondary'}
                size="sm"
                onClick={handleToggleStatusClick}
                disabled={isProcessingAction}
              >
                {trainer.status === 'active' ? 'Deactivate Trainer' : 'Reactivate Trainer'}
              </Button>
            )}
          </div>
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {isLoading || !trainer ? (
        <div className="p-12 text-center text-xs text-slate-500">
          Loading trainer records...
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row gap-4 justify-between items-start">
            <div className="flex gap-4 items-center">
              <div className="h-20 w-20 bg-slate-200 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 flex items-center justify-center overflow-hidden shrink-0">
                {profile.photoSignedUrl ? (
                  <img
                    src={profile.photoSignedUrl}
                    alt={trainer.full_name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <User className="h-10 w-10 text-slate-400" />
                )}
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {trainer.full_name}
                  </h3>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 ${
                      trainer.status === 'active'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                        : trainer.status === 'on_leave'
                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {formatTrainerStatus(trainer.status)}
                  </span>
                  {isOnFloor && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
                      Active On Floor
                    </span>
                  )}
                </div>

                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {trainer.specialization || 'General Fitness Trainer'}
                </p>

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 pt-1">
                  <span className="flex items-center gap-1 font-mono-data">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    {trainer.phone}
                  </span>
                  {trainer.email && (
                    <span className="flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5 text-slate-400" />
                      {trainer.email}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    Joined: {formatIsoDate(trainer.joining_date)}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex flex-wrap sm:flex-col gap-1.5 w-full sm:w-auto shrink-0">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onEdit(trainer)}
                leftIcon={<Edit className="h-3.5 w-3.5" />}
              >
                Edit Trainer
              </Button>
              {isOnFloor ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => onCheckOutSession(trainer.id)}
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                >
                  Check Out Floor
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onCheckIn(trainer.id)}
                  leftIcon={<Clock className="h-3.5 w-3.5" />}
                >
                  Check In Floor
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                onClick={() => onPaySalary(trainer.id)}
                leftIcon={<DollarSign className="h-3.5 w-3.5" />}
              >
                Disburse Salary
              </Button>
            </div>
          </div>

          {/* Rate & Notes Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500">Contracted Compensation:</span>
              <p className="font-semibold text-slate-900 dark:text-slate-100 font-mono-data mt-0.5">
                {trainer.salary_amount} {currency} • {formatSalaryType(trainer.salary_type)}
              </p>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500">Internal Profile Notes:</span>
              <p className="text-slate-700 dark:text-slate-300 mt-0.5">
                {trainer.notes || 'No profile notes recorded.'}
              </p>
            </div>
          </div>

          {/* Tabs */}
          <div>
            <div className="flex border-b border-slate-200 dark:border-slate-700 overflow-x-auto">
              {[
                {
                  id: 'members',
                  label: `Assigned Members (${profile.assignedMembers.length})`,
                  icon: Users,
                },
                {
                  id: 'attendance',
                  label: `Attendance History (${profile.attendanceHistory.length})`,
                  icon: Clock,
                },
                {
                  id: 'salary',
                  label: `Salary Disbursements (${profile.salaryHistory.length})`,
                  icon: DollarSign,
                },
              ].map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as ProfileTab)}
                    className={`flex items-center gap-2 py-2.5 px-4 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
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

            {/* Tab Contents */}
            <div className="pt-4">
              {/* Members Tab */}
              {activeTab === 'members' && (
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <p className="text-xs text-slate-500">
                      Members actively coached by {trainer.full_name}.
                    </p>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onOpenAssignMembers(trainer)}
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                    >
                      Assign Members
                    </Button>
                  </div>

                  {profile.assignedMembers.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-700">
                      No members assigned to this trainer yet. Click &quot;Assign Members&quot; to build their roster.
                    </div>
                  ) : (
                    <div className="border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                      {profile.assignedMembers.map((m) => (
                        <div
                          key={m.assignmentId}
                          className="p-3 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <div>
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {m.memberName}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono-data">
                              {m.memberCode || 'No ID'} • {m.memberPhone} • Assigned: {formatIsoDate(m.assignedAt.slice(0, 10))}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                              {m.memberStatus}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleUnassignClick(m.memberId)}
                              disabled={isProcessingAction}
                              leftIcon={<Trash2 className="h-3.5 w-3.5 text-red-500" />}
                            >
                              Unassign
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Attendance Tab */}
              {activeTab === 'attendance' && (
                <div className="space-y-3">
                  {profile.attendanceHistory.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-700">
                      No attendance records found for this trainer.
                    </div>
                  ) : (
                    <div className="border border-slate-200 dark:border-slate-700 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 font-semibold border-b border-slate-200 dark:border-slate-700">
                          <tr>
                            <th className="p-2.5">Date</th>
                            <th className="p-2.5">Check In</th>
                            <th className="p-2.5">Check Out</th>
                            <th className="p-2.5">Duration</th>
                            <th className="p-2.5">Status</th>
                            <th className="p-2.5">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {profile.attendanceHistory.map((att) => (
                            <tr key={att.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                              <td className="p-2.5 font-medium">{formatIsoDate(att.attendance_date)}</td>
                              <td className="p-2.5 font-mono-data">{formatTimeAmPm(att.check_in_time)}</td>
                              <td className="p-2.5 font-mono-data">
                                {att.check_out_time ? formatTimeAmPm(att.check_out_time) : 'Active'}
                              </td>
                              <td className="p-2.5 font-mono-data">{att.durationFormatted}</td>
                              <td className="p-2.5">
                                {att.isOnFloor ? (
                                  <span className="text-[10px] font-semibold px-2 py-0.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200">
                                    On Floor
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-slate-500">Completed</span>
                                )}
                              </td>
                              <td className="p-2.5 text-slate-500 max-w-xs truncate">{att.notes || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Salary Tab */}
              {activeTab === 'salary' && (
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <p className="text-xs text-slate-500">
                      Immutable payroll disbursements recorded in gym expenses.
                    </p>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onPaySalary(trainer.id)}
                      leftIcon={<DollarSign className="h-3.5 w-3.5" />}
                    >
                      Record Payment
                    </Button>
                  </div>

                  {profile.salaryHistory.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-700">
                      No salary payments disbursed to this trainer yet.
                    </div>
                  ) : (
                    <div className="border border-slate-200 dark:border-slate-700 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 font-semibold border-b border-slate-200 dark:border-slate-700">
                          <tr>
                            <th className="p-2.5">Payment Date</th>
                            <th className="p-2.5">Period</th>
                            <th className="p-2.5">Amount</th>
                            <th className="p-2.5">Method</th>
                            <th className="p-2.5">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {profile.salaryHistory.map((sal) => (
                            <tr key={sal.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                              <td className="p-2.5 font-medium">{formatIsoDate(sal.payment_date)}</td>
                              <td className="p-2.5 font-semibold text-slate-900 dark:text-slate-100">
                                {sal.payment_period}
                              </td>
                              <td className="p-2.5 font-mono-data font-bold text-slate-900 dark:text-slate-100">
                                {sal.amount} {currency}
                              </td>
                              <td className="p-2.5 capitalize">{sal.paymentMethod.replace(/_/g, ' ')}</td>
                              <td className="p-2.5 text-slate-500 max-w-xs truncate">{sal.notes || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
