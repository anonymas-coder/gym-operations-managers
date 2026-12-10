-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0009
-- Complete Row Level Security (RLS), Multi-Tenant Immutability, Role Hardening,
-- Financial Protection, Storage Isolation & RPC Privilege Finalization
-- Target: Supabase PostgreSQL 15+
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Guarantee RLS is Enabled on All 16 Application Tables
-- ----------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.organization_settings enable row level security;
alter table public.gym_members enable row level security;
alter table public.membership_plans enable row level security;
alter table public.memberships enable row level security;
alter table public.payments enable row level security;
alter table public.attendance enable row level security;
alter table public.trainers enable row level security;
alter table public.trainer_member_assignments enable row level security;
alter table public.trainer_attendance enable row level security;
alter table public.trainer_salary_payments enable row level security;
alter table public.expenses enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;

-- ----------------------------------------------------------------------------
-- 2. Immutable organization_id, Profile ID & Role Escalation Prevention Triggers
-- ----------------------------------------------------------------------------
create or replace function public.prevent_organization_id_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'organization_id is immutable and cannot be changed.';
  end if;
  return new;
end;
$$;

create or replace function public.prevent_profile_id_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id is distinct from old.id then
    raise exception 'Profile id is immutable and cannot be changed.';
  end if;
  return new;
end;
$$;

create or replace function public.prevent_org_membership_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     or new.user_id is distinct from old.user_id
     or new.organization_id is distinct from old.organization_id then
    raise exception 'Organization membership role, user_id, and organization_id cannot be modified.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_immutable_id on public.profiles;
create trigger trg_profiles_immutable_id
  before update on public.profiles
  for each row execute function public.prevent_profile_id_change();

drop trigger if exists trg_org_memberships_prevent_mutation on public.organization_memberships;
create trigger trg_org_memberships_prevent_mutation
  before update on public.organization_memberships
  for each row execute function public.prevent_org_membership_mutation();

drop trigger if exists trg_org_memberships_immutable_org_id on public.organization_memberships;
create trigger trg_org_memberships_immutable_org_id
  before update on public.organization_memberships
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_org_settings_immutable_org_id on public.organization_settings;
create trigger trg_org_settings_immutable_org_id
  before update on public.organization_settings
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_gym_members_immutable_org_id on public.gym_members;
create trigger trg_gym_members_immutable_org_id
  before update on public.gym_members
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_membership_plans_immutable_org_id on public.membership_plans;
create trigger trg_membership_plans_immutable_org_id
  before update on public.membership_plans
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_memberships_immutable_org_id on public.memberships;
create trigger trg_memberships_immutable_org_id
  before update on public.memberships
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_payments_immutable_org_id on public.payments;
create trigger trg_payments_immutable_org_id
  before update on public.payments
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_attendance_immutable_org_id on public.attendance;
create trigger trg_attendance_immutable_org_id
  before update on public.attendance
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_trainers_immutable_org_id on public.trainers;
create trigger trg_trainers_immutable_org_id
  before update on public.trainers
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_trainer_assignments_immutable_org_id on public.trainer_member_assignments;
create trigger trg_trainer_assignments_immutable_org_id
  before update on public.trainer_member_assignments
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_trainer_attendance_immutable_org_id on public.trainer_attendance;
create trigger trg_trainer_attendance_immutable_org_id
  before update on public.trainer_attendance
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_tsp_immutable_org_id on public.trainer_salary_payments;
create trigger trg_tsp_immutable_org_id
  before update on public.trainer_salary_payments
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_expenses_immutable_org_id on public.expenses;
create trigger trg_expenses_immutable_org_id
  before update on public.expenses
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_notifications_immutable_org_id on public.notifications;
create trigger trg_notifications_immutable_org_id
  before update on public.notifications
  for each row execute function public.prevent_organization_id_change();

drop trigger if exists trg_activity_logs_immutable_org_id on public.activity_logs;
create trigger trg_activity_logs_immutable_org_id
  before update on public.activity_logs
  for each row execute function public.prevent_organization_id_change();

-- ----------------------------------------------------------------------------
-- 3. Financial Integrity Hardening (Payments, Salary Payroll & Expenses)
-- ----------------------------------------------------------------------------

