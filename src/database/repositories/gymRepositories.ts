import type {
  ActivityLogRecord,
  AttendanceRecord,
  ExpenseRecord,
  GymMemberRecord,
  MembershipBalanceRecord,
  MembershipPlanRecord,
  MembershipRecord,
  NotificationRecord,
  OrganizationRecord,
  OrganizationSettingRecord,
  PaymentRecord,
  PaymentState,
  TrainerAttendanceRecord,
  TrainerMemberAssignmentRecord,
  TrainerRecord,
  TrainerSalaryPaymentRecord,
} from '../../core/types/database';
import {
  ALL_SYNC_TABLES,
  type SyncEntityTable,
} from '../databaseSchema';
import type { AtlasGymLocalDB } from '../localDatabase';

export interface MemberQueryFilter {
  search?: string;
  status?: 'all' | 'active' | 'inactive';
  limit?: number;
  offset?: number;
}

export interface LocalDuplicateCheckResult {
  code: 'DUPLICATE_PHONE' | 'DUPLICATE_EMAIL' | 'DUPLICATE_MEMBER_CODE';
  message: string;
}

export function computeLocalMembershipBalances(
  memberships: MembershipRecord[],
  payments: PaymentRecord[]
): MembershipBalanceRecord[] {
  const paymentsByMembership = new Map<string, PaymentRecord[]>();
  for (const p of payments) {
    if (p.deleted_at) continue;
    const list = paymentsByMembership.get(p.membership_id) ?? [];
    list.push(p);
    paymentsByMembership.set(p.membership_id, list);
  }

  return memberships
    .filter((m) => !m.deleted_at)
    .map((m) => {
      const msPayments = paymentsByMembership.get(m.id) ?? [];
      let confirmedPaid = 0;
      let pendingLocal = 0;

      for (const p of msPayments) {
        if (p.payment_status === 'completed' && !p.voided_at) {
          const amt = Number(p.amount || 0);
          if (!p.local_sync_status || p.local_sync_status === 'synced') {
            confirmedPaid += amt;
          } else {
            pendingLocal += amt;
          }
        }
      }

      const totalFee = Number(m.total_fee || 0);
      const discount = Number(m.discount || 0);
      const netFee = Math.max(0, Number((totalFee - discount).toFixed(2)));
      const paidAmount = Number(confirmedPaid.toFixed(2));
      const pendingLocalAmount = Number(pendingLocal.toFixed(2));
      const remainingBalance = Math.max(0, Number((netFee - paidAmount).toFixed(2)));

      let paymentState: PaymentState = 'unpaid';
      if (paidAmount >= netFee && netFee >= 0) {
        paymentState = 'paid';
      } else if (paidAmount > 0) {
        paymentState = 'partial';
      }

      return {
        membership_id: m.id,
        organization_id: m.organization_id,
        member_id: m.member_id,
        plan_id: m.plan_id,
        plan_name_snapshot: m.plan_name_snapshot,
        duration_days_snapshot: m.duration_days_snapshot,
        start_date: m.start_date,
        expiry_date: m.expiry_date,
        status: m.status,
        total_fee: totalFee,
        discount,
        renewed_from_membership_id: m.renewed_from_membership_id ?? null,
        net_fee: netFee,
        paid_amount: paidAmount,
        remaining_balance: remainingBalance,
        payment_state: paymentState,
        pending_local_amount: pendingLocalAmount,
      };
    });
}

