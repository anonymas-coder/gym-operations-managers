import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Eye,
  Trash2,
  User,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import {
  Button,
  Card,
  ConfirmationDialog,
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
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import { MemberFormDialog } from '../components/MemberFormDialog';
import { MemberProfileModal } from '../components/MemberProfileModal';
import { MembershipFormDialog } from '../components/MembershipFormDialog';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import {
  memberService,
  type MemberListItem,
  type MemberProfileDetails,
} from '../services/memberService';
import { membershipService } from '../services/membershipService';
import type { MemberEffectiveStatus } from '../utils/membershipCalculations';

function getMemberStatusBadge(status: MemberEffectiveStatus): {
  label: string;
  tone: SemanticTone;
} {
  switch (status) {
    case 'active':
      return { label: 'Active', tone: 'success' };
    case 'expired':
      return { label: 'Expired', tone: 'danger' };
    case 'inactive':
      return { label: 'Inactive', tone: 'warning' };
    case 'no_membership':
      return { label: 'No Membership', tone: 'neutral' };
  }
}

export function MembersPage() {
  const { activeOrganization } = useAuth();
  const organizationId = activeOrganization?.id ?? '';
  const currency = activeOrganization?.currency ?? 'USD';

  const [members, setMembers] = useState<MemberListItem[]>([]);
  const [plans, setPlans] = useState<MembershipPlanRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<{
    member: GymMemberRecord;
    photoSignedUrl: string | null;
  } | null>(null);

  const [viewingMemberId, setViewingMemberId] = useState<string | null>(null);
  const [deletingItem, setDeletingItem] = useState<MemberListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [membershipDialogState, setMembershipDialogState] = useState<{
    isOpen: boolean;
    memberId: string | null;
    renewingMembership: MembershipRecord | null;
  }>({
    isOpen: false,
    memberId: null,
    renewingMembership: null,
  });

  const liveSignal = useLocalTableSignal(
    ['gym_members', 'memberships', 'payments', 'membership_plans'],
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

      const [membersRes, plansRes] = await Promise.all([
        memberService.listMembers(organizationId),
        membershipService.listPlans(organizationId),
      ]);

      if (!silent) {
        setIsLoading(false);
      }

      if (!membersRes.ok || !membersRes.data) {
        setLoadError(membersRes.error?.message || 'Unable to load members.');
        return;
      }

      setMembers(membersRes.data);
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

  const filteredMembers = useMemo(() => {
    if (statusFilter === 'all') return members;
    return members.filter((item) => item.effectiveStatus === statusFilter);
  }, [members, statusFilter]);

  const counts = useMemo(() => {
    let active = 0;
    let expired = 0;
    let inactive = 0;
    for (const item of members) {
      if (item.effectiveStatus === 'active') active += 1;
      else if (item.effectiveStatus === 'expired') expired += 1;
      else if (item.effectiveStatus === 'inactive') inactive += 1;
    }
    return {
      total: members.length,
      active,
      expired,
      inactive,
    };
  }, [members]);

  const handleOpenAdd = () => {
    setActionError(null);
    setBannerNotice(null);
    setEditingItem(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (item: MemberListItem) => {
    setActionError(null);
    setBannerNotice(null);
    setEditingItem({
      member: item.member,
      photoSignedUrl: item.photoSignedUrl,
    });
    setIsFormOpen(true);
  };

  const handleEditFromProfile = (profile: MemberProfileDetails) => {
    setViewingMemberId(null);
    setEditingItem({
      member: profile.member,
      photoSignedUrl: profile.photoSignedUrl,
    });
    setIsFormOpen(true);
  };

  const handleAssignOrRenewFromProfile = (
    memberId: string,
    previousMembership: MembershipRecord | null
  ) => {
    setViewingMemberId(null);
    setMembershipDialogState({
      isOpen: true,
      memberId,
      renewingMembership: previousMembership,
    });
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem || !organizationId) return;
    setIsDeleting(true);
    setActionError(null);

    const res = await memberService.softDeleteMember(
      organizationId,
      deletingItem.member.id
    );
    setIsDeleting(false);

    if (!res.ok) {
      setActionError(res.error?.message || 'Unable to archive member.');
      setDeletingItem(null);
      return;
    }

    setBannerNotice(
      `Archived ${deletingItem.member.full_name}. Financial and attendance history remains preserved.`
    );
    setDeletingItem(null);
    await loadData();
  };

  const columns: DataTableColumn<MemberListItem>[] = useMemo(
    () => [
      {
        key: 'memberCode',
        header: 'Member ID',
        sortable: true,
        sortValue: (r) => r.member.member_code || '',
        render: (r) => (
          <span className="font-mono-data text-xs font-medium text-slate-600 dark:text-slate-300">
            {r.member.member_code || '—'}
          </span>
        ),
      },
      {
        key: 'fullName',
        header: 'Member',
        sortable: true,
        sortValue: (r) => r.member.full_name.toLowerCase(),
        render: (r) => (
          <div className="flex items-center gap-3 min-w-[180px]">
            <div className="h-9 w-9 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
              {r.photoSignedUrl ? (
                <img
                  src={r.photoSignedUrl}
                  alt={r.member.full_name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-4 w-4 text-slate-400" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                {r.member.full_name}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {r.member.email || r.member.phone}
              </p>
            </div>
          </div>
        ),
      },
      {
        key: 'phone',
        header: 'Phone',
        sortable: true,
        sortValue: (r) => r.member.phone,
        render: (r) => <span className="whitespace-nowrap">{r.member.phone}</span>,
      },
      {
        key: 'currentPlan',
        header: 'Current Plan',
        sortable: true,
        sortValue: (r) => r.currentMembership?.plan_name_snapshot || '',
        render: (r) =>
          r.currentMembership ? (
            <div>
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {r.currentMembership.plan_name_snapshot}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Exp {formatIsoDate(r.currentMembership.expiry_date)}
              </p>
            </div>
          ) : (
            <span className="text-xs text-slate-400 dark:text-slate-500">
              Unassigned
            </span>
          ),
      },
      {
        key: 'balance',
        header: 'Balance',
        align: 'right',
        sortable: true,
        sortValue: (r) => r.outstandingBalance,
        render: (r) => (
          <span
            className={
              r.outstandingBalance > 0
                ? 'text-amber-700 dark:text-amber-400 font-medium'
                : 'text-slate-600 dark:text-slate-400'
            }
          >
            {formatCurrencyAmount(r.outstandingBalance, currency)}
          </span>
        ),
      },
      {
        key: 'joiningDate',
        header: 'Joined',
        sortable: true,
        sortValue: (r) => r.member.joining_date,
        render: (r) => (
          <span className="whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
            {formatIsoDate(r.member.joining_date)}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        sortValue: (r) => r.effectiveStatus,
        render: (r) => {
          const badge = getMemberStatusBadge(r.effectiveStatus);
          return <StatusText label={badge.label} tone={badge.tone} />;
        },
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (r) => (
          <div className="inline-flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setViewingMemberId(r.member.id);
              }}
              aria-label={`View profile for ${r.member.full_name}`}
              title="View Profile"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenEdit(r);
              }}
              aria-label={`Edit ${r.member.full_name}`}
              title="Edit Member"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 dark:text-slate-400 dark:hover:text-emerald-400 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer"
            >
              <Edit3 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDeletingItem(r);
              }}
              aria-label={`Delete ${r.member.full_name}`}
              title="Delete Member"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ),
      },
    ],
    [currency]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Members"
        description="Manage member profiles, private photos, emergency contacts, memberships, and financial standing."
        metadata={[activeOrganization?.name || 'Gym Organization', `${counts.total} Total`]}
        actions={
          <Button
            variant="primary"
            size="sm"
            leftIcon={<UserPlus className="h-4 w-4" />}
            onClick={handleOpenAdd}
            disabled={!organizationId}
          >
            Add New Member
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          label="Total Members"
          value={String(counts.total)}
          contextText="Registered active directory"
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="Active Members"
          value={String(counts.active)}
          contextText="Valid or upcoming plan"
          trend={counts.active > 0 ? 'up' : 'neutral'}
          icon={<UserCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Expired Memberships"
          value={String(counts.expired)}
          contextText="Needs renewal follow-up"
          trend={counts.expired > 0 ? 'down' : 'neutral'}
          icon={<UserX className="h-4 w-4" />}
        />
        <StatCard
          label="Inactive Accounts"
          value={String(counts.inactive)}
          contextText="Paused or deactivated"
          icon={<UserMinus className="h-4 w-4" />}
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

      <Card>
        <DataTable
          rows={filteredMembers}
          columns={columns}
          getRowKey={(r) => r.member.id}
          onRowClick={(r) => setViewingMemberId(r.member.id)}
          isLoading={isLoading}
          error={loadError}
          onRetry={() => void loadData(false)}
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Search by name, ID, phone, or email..."
          searchFilter={(r, q) =>
            r.member.full_name.toLowerCase().includes(q) ||
            (r.member.member_code || '').toLowerCase().includes(q) ||
            r.member.phone.toLowerCase().includes(q) ||
            (r.member.email || '').toLowerCase().includes(q)
          }
          filterSlot={
            <FilterDropdown
              id="members-status-filter"
              label="Filter members by status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All Members' },
                { value: 'active', label: 'Active' },
                { value: 'expired', label: 'Expired' },
                { value: 'inactive', label: 'Inactive' },
                { value: 'no_membership', label: 'No Membership' },
              ]}
            />
          }
          emptyTitle="No gym members yet"
          emptyDescription="Register your first member to start tracking memberships, attendance, and payments."
          emptyActionLabel="Add New Member"
          onEmptyAction={handleOpenAdd}
        />
      </Card>

      {organizationId ? (
        <>
          <MemberFormDialog
            isOpen={isFormOpen}
            onClose={() => setIsFormOpen(false)}
            organizationId={organizationId}
            initialMember={editingItem?.member ?? null}
            initialPhotoSignedUrl={editingItem?.photoSignedUrl ?? null}
            onSaved={(savedMember) => {
              setBannerNotice(
                editingItem
                  ? `Updated member profile for ${savedMember.full_name}.`
                  : `Registered new member ${savedMember.full_name} (${savedMember.member_code || 'Assigned'}).`
              );
              void loadData();
            }}
          />

          <MemberProfileModal
            isOpen={Boolean(viewingMemberId)}
            onClose={() => setViewingMemberId(null)}
            organizationId={organizationId}
            currency={currency}
            memberId={viewingMemberId}
            onEditMember={handleEditFromProfile}
            onAssignOrRenewMembership={handleAssignOrRenewFromProfile}
          />

          <MembershipFormDialog
            isOpen={membershipDialogState.isOpen}
            onClose={() =>
              setMembershipDialogState({
                isOpen: false,
                memberId: null,
                renewingMembership: null,
              })
            }
            organizationId={organizationId}
            currency={currency}
            members={members.map((item) => item.member)}
            plans={plans}
            preselectedMemberId={membershipDialogState.memberId}
            renewingMembership={membershipDialogState.renewingMembership}
            onSaved={() => {
              setBannerNotice(
                membershipDialogState.renewingMembership
                  ? 'Membership renewed cleanly with full history preserved.'
                  : 'Membership assigned successfully.'
              );
              void loadData();
            }}
          />

          <ConfirmationDialog
            isOpen={Boolean(deletingItem)}
            onClose={() => setDeletingItem(null)}
            onConfirm={handleConfirmDelete}
            title="Archive Member Record"
            description={
              deletingItem
                ? `Are you sure you want to remove ${deletingItem.member.full_name}? This uses soft deletion so existing payment receipts, membership history, and attendance logs remain intact for auditing.`
                : ''
            }
            confirmLabel="Archive Member"
            variant="danger"
            isLoading={isDeleting}
          />
        </>
      ) : null}
    </div>
  );
}