-- Ensure trainer_salary_payments has composite unique (organization_id, id)
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'uq_trainer_salary_payments_org_id'
      and conrelid = 'public.trainer_salary_payments'::regclass
  ) then
    alter table public.trainer_salary_payments
      add constraint uq_trainer_salary_payments_org_id unique (organization_id, id);
  end if;
end;
$$;

-- Enforce cross-org integrity on expenses.source_salary_payment_id via composite FK
alter table public.expenses
  drop constraint if exists expenses_source_salary_payment_id_fkey;

alter table public.expenses
  drop constraint if exists fk_expenses_org_salary_payment;

alter table public.expenses
  add constraint fk_expenses_org_salary_payment
  foreign key (organization_id, source_salary_payment_id)
  references public.trainer_salary_payments(organization_id, id)
  on delete restrict;

-- Prevent unauthorized modification/deletion/spoofing of salary-synchronized expenses
create or replace function public.protect_salary_synced_expenses()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.source_salary_payment_id is not null
       and current_setting('app.allow_salary_expense_sync', true) <> 'on' then
      raise exception 'Salary-linked expenses can only be created via record_trainer_salary_payment.';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.source_salary_payment_id is not null
       or new.source_salary_payment_id is distinct from old.source_salary_payment_id then
      raise exception 'Salary-linked expense records are immutable financial ledger entries.';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.source_salary_payment_id is not null then
      raise exception 'Salary-linked expense records cannot be deleted.';
    end if;
    return old;
  end if;

  return null;
end;
$$;

drop trigger if exists trg_expenses_protect_salary_sync on public.expenses;
create trigger trg_expenses_protect_salary_sync
  before insert or update or delete on public.expenses
  for each row execute function public.protect_salary_synced_expenses();

