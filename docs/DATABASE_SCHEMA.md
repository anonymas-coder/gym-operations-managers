# Supabase PostgreSQL Database Architecture

Migration files live in `supabase/migrations/`:
1. `0001_initial_foundation.sql` — 16 multi-tenant tables, composite foreign keys, constraints, indexes, triggers, transactional RPCs, and Row Level Security (RLS) policies.
2. `0002_views_and_storage.sql` — `membership_balances` security-invoker view, `get_gym_dashboard_metrics` RPC, private Storage buckets, and organization-scoped storage policies.
3. `0003_auth_registration_hardening.sql` — Atomic owner signup trigger (`handle_new_user()` provisioning profile, organization, hardcoded `owner` membership, and default settings) plus privilege-escalation RLS hardening on `organization_memberships`.
4. `0004_members_and_memberships_enhancements.sql` — Human-readable `member_code` (`MEM-1001`) and account `status` on `gym_members`, `upcoming` status and `renewed_from_membership_id` link on `memberships`, `seed_default_membership_plans`, `soft_delete_gym_member`, `cancel_membership`, and enhanced `create_or_renew_membership` RPCs.
5. `0005_payments_and_receipts.sql` — Sequential `receipt_number` (`RCP-YYYY-0001`), `idempotency_key` duplicate-submission guard, `voided` status + audit fields, and `void_membership_payment` RPC.
6. `0006_attendance_enhancements.sql` — `check_in_method`, `is_override`, and `override_reason` audit columns on `attendance`, updated `check_in_member` RPC with duplicate open session guards, updated `check_out_member` RPC with session duration tracking in `activity_logs`, and `check_out_member_session` RPC.
7. `0007_trainer_enhancements.sql` — `notes` column on `trainers`, `payment_method` on `trainer_salary_payments`, `source_salary_payment_id` on `expenses` for zero double-counting financial synchronization, `record_trainer_salary_payment` RPC, `check_in_trainer`, `check_out_trainer`, `check_out_trainer_session`, `assign_members_to_trainer`, and `unassign_member_from_trainer` RPCs.
8. `0008_audit_security_and_consistency_fixes.sql` — Pre-query `is_org_owner` enforcement inside `check_out_trainer_session` and audit consistency hardening.
9. `0009_rls_and_financial_security_finalization.sql` — Finalizes `ENABLE ROW LEVEL SECURITY` on all 16 tables, adds `prevent_organization_id_change()` / `prevent_profile_id_change()` / `prevent_org_membership_mutation()` immutability triggers, enforces composite FK + `protect_salary_synced_expenses()` protection on `expenses.source_salary_payment_id`, replaces `FOR ALL` policies with granular `TO authenticated` policies restricting hard deletes on financial/member history and non-owner role escalation, hardens `storage_object_org_id(text)` + `storage.objects` isolation policies, and revokes `PUBLIC`/`anon` execution privileges on all 17 `SECURITY DEFINER` RPCs.

---

## Architecture Principles
- **UUID Primary Keys**: Every table uses `uuid` (`gen_random_uuid()`).
- **Strict Tenant Isolation (`organization_id`)**: Every organization-owned table stores `organization_id uuid not null references public.organizations(id) on delete cascade`. Trigger `prevent_organization_id_change()` blocks modifying `organization_id` after insert on all 14 org-owned tables.
- **Cross-Tenant Foreign Key Guard**: Domain parent tables (`gym_members`, `membership_plans`, `memberships`, `trainers`, `trainer_salary_payments`) declare `unique (organization_id, id)` so child tables enforce composite foreign keys `(organization_id, <fk_id>)`. It is impossible at the PostgreSQL layer for a record in Organization A to reference a member, plan, membership, trainer, or salary payment in Organization B.
- **Financial & Audit Immutability**: `prevent_immutable_mutation()` blocks `UPDATE` and `DELETE` on `payments`, `trainer_salary_payments`, and `activity_logs`, and blocks `DELETE` on `attendance` and `trainer_attendance`. `protect_salary_synced_expenses()` prevents direct insertion, editing, or deletion of salary-synchronized rows in `expenses`.
- **Snapshot Pricing & Partial Payments**: `memberships` captures `plan_name_snapshot`, `duration_days_snapshot`, `total_fee`, and `discount` so subsequent plan price changes never rewrite historical agreements. `payments` supports partial installments while `validate_payment_against_balance()` verifies ownership, locks the target `memberships` row `FOR UPDATE`, and prevents overpayments.
- **Multi-Industry & Role Extensibility**: `organizations.industry_type` (`gym`, `restaurant`, `retail`, `school`, `mess`, `hostel`) and `organization_memberships.role` (`owner`, `manager`, `trainer`, `receptionist`, `accountant`) support future modules and roles, while `0009` enforces owner-only access and blocks self-promotion on `organization_memberships`.

