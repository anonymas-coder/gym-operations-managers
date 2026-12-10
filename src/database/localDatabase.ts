import Dexie, { type Table } from 'dexie';
import type {
  ActivityLogRecord,
  AttendanceRecord,
  ExpenseRecord,
  GymMemberRecord,
  MembershipPlanRecord,
  MembershipRecord,
  NotificationRecord,
  OrganizationRecord,
  OrganizationSettingRecord,
  PaymentRecord,
  TrainerAttendanceRecord,
  TrainerMemberAssignmentRecord,
  TrainerRecord,
  TrainerSalaryPaymentRecord,
} from '../core/types/database';
import type {
  SyncConflictRecord,
  SyncEntityTable,
  SyncMetadataItem,
  SyncQueueItem,
} from './databaseSchema';

export interface DexieEnvironmentOptions {
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

export const LOCAL_DATABASE_NAME = 'atlasgym_local_first_v1';

export class AtlasGymLocalDB extends Dexie {
  organizations!: Table<OrganizationRecord, string>;
  organization_settings!: Table<OrganizationSettingRecord, string>;
  gym_members!: Table<GymMemberRecord, string>;
  membership_plans!: Table<MembershipPlanRecord, string>;
  memberships!: Table<MembershipRecord, string>;
  payments!: Table<PaymentRecord, string>;
  attendance!: Table<AttendanceRecord, string>;
  trainers!: Table<TrainerRecord, string>;
  trainer_member_assignments!: Table<TrainerMemberAssignmentRecord, string>;
  trainer_attendance!: Table<TrainerAttendanceRecord, string>;
  trainer_salary_payments!: Table<TrainerSalaryPaymentRecord, string>;
  expenses!: Table<ExpenseRecord, string>;
  notifications!: Table<NotificationRecord, string>;
  activity_logs!: Table<ActivityLogRecord, string>;
  sync_queue!: Table<SyncQueueItem, string>;
  sync_metadata!: Table<SyncMetadataItem, string>;
  sync_conflicts!: Table<SyncConflictRecord, string>;

  constructor(
    dbName = LOCAL_DATABASE_NAME,
    options?: DexieEnvironmentOptions
  ) {
    super(
      dbName,
      options?.indexedDB || options?.IDBKeyRange
        ? {
            indexedDB: options.indexedDB,
            IDBKeyRange: options.IDBKeyRange,
          }
        : undefined
    );

    this.version(1).stores({
      organizations: '&id, updated_at',
      organization_settings:
        '&id, organization_id, [organization_id+setting_key], updated_at',
      gym_members:
        '&id, organization_id, member_code, phone, status, updated_at, deleted_at, local_sync_status, [organization_id+updated_at], [organization_id+deleted_at]',
      membership_plans:
        '&id, organization_id, plan_name, is_active, updated_at, deleted_at, [organization_id+updated_at]',
      memberships:
        '&id, organization_id, member_id, plan_id, status, start_date, expiry_date, updated_at, deleted_at, [organization_id+member_id], [organization_id+updated_at]',
      payments:
        '&id, organization_id, member_id, membership_id, payment_date, payment_status, idempotency_key, updated_at, local_sync_status, [organization_id+updated_at], [organization_id+membership_id]',
      attendance:
        '&id, organization_id, member_id, attendance_date, check_in_time, check_out_time, updated_at, local_sync_status, [organization_id+attendance_date], [organization_id+updated_at]',
      trainers:
        '&id, organization_id, status, full_name, updated_at, deleted_at, [organization_id+updated_at]',
      trainer_member_assignments:
        '&id, organization_id, trainer_id, member_id, assigned_at, updated_at, deleted_at, [organization_id+trainer_id], [organization_id+updated_at]',
      trainer_attendance:
        '&id, organization_id, trainer_id, attendance_date, check_in_time, check_out_time, updated_at, local_sync_status, [organization_id+attendance_date], [organization_id+updated_at]',
      trainer_salary_payments:
        '&id, organization_id, trainer_id, payment_date, payment_period, updated_at, local_sync_status, [organization_id+trainer_id], [organization_id+updated_at]',
      expenses:
        '&id, organization_id, category, expense_date, source_salary_payment_id, updated_at, deleted_at, local_sync_status, [organization_id+updated_at]',
      notifications:
        '&id, organization_id, notification_type, related_member_id, is_read, created_at, updated_at, [organization_id+is_read], [organization_id+updated_at]',
      activity_logs:
        '&id, organization_id, entity_type, entity_id, created_at, updated_at, [organization_id+created_at]',
      sync_queue:
        '&id, organization_id, table_name, record_id, status, created_at, [organization_id+status], [organization_id+table_name+record_id]',
      sync_metadata: '&key, organization_id, table_name, updated_at',
      sync_conflicts:
        '&id, organization_id, table_name, record_id, resolution_status, created_at, [organization_id+resolution_status]',
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getDomainTable(tableName: SyncEntityTable): Table<any, string> {
    switch (tableName) {
      case 'organizations':
        return this.organizations;
      case 'organization_settings':
        return this.organization_settings;
      case 'gym_members':
        return this.gym_members;
      case 'membership_plans':
        return this.membership_plans;
      case 'memberships':
        return this.memberships;
      case 'payments':
        return this.payments;
      case 'attendance':
        return this.attendance;
      case 'trainers':
        return this.trainers;
      case 'trainer_member_assignments':
        return this.trainer_member_assignments;
      case 'trainer_attendance':
        return this.trainer_attendance;
      case 'trainer_salary_payments':
        return this.trainer_salary_payments;
      case 'expenses':
        return this.expenses;
      case 'notifications':
        return this.notifications;
      case 'activity_logs':
        return this.activity_logs;
    }
  }
}

let cachedLocalDb: AtlasGymLocalDB | null = null;

export function hasIndexedDBSupport(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function createLocalDatabase(
  dbName = LOCAL_DATABASE_NAME,
  options?: DexieEnvironmentOptions
): AtlasGymLocalDB {
  return new AtlasGymLocalDB(dbName, options);
}

export function getLocalDatabase(): AtlasGymLocalDB | null {
  if (!hasIndexedDBSupport()) {
    return null;
  }
  if (!cachedLocalDb) {
    cachedLocalDb = new AtlasGymLocalDB(LOCAL_DATABASE_NAME);
  }
  return cachedLocalDb;
}