-- Update record_trainer_salary_payment to authorize salary expense sync cleanly
create or replace function public.record_trainer_salary_payment(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_amount numeric,
  p_payment_date date,
  p_payment_period text,
  p_payment_method text default 'bank_transfer',
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trainer public.trainers%rowtype;
  v_payment_id uuid;
  v_user_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized. Only gym owners can disburse trainer salaries.';
  end if;

  if p_amount <= 0 then
    raise exception 'Salary payment amount must be greater than zero.';
  end if;

  if char_length(trim(p_payment_period)) < 2 then
    raise exception 'Payment period is required (e.g. "December 2026").';
  end if;

  select * into v_trainer
  from public.trainers
  where id = p_trainer_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Trainer not found for this organization.';
  end if;

  v_user_id := auth.uid();

  insert into public.trainer_salary_payments (
    organization_id,
    trainer_id,
    amount,
    payment_date,
    payment_period,
    payment_method,
    notes
  )
  values (
    p_organization_id,
    p_trainer_id,
    p_amount,
    p_payment_date,
    trim(p_payment_period),
    p_payment_method,
    nullif(trim(p_notes), '')
  )
  returning id into v_payment_id;

  perform set_config('app.allow_salary_expense_sync', 'on', true);

  insert into public.expenses (
    organization_id,
    category,
    title,
    description,
    amount,
    expense_date,
    payment_method,
    source_salary_payment_id
  )
  values (
    p_organization_id,
    'salaries',
    'Trainer Salary: ' || v_trainer.full_name,
    'Payroll for ' || trim(p_payment_period) || coalesce(' - ' || trim(p_notes), ''),
    p_amount,
    p_payment_date,
    p_payment_method,
    v_payment_id
  );

  insert into public.activity_logs (
    organization_id,
    user_id,
    action,
    entity_type,
    entity_id,
    description,
    metadata
  )
  values (
    p_organization_id,
    v_user_id,
    'trainer_salary_paid',
    'trainer_salary_payment',
    v_payment_id,
    'Paid ' || p_amount || ' to trainer ' || v_trainer.full_name || ' for period ' || trim(p_payment_period),
    jsonb_build_object(
      'trainer_id', p_trainer_id,
      'trainer_name', v_trainer.full_name,
      'amount', p_amount,
      'payment_period', p_payment_period,
      'payment_method', p_payment_method,
      'source_salary_payment_id', v_payment_id
    )
  );

  return v_payment_id;
end;
$$;

-- Enforce organization ownership inside payment validation trigger prior to locking memberships
create or replace function public.validate_payment_against_balance()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_membership public.memberships%rowtype;
  v_net_fee numeric(12, 2);
  v_paid_so_far numeric(12, 2);
begin
  if not public.is_org_owner(new.organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select * into v_membership
  from public.memberships
  where id = new.membership_id
    and organization_id = new.organization_id
  for update;

  if not found then
    raise exception 'Membership not found for this organization.';
  end if;

  if v_membership.member_id <> new.member_id then
    raise exception 'Payment member_id does not match the target membership.';
  end if;

  if v_membership.status = 'cancelled' then
    raise exception 'Cannot record a payment against a cancelled membership.';
  end if;

  if new.payment_status = 'completed' then
    v_net_fee := v_membership.total_fee - v_membership.discount;

    select coalesce(sum(p.amount), 0) into v_paid_so_far
    from public.payments p
    where p.membership_id = new.membership_id
      and p.organization_id = new.organization_id
      and p.payment_status = 'completed';

    if v_paid_so_far + new.amount > v_net_fee then
      raise exception 'Payment amount (%) exceeds remaining membership balance (%).',
        new.amount, (v_net_fee - v_paid_so_far);
    end if;
  end if;

  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Granular Authenticated-Only RLS Policies Across All 16 Tables
-- ----------------------------------------------------------------------------

-- profiles
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;

create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- organizations (owners only; created exclusively via RPC / signup trigger)
drop policy if exists "organizations_select_member" on public.organizations;
drop policy if exists "organizations_select_owner" on public.organizations;
drop policy if exists "organizations_update_owner" on public.organizations;

create policy "organizations_select_owner" on public.organizations
  for select to authenticated
  using (public.is_org_owner(id));

create policy "organizations_update_owner" on public.organizations
  for update to authenticated
  using (public.is_org_owner(id))
  with check (public.is_org_owner(id));

-- organization_memberships (strictly blocks UPDATE and non-owner role self-promotion)
drop policy if exists "org_memberships_select_member" on public.organization_memberships;
drop policy if exists "org_memberships_select_owner" on public.organization_memberships;
drop policy if exists "org_memberships_manage_owner" on public.organization_memberships;
drop policy if exists "org_memberships_insert_owner" on public.organization_memberships;
drop policy if exists "org_memberships_delete_owner" on public.organization_memberships;

create policy "org_memberships_select_owner" on public.organization_memberships
  for select to authenticated
  using (
    (user_id = auth.uid() and role = 'owner')
    or public.is_org_owner(organization_id)
  );

create policy "org_memberships_insert_owner" on public.organization_memberships
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and role = 'owner'
  );

create policy "org_memberships_delete_owner" on public.organization_memberships
  for delete to authenticated
  using (
    public.is_org_owner(organization_id)
    and user_id <> auth.uid()
  );

-- organization_settings (Select, Insert, Update; Delete denied)
drop policy if exists "org_settings_owner_all" on public.organization_settings;
drop policy if exists "org_settings_owner_select" on public.organization_settings;
drop policy if exists "org_settings_owner_insert" on public.organization_settings;
drop policy if exists "org_settings_owner_update" on public.organization_settings;

create policy "org_settings_owner_select" on public.organization_settings
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "org_settings_owner_insert" on public.organization_settings
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "org_settings_owner_update" on public.organization_settings
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- gym_members (Select, Insert, Update; hard Delete denied to protect financial/attendance history)
drop policy if exists "gym_members_owner_all" on public.gym_members;
drop policy if exists "gym_members_owner_select" on public.gym_members;
drop policy if exists "gym_members_owner_insert" on public.gym_members;
drop policy if exists "gym_members_owner_update" on public.gym_members;

create policy "gym_members_owner_select" on public.gym_members
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "gym_members_owner_insert" on public.gym_members
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "gym_members_owner_update" on public.gym_members
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- membership_plans (Select, Insert, Update; hard Delete denied to preserve plan history)
drop policy if exists "membership_plans_owner_all" on public.membership_plans;
drop policy if exists "membership_plans_owner_select" on public.membership_plans;
drop policy if exists "membership_plans_owner_insert" on public.membership_plans;
drop policy if exists "membership_plans_owner_update" on public.membership_plans;

create policy "membership_plans_owner_select" on public.membership_plans
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "membership_plans_owner_insert" on public.membership_plans
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "membership_plans_owner_update" on public.membership_plans
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- memberships (Select, Insert, Update; hard Delete denied to protect billing/payment history)
drop policy if exists "memberships_owner_all" on public.memberships;
drop policy if exists "memberships_owner_select" on public.memberships;
drop policy if exists "memberships_owner_insert" on public.memberships;
drop policy if exists "memberships_owner_update" on public.memberships;

create policy "memberships_owner_select" on public.memberships
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "memberships_owner_insert" on public.memberships
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "memberships_owner_update" on public.memberships
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- payments (Select & controlled Insert only; Update & Delete blocked)
drop policy if exists "payments_owner_select" on public.payments;
drop policy if exists "payments_owner_insert" on public.payments;

create policy "payments_owner_select" on public.payments
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "payments_owner_insert" on public.payments
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and payment_status in ('completed', 'pending', 'failed')
    and voided_at is null
    and voided_by is null
    and void_reason is null
    and (created_by is null or created_by = auth.uid())
  );