---

## Entity Relationship Summary

```text
auth.users ──1:1──> profiles
auth.users ──1:N──> organization_memberships <──N:1── organizations
                                                         ├── 1:N ── organization_settings
                                                         ├── 1:N ── gym_members (soft-delete via deleted_at)
                                                         ├── 1:N ── membership_plans
                                                         ├── 1:N ── memberships (member_id, plan_id)
                                                         │             └── 1:N ── payments (immutable)
                                                         ├── 1:N ── attendance (member_id; single open session/day)
                                                         ├── 1:N ── trainers
                                                         │             ├── 1:N ── trainer_member_assignments
                                                         │             ├── 1:N ── trainer_attendance
                                                         │             └── 1:N ── trainer_salary_payments (immutable)
                                                         ├── 1:N ── expenses (salary-synced rows immutable)
                                                         ├── 1:N ── notifications (related_member_id optional)
                                                         └── 1:N ── activity_logs (immutable)
```

---

## Complete Table Catalog (16 Tables)

### Platform Core Tables
1. **`organizations`**: `id`, `name`, `slug`, `industry_type`, `contact_number`, `email`, `address`, `logo_url`, `currency` (`char(3)` ISO code), `timezone`, `created_at`, `updated_at`.
2. **`profiles`**: `id` (`references auth.users(id) on delete cascade`), `full_name`, `phone`, `avatar_url`, `created_at`, `updated_at`. Auto-populated on user signup via `handle_new_user()` trigger.
3. **`organization_memberships`**: `id`, `organization_id`, `user_id`, `role` (`owner` in Release 1; `manager`, `trainer`, `receptionist`, `accountant` reserved for later), `created_at`. Unique `(organization_id, user_id)`.
4. **`organization_settings`**: `id`, `organization_id`, `setting_key`, `setting_value` (`jsonb`), `updated_at`. Unique `(organization_id, setting_key)`. Seeded with `membership_expiry_alert_days` and `billing_rules` when an organization is created.

