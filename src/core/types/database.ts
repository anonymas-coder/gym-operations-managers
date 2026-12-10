export type IndustryType =
  | 'gym'
  | 'restaurant'
  | 'retail'
  | 'school'
  | 'mess'
  | 'hostel';

export type RoleCode =
  | 'owner'
  | 'manager'
  | 'trainer'
  | 'receptionist'
  | 'accountant';

export type MemberGender = 'male' | 'female' | 'other' | 'prefer_not_to_say';
export type MemberAccountStatus = 'active' | 'inactive';
export type MembershipStatus =
  | 'upcoming'
  | 'active'
  | 'expired'
  | 'cancelled'
  | 'frozen'
  | 'pending';

export type PaymentMethod =
  | 'cash'
  | 'card'
  | 'bank_transfer'
  | 'upi'
  | 'online'
  | 'other';

export type PaymentStatus = 'completed' | 'pending' | 'failed' | 'refunded' | 'voided';
export type PaymentState = 'paid' | 'partial' | 'unpaid';

export type TrainerSalaryType = 'fixed' | 'hourly' | 'commission' | 'hybrid';
export type TrainerStatus = 'active' | 'inactive' | 'on_leave';

export type ExpenseCategory =
  | 'rent'
  | 'utilities'
  | 'equipment'
  | 'salaries'
  | 'maintenance'
  | 'marketing'
  | 'supplies'
  | 'other';

export type NotificationType =
  | 'membership_expiry'
  | 'payment_due'
  | 'payment_received'
  | 'system'
  | 'general';

export type LocalSyncStatus = 'synced' | 'pending' | 'failed' | 'conflict';

export interface SyncableRecordMetadata {
  version?: number;
  updated_at?: string;
  deleted_at?: string | null;
  created_by_device?: string | null;
  local_sync_status?: LocalSyncStatus;
  local_sync_error?: string | null;
}

export interface OrganizationRecord extends SyncableRecordMetadata {
  id: string;
  name: string;
  slug: string | null;
  industry_type: IndustryType;
  contact_number: string | null;
  email: string | null;
  address: string | null;
  logo_url: string | null;
  currency: string;
  timezone: string;
  created_at: string;
  updated_at: string;
}

export interface ProfileRecord {
  id: string;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMembershipRecord {
  id: string;
  organization_id: string;
  user_id: string;
  role: RoleCode;
  created_at: string;
  organization?: OrganizationRecord;
}

export interface OrganizationSettingRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  setting_key: string;
  setting_value: Record<string, unknown>;
  updated_at: string;
}

export interface GymMemberRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  member_code: string | null;
  full_name: string;
  phone: string;
  email: string | null;
  gender: MemberGender | null;
  date_of_birth: string | null;
  address: string | null;
  photo_url: string | null;
  emergency_contact: string | null;
  joining_date: string;
  status: MemberAccountStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface MembershipPlanRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  plan_name: string;
  duration_days: number;
  price: number;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MembershipRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  member_id: string;
  plan_id: string;
  start_date: string;
  expiry_date: string;
  plan_name_snapshot: string;
  duration_days_snapshot: number;
  total_fee: number;
  discount: number;
  status: MembershipStatus;
  notes: string | null;
  renewed_from_membership_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  member_id: string;
  membership_id: string;
  receipt_number: string | null;
  amount: number;
  payment_date: string;
  payment_method: PaymentMethod;
  reference_number: string | null;
  payment_status: PaymentStatus;
  notes: string | null;
  idempotency_key: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
  created_by: string | null;
}

export interface AttendanceRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  member_id: string;
  check_in_time: string;
  check_out_time: string | null;
  attendance_date: string;
  notes: string | null;
  check_in_method?: string;
  is_override?: boolean;
  override_reason?: string | null;
  created_at: string;
  created_by: string | null;
}

export interface TrainerRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  specialization: string | null;
  salary_type: TrainerSalaryType;
  salary_amount: number;
  joining_date: string;
  status: TrainerStatus;
  photo_url: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrainerMemberAssignmentRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  trainer_id: string;
  member_id: string;
  assigned_at: string;
  created_at?: string;
}

export interface TrainerAttendanceRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  trainer_id: string;
  attendance_date: string;
  check_in_time: string;
  check_out_time: string | null;
  notes: string | null;
  created_at: string;
}

export interface TrainerSalaryPaymentRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  trainer_id: string;
  amount: number;
  payment_date: string;
  payment_period: string;
  payment_method?: PaymentMethod;
  notes: string | null;
  created_at: string;
}

export interface ExpenseRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  category: ExpenseCategory;
  title: string;
  description: string | null;
  amount: number;
  expense_date: string;
  payment_method: PaymentMethod;
  receipt_url: string | null;
  source_salary_payment_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  notification_type: NotificationType;
  title: string;
  message: string;
  related_member_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface ActivityLogRecord extends SyncableRecordMetadata {
  id: string;
  organization_id: string;
  user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  description: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface MembershipBalanceRecord {
  membership_id: string;
  organization_id: string;
  member_id: string;
  plan_id: string;
  plan_name_snapshot: string;
  duration_days_snapshot: number;
  start_date: string;
  expiry_date: string;
  status: MembershipStatus;
  total_fee: number;
  discount: number;
  renewed_from_membership_id: string | null;
  net_fee: number;
  paid_amount: number;
  remaining_balance: number;
  payment_state: PaymentState;
  pending_local_amount?: number;
}

export interface GymDashboardMetrics {
  total_members: number;
  active_members: number;
  expired_memberships: number;
  new_members: number;
  todays_attendance: number;
  monthly_revenue: number;
  pending_payments: number;
  expiry_alerts: number;
}