-- attendance (Select, Insert, Update checkout; Delete blocked)
drop policy if exists "attendance_owner_select" on public.attendance;
drop policy if exists "attendance_owner_insert" on public.attendance;
drop policy if exists "attendance_owner_update" on public.attendance;

create policy "attendance_owner_select" on public.attendance
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "attendance_owner_insert" on public.attendance
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and (created_by is null or created_by = auth.uid())
  );

create policy "attendance_owner_update" on public.attendance
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainers (Select, Insert, Update; hard Delete denied)
drop policy if exists "trainers_owner_all" on public.trainers;
drop policy if exists "trainers_owner_select" on public.trainers;
drop policy if exists "trainers_owner_insert" on public.trainers;
drop policy if exists "trainers_owner_update" on public.trainers;

create policy "trainers_owner_select" on public.trainers
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "trainers_owner_insert" on public.trainers
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "trainers_owner_update" on public.trainers
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainer_member_assignments
drop policy if exists "trainer_assignments_owner_all" on public.trainer_member_assignments;

create policy "trainer_assignments_owner_all" on public.trainer_member_assignments
  for all to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainer_attendance (Select, Insert, Update checkout; Delete blocked)
drop policy if exists "trainer_attendance_owner_select" on public.trainer_attendance;
drop policy if exists "trainer_attendance_owner_insert" on public.trainer_attendance;
drop policy if exists "trainer_attendance_owner_update" on public.trainer_attendance;

create policy "trainer_attendance_owner_select" on public.trainer_attendance
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "trainer_attendance_owner_insert" on public.trainer_attendance
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "trainer_attendance_owner_update" on public.trainer_attendance
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainer_salary_payments (Select & Insert only; Update & Delete blocked)
drop policy if exists "trainer_salary_payments_owner_select" on public.trainer_salary_payments;
drop policy if exists "trainer_salary_payments_owner_insert" on public.trainer_salary_payments;

create policy "trainer_salary_payments_owner_select" on public.trainer_salary_payments
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "trainer_salary_payments_owner_insert" on public.trainer_salary_payments
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

-- expenses (Select; Insert/Update/Delete strictly disallowed on salary-synced records)
drop policy if exists "expenses_owner_all" on public.expenses;
drop policy if exists "expenses_owner_select" on public.expenses;
drop policy if exists "expenses_owner_insert" on public.expenses;
drop policy if exists "expenses_owner_update" on public.expenses;
drop policy if exists "expenses_owner_delete" on public.expenses;

create policy "expenses_owner_select" on public.expenses
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "expenses_owner_insert" on public.expenses
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and source_salary_payment_id is null
  );

create policy "expenses_owner_update" on public.expenses
  for update to authenticated
  using (
    public.is_org_owner(organization_id)
    and source_salary_payment_id is null
  )
  with check (
    public.is_org_owner(organization_id)
    and source_salary_payment_id is null
  );

create policy "expenses_owner_delete" on public.expenses
  for delete to authenticated
  using (
    public.is_org_owner(organization_id)
    and source_salary_payment_id is null
  );

-- notifications (Select, Insert, Update; Delete denied)
drop policy if exists "notifications_owner_all" on public.notifications;
drop policy if exists "notifications_owner_select" on public.notifications;
drop policy if exists "notifications_owner_insert" on public.notifications;
drop policy if exists "notifications_owner_update" on public.notifications;

