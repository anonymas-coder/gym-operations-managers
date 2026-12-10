import { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CreditCard,
  Dumbbell,
  Edit3,
  Mail,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  ShieldAlert,
  User,
} from 'lucide-react';
import {
  Button,
  ErrorState,
  LoadingState,
  Modal,
  StatusText,
  type SemanticTone,
} from '../../../components/ui';
import type { MembershipRecord, MembershipStatus } from '../../../core/types/database';
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import {
  memberService,
  type MemberProfileDetails,
} from '../services/memberService';
import { formatPaymentMethodLabel } from '../utils/paymentCalculations';
import { PaymentReceiptModal } from './PaymentReceiptModal';

interface MemberProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  currency: string;
  memberId: string | null;
  onEditMember: (profile: MemberProfileDetails) => void;
  onAssignOrRenewMembership: (
    memberId: string,
    previousMembership: MembershipRecord | null
  ) => void;
}

function getMembershipStatusPresentation(status: MembershipStatus | null): {
  label: string;
  tone: SemanticTone;
} {
  switch (status) {
    case 'active':
      return { label: 'Active', tone: 'success' };
    case 'upcoming':
      return { label: 'Upcoming', tone: 'neutral' };
    case 'expired':
      return { label: 'Expired', tone: 'danger' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral' };
    case 'frozen':
      return { label: 'Frozen', tone: 'warning' };
    case 'pending':
      return { label: 'Pending', tone: 'warning' };
    default:
      return { label: 'No Membership', tone: 'neutral' };
  }
}

export function MemberProfileModal({
  isOpen,
  onClose,
  organizationId,
  currency,
  memberId,
  onEditMember,
  onAssignOrRenewMembership,
}: MemberProfileModalProps) {
  const [profile, setProfile] = useState<MemberProfileDetails | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'memberships' | 'payments' | 'attendance'
  >('overview');
  const [receiptPaymentId, setReceiptPaymentId] = useState<string | null>(null);

  const liveSignal = useLocalTableSignal(
    ['gym_members', 'memberships', 'payments', 'attendance', 'trainer_member_assignments'],
    isOpen ? organizationId : null
  );

  const loadProfile = useCallback(
    async (silent = false) => {
      if (!isOpen || !memberId || !organizationId) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError(null);
      const result = await memberService.getMemberProfile(organizationId, memberId);
      if (!silent) {
        setIsLoading(false);
      }

      if (!result.ok || !result.data) {
        setError(result.error?.message || 'Unable to load member profile.');
        setProfile(null);
        return;
      }

      setProfile(result.data);
    },
    [isOpen, memberId, organizationId]
  );

  useEffect(() => {
    if (isOpen) {
      setActiveTab('overview');
      void loadProfile(false);
    }
  }, [isOpen, loadProfile]);

  useEffect(() => {
    if (isOpen && liveSignal > 0) {
      void loadProfile(true);
    }
  }, [isOpen, liveSignal, loadProfile]);

  const currentStatus = profile
    ? getMembershipStatusPresentation(profile.currentMembershipStatus)
    : { label: '—', tone: 'neutral' as SemanticTone };

  const primaryTrainer = profile?.assignedTrainers[0] ?? null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={profile ? profile.member.full_name : 'Member Profile'}
      description={
        profile
          ? `${profile.member.member_code || 'Unassigned ID'} · Joined ${formatIsoDate(
              profile.member.joining_date
            )}`
          : 'Loading member records...'
      }
      maxWidthClass="max-w-4xl"
      footer={
        profile ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Edit3 className="h-3.5 w-3.5" />}
              onClick={() => onEditMember(profile)}
            >
              Edit Profile
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() =>
                onAssignOrRenewMembership(
                  profile.member.id,
                  profile.currentMembership
                )
              }
            >
              {profile.currentMembership ? 'Renew Membership' : 'Assign Membership'}
            </Button>
          </>
        ) : undefined
      }
    >
      {isLoading ? (
        <LoadingState rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadProfile(false)} />
      ) : profile ? (
        <div className="space-y-5">
          {/* Header Identity Card */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-4 min-w-0">
              <div className="h-16 w-16 rounded-xl bg-slate-200 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0 border border-slate-200 dark:border-slate-700">
                {profile.photoSignedUrl ? (
                  <img
                    src={profile.photoSignedUrl}
                    alt={profile.member.full_name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <User className="h-7 w-7 text-slate-400" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-mono-data text-slate-500 dark:text-slate-400">
                    {profile.member.member_code || 'No ID'}
                  </span>
                  <StatusText
                    label={
                      profile.member.status === 'active'
                        ? 'Account Active'
                        : 'Account Inactive'
                    }
                    tone={profile.member.status === 'active' ? 'success' : 'warning'}
                  />
                </div>
                <p className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {profile.member.full_name}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {profile.member.phone}
                  {profile.member.email ? ` · ${profile.member.email}` : ''}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:items-center gap-4 sm:gap-6 shrink-0">
              <div>
                <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Current Plan
                </p>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {profile.currentMembership?.plan_name_snapshot ?? 'None'}
                </p>
                <div className="mt-0.5">
                  <StatusText label={currentStatus.label} tone={currentStatus.tone} />
                </div>
              </div>

              <div>
                <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Outstanding Balance
                </p>
                <p
                  className={`text-sm font-semibold font-mono-data tabular-nums mt-0.5 ${
                    profile.outstandingBalance > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatCurrencyAmount(profile.outstandingBalance, currency)}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {profile.paymentHistory.length} payment(s)
                </p>
              </div>
            </div>
          </div>

          {/* Section Switcher */}
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800"
            role="tablist"
            aria-label="Member profile sections"
          >
            {[
              { id: 'overview', label: 'Personal & Overview' },
              {
                id: 'memberships',
                label: `Memberships (${profile.membershipHistory.length})`,
              },
              { id: 'payments', label: `Payments (${profile.paymentHistory.length})` },
              {
                id: 'attendance',
                label: `Attendance (${profile.attendanceHistory.length})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() =>
                  setActiveTab(
                    tab.id as 'overview' | 'memberships' | 'payments' | 'attendance'
                  )
                }
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Overview Tab */}
          {activeTab === 'overview' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Personal Information
                </h3>
                <dl className="space-y-2.5 text-sm">
                  <div className="flex items-start gap-2.5">
                    <Phone className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <dt className="text-xs text-slate-500 dark:text-slate-400">Phone</dt>
                      <dd className="text-slate-900 dark:text-slate-100">
                        {profile.member.phone}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <Mail className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <dt className="text-xs text-slate-500 dark:text-slate-400">Email</dt>
                      <dd className="text-slate-900 dark:text-slate-100">
                        {profile.member.email || 'Not provided'}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <Calendar className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                        Date of Birth / Gender
                      </dt>
                      <dd className="text-slate-900 dark:text-slate-100">
                        {profile.member.date_of_birth
                          ? formatIsoDate(profile.member.date_of_birth)
                          : 'Not provided'}{' '}
                        ·{' '}
                        <span className="capitalize">
                          {(profile.member.gender || 'unspecified').replace(/_/g, ' ')}
                        </span>
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <dt className="text-xs text-slate-500 dark:text-slate-400">
                        Emergency Contact
                      </dt>
                      <dd className="text-slate-900 dark:text-slate-100">
                        {profile.member.emergency_contact || 'Not provided'}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <MapPin className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <dt className="text-xs text-slate-500 dark:text-slate-400">Address</dt>
                      <dd className="text-slate-900 dark:text-slate-100">
                        {profile.member.address || 'Not provided'}
                      </dd>
                    </div>
                  </div>
                </dl>
              </div>

              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Current Membership
                  </h3>
                  {profile.currentMembership ? (
                    <div className="space-y-1.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {profile.currentMembership.plan_name_snapshot}
                        </span>
                        <StatusText label={currentStatus.label} tone={currentStatus.tone} />
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {formatIsoDate(profile.currentMembership.start_date)} →{' '}
                        {formatIsoDate(profile.currentMembership.expiry_date)} (
                        {profile.currentMembership.duration_days_snapshot} days)
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 font-mono-data">
                        Fee: {formatCurrencyAmount(profile.currentMembership.total_fee, currency)}
                        {profile.currentMembership.discount > 0
                          ? ` · Discount: ${formatCurrencyAmount(
                              profile.currentMembership.discount,
                              currency
                            )}`
                          : ''}
                      </p>
                      {profile.currentMembership.renewed_from_membership_id ? (
                        <p className="text-xs text-emerald-700 dark:text-emerald-400">
                          Renewed from a previous membership record
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      No membership has been assigned to this member yet.
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Assigned Trainer
                  </h3>
                  {primaryTrainer ? (
                    <div className="flex items-start gap-2.5 text-sm">
                      <Dumbbell className="h-4 w-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {primaryTrainer.trainer.full_name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {primaryTrainer.trainer.specialization || 'General Training'} ·{' '}
                          {primaryTrainer.trainer.phone}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      No trainer currently assigned.
                    </p>
                  )}
                </div>

                {profile.member.notes ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-1.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Member Notes
                    </h3>
                    <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line">
                      {profile.member.notes}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Memberships History Tab */}
          {activeTab === 'memberships' ? (
            profile.membershipHistory.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                No membership records for this member yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Plan</th>
                      <th className="px-4 py-2.5 font-medium">Period</th>
                      <th className="px-4 py-2.5 font-medium text-right">Net Fee</th>
                      <th className="px-4 py-2.5 font-medium text-right">Balance</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {profile.membershipHistory.map((item) => {
                      const statusMeta = getMembershipStatusPresentation(item.computedStatus);
                      const netFee =
                        item.balance?.net_fee ??
                        Math.max(0, Number(item.total_fee) - Number(item.discount));
                      const remaining = item.balance?.remaining_balance ?? netFee;
                      return (
                        <tr key={item.id}>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {item.plan_name_snapshot}
                            </div>
                            {item.renewed_from_membership_id ? (
                              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                Renewal record
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                            {formatIsoDate(item.start_date)} → {formatIsoDate(item.expiry_date)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-data tabular-nums">
                            {formatCurrencyAmount(netFee, currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-data tabular-nums">
                            {formatCurrencyAmount(remaining, currency)}
                          </td>
                          <td className="px-4 py-3">
                            <StatusText label={statusMeta.label} tone={statusMeta.tone} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : null}

          {/* Payments History Tab */}
          {activeTab === 'payments' ? (
            profile.paymentHistory.length === 0 ? (
              <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400 flex flex-col items-center gap-2">
                <CreditCard className="h-5 w-5 text-slate-400" />
                <span>No payments recorded for this member yet.</span>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Receipt #</th>
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-4 py-2.5 font-medium">Method</th>
                      <th className="px-4 py-2.5 font-medium">Reference</th>
                      <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {profile.paymentHistory.map((payment) => (
                      <tr key={payment.id}>
                        <td className="px-4 py-3 text-xs font-mono-data font-medium">
                          {payment.receipt_number || `RCP-${payment.id.slice(0, 6).toUpperCase()}`}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {formatIsoDate(payment.payment_date)}
                        </td>
                        <td className="px-4 py-3">
                          {formatPaymentMethodLabel(payment.payment_method)}
                        </td>
                        <td className="px-4 py-3 text-xs font-mono-data text-slate-500">
                          {payment.reference_number || '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-data tabular-nums font-medium">
                          {formatCurrencyAmount(payment.amount, currency)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusText
                            label={
                              payment.payment_status.charAt(0).toUpperCase() +
                              payment.payment_status.slice(1)
                            }
                            tone={
                              payment.payment_status === 'completed'
                                ? 'success'
                                : payment.payment_status === 'failed' ||
                                    payment.payment_status === 'voided'
                                  ? 'danger'
                                  : 'warning'
                            }
                          />
                          {payment.local_sync_status &&
                          payment.local_sync_status !== 'synced' ? (
                            <span className="block text-[11px] font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                              Pending Sync
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setReceiptPaymentId(payment.id)}
                            aria-label="View payment receipt"
                            title="View / Print Receipt"
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 dark:text-slate-400 dark:hover:text-emerald-400 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer"
                          >
                            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}

          {/* Attendance History Tab */}
          {activeTab === 'attendance' ? (
            profile.attendanceHistory.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                No check-in sessions recorded for this member yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-xs text-slate-500 dark:text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-4 py-2.5 font-medium">Check In</th>
                      <th className="px-4 py-2.5 font-medium">Check Out</th>
                      <th className="px-4 py-2.5 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {profile.attendanceHistory.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-4 py-3 text-xs">
                          {formatIsoDate(entry.attendance_date)}
                        </td>
                        <td className="px-4 py-3 text-xs font-mono-data">
                          {new Date(entry.check_in_time).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="px-4 py-3 text-xs font-mono-data">
                          {entry.check_out_time
                            ? new Date(entry.check_out_time).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Open session'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                          {entry.notes || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
        </div>
      ) : null}

      <PaymentReceiptModal
        isOpen={Boolean(receiptPaymentId)}
        onClose={() => setReceiptPaymentId(null)}
        organizationId={organizationId}
        paymentId={receiptPaymentId}
      />
    </Modal>
  );
}