export function createGymLocalRepository(db: AtlasGymLocalDB) {
  return {
    async getOrganization(organizationId: string): Promise<OrganizationRecord | null> {
      const row = await db.organizations.get(organizationId);
      return row ?? null;
    },

    async upsertOrganization(record: OrganizationRecord): Promise<void> {
      await db.organizations.put(record);
    },

    async listOrganizationSettings(organizationId: string): Promise<OrganizationSettingRecord[]> {
      return db.organization_settings
        .where('organization_id')
        .equals(organizationId)
        .toArray();
    },

    async upsertOrganizationSettings(records: OrganizationSettingRecord[]): Promise<void> {
      if (records.length === 0) return;
      await db.organization_settings.bulkPut(records);
    },

    async listMembers(
      organizationId: string,
      filter?: MemberQueryFilter
    ): Promise<GymMemberRecord[]> {
      let rows = await db.gym_members
        .where('organization_id')
        .equals(organizationId)
        .filter((m) => !m.deleted_at)
        .toArray();

      rows.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

      if (filter?.status && filter.status !== 'all') {
        rows = rows.filter((m) => m.status === filter.status);
      }

      if (filter?.search && filter.search.trim()) {
        const q = filter.search.trim().toLowerCase();
        rows = rows.filter(
          (m) =>
            m.full_name.toLowerCase().includes(q) ||
            m.phone.toLowerCase().includes(q) ||
            (m.email && m.email.toLowerCase().includes(q)) ||
            (m.member_code && m.member_code.toLowerCase().includes(q))
        );
      }

      if (filter?.offset !== undefined || filter?.limit !== undefined) {
        const start = filter.offset ?? 0;
        const end = filter.limit !== undefined ? start + filter.limit : undefined;
        rows = rows.slice(start, end);
      }

      return rows;
    },

    async listAllMembersIncludingDeleted(organizationId: string): Promise<GymMemberRecord[]> {
      return db.gym_members.where('organization_id').equals(organizationId).toArray();
    },

    async getMemberById(
      organizationId: string,
      memberId: string
    ): Promise<GymMemberRecord | null> {
      const row = await db.gym_members.get(memberId);
      if (!row || row.organization_id !== organizationId || row.deleted_at) {
        return null;
      }
      return row;
    },

    async checkMemberDuplicates(
      organizationId: string,
      candidate: { phone: string; email?: string | null; member_code?: string | null },
      excludeMemberId?: string
    ): Promise<LocalDuplicateCheckResult | null> {
      const members = await db.gym_members
        .where('organization_id')
        .equals(organizationId)
        .filter((m) => !m.deleted_at && m.id !== excludeMemberId)
        .toArray();

      const cleanPhone = candidate.phone.trim();
      if (members.some((m) => m.phone.trim() === cleanPhone)) {
        return {
          code: 'DUPLICATE_PHONE',
          message: 'A member with this phone number already exists in your gym.',
        };
      }

      const cleanEmail = candidate.email?.trim().toLowerCase();
      if (cleanEmail && members.some((m) => (m.email || '').trim().toLowerCase() === cleanEmail)) {
        return {
          code: 'DUPLICATE_EMAIL',
          message: 'A member with this email address already exists in your gym.',
        };
      }

      const cleanCode = candidate.member_code?.trim().toUpperCase();
      if (
        cleanCode &&
        members.some((m) => (m.member_code || '').trim().toUpperCase() === cleanCode)
      ) {
        return {
          code: 'DUPLICATE_MEMBER_CODE',
          message: 'This Member ID is already assigned to another active member.',
        };
      }

      return null;
    },

    async upsertMember(member: GymMemberRecord): Promise<void> {
      await db.gym_members.put(member);
    },

    async listPlans(organizationId: string): Promise<MembershipPlanRecord[]> {
      const rows = await db.membership_plans
        .where('organization_id')
        .equals(organizationId)
        .filter((p) => !p.deleted_at)
        .toArray();

      rows.sort((a, b) => {
        if (a.duration_days !== b.duration_days) {
          return a.duration_days - b.duration_days;
        }
        return a.plan_name.localeCompare(b.plan_name);
      });
      return rows;
    },

    async upsertPlan(plan: MembershipPlanRecord): Promise<void> {
      await db.membership_plans.put(plan);
    },

    async listMemberships(organizationId: string): Promise<MembershipRecord[]> {
      const rows = await db.memberships
        .where('organization_id')
        .equals(organizationId)
        .filter((m) => !m.deleted_at)
        .toArray();
      rows.sort((a, b) => {
        const sd = b.start_date.localeCompare(a.start_date);
        return sd !== 0 ? sd : (b.created_at || '').localeCompare(a.created_at || '');
      });
      return rows;
    },

    async listMembershipBalances(organizationId: string): Promise<MembershipBalanceRecord[]> {
      const [memberships, payments] = await Promise.all([
        this.listMemberships(organizationId),
        this.listPayments(organizationId),
      ]);
      return computeLocalMembershipBalances(memberships, payments);
    },

    async upsertMembership(membership: MembershipRecord): Promise<void> {
      await db.memberships.put(membership);
    },

    async listPayments(organizationId: string): Promise<PaymentRecord[]> {
      const rows = await db.payments
        .where('organization_id')
        .equals(organizationId)
        .filter((p) => !p.deleted_at)
        .toArray();
      rows.sort((a, b) => {
        const pd = b.payment_date.localeCompare(a.payment_date);
        return pd !== 0 ? pd : (b.created_at || '').localeCompare(a.created_at || '');
      });
      return rows;
    },

    async upsertPayment(payment: PaymentRecord): Promise<void> {
      await db.payments.put(payment);
    },

    async listAttendance(
      organizationId: string,
      filter?: { dateFrom?: string; dateTo?: string; memberId?: string; openOnly?: boolean }
    ): Promise<AttendanceRecord[]> {
      let rows = await db.attendance
        .where('organization_id')
        .equals(organizationId)
        .filter((a) => !a.deleted_at)
        .toArray();

      if (filter?.dateFrom) {
        rows = rows.filter((a) => a.attendance_date >= filter.dateFrom!);
      }
      if (filter?.dateTo) {
        rows = rows.filter((a) => a.attendance_date <= filter.dateTo!);
      }
      if (filter?.memberId) {
        rows = rows.filter((a) => a.member_id === filter.memberId);
      }
      if (filter?.openOnly) {
        rows = rows.filter((a) => !a.check_out_time);
      }

      rows.sort((a, b) => {
        const d = b.attendance_date.localeCompare(a.attendance_date);
        return d !== 0 ? d : b.check_in_time.localeCompare(a.check_in_time);
      });
      return rows;
    },

    async findOpenMemberAttendance(
      organizationId: string,
      memberId: string,
      attendanceDate: string
    ): Promise<AttendanceRecord | null> {
      const match = await db.attendance
        .where('organization_id')
        .equals(organizationId)
        .filter(
          (a) =>
            !a.deleted_at &&
            a.member_id === memberId &&
            a.attendance_date === attendanceDate &&
            !a.check_out_time
        )
        .first();
      return match ?? null;
    },

    async upsertAttendance(record: AttendanceRecord): Promise<void> {
      await db.attendance.put(record);
    },

    async listTrainers(
      organizationId: string,
      filter?: { status?: string; search?: string }
    ): Promise<TrainerRecord[]> {
      let rows = await db.trainers
        .where('organization_id')
        .equals(organizationId)
        .filter((t) => !t.deleted_at)
        .toArray();

      if (filter?.status && filter.status !== 'all') {
        rows = rows.filter((t) => t.status === filter.status);
      }
      if (filter?.search && filter.search.trim()) {
        const q = filter.search.trim().toLowerCase();
        rows = rows.filter(
          (t) =>
            t.full_name.toLowerCase().includes(q) ||
            t.phone.toLowerCase().includes(q) ||
            (t.specialization && t.specialization.toLowerCase().includes(q))
        );
      }
      rows.sort((a, b) => a.full_name.localeCompare(b.full_name));
      return rows;
    },

    async upsertTrainer(trainer: TrainerRecord): Promise<void> {
      await db.trainers.put(trainer);
    },

    async listTrainerAssignments(
      organizationId: string,
      trainerId?: string
    ): Promise<TrainerMemberAssignmentRecord[]> {
      let rows = await db.trainer_member_assignments
        .where('organization_id')
        .equals(organizationId)
        .filter((a) => !a.deleted_at)
        .toArray();
      if (trainerId) {
        rows = rows.filter((a) => a.trainer_id === trainerId);
      }
      rows.sort((a, b) => b.assigned_at.localeCompare(a.assigned_at));
      return rows;
    },

    async upsertTrainerAssignment(record: TrainerMemberAssignmentRecord): Promise<void> {
      await db.trainer_member_assignments.put(record);
    },

    async deleteTrainerAssignment(id: string): Promise<void> {
      await db.trainer_member_assignments.delete(id);
    },

    async listTrainerAttendance(
      organizationId: string,
      filter?: { dateFrom?: string; dateTo?: string; trainerId?: string }
    ): Promise<TrainerAttendanceRecord[]> {
      let rows = await db.trainer_attendance
        .where('organization_id')
        .equals(organizationId)
        .filter((a) => !a.deleted_at)
        .toArray();

      if (filter?.dateFrom) {
        rows = rows.filter((a) => a.attendance_date >= filter.dateFrom!);
      }
      if (filter?.dateTo) {
        rows = rows.filter((a) => a.attendance_date <= filter.dateTo!);
      }
      if (filter?.trainerId) {
        rows = rows.filter((a) => a.trainer_id === filter.trainerId);
      }

      rows.sort((a, b) => {
        const d = b.attendance_date.localeCompare(a.attendance_date);
        return d !== 0 ? d : b.check_in_time.localeCompare(a.check_in_time);
      });
      return rows;
    },

    async findOpenTrainerAttendance(
      organizationId: string,
      trainerId: string,
      attendanceDate: string
    ): Promise<TrainerAttendanceRecord | null> {
      const match = await db.trainer_attendance
        .where('organization_id')
        .equals(organizationId)
        .filter(
          (a) =>
            !a.deleted_at &&
            a.trainer_id === trainerId &&
            a.attendance_date === attendanceDate &&
            !a.check_out_time
        )
        .first();
      return match ?? null;
    },

    async upsertTrainerAttendance(record: TrainerAttendanceRecord): Promise<void> {
      await db.trainer_attendance.put(record);
    },

    async listTrainerSalaryPayments(
      organizationId: string,
      filter?: { trainerId?: string; period?: string }
    ): Promise<TrainerSalaryPaymentRecord[]> {
      let rows = await db.trainer_salary_payments
        .where('organization_id')
        .equals(organizationId)
        .filter((s) => !s.deleted_at)
        .toArray();
      if (filter?.trainerId) {
        rows = rows.filter((s) => s.trainer_id === filter.trainerId);
      }
      if (filter?.period) {
        const q = filter.period.trim().toLowerCase();
        rows = rows.filter((s) => s.payment_period.toLowerCase().includes(q));
      }
      rows.sort((a, b) => b.payment_date.localeCompare(a.payment_date));
      return rows;
    },

    async upsertTrainerSalaryPayment(record: TrainerSalaryPaymentRecord): Promise<void> {
      await db.trainer_salary_payments.put(record);
    },

    async listExpenses(
      organizationId: string,
      filter?: { category?: string; search?: string }
    ): Promise<ExpenseRecord[]> {
      let rows = await db.expenses
        .where('organization_id')
        .equals(organizationId)
        .filter((e) => !e.deleted_at)
        .toArray();

      if (filter?.category && filter.category !== 'all') {
        rows = rows.filter((e) => e.category === filter.category);
      }
      if (filter?.search && filter.search.trim()) {
        const q = filter.search.trim().toLowerCase();
        rows = rows.filter(
          (e) =>
            e.title.toLowerCase().includes(q) ||
            (e.description && e.description.toLowerCase().includes(q)) ||
            e.category.toLowerCase().includes(q)
        );
      }

      rows.sort((a, b) => {
        const d = b.expense_date.localeCompare(a.expense_date);
        return d !== 0 ? d : (b.created_at || '').localeCompare(a.created_at || '');
      });
      return rows;
    },

    async upsertExpense(record: ExpenseRecord): Promise<void> {
      await db.expenses.put(record);
    },

    async deleteExpense(id: string): Promise<void> {
      await db.expenses.delete(id);
    },

    async listNotifications(
      organizationId: string,
      filter?: { unreadOnly?: boolean; type?: string; limit?: number }
    ): Promise<NotificationRecord[]> {
      let rows = await db.notifications
        .where('organization_id')
        .equals(organizationId)
        .filter((n) => !n.deleted_at)
        .toArray();

      if (filter?.unreadOnly) {
        rows = rows.filter((n) => !n.is_read);
      }
      if (filter?.type && filter.type !== 'all') {
        rows = rows.filter((n) => n.notification_type === filter.type);
      }

      rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (filter?.limit && filter.limit > 0) {
        rows = rows.slice(0, filter.limit);
      }
      return rows;
    },

    async upsertNotification(record: NotificationRecord): Promise<void> {
      await db.notifications.put(record);
    },

    async listActivityLogs(organizationId: string, limit = 200): Promise<ActivityLogRecord[]> {
      const rows = await db.activity_logs
        .where('organization_id')
        .equals(organizationId)
        .toArray();
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return rows.slice(0, limit);
    },

    async upsertActivityLog(record: ActivityLogRecord): Promise<void> {
      await db.activity_logs.put(record);
    },

    async bulkPutSyncedRecords(
      tableName: SyncEntityTable,
      records: Array<Record<string, unknown>>
    ): Promise<void> {
      if (records.length === 0) return;
      const table = db.getDomainTable(tableName);
      const stamped = records.map((rec) => ({
        ...rec,
        local_sync_status: 'synced',
        local_sync_error: null,
      }));
      await table.bulkPut(stamped);
    },

    async clearOrganizationData(organizationId: string): Promise<void> {
      await db.transaction(
        'rw',
        [
          db.organizations,
          db.organization_settings,
          db.gym_members,
          db.membership_plans,
          db.memberships,
          db.payments,
          db.attendance,
          db.trainers,
          db.trainer_member_assignments,
          db.trainer_attendance,
          db.trainer_salary_payments,
          db.expenses,
          db.notifications,
          db.activity_logs,
          db.sync_queue,
          db.sync_metadata,
          db.sync_conflicts,
        ],
        async () => {
          await db.organizations.delete(organizationId);
          for (const tblName of ALL_SYNC_TABLES) {
            if (tblName === 'organizations') continue;
            await db.getDomainTable(tblName).where('organization_id').equals(organizationId).delete();
          }
          await db.sync_queue.where('organization_id').equals(organizationId).delete();
          await db.sync_metadata.where('organization_id').equals(organizationId).delete();
          await db.sync_conflicts.where('organization_id').equals(organizationId).delete();
        }
      );
    },
  };
}