### Gym Operations Tables
5. **`gym_members`**: `id`, `organization_id`, `member_code` (auto-generated `MEM-1001` or custom unique per org), `full_name`, `phone`, `email` (optional), `gender` (optional), `date_of_birth` (optional), `address`, `photo_url` (private `gym-member-photos` storage path), `emergency_contact`, `joining_date`, `status` (`active`, `inactive`), `notes`, `created_at`, `updated_at`, `deleted_at`. Partial unique indexes enforce unique `phone`, case-insensitive `email`, and case-insensitive `member_code` per organization among non-deleted members (`where deleted_at is null`).
6. **`membership_plans`**: `id`, `organization_id`, `plan_name`, `duration_days` (`> 0`), `price` (`numeric(12,2) >= 0`), `description`, `is_active`, `created_at`, `updated_at`. Unique `(organization_id, plan_name)`.
7. **`memberships`**: `id`, `organization_id`, `member_id`, `plan_id`, `start_date`, `expiry_date` (`>= start_date`), `plan_name_snapshot`, `duration_days_snapshot`, `total_fee`, `discount` (`0 <= discount <= total_fee`), `status` (`upcoming`, `active`, `expired`, `cancelled`, `frozen`, `pending`), `notes`, `renewed_from_membership_id` (self-referencing link preserving renewal chains), `created_at`, `updated_at`.
8. **`payments`**: `id`, `organization_id`, `member_id`, `membership_id`, `receipt_number` (auto-assigned `RCP-YYYY-0001`, unique per org), `amount` (`> 0`), `payment_date`, `payment_method` (`cash`, `card`, `bank_transfer`, `upi`, `online`, `other`), `reference_number`, `payment_status` (`completed`, `pending`, `failed`, `refunded`, `voided`), `notes`, `idempotency_key`, `voided_at`, `voided_by`, `void_reason`, `created_at`, `created_by`.
9. **`attendance`**: `id`, `organization_id`, `member_id`, `check_in_time`, `check_out_time` (`>= check_in_time`), `attendance_date`, `notes`, `created_at`, `created_by`. Partial unique index `uq_attendance_open_session` prevents duplicate open check-in sessions on `(organization_id, member_id, attendance_date) where check_out_time is null`.
10. **`trainers`**: `id`, `organization_id`, `full_name`, `phone`, `email`, `specialization`, `salary_type` (`fixed`, `hourly`, `commission`, `hybrid`), `salary_amount` (`>= 0`), `joining_date`, `status` (`active`, `inactive`, `on_leave`), `photo_url`, `notes`, `created_at`, `updated_at`.
11. **`trainer_member_assignments`**: `id`, `organization_id`, `trainer_id`, `member_id`, `assigned_at`. Unique `(organization_id, trainer_id, member_id)`.
12. **`trainer_attendance`**: `id`, `organization_id`, `trainer_id`, `attendance_date`, `check_in_time`, `check_out_time` (`>= check_in_time`), `notes`, `created_at`. Partial unique index `uq_trainer_attendance_open` prevents duplicate open trainer sessions per day.
13. **`trainer_salary_payments`**: `id`, `organization_id`, `trainer_id`, `amount` (`> 0`), `payment_date`, `payment_period`, `payment_method`, `notes`, `created_at`.
14. **`expenses`**: `id`, `organization_id`, `category` (`rent`, `utilities`, `equipment`, `salaries`, `maintenance`, `marketing`, `supplies`, `other`), `title`, `description`, `amount` (`> 0`), `expense_date`, `payment_method`, `receipt_url`, `source_salary_payment_id`, `created_at`, `updated_at`.
15. **`notifications`**: `id`, `organization_id`, `notification_type` (`membership_expiry`, `payment_due`, `payment_received`, `system`, `general`), `title`, `message`, `related_member_id`, `is_read`, `created_at`. Trigger `trg_notifications_validate_member_org` ensures `related_member_id` belongs to the same `organization_id`.
16. **`activity_logs`**: `id`, `organization_id`, `user_id`, `action`, `entity_type`, `entity_id`, `description`, `metadata` (`jsonb`), `created_at`.

---

## Views, Triggers & Transactional RPCs

### Views
- **`public.membership_balances`** (`with (security_invoker = true)`): Aggregates completed payments per membership to expose `net_fee`, `paid_amount`, `remaining_balance`, and `payment_state` (`paid`, `partial`, `unpaid`).

### Triggers
- `set_updated_at()` on `organizations`, `profiles`, `organization_settings`, `gym_members`, `membership_plans`, `memberships`, `trainers`, `expenses`.
- `handle_new_user()` on `auth.users` insert -> creates corresponding `profiles` row, organization, hardcoded `'owner'` membership, and default settings.
- `prevent_organization_id_change()` on all 14 organization-owned tables -> prevents cross-tenant `organization_id` tampering on `UPDATE`.
- `prevent_profile_id_change()` & `prevent_org_membership_mutation()` -> blocks `profiles.id` and `organization_memberships` (`role`, `user_id`, `organization_id`) updates.
- `validate_payment_against_balance()` on `payments` insert -> verifies `is_org_owner`, locks `memberships` `FOR UPDATE`, verifies member & non-cancelled status, and blocks overpayments above `total_fee - discount`.
- `protect_salary_synced_expenses()` on `expenses` -> blocks manual inserts with `source_salary_payment_id` and blocks all `UPDATE`/`DELETE` operations on salary-linked expenses.
- `validate_notification_member_org()` on `notifications` insert/update -> ensures `related_member_id` belongs to the same organization.
- `prevent_immutable_mutation()` -> blocks `UPDATE`/`DELETE` on `payments`, `trainer_salary_payments`, `activity_logs`; blocks `DELETE` on `attendance` and `trainer_attendance`.