create policy "notifications_owner_select" on public.notifications
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "notifications_owner_insert" on public.notifications
  for insert to authenticated
  with check (public.is_org_owner(organization_id));

create policy "notifications_owner_update" on public.notifications
  for update to authenticated
  using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- activity_logs (Select & Insert only with user attribution check; Update/Delete blocked)
drop policy if exists "activity_logs_owner_select" on public.activity_logs;
drop policy if exists "activity_logs_owner_insert" on public.activity_logs;

create policy "activity_logs_owner_select" on public.activity_logs
  for select to authenticated
  using (public.is_org_owner(organization_id));

create policy "activity_logs_owner_insert" on public.activity_logs
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and (user_id is null or user_id = auth.uid())
  );

-- ----------------------------------------------------------------------------
-- 5. Hardened Storage Object Isolation Policies
-- ----------------------------------------------------------------------------
create or replace function public.storage_object_org_id(object_name text)
returns uuid
language plpgsql
immutable
set search_path = public, storage
as $$
declare
  v_folders text[];
  v_prefix text;
begin
  if object_name is null or trim(object_name) = '' then
    return null;
  end if;

  v_folders := storage.foldername(object_name);
  if v_folders is null or coalesce(array_length(v_folders, 1), 0) < 1 then
    return null;
  end if;

  v_prefix := trim(v_folders[1]);
  if v_prefix !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;

  return lower(v_prefix)::uuid;
end;
$$;

drop policy if exists "gym_storage_owner_select" on storage.objects;
create policy "gym_storage_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.storage_object_org_id(name) is not null
    and public.is_org_owner(public.storage_object_org_id(name))
  );

drop policy if exists "gym_storage_owner_insert" on storage.objects;
create policy "gym_storage_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.storage_object_org_id(name) is not null
    and public.is_org_owner(public.storage_object_org_id(name))
  );

drop policy if exists "gym_storage_owner_update" on storage.objects;
create policy "gym_storage_owner_update" on storage.objects
  for update to authenticated
  using (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.storage_object_org_id(name) is not null
    and public.is_org_owner(public.storage_object_org_id(name))
  )
  with check (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.storage_object_org_id(name) is not null
    and public.is_org_owner(public.storage_object_org_id(name))
  );

drop policy if exists "gym_storage_owner_delete" on storage.objects;
create policy "gym_storage_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.storage_object_org_id(name) is not null
    and public.is_org_owner(public.storage_object_org_id(name))
  );

-- ----------------------------------------------------------------------------
-- 6. Revoke Public/Anon RPC Execution Privileges on Transactional Functions
-- ----------------------------------------------------------------------------
do $$
declare
  fn_sig text;
  fn_list text[] := array[
    'public.create_organization_with_owner(text, text, text, text, text, text, text, text)',
    'public.get_gym_dashboard_metrics(uuid)',
    'public.seed_default_membership_plans(uuid)',
    'public.soft_delete_gym_member(uuid, uuid)',
    'public.create_or_renew_membership(uuid, uuid, uuid, date, numeric, text, numeric, date, uuid)',
    'public.cancel_membership(uuid, uuid, text)',
    'public.record_membership_payment(uuid, uuid, uuid, numeric, text, date, text, text, text, text)',
    'public.void_membership_payment(uuid, uuid, text)',
    'public.check_in_member(uuid, uuid, text, boolean, text, text)',
    'public.check_out_member(uuid, uuid, text)',
    'public.check_out_member_session(uuid, uuid, text)',
    'public.record_trainer_salary_payment(uuid, uuid, numeric, date, text, text, text)',
    'public.check_in_trainer(uuid, uuid, text)',
    'public.check_out_trainer(uuid, uuid, text)',
    'public.check_out_trainer_session(uuid, uuid, text)',
    'public.assign_members_to_trainer(uuid, uuid, uuid[])',
    'public.unassign_member_from_trainer(uuid, uuid, uuid)'
  ];
begin
  foreach fn_sig in array fn_list loop
    if to_regprocedure(fn_sig) is not null then
      execute format('revoke all on function %s from public, anon', fn_sig);
      execute format('grant execute on function %s to authenticated, service_role', fn_sig);
    end if;
  end loop;
end;
$$;
