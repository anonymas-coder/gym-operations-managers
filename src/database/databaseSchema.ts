export type SyncEntityTable =
  | 'organizations'
  | 'organization_settings'
  | 'gym_members'
  | 'membership_plans'
  | 'memberships'
  | 'payments'
  | 'attendance'
  | 'trainers'
  | 'trainer_member_assignments'
  | 'trainer_attendance'
  | 'trainer_salary_payments'
  | 'expenses'
  | 'notifications'
  | 'activity_logs';

export const CORE_REALTIME_TABLES: readonly SyncEntityTable[] = [
  'gym_members',
  'membership_plans',
  'memberships',
  'payments',
  'attendance',
  'trainers',
  'trainer_member_assignments',
  'trainer_attendance',
  'trainer_salary_payments',
  'expenses',
  'notifications',
] as const;

export const ALL_SYNC_TABLES: readonly SyncEntityTable[] = [
  'organizations',
  'organization_settings',
  'gym_members',
  'membership_plans',
  'memberships',
  'payments',
  'attendance',
  'trainers',
  'trainer_member_assignments',
  'trainer_attendance',
  'trainer_salary_payments',
  'expenses',
  'notifications',
  'activity_logs',
] as const;

/**
 * Dependency-safe push order ensures parent records (members, plans, trainers,
 * memberships) sync before dependent child mutations (payments, attendance, assignments).
 */
export const PUSH_DEPENDENCY_ORDER: readonly SyncEntityTable[] = [
  'organizations',
  'organization_settings',
  'gym_members',
  'membership_plans',
  'memberships',
  'payments',
  'attendance',
  'trainers',
  'trainer_member_assignments',
  'trainer_attendance',
  'trainer_salary_payments',
  'expenses',
  'notifications',
  'activity_logs',
] as const;

export type SyncQueueOperation = 'INSERT' | 'UPDATE' | 'DELETE' | 'RPC';

export type PendingBlobKind =
  | 'member_photo'
  | 'trainer_photo'
  | 'expense_receipt'
  | 'organization_logo';

export interface SyncQueueItem {
  id: string;
  organization_id: string;
  table_name: SyncEntityTable;
  record_id: string;
  operation: SyncQueueOperation;
  rpc_name?: string | null;
  payload: Record<string, unknown>;
  idempotency_key?: string | null;
  base_version?: number | null;
  status: 'pending' | 'processing' | 'failed' | 'conflict';
  retry_count: number;
  last_error: string | null;
  last_error_code?: string | null;
  last_error_details?: string | null;
  created_by_device: string;
  created_at: string;
  updated_at: string;
  next_retry_at: string | null;
  pending_blob?: Blob | null;
  pending_blob_kind?: PendingBlobKind | null;
  pending_blob_name?: string | null;
  pending_blob_mime?: string | null;
}

export interface SyncMetadataItem {
  key: string;
  organization_id: string;
  table_name: string;
  last_synced_at: string | null;
  last_pull_count: number;
  updated_at: string;
  value?: string | null;
}

export type SyncConflictType =
  | 'version_mismatch'
  | 'duplicate_attendance'
  | 'financial_immutable'
  | 'expense_locked';

export type SyncConflictResolutionStatus =
  | 'open'
  | 'resolved_local'
  | 'resolved_remote'
  | 'merged'
  | 'dismissed';

export interface SyncConflictRecord {
  id: string;
  organization_id: string;
  table_name: SyncEntityTable;
  record_id: string;
  conflict_type: SyncConflictType;
  local_snapshot: Record<string, unknown>;
  remote_snapshot: Record<string, unknown>;
  local_version: number;
  remote_version: number;
  conflicting_fields: string[];
  resolution_status: SyncConflictResolutionStatus;
  summary: string;
  created_at: string;
  resolved_at: string | null;
}