### Transactional RPC Functions
(All `SECURITY DEFINER` RPCs revoke `PUBLIC`/`anon` execution in `0009` and allow `authenticated`/`service_role` only, with `is_org_owner(p_organization_id)` checked prior to data access.)
- `create_organization_with_owner(...)` — Creates organization, assigns `owner` membership, and seeds default `organization_settings` atomically.
- `seed_default_membership_plans(p_organization_id)` — Seeds default plans (`Monthly` 30d, `3 Months` 90d, `6 Months` 180d, `Yearly` 365d) idempotently.
- `soft_delete_gym_member(p_organization_id, p_member_id)` — Soft-deletes a member (`deleted_at = now()`, `status = 'inactive'`) while preserving financial and attendance history.
- `create_or_renew_membership(...)` — Snapshots plan pricing & duration, computes `expiry_date` and `upcoming`/`active`/`expired` status, links `renewed_from_membership_id` on renewals, and appends `activity_logs`.
- `cancel_membership(p_organization_id, p_membership_id, p_reason)` — Marks a membership `'cancelled'` while preserving history and logging audit trail.
- `record_membership_payment(...)` — Concurrency-locked (`FOR UPDATE`) payment recording with `idempotency_key` duplicate-submission guard, receipt numbering, overpayment blocking, and `activity_logs`.
- `void_membership_payment(p_organization_id, p_payment_id, p_reason)` — Auditable void reversal marking a payment `'voided'` without deleting history and writing `activity_logs`.
- `check_in_member(...)` / `check_out_member(...)` / `check_out_member_session(...)` — Records member check-in/out while enforcing unique open session guards per member/day, supporting explicit owner override auditing (`is_override`, `override_reason`), and logging session duration to `activity_logs`.
- `record_trainer_salary_payment(...)` — Records immutable trainer payroll while setting transaction-local `app.allow_salary_expense_sync = 'on'` to automatically synchronize a protected expense entry into `expenses` with `source_salary_payment_id`.
- `check_in_trainer(...)` / `check_out_trainer(...)` / `check_out_trainer_session(...)` — Records daily trainer floor attendance while preventing duplicate open sessions per day and logging session duration to `activity_logs`.
- `assign_members_to_trainer(...)` / `unassign_member_from_trainer(...)` — Manages coaching cohorts and records audit logs.
- `get_gym_dashboard_metrics(p_organization_id)` — Returns live counts and financial totals for all 8 dashboard KPIs (`total_members`, `active_members`, `expired_memberships`, `new_members`, `todays_attendance`, `monthly_revenue`, `pending_payments`, `expiry_alerts`).

---

## Row Level Security & Storage Isolation
- **RLS Helpers (`SECURITY DEFINER`)**: `is_org_member(p_org_id)` and `is_org_owner(p_org_id)`.
- **Table Policies**: RLS is enabled on all 16 tables. `profiles` is self-scoped (`id = auth.uid()`). All gym operational tables permit `authenticated` owner access via `is_org_owner(organization_id)` with explicit command policies (`SELECT`, `INSERT`, `UPDATE`, `DELETE`), blocking `UPDATE`/`DELETE` on financial/audit tables and disallowing hard deletes on historical records (`gym_members`, `membership_plans`, `memberships`, `trainers`, `notifications`, `organization_settings`, `organizations`).
- **Private Storage Buckets**: `gym-member-photos` (5 MB), `gym-trainer-photos` (5 MB), `gym-receipts` (10 MB, images + PDF), `organization-logos` (5 MB). All objects must follow the prefix convention `<organization_id>/<entity_id>/<filename>`, enforced on `storage.objects` `TO authenticated` via hardened `public.storage_object_org_id(name)`.

---

## Executing Migrations in Supabase

### Option A: Supabase Dashboard SQL Editor
1. Open your Supabase project -> **SQL Editor** -> **New query**.
2. Run each migration file in exact numerical order (`0001` through `0009`):
   - `supabase/migrations/0001_initial_foundation.sql`
   - `supabase/migrations/0002_views_and_storage.sql`
   - `supabase/migrations/0003_auth_registration_hardening.sql`
   - `supabase/migrations/0004_members_and_memberships_enhancements.sql`
   - `supabase/migrations/0005_payments_and_receipts.sql`
   - `supabase/migrations/0006_attendance_enhancements.sql`
   - `supabase/migrations/0007_trainer_enhancements.sql`
   - `supabase/migrations/0008_audit_security_and_consistency_fixes.sql`
   - `supabase/migrations/0009_rls_and_financial_security_finalization.sql`
3. Verify all 16 tables under **Table Editor** and all 4 private buckets under **Storage**.
4. Run `supabase/tests/rls_two_owner_isolation_test.sql` in a **New query** tab (executes inside `BEGIN ... ROLLBACK`) to verify two-owner isolation, `organization_id` immutability, role escalation blocking, and financial immutability.

### Option B: Supabase CLI
```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

