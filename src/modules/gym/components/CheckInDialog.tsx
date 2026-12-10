import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  User,
} from 'lucide-react';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
  LoadingState,
  StatusText,
} from '../../../components/ui';
import type { GymMemberRecord, MembershipRecord } from '../../../core/types/database';
import { formatIsoDate } from '../../../core/utils/formatters';
import {
  attendanceService,
  type MemberCheckInProfile,
} from '../services/attendanceService';
import { formatTimeAmPm } from '../utils/attendanceCalculations';

interface CheckInDialogProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  members: GymMemberRecord[];
  preselectedMemberId?: string | null;
  onCheckedIn: (attendanceId: string, memberName: string) => void;
  onCheckedOut: (attendanceId: string, memberName: string) => void;
  onOpenRenewMembership?: (
    memberId: string,
    previousMembership: MembershipRecord | null
  ) => void;
}

export function CheckInDialog({
  isOpen,
  onClose,
  organizationId,
  members,
  preselectedMemberId = null,
  onCheckedIn,
  onCheckedOut,
  onOpenRenewMembership,
}: CheckInDialogProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  const [profile, setProfile] = useState<MemberCheckInProfile | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [checkInMethod, setCheckInMethod] = useState('manual');
  const [notes, setNotes] = useState('');
  const [isOverride, setIsOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return members
      .filter((m) => !m.deleted_at)
      .filter(
        (m) =>
          m.full_name.toLowerCase().includes(q) ||
          (m.member_code || '').toLowerCase().includes(q) ||
          m.phone.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [members, searchQuery]);

  // Load profile when a member is selected
  useEffect(() => {
    if (!isOpen) return;

    if (preselectedMemberId) {
      setSelectedMemberId(preselectedMemberId);
    } else {
      setSelectedMemberId(null);
      setSearchQuery('');
    }

    setProfile(null);
    setProfileError(null);
    setCheckInMethod('manual');
    setNotes('');
    setIsOverride(false);
    setOverrideReason('');
    setFormError(null);
    setIsSubmitting(false);
  }, [isOpen, preselectedMemberId]);

  useEffect(() => {
    let isCancelled = false;

    async function fetchProfile() {
      if (!selectedMemberId || !organizationId) {
        setProfile(null);
        return;
      }
      setIsLoadingProfile(true);
      setProfileError(null);
      const res = await attendanceService.getMemberCheckInProfile(
        organizationId,
        selectedMemberId
      );
      if (isCancelled) return;
      setIsLoadingProfile(false);

      if (!res.ok || !res.data) {
        setProfileError(res.error?.message || 'Unable to load member status.');
        setProfile(null);
        return;
      }

      setProfile(res.data);
      setIsOverride(false);
      setOverrideReason('');
    }

    void fetchProfile();

    return () => {
      isCancelled = true;
    };
  }, [selectedMemberId, organizationId]);

  const handleSelectMember = (member: GymMemberRecord) => {
    setSelectedMemberId(member.id);
    setSearchQuery('');
  };

  const handleCheckOutOpenSession = async () => {
    if (!profile?.activeTodaySession || !organizationId) return;
    setIsCheckingOut(true);
    setFormError(null);

    const res = await attendanceService.checkOut(
      organizationId,
      profile.activeTodaySession.id
    );
    setIsCheckingOut(false);

    if (!res.ok) {
      setFormError(res.error?.message || 'Unable to record check-out.');
      return;
    }

    onCheckedOut(profile.activeTodaySession.id, profile.member.full_name);
    onClose();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedMemberId || !organizationId) return;
    setFormError(null);

    if (profile?.activeTodaySession) {
      setFormError('Member already has an open check-in session today.');
      return;
    }

    if (profile?.isExpired && !isOverride) {
      setFormError(
        'Member has an expired or inactive membership. Please renew their plan or check the authorization override box.'
      );
      return;
    }

    if (isOverride && overrideReason.trim().length < 3) {
      setFormError('Please provide an override reason of at least 3 characters.');
      return;
    }

    setIsSubmitting(true);
    const res = await attendanceService.checkIn(organizationId, {
      member_id: selectedMemberId,
      check_in_method: checkInMethod,
      notes: notes.trim() || null,
      is_override: isOverride,
      override_reason: isOverride ? overrideReason.trim() : null,
    });
    setIsSubmitting(false);

    if (!res.ok || !res.data) {
      setFormError(res.error?.message || 'Unable to check in member.');
      return;
    }

    onCheckedIn(res.data, profile?.member.full_name || 'Member');
    onClose();
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title="Check In Member"
      description="Quickly search by name, Member ID, or phone number to verify membership and record attendance."
      submitLabel="Confirm Check In"
      isSubmitting={isSubmitting}
      formError={formError}
      maxWidthClass="max-w-xl"
    >
      {/* Quick Search */}
      <div className="space-y-1.5">
        <label
          htmlFor="attendance-search-member"
          className="block text-sm font-medium text-slate-700 dark:text-slate-300"
        >
          Quick Member Search
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            id="attendance-search-member"
            type="search"
            placeholder="Search by name, ID (e.g., MEM-1001), or phone..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
          />
        </div>

        {/* Search Results Dropdown */}
        {searchQuery.trim() && filteredMembers.length > 0 ? (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-md divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
            {filteredMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelectMember(m)}
                className="w-full text-left px-3.5 py-2.5 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {m.full_name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {m.member_code ? `${m.member_code} · ` : ''}
                    {m.phone}
                  </p>
                </div>
                <StatusText
                  label={m.status === 'active' ? 'Active' : 'Inactive'}
                  tone={m.status === 'active' ? 'success' : 'neutral'}
                />
              </button>
            ))}
          </div>
        ) : searchQuery.trim() && filteredMembers.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
            No matching active members found.
          </p>
        ) : null}
      </div>

      {isLoadingProfile ? (
        <LoadingState rows={3} />
      ) : profileError ? (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
          {profileError}
        </div>
      ) : profile ? (
        <div className="space-y-4 pt-2">
          {/* Member Card with Photo, Name, ID, Membership Status, and Expiry Date */}
          <div className="flex items-start gap-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4">
            <div className="h-14 w-14 rounded-xl bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
              {profile.photoSignedUrl ? (
                <img
                  src={profile.photoSignedUrl}
                  alt={profile.member.full_name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-6 w-6 text-slate-400" aria-hidden="true" />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {profile.member.full_name}
                </p>
                <StatusText
                  label={
                    profile.membershipStatus
                      ? profile.membershipStatus.charAt(0).toUpperCase() +
                        profile.membershipStatus.slice(1)
                      : 'No Membership'
                  }
                  tone={
                    profile.membershipStatus === 'active'
                      ? 'success'
                      : profile.membershipStatus === 'upcoming'
                        ? 'neutral'
                        : 'danger'
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  <span className="text-slate-500 dark:text-slate-400">ID: </span>
                  <span className="font-mono-data font-medium">
                    {profile.member.member_code || 'Unassigned'}
                  </span>
                </p>
                <p>
                  <span className="text-slate-500 dark:text-slate-400">Phone: </span>
                  <span>{profile.member.phone}</span>
                </p>
                <p>
                  <span className="text-slate-500 dark:text-slate-400">Plan: </span>
                  <span className="font-medium">
                    {profile.currentMembership?.plan_name_snapshot || 'None'}
                  </span>
                </p>
                <p>
                  <span className="text-slate-500 dark:text-slate-400">Expiry Date: </span>
                  <span
                    className={`font-medium ${
                      profile.isExpired
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {profile.currentMembership?.expiry_date
                      ? formatIsoDate(profile.currentMembership.expiry_date)
                      : 'No Active Expiry'}
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* Already Checked In Banner with Instant Check-out Action */}
          {profile.activeTodaySession ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <div className="text-sm">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">
                    Already Checked In Today
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                    Open floor session started at{' '}
                    <span className="font-semibold">
                      {formatTimeAmPm(profile.activeTodaySession.check_in_time)}
                    </span>
                    . Duplicate open check-ins are prevented.
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                  isLoading={isCheckingOut}
                  onClick={handleCheckOutOpenSession}
                >
                  Check Out Now
                </Button>
              </div>
            </div>
          ) : null}

          {/* Expired Membership Warning & Renewal / Override Prompt */}
          {!profile.activeTodaySession && profile.isExpired ? (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="h-5 w-5 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                <div className="text-sm">
                  <p className="font-semibold text-red-900 dark:text-red-200">
                    Membership Expired / Restricted
                  </p>
                  <p className="text-xs text-red-800 dark:text-red-300 mt-0.5">
                    This member does not have an active membership plan. Expiry was on{' '}
                    {profile.currentMembership?.expiry_date
                      ? formatIsoDate(profile.currentMembership.expiry_date)
                      : 'N/A'}
                    .
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-red-200/60 dark:border-red-900/60">
                {onOpenRenewMembership ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => {
                      onClose();
                      onOpenRenewMembership(
                        profile.member.id,
                        profile.currentMembership
                      );
                    }}
                  >
                    Renew Membership
                  </Button>
                ) : null}

                <label className="inline-flex items-center gap-2 text-xs font-medium text-red-900 dark:text-red-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isOverride}
                    onChange={(e) => setIsOverride(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Explicitly Override Restriction</span>
                </label>
              </div>

              {isOverride ? (
                <div className="pt-2">
                  <FormInput
                    id="override-reason-input"
                    label="Override Reason *"
                    placeholder="e.g., Owner authorized single guest visit or promised payment tomorrow"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    required
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Check-in Method & Notes (only if not already checked in) */}
          {!profile.activeTodaySession ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormSelect
                id="check-in-method-select"
                label="Check-in Method *"
                value={checkInMethod}
                onChange={(e) => setCheckInMethod(e.target.value)}
              >
                <option value="manual">Manual Front Desk</option>
                <option value="qr">QR Scan</option>
                <option value="card">Keycard Access</option>
                <option value="biometric">Biometric</option>
                <option value="other">Other</option>
              </FormSelect>

              <FormInput
                id="check-in-notes-input"
                label="Visit Notes (Optional)"
                placeholder="Lock box #, workout focus, or memo..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Search for a member above or pick from your active directory to verify membership status and record check-in.
        </div>
      )}
    </FormDialog>
  );
}
