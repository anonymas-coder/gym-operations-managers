-- ============================================================================
-- AtlasGym Complete Database Setup (Single-File Migration Script)
-- Run this entire script in your Supabase SQL Editor.
-- Fully idempotent: safe to run on fresh or existing Supabase projects.
-- ============================================================================

-- >>> BEGIN supabase/migrations/0001_initial_foundation.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0001
-- Complete Multi-Tenant Schema, Constraints, Indexes, Triggers, Functions & RLS
-- Target: Supabase PostgreSQL 15+
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Shared Trigger Functions
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.prevent_immutable_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Immutable financial or audit history records cannot be updated or deleted.';
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Platform Core Tables (Multi-Tenant & Extensible Industry Foundation)
-- ----------------------------------------------------------------------------

-- 1. organizations
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2),
  slug text unique check (slug is null or slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  industry_type text not null default 'gym' check (
    industry_type in ('gym', 'restaurant', 'retail', 'school', 'mess', 'hostel')
  ),
  contact_number text,
  email text,
  address text,
  logo_url text,
  currency char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_organizations_industry on public.organizations(industry_type);

drop trigger if exists trg_organizations_updated_at on public.organizations;
create trigger trg_organizations_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

-- 2. profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, ''), '@', 1)),
    new.raw_user_meta_data->>'phone'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. organization_memberships (Release 1 uses 'owner'; extensible for future roles)
create table if not exists public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (
    role in ('owner', 'manager', 'trainer', 'receptionist', 'accountant')
  ),
  created_at timestamptz not null default now(),
  constraint uq_org_memberships_org_user unique (organization_id, user_id)
);

create index if not exists idx_org_memberships_user on public.organization_memberships(user_id);
create index if not exists idx_org_memberships_org_role on public.organization_memberships(organization_id, role);

-- 4. organization_settings
create table if not exists public.organization_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  setting_key text not null check (char_length(trim(setting_key)) >= 1),
  setting_value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint uq_org_settings_org_key unique (organization_id, setting_key)
);

create index if not exists idx_org_settings_org on public.organization_settings(organization_id);

drop trigger if exists trg_org_settings_updated_at on public.organization_settings;
create trigger trg_org_settings_updated_at
  before update on public.organization_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. RLS Authorization Helpers & Atomic Owner Onboarding
-- ----------------------------------------------------------------------------
create or replace function public.is_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_memberships om
    where om.organization_id = p_org_id
      and om.user_id = auth.uid()
  );
$$;

create or replace function public.is_org_owner(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_memberships om
    where om.organization_id = p_org_id
      and om.user_id = auth.uid()
      and om.role = 'owner'
  );
$$;

create or replace function public.create_organization_with_owner(
  p_name text,
  p_slug text default null,
  p_industry_type text default 'gym',
  p_currency text default 'USD',
  p_timezone text default 'UTC',
  p_contact_number text default null,
  p_email text default null,
  p_address text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_org_id uuid;
  v_slug text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required to create an organization.';
  end if;

  v_slug := coalesce(
    nullif(lower(trim(p_slug)), ''),
    regexp_replace(lower(trim(p_name)), '[^a-z0-9]+', '-', 'g') || '-' || substr(gen_random_uuid()::text, 1, 6)
  );

  insert into public.organizations (
    name,
    slug,
    industry_type,
    currency,
    timezone,
    contact_number,
    email,
    address
  )
  values (
    trim(p_name),
    v_slug,
    p_industry_type,
    upper(trim(p_currency)),
    trim(p_timezone),
    p_contact_number,
    p_email,
    p_address
  )
  returning id into v_org_id;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_org_id, v_user_id, 'owner');

  insert into public.organization_settings (organization_id, setting_key, setting_value)
  values
    (v_org_id, 'membership_expiry_alert_days', '{"days": 7}'::jsonb),
    (v_org_id, 'billing_rules', '{"allow_partial_payments": true}'::jsonb);

  return v_org_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Gym Industry Domain Tables
-- Note: Composite UNIQUE (organization_id, id) enables composite FKs that
-- guarantee cross-organization record references are impossible at DB level.
-- ----------------------------------------------------------------------------

-- 5. gym_members (with soft deletion via deleted_at)
create table if not exists public.gym_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) >= 2),
  phone text not null check (char_length(trim(phone)) >= 5),
  email text,
  gender text check (gender is null or gender in ('male', 'female', 'other', 'prefer_not_to_say')),
  date_of_birth date,
  address text,
  photo_url text,
  emergency_contact text,
  joining_date date not null default current_date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint uq_gym_members_org_id unique (organization_id, id)
);

create index if not exists idx_gym_members_org_active on public.gym_members(organization_id, joining_date desc) where deleted_at is null;
create index if not exists idx_gym_members_org_name on public.gym_members(organization_id, full_name) where deleted_at is null;
create unique index if not exists uq_gym_members_org_phone_active
  on public.gym_members(organization_id, phone)
  where deleted_at is null;
create unique index if not exists uq_gym_members_org_email_active
  on public.gym_members(organization_id, lower(email))
  where deleted_at is null and email is not null and trim(email) <> '';

drop trigger if exists trg_gym_members_updated_at on public.gym_members;
create trigger trg_gym_members_updated_at
  before update on public.gym_members
  for each row execute function public.set_updated_at();

-- 6. membership_plans
create table if not exists public.membership_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  plan_name text not null check (char_length(trim(plan_name)) >= 2),
  duration_days integer not null check (duration_days > 0),
  price numeric(12, 2) not null check (price >= 0),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_membership_plans_org_id unique (organization_id, id),
  constraint uq_membership_plans_org_name unique (organization_id, plan_name)
);

create index if not exists idx_membership_plans_org_active on public.membership_plans(organization_id, is_active);

drop trigger if exists trg_membership_plans_updated_at on public.membership_plans;
create trigger trg_membership_plans_updated_at
  before update on public.membership_plans
  for each row execute function public.set_updated_at();

-- 7. memberships (Preserves renewal history & pricing snapshots)
create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null,
  plan_id uuid not null,
  start_date date not null,
  expiry_date date not null,
  plan_name_snapshot text not null check (char_length(trim(plan_name_snapshot)) >= 2),
  duration_days_snapshot integer not null check (duration_days_snapshot > 0),
  total_fee numeric(12, 2) not null check (total_fee >= 0),
  discount numeric(12, 2) not null default 0 check (discount >= 0 and discount <= total_fee),
  status text not null default 'active' check (
    status in ('active', 'expired', 'cancelled', 'frozen', 'pending')
  ),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_memberships_org_id unique (organization_id, id),
  constraint chk_memberships_dates check (expiry_date >= start_date),
  constraint fk_memberships_org_member foreign key (organization_id, member_id)
    references public.gym_members(organization_id, id) on delete restrict,
  constraint fk_memberships_org_plan foreign key (organization_id, plan_id)
    references public.membership_plans(organization_id, id) on delete restrict
);

create index if not exists idx_memberships_org_member on public.memberships(organization_id, member_id, start_date desc);
create index if not exists idx_memberships_org_expiry on public.memberships(organization_id, status, expiry_date);

drop trigger if exists trg_memberships_updated_at on public.memberships;
create trigger trg_memberships_updated_at
  before update on public.memberships
  for each row execute function public.set_updated_at();

-- 8. payments (Immutable financial history, supports partial payments, blocks overpayment)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null,
  membership_id uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  payment_date timestamptz not null default now(),
  payment_method text not null check (
    payment_method in ('cash', 'card', 'bank_transfer', 'upi', 'online', 'other')
  ),
  reference_number text,
  payment_status text not null default 'completed' check (
    payment_status in ('completed', 'pending', 'failed', 'refunded')
  ),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint fk_payments_org_member foreign key (organization_id, member_id)
    references public.gym_members(organization_id, id) on delete restrict,
  constraint fk_payments_org_membership foreign key (organization_id, membership_id)
    references public.memberships(organization_id, id) on delete restrict
);

create index if not exists idx_payments_org_date on public.payments(organization_id, payment_date desc);
create index if not exists idx_payments_org_membership on public.payments(organization_id, membership_id, payment_status);
create index if not exists idx_payments_org_member on public.payments(organization_id, member_id);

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

drop trigger if exists trg_payments_validate_balance on public.payments;
create trigger trg_payments_validate_balance
  before insert on public.payments
  for each row execute function public.validate_payment_against_balance();

drop trigger if exists trg_payments_immutable on public.payments;
create trigger trg_payments_immutable
  before update or delete on public.payments
  for each row execute function public.prevent_immutable_mutation();

-- 9. attendance (Prevents duplicate open check-ins; preserves history)
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null,
  check_in_time timestamptz not null default now(),
  check_out_time timestamptz,
  attendance_date date not null default current_date,
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint chk_attendance_checkout check (check_out_time is null or check_out_time >= check_in_time),
  constraint fk_attendance_org_member foreign key (organization_id, member_id)
    references public.gym_members(organization_id, id) on delete restrict
);

create index if not exists idx_attendance_org_date on public.attendance(organization_id, attendance_date desc, check_in_time desc);
create index if not exists idx_attendance_org_member on public.attendance(organization_id, member_id, attendance_date desc);
create unique index if not exists uq_attendance_open_session
  on public.attendance(organization_id, member_id, attendance_date)
  where check_out_time is null;

drop trigger if exists trg_attendance_no_delete on public.attendance;
create trigger trg_attendance_no_delete
  before delete on public.attendance
  for each row execute function public.prevent_immutable_mutation();

-- 10. trainers
create table if not exists public.trainers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) >= 2),
  phone text not null check (char_length(trim(phone)) >= 5),
  email text,
  specialization text,
  salary_type text not null default 'fixed' check (
    salary_type in ('fixed', 'hourly', 'commission', 'hybrid')
  ),
  salary_amount numeric(12, 2) not null default 0 check (salary_amount >= 0),
  joining_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'inactive', 'on_leave')),
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_trainers_org_id unique (organization_id, id)
);

create index if not exists idx_trainers_org_status on public.trainers(organization_id, status);

drop trigger if exists trg_trainers_updated_at on public.trainers;
create trigger trg_trainers_updated_at
  before update on public.trainers
  for each row execute function public.set_updated_at();

-- 11. trainer_member_assignments
create table if not exists public.trainer_member_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  trainer_id uuid not null,
  member_id uuid not null,
  assigned_at timestamptz not null default now(),
  constraint uq_trainer_member_assignment unique (organization_id, trainer_id, member_id),
  constraint fk_tma_org_trainer foreign key (organization_id, trainer_id)
    references public.trainers(organization_id, id) on delete cascade,
  constraint fk_tma_org_member foreign key (organization_id, member_id)
    references public.gym_members(organization_id, id) on delete cascade
);

create index if not exists idx_tma_org_member on public.trainer_member_assignments(organization_id, member_id);

-- 12. trainer_attendance
create table if not exists public.trainer_attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  trainer_id uuid not null,
  attendance_date date not null default current_date,
  check_in_time timestamptz not null default now(),
  check_out_time timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  constraint chk_trainer_attendance_checkout check (check_out_time is null or check_out_time >= check_in_time),
  constraint fk_ta_org_trainer foreign key (organization_id, trainer_id)
    references public.trainers(organization_id, id) on delete restrict
);

create index if not exists idx_trainer_attendance_org_date on public.trainer_attendance(organization_id, attendance_date desc);
create unique index if not exists uq_trainer_attendance_open
  on public.trainer_attendance(organization_id, trainer_id, attendance_date)
  where check_out_time is null;

drop trigger if exists trg_trainer_attendance_no_delete on public.trainer_attendance;
create trigger trg_trainer_attendance_no_delete
  before delete on public.trainer_attendance
  for each row execute function public.prevent_immutable_mutation();

-- 13. trainer_salary_payments (Immutable payroll history)
create table if not exists public.trainer_salary_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  trainer_id uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  payment_date date not null default current_date,
  payment_period text not null check (char_length(trim(payment_period)) >= 3),
  notes text,
  created_at timestamptz not null default now(),
  constraint fk_tsp_org_trainer foreign key (organization_id, trainer_id)
    references public.trainers(organization_id, id) on delete restrict
);

create index if not exists idx_tsp_org_date on public.trainer_salary_payments(organization_id, payment_date desc);
create index if not exists idx_tsp_org_trainer on public.trainer_salary_payments(organization_id, trainer_id, payment_period);

drop trigger if exists trg_tsp_immutable on public.trainer_salary_payments;
create trigger trg_tsp_immutable
  before update or delete on public.trainer_salary_payments
  for each row execute function public.prevent_immutable_mutation();

-- 14. expenses
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  category text not null check (
    category in ('rent', 'utilities', 'equipment', 'salaries', 'maintenance', 'marketing', 'supplies', 'other')
  ),
  title text not null check (char_length(trim(title)) >= 2),
  description text,
  amount numeric(12, 2) not null check (amount > 0),
  expense_date date not null default current_date,
  payment_method text not null default 'bank_transfer' check (
    payment_method in ('cash', 'card', 'bank_transfer', 'upi', 'online', 'other')
  ),
  receipt_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_expenses_org_date on public.expenses(organization_id, expense_date desc);
create index if not exists idx_expenses_org_category on public.expenses(organization_id, category);

drop trigger if exists trg_expenses_updated_at on public.expenses;
create trigger trg_expenses_updated_at
  before update on public.expenses
  for each row execute function public.set_updated_at();

-- 15. notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  notification_type text not null check (
    notification_type in ('membership_expiry', 'payment_due', 'payment_received', 'system', 'general')
  ),
  title text not null check (char_length(trim(title)) >= 1),
  message text not null check (char_length(trim(message)) >= 1),
  related_member_id uuid references public.gym_members(id) on delete set null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_org_read on public.notifications(organization_id, is_read, created_at desc);

create or replace function public.validate_notification_member_org()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.related_member_id is not null then
    if not exists (
      select 1
      from public.gym_members gm
      where gm.id = new.related_member_id
        and gm.organization_id = new.organization_id
    ) then
      raise exception 'Notification related_member_id must belong to the same organization.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notifications_validate_member_org on public.notifications;
create trigger trg_notifications_validate_member_org
  before insert or update on public.notifications
  for each row execute function public.validate_notification_member_org();

-- 16. activity_logs (Immutable audit history)
create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_activity_logs_org_created on public.activity_logs(organization_id, created_at desc);
create index if not exists idx_activity_logs_entity on public.activity_logs(organization_id, entity_type, entity_id);

drop trigger if exists trg_activity_logs_immutable on public.activity_logs;
create trigger trg_activity_logs_immutable
  before update or delete on public.activity_logs
  for each row execute function public.prevent_immutable_mutation();

-- ----------------------------------------------------------------------------
-- 5. Transactional Business Functions (RPCs)
-- ----------------------------------------------------------------------------

-- Create or renew membership with plan snapshot & calculated expiry_date
create or replace function public.create_or_renew_membership(
  p_organization_id uuid,
  p_member_id uuid,
  p_plan_id uuid,
  p_start_date date default current_date,
  p_discount numeric default 0,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan public.membership_plans%rowtype;
  v_member public.gym_members%rowtype;
  v_membership_id uuid;
  v_expiry_date date;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select * into v_member
  from public.gym_members
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null;

  if not found then
    raise exception 'Active gym member not found for this organization.';
  end if;

  select * into v_plan
  from public.membership_plans
  where id = p_plan_id
    and organization_id = p_organization_id
    and is_active = true;

  if not found then
    raise exception 'Active membership plan not found for this organization.';
  end if;

  if p_discount < 0 or p_discount > v_plan.price then
    raise exception 'Discount must be between 0 and plan price (%).', v_plan.price;
  end if;

  v_expiry_date := p_start_date + v_plan.duration_days;

  insert into public.memberships (
    organization_id,
    member_id,
    plan_id,
    start_date,
    expiry_date,
    plan_name_snapshot,
    duration_days_snapshot,
    total_fee,
    discount,
    status,
    notes
  )
  values (
    p_organization_id,
    p_member_id,
    p_plan_id,
    p_start_date,
    v_expiry_date,
    v_plan.plan_name,
    v_plan.duration_days,
    v_plan.price,
    p_discount,
    case when v_expiry_date < current_date then 'expired' else 'active' end,
    p_notes
  )
  returning id into v_membership_id;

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
    auth.uid(),
    'membership_created',
    'membership',
    v_membership_id,
    format('Assigned %s plan to %s', v_plan.plan_name, v_member.full_name),
    jsonb_build_object(
      'member_id', p_member_id,
      'plan_id', p_plan_id,
      'start_date', p_start_date,
      'expiry_date', v_expiry_date,
      'total_fee', v_plan.price,
      'discount', p_discount
    )
  );

  return v_membership_id;
end;
$$;

-- Atomic payment recording + audit log
create or replace function public.record_membership_payment(
  p_organization_id uuid,
  p_member_id uuid,
  p_membership_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_reference_number text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  insert into public.payments (
    organization_id,
    member_id,
    membership_id,
    amount,
    payment_method,
    reference_number,
    payment_status,
    notes,
    created_by
  )
  values (
    p_organization_id,
    p_member_id,
    p_membership_id,
    p_amount,
    p_payment_method,
    p_reference_number,
    'completed',
    p_notes,
    auth.uid()
  )
  returning id into v_payment_id;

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
    auth.uid(),
    'payment_recorded',
    'payment',
    v_payment_id,
    format('Recorded payment of %s via %s', p_amount, p_payment_method),
    jsonb_build_object(
      'member_id', p_member_id,
      'membership_id', p_membership_id,
      'amount', p_amount,
      'payment_method', p_payment_method
    )
  );

  return v_payment_id;
end;
$$;

-- Atomic member check-in preventing duplicate active sessions
create or replace function public.check_in_member(
  p_organization_id uuid,
  p_member_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attendance_id uuid;
  v_member_name text;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select full_name into v_member_name
  from public.gym_members
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null;

  if not found then
    raise exception 'Active gym member not found for this organization.';
  end if;

  if exists (
    select 1
    from public.attendance
    where organization_id = p_organization_id
      and member_id = p_member_id
      and attendance_date = current_date
      and check_out_time is null
  ) then
    raise exception 'Member already has an open check-in session today.';
  end if;

  insert into public.attendance (
    organization_id,
    member_id,
    attendance_date,
    check_in_time,
    notes,
    created_by
  )
  values (
    p_organization_id,
    p_member_id,
    current_date,
    now(),
    p_notes,
    auth.uid()
  )
  returning id into v_attendance_id;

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
    auth.uid(),
    'member_checked_in',
    'attendance',
    v_attendance_id,
    format('Checked in %s', v_member_name),
    jsonb_build_object('member_id', p_member_id, 'attendance_date', current_date)
  );

  return v_attendance_id;
end;
$$;

create or replace function public.check_out_member(
  p_organization_id uuid,
  p_attendance_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  update public.attendance
  set check_out_time = now()
  where id = p_attendance_id
    and organization_id = p_organization_id
    and check_out_time is null;

  if not found then
    raise exception 'Open attendance session not found.';
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Enablement & Policies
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

-- profiles
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (id = auth.uid());
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- organizations
drop policy if exists "organizations_select_member" on public.organizations;
create policy "organizations_select_member" on public.organizations
  for select using (public.is_org_member(id));
drop policy if exists "organizations_update_owner" on public.organizations;
create policy "organizations_update_owner" on public.organizations
  for update using (public.is_org_owner(id)) with check (public.is_org_owner(id));

-- organization_memberships
drop policy if exists "org_memberships_select_member" on public.organization_memberships;
create policy "org_memberships_select_member" on public.organization_memberships
  for select using (public.is_org_member(organization_id));
drop policy if exists "org_memberships_manage_owner" on public.organization_memberships;
create policy "org_memberships_manage_owner" on public.organization_memberships
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- organization_settings
drop policy if exists "org_settings_owner_all" on public.organization_settings;
create policy "org_settings_owner_all" on public.organization_settings
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- gym_members
drop policy if exists "gym_members_owner_all" on public.gym_members;
create policy "gym_members_owner_all" on public.gym_members
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- membership_plans
drop policy if exists "membership_plans_owner_all" on public.membership_plans;
create policy "membership_plans_owner_all" on public.membership_plans
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- memberships
drop policy if exists "memberships_owner_all" on public.memberships;
create policy "memberships_owner_all" on public.memberships
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- payments (Select & Insert only; Update/Delete blocked by trigger + no policies)
drop policy if exists "payments_owner_select" on public.payments;
create policy "payments_owner_select" on public.payments
  for select using (public.is_org_owner(organization_id));
drop policy if exists "payments_owner_insert" on public.payments;
create policy "payments_owner_insert" on public.payments
  for insert with check (public.is_org_owner(organization_id));

-- attendance (Select, Insert, Update checkout; Delete blocked)
drop policy if exists "attendance_owner_select" on public.attendance;
create policy "attendance_owner_select" on public.attendance
  for select using (public.is_org_owner(organization_id));
drop policy if exists "attendance_owner_insert" on public.attendance;
create policy "attendance_owner_insert" on public.attendance
  for insert with check (public.is_org_owner(organization_id));
drop policy if exists "attendance_owner_update" on public.attendance;
create policy "attendance_owner_update" on public.attendance
  for update using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainers
drop policy if exists "trainers_owner_all" on public.trainers;
create policy "trainers_owner_all" on public.trainers
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainer_member_assignments
drop policy if exists "trainer_assignments_owner_all" on public.trainer_member_assignments;
create policy "trainer_assignments_owner_all" on public.trainer_member_assignments
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainer_attendance (Select, Insert, Update checkout; Delete blocked)
drop policy if exists "trainer_attendance_owner_select" on public.trainer_attendance;
create policy "trainer_attendance_owner_select" on public.trainer_attendance
  for select using (public.is_org_owner(organization_id));
drop policy if exists "trainer_attendance_owner_insert" on public.trainer_attendance;
create policy "trainer_attendance_owner_insert" on public.trainer_attendance
  for insert with check (public.is_org_owner(organization_id));
drop policy if exists "trainer_attendance_owner_update" on public.trainer_attendance;
create policy "trainer_attendance_owner_update" on public.trainer_attendance
  for update using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- trainer_salary_payments (Select & Insert only; Update/Delete blocked)
drop policy if exists "trainer_salary_payments_owner_select" on public.trainer_salary_payments;
create policy "trainer_salary_payments_owner_select" on public.trainer_salary_payments
  for select using (public.is_org_owner(organization_id));
drop policy if exists "trainer_salary_payments_owner_insert" on public.trainer_salary_payments;
create policy "trainer_salary_payments_owner_insert" on public.trainer_salary_payments
  for insert with check (public.is_org_owner(organization_id));

-- expenses
drop policy if exists "expenses_owner_all" on public.expenses;
create policy "expenses_owner_all" on public.expenses
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- notifications
drop policy if exists "notifications_owner_all" on public.notifications;
create policy "notifications_owner_all" on public.notifications
  for all using (public.is_org_owner(organization_id))
  with check (public.is_org_owner(organization_id));

-- activity_logs (Select & Insert only; Update/Delete blocked)
drop policy if exists "activity_logs_owner_select" on public.activity_logs;
create policy "activity_logs_owner_select" on public.activity_logs
  for select using (public.is_org_owner(organization_id));
drop policy if exists "activity_logs_owner_insert" on public.activity_logs;
create policy "activity_logs_owner_insert" on public.activity_logs
  for insert with check (public.is_org_owner(organization_id));

-- >>> END supabase/migrations/0001_initial_foundation.sql <<<

-- >>> BEGIN supabase/migrations/0002_views_and_storage.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0002
-- Balance Views, Real-Time Dashboard Metrics RPC, and Secure Storage Policies
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Membership Balance View (Calculates paid_amount & remaining_balance)
-- security_invoker = true ensures caller's RLS policies govern visibility.
-- ----------------------------------------------------------------------------
drop view if exists public.membership_balances cascade;
create or replace view public.membership_balances
with (security_invoker = true) as
select
  m.id as membership_id,
  m.organization_id,
  m.member_id,
  m.plan_id,
  m.plan_name_snapshot,
  m.start_date,
  m.expiry_date,
  m.status,
  m.total_fee,
  m.discount,
  (m.total_fee - m.discount)::numeric(12, 2) as net_fee,
  coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0)::numeric(12, 2) as paid_amount,
  greatest(
    (m.total_fee - m.discount) - coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0),
    0
  )::numeric(12, 2) as remaining_balance,
  case
    when coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0) >= (m.total_fee - m.discount) then 'paid'
    when coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0) > 0 then 'partial'
    else 'unpaid'
  end as payment_state
from public.memberships m
left join public.payments p
  on p.membership_id = m.id
  and p.organization_id = m.organization_id
group by m.id;

-- ----------------------------------------------------------------------------
-- 2. Real-Time Dashboard KPI Metrics RPC
-- Computes all 8 dashboard KPIs strictly from live PostgreSQL records.
-- ----------------------------------------------------------------------------
create or replace function public.get_gym_dashboard_metrics(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_month_start date := date_trunc('month', current_date)::date;
  v_total_members bigint;
  v_active_members bigint;
  v_expired_memberships bigint;
  v_new_members bigint;
  v_todays_attendance bigint;
  v_monthly_revenue numeric(12, 2);
  v_pending_payments numeric(12, 2);
  v_expiry_alerts bigint;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select count(*) into v_total_members
  from public.gym_members
  where organization_id = p_organization_id
    and deleted_at is null;

  select count(distinct m.member_id) into v_active_members
  from public.memberships m
  join public.gym_members gm
    on gm.id = m.member_id and gm.organization_id = m.organization_id
  where m.organization_id = p_organization_id
    and gm.deleted_at is null
    and m.status = 'active'
    and m.expiry_date >= current_date;

  select count(*) into v_expired_memberships
  from public.memberships
  where organization_id = p_organization_id
    and (
      status = 'expired'
      or (status = 'active' and expiry_date < current_date)
    );

  select count(*) into v_new_members
  from public.gym_members
  where organization_id = p_organization_id
    and deleted_at is null
    and joining_date >= v_month_start;

  select count(*) into v_todays_attendance
  from public.attendance
  where organization_id = p_organization_id
    and attendance_date = current_date;

  select coalesce(sum(amount), 0)::numeric(12, 2) into v_monthly_revenue
  from public.payments
  where organization_id = p_organization_id
    and payment_status = 'completed'
    and payment_date >= v_month_start::timestamptz;

  select coalesce(sum(mb.remaining_balance), 0)::numeric(12, 2) into v_pending_payments
  from public.membership_balances mb
  where mb.organization_id = p_organization_id
    and mb.status <> 'cancelled'
    and mb.remaining_balance > 0;

  select count(*) into v_expiry_alerts
  from public.memberships
  where organization_id = p_organization_id
    and status = 'active'
    and expiry_date between current_date and (current_date + 7);

  return jsonb_build_object(
    'total_members', v_total_members,
    'active_members', v_active_members,
    'expired_memberships', v_expired_memberships,
    'new_members', v_new_members,
    'todays_attendance', v_todays_attendance,
    'monthly_revenue', v_monthly_revenue,
    'pending_payments', v_pending_payments,
    'expiry_alerts', v_expiry_alerts
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Secure Supabase Storage Buckets & Organization-Scoped Policies
-- Object path convention: <organization_id>/<entity_id>/<filename>
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('gym-member-photos', 'gym-member-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('gym-trainer-photos', 'gym-trainer-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('gym-receipts', 'gym-receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('organization-logos', 'organization-logos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'])
on conflict (id) do nothing;

-- Helper: safely extract UUID organization_id from storage object key prefix
create or replace function public.storage_object_org_id(object_name text)
returns uuid
language plpgsql
immutable
set search_path = public, storage
as $$
declare
  v_prefix text;
begin
  v_prefix := (storage.foldername(object_name))[1];
  if v_prefix is null or v_prefix !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return v_prefix::uuid;
end;
$$;

drop policy if exists "gym_storage_owner_select" on storage.objects;
create policy "gym_storage_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.is_org_owner(public.storage_object_org_id(name))
  );

drop policy if exists "gym_storage_owner_insert" on storage.objects;
create policy "gym_storage_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.is_org_owner(public.storage_object_org_id(name))
  );

drop policy if exists "gym_storage_owner_update" on storage.objects;
create policy "gym_storage_owner_update" on storage.objects
  for update to authenticated
  using (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.is_org_owner(public.storage_object_org_id(name))
  )
  with check (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.is_org_owner(public.storage_object_org_id(name))
  );

drop policy if exists "gym_storage_owner_delete" on storage.objects;
create policy "gym_storage_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('gym-member-photos', 'gym-trainer-photos', 'gym-receipts', 'organization-logos')
    and public.is_org_owner(public.storage_object_org_id(name))
  );

-- >>> END supabase/migrations/0002_views_and_storage.sql <<<

-- >>> BEGIN supabase/migrations/0003_auth_registration_hardening.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0003
-- Atomic Owner Registration Trigger & Privilege Escalation Hardening
-- ============================================================================

-- 1. Allow users to upsert their own profile row while preventing arbitrary changes to others
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (id = auth.uid());

-- 2. Harden organization_memberships RLS:
--    - Release 1 prohibits non-owners from inserting or elevating roles.
--    - Even owners cannot reassign roles via unguarded client writes if role <> 'owner' in Release 1,
--      and self-service role escalation by non-owners is blocked at RLS level.
drop policy if exists "org_memberships_manage_owner" on public.organization_memberships;
drop policy if exists "org_memberships_insert_owner" on public.organization_memberships;
drop policy if exists "org_memberships_delete_owner" on public.organization_memberships;

create policy "org_memberships_insert_owner" on public.organization_memberships
  for insert with check (
    public.is_org_owner(organization_id)
    and role = 'owner'
  );

create policy "org_memberships_delete_owner" on public.organization_memberships
  for delete using (
    public.is_org_owner(organization_id)
    and user_id <> auth.uid()
  );

-- 3. Update handle_new_user() so owner signup atomically provisions:
--    - public.profiles (full_name, phone)
--    - public.organizations (when gym_name is supplied in signup metadata)
--    - public.organization_memberships (hardcoded role = 'owner', ignoring any client role field)
--    - default public.organization_settings
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full_name text;
  v_phone text;
  v_gym_name text;
  v_slug text;
  v_org_id uuid;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    split_part(coalesce(new.email, ''), '@', 1)
  );
  v_phone := nullif(trim(new.raw_user_meta_data->>'phone'), '');
  v_gym_name := nullif(trim(new.raw_user_meta_data->>'gym_name'), '');

  insert into public.profiles (id, full_name, phone)
  values (new.id, v_full_name, v_phone)
  on conflict (id) do update
    set full_name = coalesce(nullif(excluded.full_name, ''), public.profiles.full_name),
        phone = coalesce(excluded.phone, public.profiles.phone);

  if v_gym_name is not null and char_length(v_gym_name) >= 2 then
    v_slug := regexp_replace(lower(v_gym_name), '[^a-z0-9]+', '-', 'g');
    v_slug := trim(both '-' from v_slug);
    if v_slug = '' then
      v_slug := 'gym';
    end if;
    v_slug := v_slug || '-' || substr(gen_random_uuid()::text, 1, 6);

    insert into public.organizations (
      name,
      slug,
      industry_type,
      contact_number,
      email,
      currency,
      timezone
    )
    values (
      v_gym_name,
      v_slug,
      'gym',
      v_phone,
      new.email,
      'USD',
      'UTC'
    )
    returning id into v_org_id;

    -- Hardcode 'owner' role server-side: client cannot supply or escalate roles.
    insert into public.organization_memberships (organization_id, user_id, role)
    values (v_org_id, new.id, 'owner');

    insert into public.organization_settings (organization_id, setting_key, setting_value)
    values
      (v_org_id, 'membership_expiry_alert_days', '{"days": 7}'::jsonb),
      (v_org_id, 'billing_rules', '{"allow_partial_payments": true}'::jsonb);
  end if;

  return new;
end;
$$;

-- >>> END supabase/migrations/0003_auth_registration_hardening.sql <<<

-- >>> BEGIN supabase/migrations/0004_members_and_memberships_enhancements.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0004
-- Member Codes, Account Status, Membership Renewal Links & Default Plans
-- ============================================================================

-- 1. Extend gym_members with human-readable member_code and account status
alter table public.gym_members
  add column if not exists member_code text,
  add column if not exists status text not null default 'active';

alter table public.gym_members
  drop constraint if exists chk_gym_members_status;
alter table public.gym_members
  add constraint chk_gym_members_status check (status in ('active', 'inactive'));

create unique index if not exists uq_gym_members_org_code_active
  on public.gym_members(organization_id, upper(member_code))
  where deleted_at is null and member_code is not null and trim(member_code) <> '';

-- Auto-assign member_code (e.g., GYM-1001) on insert if omitted
create or replace function public.assign_gym_member_code()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_next_num bigint;
begin
  if new.member_code is null or trim(new.member_code) = '' then
    select count(*) + 1001 into v_next_num
    from public.gym_members
    where organization_id = new.organization_id;

    new.member_code := 'MEM-' || lpad(v_next_num::text, 4, '0');

    while exists (
      select 1
      from public.gym_members gm
      where gm.organization_id = new.organization_id
        and upper(gm.member_code) = upper(new.member_code)
        and gm.deleted_at is null
    ) loop
      v_next_num := v_next_num + 1;
      new.member_code := 'MEM-' || lpad(v_next_num::text, 4, '0');
    end loop;
  else
    new.member_code := upper(trim(new.member_code));
  end if;

  return new;
end;
$$;

drop trigger if exists trg_gym_members_assign_code on public.gym_members;
create trigger trg_gym_members_assign_code
  before insert on public.gym_members
  for each row execute function public.assign_gym_member_code();

-- 2. Extend memberships status check (upcoming/active/expired/cancelled) & renewal link
alter table public.memberships
  drop constraint if exists memberships_status_check;

alter table public.memberships
  add constraint memberships_status_check check (
    status in ('upcoming', 'active', 'expired', 'cancelled', 'frozen', 'pending')
  );

alter table public.memberships
  add column if not exists renewed_from_membership_id uuid references public.memberships(id) on delete set null;

create index if not exists idx_memberships_renewed_from
  on public.memberships(organization_id, renewed_from_membership_id)
  where renewed_from_membership_id is not null;

-- 3. Default membership plans helper (Monthly 30d, 3 Months 90d, 6 Months 180d, Yearly 365d)
create or replace function public.seed_default_membership_plans(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  insert into public.membership_plans (
    organization_id,
    plan_name,
    duration_days,
    price,
    description,
    is_active
  )
  values
    (p_organization_id, 'Monthly', 30, 49.00, 'Standard 30-day gym membership access.', true),
    (p_organization_id, '3 Months', 90, 129.00, 'Quarterly 90-day membership package.', true),
    (p_organization_id, '6 Months', 180, 239.00, 'Semi-annual 180-day membership package.', true),
    (p_organization_id, 'Yearly', 365, 429.00, 'Full 365-day annual gym membership.', true)
  on conflict (organization_id, plan_name) do nothing;
end;
$$;

-- 4. Soft-delete member RPC preserving financial & attendance history
create or replace function public.soft_delete_gym_member(
  p_organization_id uuid,
  p_member_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_name text;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  update public.gym_members
  set deleted_at = now(),
      status = 'inactive'
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null
  returning full_name into v_member_name;

  if not found then
    raise exception 'Member not found or already deleted.';
  end if;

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
    auth.uid(),
    'member_deleted',
    'gym_member',
    p_member_id,
    format('Archived member %s (soft delete preserving financial history)', v_member_name),
    jsonb_build_object('member_id', p_member_id)
  );
end;
$$;

-- 5. Enhanced create_or_renew_membership supporting custom total_fee, expiry_date, renewal link, and upcoming status
drop function if exists public.create_or_renew_membership(uuid, uuid, uuid, date, numeric, text);

create or replace function public.create_or_renew_membership(
  p_organization_id uuid,
  p_member_id uuid,
  p_plan_id uuid,
  p_start_date date default current_date,
  p_discount numeric default 0,
  p_notes text default null,
  p_total_fee numeric default null,
  p_expiry_date date default null,
  p_renewed_from_membership_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan public.membership_plans%rowtype;
  v_member public.gym_members%rowtype;
  v_membership_id uuid;
  v_total_fee numeric(12, 2);
  v_expiry_date date;
  v_status text;
  v_action text;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select * into v_member
  from public.gym_members
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null;

  if not found then
    raise exception 'Active gym member not found for this organization.';
  end if;

  select * into v_plan
  from public.membership_plans
  where id = p_plan_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Membership plan not found for this organization.';
  end if;

  if not v_plan.is_active and p_renewed_from_membership_id is null then
    raise exception 'Selected membership plan is inactive.';
  end if;

  if p_renewed_from_membership_id is not null then
    if not exists (
      select 1
      from public.memberships prev
      where prev.id = p_renewed_from_membership_id
        and prev.organization_id = p_organization_id
        and prev.member_id = p_member_id
    ) then
      raise exception 'Previous membership record not found for renewal.';
    end if;
  end if;

  v_total_fee := coalesce(p_total_fee, v_plan.price);
  if v_total_fee < 0 then
    raise exception 'Total fee cannot be negative.';
  end if;

  if p_discount < 0 or p_discount > v_total_fee then
    raise exception 'Discount must be between 0 and total fee (%).', v_total_fee;
  end if;

  v_expiry_date := coalesce(p_expiry_date, p_start_date + v_plan.duration_days);
  if v_expiry_date < p_start_date then
    raise exception 'Expiry date cannot be earlier than start date.';
  end if;

  if p_start_date > current_date then
    v_status := 'upcoming';
  elsif v_expiry_date < current_date then
    v_status := 'expired';
  else
    v_status := 'active';
  end if;

  insert into public.memberships (
    organization_id,
    member_id,
    plan_id,
    start_date,
    expiry_date,
    plan_name_snapshot,
    duration_days_snapshot,
    total_fee,
    discount,
    status,
    notes,
    renewed_from_membership_id
  )
  values (
    p_organization_id,
    p_member_id,
    p_plan_id,
    p_start_date,
    v_expiry_date,
    v_plan.plan_name,
    v_plan.duration_days,
    v_total_fee,
    p_discount,
    v_status,
    p_notes,
    p_renewed_from_membership_id
  )
  returning id into v_membership_id;

  v_action := case
    when p_renewed_from_membership_id is not null then 'membership_renewed'
    else 'membership_created'
  end;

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
    auth.uid(),
    v_action,
    'membership',
    v_membership_id,
    case
      when p_renewed_from_membership_id is not null then
        format('Renewed %s plan for %s', v_plan.plan_name, v_member.full_name)
      else
        format('Assigned %s plan to %s', v_plan.plan_name, v_member.full_name)
    end,
    jsonb_build_object(
      'member_id', p_member_id,
      'plan_id', p_plan_id,
      'start_date', p_start_date,
      'expiry_date', v_expiry_date,
      'total_fee', v_total_fee,
      'discount', p_discount,
      'renewed_from_membership_id', p_renewed_from_membership_id
    )
  );

  return v_membership_id;
end;
$$;

-- 6. Cancel membership RPC preserving record
create or replace function public.cancel_membership(
  p_organization_id uuid,
  p_membership_id uuid,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_name text;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  update public.memberships
  set status = 'cancelled',
      notes = case
        when p_reason is not null and trim(p_reason) <> '' then
          coalesce(notes || E'\n', '') || 'Cancelled: ' || trim(p_reason)
        else notes
      end
  where id = p_membership_id
    and organization_id = p_organization_id
    and status <> 'cancelled'
  returning plan_name_snapshot into v_plan_name;

  if not found then
    raise exception 'Active or upcoming membership not found or already cancelled.';
  end if;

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
    auth.uid(),
    'membership_cancelled',
    'membership',
    p_membership_id,
    format('Cancelled %s membership', v_plan_name),
    jsonb_build_object('membership_id', p_membership_id, 'reason', p_reason)
  );
end;
$$;

-- 7. Update membership_balances view to reflect renewed_from_membership_id cleanly
drop view if exists public.membership_balances cascade;
create or replace view public.membership_balances
with (security_invoker = true) as
select
  m.id as membership_id,
  m.organization_id,
  m.member_id,
  m.plan_id,
  m.plan_name_snapshot,
  m.duration_days_snapshot,
  m.start_date,
  m.expiry_date,
  m.status,
  m.total_fee,
  m.discount,
  m.renewed_from_membership_id,
  (m.total_fee - m.discount)::numeric(12, 2) as net_fee,
  coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0)::numeric(12, 2) as paid_amount,
  greatest(
    (m.total_fee - m.discount) - coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0),
    0
  )::numeric(12, 2) as remaining_balance,
  case
    when coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0) >= (m.total_fee - m.discount) then 'paid'
    when coalesce(sum(p.amount) filter (where p.payment_status = 'completed'), 0) > 0 then 'partial'
    else 'unpaid'
  end as payment_state
from public.memberships m
left join public.payments p
  on p.membership_id = m.id
  and p.organization_id = m.organization_id
group by m.id;

-- >>> END supabase/migrations/0004_members_and_memberships_enhancements.sql <<<

-- >>> BEGIN supabase/migrations/0005_payments_and_receipts.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0005
-- Receipt Numbers, Idempotency Guard, Auditable Voiding & Payment RPCs
-- ============================================================================

-- 1. Extend payments with receipt_number, idempotency_key, and void audit trail
alter table public.payments
  add column if not exists receipt_number text,
  add column if not exists idempotency_key text,
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references auth.users(id) on delete set null,
  add column if not exists void_reason text;

alter table public.payments
  drop constraint if exists payments_payment_status_check;

alter table public.payments
  add constraint payments_payment_status_check check (
    payment_status in ('completed', 'pending', 'failed', 'refunded', 'voided')
  );

create unique index if not exists uq_payments_org_receipt_number
  on public.payments(organization_id, upper(receipt_number))
  where receipt_number is not null and trim(receipt_number) <> '';

create unique index if not exists uq_payments_org_idempotency_key
  on public.payments(organization_id, idempotency_key)
  where idempotency_key is not null and trim(idempotency_key) <> '';

-- 2. Auto-assign sequential receipt_number per organization (e.g., RCP-2026-0001)
create or replace function public.assign_payment_receipt_number()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_year text := to_char(coalesce(new.payment_date, now()), 'YYYY');
  v_next_num bigint;
begin
  if new.receipt_number is null or trim(new.receipt_number) = '' then
    select count(*) + 1 into v_next_num
    from public.payments
    where organization_id = new.organization_id;

    new.receipt_number := 'RCP-' || v_year || '-' || lpad(v_next_num::text, 4, '0');

    while exists (
      select 1
      from public.payments p
      where p.organization_id = new.organization_id
        and upper(p.receipt_number) = upper(new.receipt_number)
    ) loop
      v_next_num := v_next_num + 1;
      new.receipt_number := 'RCP-' || v_year || '-' || lpad(v_next_num::text, 4, '0');
    end loop;
  else
    new.receipt_number := upper(trim(new.receipt_number));
  end if;

  return new;
end;
$$;

drop trigger if exists trg_payments_assign_receipt_number on public.payments;
create trigger trg_payments_assign_receipt_number
  before insert on public.payments
  for each row execute function public.assign_payment_receipt_number();

-- 3. Update immutability guard so ONLY audited void_membership_payment RPC can transition status -> 'voided'
create or replace function public.guard_payments_immutability()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Finalized payment records cannot be deleted.';
  end if;

  if tg_op = 'UPDATE' then
    if current_setting('app.allow_payment_void', true) = 'on'
      and old.payment_status in ('completed', 'pending')
      and new.payment_status = 'voided'
      and new.amount = old.amount
      and new.member_id = old.member_id
      and new.membership_id = old.membership_id
      and new.organization_id = old.organization_id
      and new.receipt_number = old.receipt_number
      and new.payment_date = old.payment_date
      and new.payment_method = old.payment_method
    then
      return new;
    end if;

    raise exception 'Immutable payment records cannot be overwritten. Use an auditable void correction.';
  end if;

  return null;
end;
$$;

drop trigger if exists trg_payments_immutable on public.payments;
create trigger trg_payments_immutable
  before update or delete on public.payments
  for each row execute function public.guard_payments_immutability();

-- 4. Replace record_membership_payment with full date, status, idempotency, and concurrency locking
drop function if exists public.record_membership_payment(uuid, uuid, uuid, numeric, text, text, text);

create or replace function public.record_membership_payment(
  p_organization_id uuid,
  p_member_id uuid,
  p_membership_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_payment_date date default current_date,
  p_payment_status text default 'completed',
  p_reference_number text default null,
  p_notes text default null,
  p_idempotency_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment_id uuid;
  v_payment_ts timestamptz;
  v_receipt_number text;
  v_clean_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  if p_payment_status not in ('completed', 'pending', 'failed') then
    raise exception 'Invalid initial payment status (%).', p_payment_status;
  end if;

  if v_clean_key is not null then
    select id into v_payment_id
    from public.payments
    where organization_id = p_organization_id
      and idempotency_key = v_clean_key
    limit 1;

    if found then
      raise exception 'Duplicate payment submission blocked. This transaction was already recorded.';
    end if;
  end if;

  if coalesce(p_payment_date, current_date) = current_date then
    v_payment_ts := now();
  else
    v_payment_ts := (p_payment_date::text || 'T12:00:00Z')::timestamptz;
  end if;

  insert into public.payments (
    organization_id,
    member_id,
    membership_id,
    amount,
    payment_date,
    payment_method,
    reference_number,
    payment_status,
    notes,
    idempotency_key,
    created_by
  )
  values (
    p_organization_id,
    p_member_id,
    p_membership_id,
    p_amount,
    v_payment_ts,
    p_payment_method,
    nullif(trim(coalesce(p_reference_number, '')), ''),
    p_payment_status,
    nullif(trim(coalesce(p_notes, '')), ''),
    v_clean_key,
    auth.uid()
  )
  returning id, receipt_number into v_payment_id, v_receipt_number;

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
    auth.uid(),
    'payment_recorded',
    'payment',
    v_payment_id,
    format('Recorded %s payment %s of %s via %s', p_payment_status, v_receipt_number, p_amount, p_payment_method),
    jsonb_build_object(
      'member_id', p_member_id,
      'membership_id', p_membership_id,
      'receipt_number', v_receipt_number,
      'amount', p_amount,
      'payment_method', p_payment_method,
      'payment_status', p_payment_status
    )
  );

  return v_payment_id;
end;
$$;

-- 5. Auditable void_membership_payment RPC (never deletes payment history)
create or replace function public.void_membership_payment(
  p_organization_id uuid,
  p_payment_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  if p_reason is null or char_length(trim(p_reason)) < 3 then
    raise exception 'A void reason of at least 3 characters is required for audit compliance.';
  end if;

  select * into v_payment
  from public.payments
  where id = p_payment_id
    and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'Payment record not found.';
  end if;

  if v_payment.payment_status not in ('completed', 'pending') then
    raise exception 'Only completed or pending payments can be voided.';
  end if;

  perform set_config('app.allow_payment_void', 'on', true);

  update public.payments
  set payment_status = 'voided',
      voided_at = now(),
      voided_by = auth.uid(),
      void_reason = trim(p_reason)
  where id = p_payment_id
    and organization_id = p_organization_id;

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
    auth.uid(),
    'payment_voided',
    'payment',
    p_payment_id,
    format('Voided receipt %s (%s): %s', coalesce(v_payment.receipt_number, p_payment_id::text), v_payment.amount, trim(p_reason)),
    jsonb_build_object(
      'payment_id', p_payment_id,
      'receipt_number', v_payment.receipt_number,
      'amount', v_payment.amount,
      'previous_status', v_payment.payment_status,
      'reason', trim(p_reason)
    )
  );
end;
$$;

-- >>> END supabase/migrations/0005_payments_and_receipts.sql <<<

-- >>> BEGIN supabase/migrations/0006_attendance_enhancements.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0006
-- Attendance Enhancements: Check-in Methods, Expired Overrides & Audited Checkouts
-- ============================================================================

-- 1. Extend attendance table with check_in_method, is_override, and override_reason
alter table public.attendance
  add column if not exists check_in_method text not null default 'manual',
  add column if not exists is_override boolean not null default false,
  add column if not exists override_reason text;

alter table public.attendance
  drop constraint if exists chk_attendance_method;

alter table public.attendance
  add constraint chk_attendance_method check (
    check_in_method in ('manual', 'qr', 'card', 'biometric', 'other')
  );

-- 2. Enhanced check_in_member supporting override note, check-in method, and duplicate prevention
drop function if exists public.check_in_member(uuid, uuid, text);

create or replace function public.check_in_member(
  p_organization_id uuid,
  p_member_id uuid,
  p_notes text default null,
  p_is_override boolean default false,
  p_override_reason text default null,
  p_check_in_method text default 'manual'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attendance_id uuid;
  v_member_name text;
  v_member_code text;
  v_clean_method text := coalesce(nullif(trim(p_check_in_method), ''), 'manual');
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select full_name, member_code into v_member_name, v_member_code
  from public.gym_members
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null;

  if not found then
    raise exception 'Active gym member not found for this organization.';
  end if;

  if exists (
    select 1
    from public.attendance
    where organization_id = p_organization_id
      and member_id = p_member_id
      and attendance_date = current_date
      and check_out_time is null
  ) then
    raise exception 'Member already has an open check-in session today.';
  end if;

  insert into public.attendance (
    organization_id,
    member_id,
    attendance_date,
    check_in_time,
    notes,
    check_in_method,
    is_override,
    override_reason,
    created_by
  )
  values (
    p_organization_id,
    p_member_id,
    current_date,
    now(),
    nullif(trim(coalesce(p_notes, '')), ''),
    v_clean_method,
    coalesce(p_is_override, false),
    nullif(trim(coalesce(p_override_reason, '')), ''),
    auth.uid()
  )
  returning id into v_attendance_id;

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
    auth.uid(),
    'member_checked_in',
    'attendance',
    v_attendance_id,
    format(
      'Checked in %s (%s)%s',
      v_member_name,
      coalesce(v_member_code, 'Member'),
      case when coalesce(p_is_override, false) then ' [EXPIRY OVERRIDE]' else '' end
    ),
    jsonb_build_object(
      'member_id', p_member_id,
      'attendance_date', current_date,
      'check_in_method', v_clean_method,
      'is_override', coalesce(p_is_override, false),
      'override_reason', p_override_reason
    )
  );

  return v_attendance_id;
end;
$$;

-- 3. Enhanced check_out_member supporting optional notes and audit logging
drop function if exists public.check_out_member(uuid, uuid);

create or replace function public.check_out_member(
  p_organization_id uuid,
  p_attendance_id uuid,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
  v_member_name text;
  v_check_in_time timestamptz;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  update public.attendance
  set check_out_time = now(),
      notes = case
        when p_notes is not null and trim(p_notes) <> '' then
          coalesce(notes || E'\n', '') || 'Checkout: ' || trim(p_notes)
        else notes
      end
  where id = p_attendance_id
    and organization_id = p_organization_id
    and check_out_time is null
  returning member_id, check_in_time into v_member_id, v_check_in_time;

  if not found then
    raise exception 'Open attendance session not found or already checked out.';
  end if;

  select full_name into v_member_name
  from public.gym_members
  where id = v_member_id
    and organization_id = p_organization_id;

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
    auth.uid(),
    'member_checked_out',
    'attendance',
    p_attendance_id,
    format('Checked out %s', coalesce(v_member_name, 'Member')),
    jsonb_build_object(
      'member_id', v_member_id,
      'attendance_id', p_attendance_id,
      'duration_minutes', round(extract(epoch from (now() - v_check_in_time)) / 60)
    )
  );
end;
$$;

-- 4. Convenient checkout by member_id for active open floor sessions
create or replace function public.check_out_member_session(
  p_organization_id uuid,
  p_member_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attendance_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  select id into v_attendance_id
  from public.attendance
  where organization_id = p_organization_id
    and member_id = p_member_id
    and check_out_time is null
  order by check_in_time desc
  limit 1;

  if not found then
    raise exception 'No active open attendance session found for this member.';
  end if;

  perform public.check_out_member(p_organization_id, v_attendance_id, p_notes);

  return v_attendance_id;
end;
$$;

-- >>> END supabase/migrations/0006_attendance_enhancements.sql <<<

-- >>> BEGIN supabase/migrations/0007_trainer_enhancements.sql <<<
-- ============================================================================
-- Migration 0007: Trainer Management, Attendance, Salary & Financial Integration
-- ============================================================================

-- 1. Add notes to trainers table
alter table public.trainers
  add column if not exists notes text;

-- 2. Add payment_method to trainer_salary_payments table
alter table public.trainer_salary_payments
  add column if not exists payment_method text not null default 'bank_transfer'
  check (payment_method in ('cash', 'card', 'bank_transfer', 'upi', 'online', 'other'));

-- 3. Financial Integration: Link expenses to trainer_salary_payments
-- Prevents double-counting by recording salary disbursements in expenses exactly once
alter table public.expenses
  add column if not exists source_salary_payment_id uuid
  references public.trainer_salary_payments(id) on delete set null;

create unique index if not exists uq_expenses_salary_payment
  on public.expenses(organization_id, source_salary_payment_id)
  where source_salary_payment_id is not null;

-- ----------------------------------------------------------------------------
-- 4. RPC: record_trainer_salary_payment
-- Atomically creates immutable salary record and synchronized gym expense entry
-- ----------------------------------------------------------------------------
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

  -- Insert immutable payroll record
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

  -- Synchronize into gym expenses exactly once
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

  -- Audit log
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

-- ----------------------------------------------------------------------------
-- 5. RPC: check_in_trainer
-- Records trainer attendance and guards against duplicate open sessions
-- ----------------------------------------------------------------------------
create or replace function public.check_in_trainer(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trainer public.trainers%rowtype;
  v_att_id uuid;
  v_user_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized. Only gym owners can mark trainer attendance.';
  end if;

  select * into v_trainer
  from public.trainers
  where id = p_trainer_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Trainer not found for this organization.';
  end if;

  if v_trainer.status = 'inactive' then
    raise exception 'Cannot check in an inactive trainer. Please reactivate their account first.';
  end if;

  -- Verify no open session today
  if exists (
    select 1
    from public.trainer_attendance
    where organization_id = p_organization_id
      and trainer_id = p_trainer_id
      and attendance_date = current_date
      and check_out_time is null
  ) then
    raise exception 'DUPLICATE_OPEN_SESSION: Trainer already has an active open session today.';
  end if;

  v_user_id := auth.uid();

  insert into public.trainer_attendance (
    organization_id,
    trainer_id,
    attendance_date,
    check_in_time,
    notes
  )
  values (
    p_organization_id,
    p_trainer_id,
    current_date,
    now(),
    nullif(trim(p_notes), '')
  )
  returning id into v_att_id;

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
    'trainer_check_in',
    'trainer_attendance',
    v_att_id,
    'Checked in trainer ' || v_trainer.full_name,
    jsonb_build_object(
      'trainer_id', p_trainer_id,
      'trainer_name', v_trainer.full_name
    )
  );

  return v_att_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC: check_out_trainer
-- ----------------------------------------------------------------------------
create or replace function public.check_out_trainer(
  p_organization_id uuid,
  p_attendance_id uuid,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_att public.trainer_attendance%rowtype;
  v_trainer public.trainers%rowtype;
  v_duration_mins integer;
  v_user_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized.';
  end if;

  select * into v_att
  from public.trainer_attendance
  where id = p_attendance_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Trainer attendance record not found.';
  end if;

  if v_att.check_out_time is not null then
    raise exception 'Trainer attendance session is already checked out.';
  end if;

  select * into v_trainer
  from public.trainers
  where id = v_att.trainer_id
    and organization_id = p_organization_id;

  update public.trainer_attendance
  set
    check_out_time = now(),
    notes = coalesce(nullif(trim(p_notes), ''), notes)
  where id = p_attendance_id;

  v_duration_mins := round(extract(epoch from (now() - v_att.check_in_time)) / 60);
  v_user_id := auth.uid();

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
    'trainer_check_out',
    'trainer_attendance',
    p_attendance_id,
    'Checked out trainer ' || coalesce(v_trainer.full_name, 'Unknown') || ' (Duration: ' || v_duration_mins || ' mins)',
    jsonb_build_object(
      'trainer_id', v_att.trainer_id,
      'duration_minutes', v_duration_mins
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC: check_out_trainer_session
-- ----------------------------------------------------------------------------
create or replace function public.check_out_trainer_session(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_att_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized.';
  end if;

  select id into v_att_id
  from public.trainer_attendance
  where organization_id = p_organization_id
    and trainer_id = p_trainer_id
    and attendance_date = current_date
    and check_out_time is null
  order by check_in_time desc
  limit 1;

  if v_att_id is null then
    raise exception 'No active open check-in session found for this trainer today.';
  end if;

  perform public.check_out_trainer(p_organization_id, v_att_id, p_notes);
  return v_att_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: assign_members_to_trainer
-- Atomically assigns multiple members to a trainer
-- ----------------------------------------------------------------------------
create or replace function public.assign_members_to_trainer(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_member_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trainer public.trainers%rowtype;
  v_member_id uuid;
  v_assigned_count integer := 0;
  v_user_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized.';
  end if;

  select * into v_trainer
  from public.trainers
  where id = p_trainer_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Trainer not found for this organization.';
  end if;

  if p_member_ids is null or cardinality(p_member_ids) = 0 then
    return 0;
  end if;

  v_user_id := auth.uid();

  foreach v_member_id in array p_member_ids loop
    -- Verify member exists in the same organization
    if exists (
      select 1
      from public.gym_members
      where id = v_member_id
        and organization_id = p_organization_id
        and deleted_at is null
    ) then
      insert into public.trainer_member_assignments (
        organization_id,
        trainer_id,
        member_id,
        assigned_at
      )
      values (
        p_organization_id,
        p_trainer_id,
        v_member_id,
        now()
      )
      on conflict (organization_id, trainer_id, member_id) do nothing;

      if found then
        v_assigned_count := v_assigned_count + 1;
      end if;
    end if;
  end loop;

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
    'trainer_assigned_members',
    'trainer',
    p_trainer_id,
    'Assigned ' || v_assigned_count || ' members to trainer ' || v_trainer.full_name,
    jsonb_build_object(
      'trainer_id', p_trainer_id,
      'assigned_count', v_assigned_count,
      'member_ids', p_member_ids
    )
  );

  return v_assigned_count;
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: unassign_member_from_trainer
-- ----------------------------------------------------------------------------
create or replace function public.unassign_member_from_trainer(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_member_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trainer public.trainers%rowtype;
  v_member public.gym_members%rowtype;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized.';
  end if;

  select * into v_trainer
  from public.trainers
  where id = p_trainer_id and organization_id = p_organization_id;

  select * into v_member
  from public.gym_members
  where id = p_member_id and organization_id = p_organization_id;

  delete from public.trainer_member_assignments
  where organization_id = p_organization_id
    and trainer_id = p_trainer_id
    and member_id = p_member_id;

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
    auth.uid(),
    'trainer_unassigned_member',
    'trainer',
    p_trainer_id,
    'Unassigned member ' || coalesce(v_member.full_name, 'Member') || ' from trainer ' || coalesce(v_trainer.full_name, 'Trainer'),
    jsonb_build_object(
      'trainer_id', p_trainer_id,
      'member_id', p_member_id
    )
  );
end;
$$;

-- >>> END supabase/migrations/0007_trainer_enhancements.sql <<<

-- >>> BEGIN supabase/migrations/0008_audit_security_and_consistency_fixes.sql <<<
-- ============================================================================
-- Migration: 0008_audit_security_and_consistency_fixes.sql
-- Purpose: Security & authorization hardening identified during system audit.
-- Ensures check_out_trainer_session enforces is_org_owner before reading tables.
-- ============================================================================

create or replace function public.check_out_trainer_session(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_att_id uuid;
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized.';
  end if;

  select id into v_att_id
  from public.trainer_attendance
  where organization_id = p_organization_id
    and trainer_id = p_trainer_id
    and attendance_date = current_date
    and check_out_time is null
  order by check_in_time desc
  limit 1;

  if v_att_id is null then
    raise exception 'No active open check-in session found for this trainer today.';
  end if;

  perform public.check_out_trainer(p_organization_id, v_att_id, p_notes);
  return v_att_id;
end;
$$;

-- >>> END supabase/migrations/0008_audit_security_and_consistency_fixes.sql <<<

-- >>> BEGIN supabase/migrations/0009_rls_and_financial_security_finalization.sql <<<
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

-- >>> END supabase/migrations/0009_rls_and_financial_security_finalization.sql <<<

-- >>> BEGIN supabase/migrations/0010_local_first_realtime_sync.sql <<<
-- ============================================================================
-- AtlasGym Supabase PostgreSQL Architecture — Migration 0010
-- Local-First Multi-Device Sync Metadata, Version Triggers, Idempotent Offline
-- UUID RPCs & Supabase Realtime Publication Enablement
-- Target: Supabase PostgreSQL 15+
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Standardize Sync, Versioning & Soft-Delete Metadata Columns
-- ----------------------------------------------------------------------------
alter table public.organizations
  add column if not exists version integer not null default 1;

alter table public.organization_settings
  add column if not exists version integer not null default 1,
  add column if not exists created_by_device text;

alter table public.gym_members
  add column if not exists version integer not null default 1,
  add column if not exists created_by_device text;

alter table public.membership_plans
  add column if not exists version integer not null default 1,
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.memberships
  add column if not exists version integer not null default 1,
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.payments
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.attendance
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.trainers
  add column if not exists version integer not null default 1,
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.trainer_member_assignments
  add column if not exists version integer not null default 1,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.trainer_attendance
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.trainer_salary_payments
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.expenses
  add column if not exists version integer not null default 1,
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.notifications
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists created_by_device text;

alter table public.activity_logs
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists created_by_device text;

-- ----------------------------------------------------------------------------
-- 2. Automatic Version & Updated-At Bump Triggers for Delta Pull Sync
-- ----------------------------------------------------------------------------
create or replace function public.bump_sync_version_and_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  new.version = coalesce(old.version, 1) + 1;
  return new;
end;
$$;

-- Replace set_updated_at triggers with version-aware triggers on mutable tables
drop trigger if exists trg_organizations_updated_at on public.organizations;
drop trigger if exists trg_organizations_sync_version on public.organizations;
create trigger trg_organizations_sync_version
  before update on public.organizations
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_org_settings_updated_at on public.organization_settings;
drop trigger if exists trg_org_settings_sync_version on public.organization_settings;
create trigger trg_org_settings_sync_version
  before update on public.organization_settings
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_gym_members_updated_at on public.gym_members;
drop trigger if exists trg_gym_members_sync_version on public.gym_members;
create trigger trg_gym_members_sync_version
  before update on public.gym_members
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_membership_plans_updated_at on public.membership_plans;
drop trigger if exists trg_membership_plans_sync_version on public.membership_plans;
create trigger trg_membership_plans_sync_version
  before update on public.membership_plans
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_memberships_updated_at on public.memberships;
drop trigger if exists trg_memberships_sync_version on public.memberships;
create trigger trg_memberships_sync_version
  before update on public.memberships
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_attendance_sync_version on public.attendance;
create trigger trg_attendance_sync_version
  before update on public.attendance
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_trainers_updated_at on public.trainers;
drop trigger if exists trg_trainers_sync_version on public.trainers;
create trigger trg_trainers_sync_version
  before update on public.trainers
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_tma_sync_version on public.trainer_member_assignments;
create trigger trg_tma_sync_version
  before update on public.trainer_member_assignments
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_trainer_attendance_sync_version on public.trainer_attendance;
create trigger trg_trainer_attendance_sync_version
  before update on public.trainer_attendance
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_expenses_updated_at on public.expenses;
drop trigger if exists trg_expenses_sync_version on public.expenses;
create trigger trg_expenses_sync_version
  before update on public.expenses
  for each row execute function public.bump_sync_version_and_updated_at();

drop trigger if exists trg_notifications_sync_version on public.notifications;
create trigger trg_notifications_sync_version
  before update on public.notifications
  for each row execute function public.bump_sync_version_and_updated_at();

-- Keep payment immutability strict while bumping version & updated_at on audited void
create or replace function public.guard_payments_immutability()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Finalized payment records cannot be deleted.';
  end if;

  if tg_op = 'UPDATE' then
    if current_setting('app.allow_payment_void', true) = 'on'
      and old.payment_status in ('completed', 'pending')
      and new.payment_status = 'voided'
      and new.amount = old.amount
      and new.member_id = old.member_id
      and new.membership_id = old.membership_id
      and new.organization_id = old.organization_id
      and new.receipt_number = old.receipt_number
      and new.payment_date = old.payment_date
      and new.payment_method = old.payment_method
    then
      new.updated_at = now();
      new.version = coalesce(old.version, 1) + 1;
      return new;
    end if;

    raise exception 'Immutable payment records cannot be overwritten. Use an auditable void correction.';
  end if;

  return null;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Incremental Sync Cursor Indexes (organization_id + updated_at)
-- ----------------------------------------------------------------------------
create index if not exists idx_org_settings_sync_cursor
  on public.organization_settings(organization_id, updated_at asc);
create index if not exists idx_gym_members_sync_cursor
  on public.gym_members(organization_id, updated_at asc);
create index if not exists idx_membership_plans_sync_cursor
  on public.membership_plans(organization_id, updated_at asc);
create index if not exists idx_memberships_sync_cursor
  on public.memberships(organization_id, updated_at asc);
create index if not exists idx_payments_sync_cursor
  on public.payments(organization_id, updated_at asc);
create index if not exists idx_attendance_sync_cursor
  on public.attendance(organization_id, updated_at asc);
create index if not exists idx_trainers_sync_cursor
  on public.trainers(organization_id, updated_at asc);
create index if not exists idx_tma_sync_cursor
  on public.trainer_member_assignments(organization_id, updated_at asc);
create index if not exists idx_trainer_attendance_sync_cursor
  on public.trainer_attendance(organization_id, updated_at asc);
create index if not exists idx_tsp_sync_cursor
  on public.trainer_salary_payments(organization_id, updated_at asc);
create index if not exists idx_expenses_sync_cursor
  on public.expenses(organization_id, updated_at asc);
create index if not exists idx_notifications_sync_cursor
  on public.notifications(organization_id, updated_at asc);
create index if not exists idx_activity_logs_sync_cursor
  on public.activity_logs(organization_id, updated_at asc);

-- ----------------------------------------------------------------------------
-- 4. Update RPCs to Support Client-Generated Offline UUIDs Idempotently
-- ----------------------------------------------------------------------------

-- 4a. create_or_renew_membership with optional p_id & p_created_by_device
drop function if exists public.create_or_renew_membership(
  uuid, uuid, uuid, date, numeric, text, numeric, date, uuid
);

create or replace function public.create_or_renew_membership(
  p_organization_id uuid,
  p_member_id uuid,
  p_plan_id uuid,
  p_start_date date default current_date,
  p_discount numeric default 0,
  p_notes text default null,
  p_total_fee numeric default null,
  p_expiry_date date default null,
  p_renewed_from_membership_id uuid default null,
  p_id uuid default null,
  p_created_by_device text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan public.membership_plans%rowtype;
  v_member public.gym_members%rowtype;
  v_membership_id uuid;
  v_total_fee numeric(12, 2);
  v_expiry_date date;
  v_status text;
  v_action text;
  v_clean_device text := nullif(trim(coalesce(p_created_by_device, '')), '');
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  if p_id is not null then
    select id into v_membership_id
    from public.memberships
    where id = p_id
      and organization_id = p_organization_id
    limit 1;

    if found then
      return v_membership_id;
    end if;
  end if;

  select * into v_member
  from public.gym_members
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null;

  if not found then
    raise exception 'Active gym member not found for this organization.';
  end if;

  select * into v_plan
  from public.membership_plans
  where id = p_plan_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Membership plan not found for this organization.';
  end if;

  if not v_plan.is_active and p_renewed_from_membership_id is null then
    raise exception 'Selected membership plan is inactive.';
  end if;

  if p_renewed_from_membership_id is not null then
    if not exists (
      select 1
      from public.memberships prev
      where prev.id = p_renewed_from_membership_id
        and prev.organization_id = p_organization_id
        and prev.member_id = p_member_id
    ) then
      raise exception 'Previous membership record not found for renewal.';
    end if;
  end if;

  v_total_fee := coalesce(p_total_fee, v_plan.price);
  if v_total_fee < 0 then
    raise exception 'Total fee cannot be negative.';
  end if;

  if p_discount < 0 or p_discount > v_total_fee then
    raise exception 'Discount must be between 0 and total fee (%).', v_total_fee;
  end if;

  v_expiry_date := coalesce(p_expiry_date, p_start_date + v_plan.duration_days);
  if v_expiry_date < p_start_date then
    raise exception 'Expiry date cannot be earlier than start date.';
  end if;

  if p_start_date > current_date then
    v_status := 'upcoming';
  elsif v_expiry_date < current_date then
    v_status := 'expired';
  else
    v_status := 'active';
  end if;

  insert into public.memberships (
    id,
    organization_id,
    member_id,
    plan_id,
    start_date,
    expiry_date,
    plan_name_snapshot,
    duration_days_snapshot,
    total_fee,
    discount,
    status,
    notes,
    renewed_from_membership_id,
    created_by_device
  )
  values (
    coalesce(p_id, gen_random_uuid()),
    p_organization_id,
    p_member_id,
    p_plan_id,
    p_start_date,
    v_expiry_date,
    v_plan.plan_name,
    v_plan.duration_days,
    v_total_fee,
    p_discount,
    v_status,
    p_notes,
    p_renewed_from_membership_id,
    v_clean_device
  )
  returning id into v_membership_id;

  v_action := case
    when p_renewed_from_membership_id is not null then 'membership_renewed'
    else 'membership_created'
  end;

  insert into public.activity_logs (
    organization_id,
    user_id,
    action,
    entity_type,
    entity_id,
    description,
    metadata,
    created_by_device
  )
  values (
    p_organization_id,
    auth.uid(),
    v_action,
    'membership',
    v_membership_id,
    case
      when p_renewed_from_membership_id is not null then
        format('Renewed %s plan for %s', v_plan.plan_name, v_member.full_name)
      else
        format('Assigned %s plan to %s', v_plan.plan_name, v_member.full_name)
    end,
    jsonb_build_object(
      'member_id', p_member_id,
      'plan_id', p_plan_id,
      'start_date', p_start_date,
      'expiry_date', v_expiry_date,
      'total_fee', v_total_fee,
      'discount', p_discount,
      'renewed_from_membership_id', p_renewed_from_membership_id
    ),
    v_clean_device
  );

  return v_membership_id;
end;
$$;

-- 4b. record_membership_payment with idempotent offline UUID & retry protection
drop function if exists public.record_membership_payment(
  uuid, uuid, uuid, numeric, text, date, text, text, text, text
);

create or replace function public.record_membership_payment(
  p_organization_id uuid,
  p_member_id uuid,
  p_membership_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_payment_date date default current_date,
  p_payment_status text default 'completed',
  p_reference_number text default null,
  p_notes text default null,
  p_idempotency_key text default null,
  p_id uuid default null,
  p_created_by_device text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment_id uuid;
  v_existing_by_key uuid;
  v_payment_ts timestamptz;
  v_receipt_number text;
  v_clean_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_clean_device text := nullif(trim(coalesce(p_created_by_device, '')), '');
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  if p_payment_status not in ('completed', 'pending', 'failed') then
    raise exception 'Invalid initial payment status (%).', p_payment_status;
  end if;

  -- Retry-safe idempotency for same client-generated payment UUID
  if p_id is not null then
    select id into v_payment_id
    from public.payments
    where id = p_id
      and organization_id = p_organization_id
    limit 1;

    if found then
      return v_payment_id;
    end if;
  end if;

  if v_clean_key is not null then
    select id into v_existing_by_key
    from public.payments
    where organization_id = p_organization_id
      and idempotency_key = v_clean_key
    limit 1;

    if found then
      if p_id is not null and v_existing_by_key = p_id then
        return v_existing_by_key;
      end if;
      raise exception 'Duplicate payment submission blocked. This transaction was already recorded.';
    end if;
  end if;

  if coalesce(p_payment_date, current_date) = current_date then
    v_payment_ts := now();
  else
    v_payment_ts := (p_payment_date::text || 'T12:00:00Z')::timestamptz;
  end if;

  insert into public.payments (
    id,
    organization_id,
    member_id,
    membership_id,
    amount,
    payment_date,
    payment_method,
    reference_number,
    payment_status,
    notes,
    idempotency_key,
    created_by,
    created_by_device
  )
  values (
    coalesce(p_id, gen_random_uuid()),
    p_organization_id,
    p_member_id,
    p_membership_id,
    p_amount,
    v_payment_ts,
    p_payment_method,
    nullif(trim(coalesce(p_reference_number, '')), ''),
    p_payment_status,
    nullif(trim(coalesce(p_notes, '')), ''),
    v_clean_key,
    auth.uid(),
    v_clean_device
  )
  returning id, receipt_number into v_payment_id, v_receipt_number;

  insert into public.activity_logs (
    organization_id,
    user_id,
    action,
    entity_type,
    entity_id,
    description,
    metadata,
    created_by_device
  )
  values (
    p_organization_id,
    auth.uid(),
    'payment_recorded',
    'payment',
    v_payment_id,
    format('Recorded %s payment %s of %s via %s', p_payment_status, v_receipt_number, p_amount, p_payment_method),
    jsonb_build_object(
      'member_id', p_member_id,
      'membership_id', p_membership_id,
      'receipt_number', v_receipt_number,
      'amount', p_amount,
      'payment_method', p_payment_method,
      'payment_status', p_payment_status
    ),
    v_clean_device
  );

  return v_payment_id;
end;
$$;

-- 4c. check_in_member with idempotent offline UUID, timestamp & date
drop function if exists public.check_in_member(
  uuid, uuid, text, boolean, text, text
);

create or replace function public.check_in_member(
  p_organization_id uuid,
  p_member_id uuid,
  p_notes text default null,
  p_is_override boolean default false,
  p_override_reason text default null,
  p_check_in_method text default 'manual',
  p_id uuid default null,
  p_check_in_time timestamptz default null,
  p_attendance_date date default null,
  p_created_by_device text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attendance_id uuid;
  v_member_name text;
  v_member_code text;
  v_clean_method text := coalesce(nullif(trim(p_check_in_method), ''), 'manual');
  v_clean_device text := nullif(trim(coalesce(p_created_by_device, '')), '');
  v_att_date date := coalesce(p_attendance_date, current_date);
  v_check_in_ts timestamptz := coalesce(p_check_in_time, now());
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized organization access.';
  end if;

  if p_id is not null then
    select id into v_attendance_id
    from public.attendance
    where id = p_id
      and organization_id = p_organization_id
    limit 1;

    if found then
      return v_attendance_id;
    end if;
  end if;

  select full_name, member_code into v_member_name, v_member_code
  from public.gym_members
  where id = p_member_id
    and organization_id = p_organization_id
    and deleted_at is null;

  if not found then
    raise exception 'Active gym member not found for this organization.';
  end if;

  if exists (
    select 1
    from public.attendance
    where organization_id = p_organization_id
      and member_id = p_member_id
      and attendance_date = v_att_date
      and check_out_time is null
  ) then
    raise exception 'Member already has an open check-in session today.';
  end if;

  insert into public.attendance (
    id,
    organization_id,
    member_id,
    attendance_date,
    check_in_time,
    notes,
    check_in_method,
    is_override,
    override_reason,
    created_by,
    created_by_device
  )
  values (
    coalesce(p_id, gen_random_uuid()),
    p_organization_id,
    p_member_id,
    v_att_date,
    v_check_in_ts,
    nullif(trim(coalesce(p_notes, '')), ''),
    v_clean_method,
    coalesce(p_is_override, false),
    nullif(trim(coalesce(p_override_reason, '')), ''),
    auth.uid(),
    v_clean_device
  )
  returning id into v_attendance_id;

  insert into public.activity_logs (
    organization_id,
    user_id,
    action,
    entity_type,
    entity_id,
    description,
    metadata,
    created_by_device
  )
  values (
    p_organization_id,
    auth.uid(),
    'member_checked_in',
    'attendance',
    v_attendance_id,
    format(
      'Checked in %s (%s)%s',
      v_member_name,
      coalesce(v_member_code, 'Member'),
      case when coalesce(p_is_override, false) then ' [EXPIRY OVERRIDE]' else '' end
    ),
    jsonb_build_object(
      'member_id', p_member_id,
      'attendance_date', v_att_date,
      'check_in_method', v_clean_method,
      'is_override', coalesce(p_is_override, false),
      'override_reason', p_override_reason
    ),
    v_clean_device
  );

  return v_attendance_id;
end;
$$;

-- 4d. check_in_trainer with idempotent offline UUID, timestamp & date
drop function if exists public.check_in_trainer(uuid, uuid, text);

create or replace function public.check_in_trainer(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_notes text default null,
  p_id uuid default null,
  p_check_in_time timestamptz default null,
  p_attendance_date date default null,
  p_created_by_device text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trainer public.trainers%rowtype;
  v_att_id uuid;
  v_user_id uuid;
  v_clean_device text := nullif(trim(coalesce(p_created_by_device, '')), '');
  v_att_date date := coalesce(p_attendance_date, current_date);
  v_check_in_ts timestamptz := coalesce(p_check_in_time, now());
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized. Only gym owners can mark trainer attendance.';
  end if;

  if p_id is not null then
    select id into v_att_id
    from public.trainer_attendance
    where id = p_id
      and organization_id = p_organization_id
    limit 1;

    if found then
      return v_att_id;
    end if;
  end if;

  select * into v_trainer
  from public.trainers
  where id = p_trainer_id
    and organization_id = p_organization_id;

  if not found then
    raise exception 'Trainer not found for this organization.';
  end if;

  if v_trainer.status = 'inactive' then
    raise exception 'Cannot check in an inactive trainer. Please reactivate their account first.';
  end if;

  if exists (
    select 1
    from public.trainer_attendance
    where organization_id = p_organization_id
      and trainer_id = p_trainer_id
      and attendance_date = v_att_date
      and check_out_time is null
  ) then
    raise exception 'DUPLICATE_OPEN_SESSION: Trainer already has an active open session today.';
  end if;

  v_user_id := auth.uid();

  insert into public.trainer_attendance (
    id,
    organization_id,
    trainer_id,
    attendance_date,
    check_in_time,
    notes,
    created_by_device
  )
  values (
    coalesce(p_id, gen_random_uuid()),
    p_organization_id,
    p_trainer_id,
    v_att_date,
    v_check_in_ts,
    nullif(trim(p_notes), ''),
    v_clean_device
  )
  returning id into v_att_id;

  insert into public.activity_logs (
    organization_id,
    user_id,
    action,
    entity_type,
    entity_id,
    description,
    metadata,
    created_by_device
  )
  values (
    p_organization_id,
    v_user_id,
    'trainer_check_in',
    'trainer_attendance',
    v_att_id,
    'Checked in trainer ' || v_trainer.full_name,
    jsonb_build_object(
      'trainer_id', p_trainer_id,
      'trainer_name', v_trainer.full_name
    ),
    v_clean_device
  );

  return v_att_id;
end;
$$;

-- 4e. record_trainer_salary_payment with idempotent offline UUID & linked expense UUID
drop function if exists public.record_trainer_salary_payment(
  uuid, uuid, numeric, date, text, text, text
);

create or replace function public.record_trainer_salary_payment(
  p_organization_id uuid,
  p_trainer_id uuid,
  p_amount numeric,
  p_payment_date date,
  p_payment_period text,
  p_payment_method text default 'bank_transfer',
  p_notes text default null,
  p_id uuid default null,
  p_expense_id uuid default null,
  p_created_by_device text default null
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
  v_clean_device text := nullif(trim(coalesce(p_created_by_device, '')), '');
begin
  if not public.is_org_owner(p_organization_id) then
    raise exception 'Unauthorized. Only gym owners can disburse trainer salaries.';
  end if;

  if p_id is not null then
    select id into v_payment_id
    from public.trainer_salary_payments
    where id = p_id
      and organization_id = p_organization_id
    limit 1;

    if found then
      return v_payment_id;
    end if;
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
    id,
    organization_id,
    trainer_id,
    amount,
    payment_date,
    payment_period,
    payment_method,
    notes,
    created_by_device
  )
  values (
    coalesce(p_id, gen_random_uuid()),
    p_organization_id,
    p_trainer_id,
    p_amount,
    p_payment_date,
    trim(p_payment_period),
    p_payment_method,
    nullif(trim(p_notes), ''),
    v_clean_device
  )
  returning id into v_payment_id;

  perform set_config('app.allow_salary_expense_sync', 'on', true);

  insert into public.expenses (
    id,
    organization_id,
    category,
    title,
    description,
    amount,
    expense_date,
    payment_method,
    source_salary_payment_id,
    created_by_device
  )
  values (
    coalesce(p_expense_id, gen_random_uuid()),
    p_organization_id,
    'salaries',
    'Trainer Salary: ' || v_trainer.full_name,
    'Payroll for ' || trim(p_payment_period) || coalesce(' - ' || trim(p_notes), ''),
    p_amount,
    p_payment_date,
    p_payment_method,
    v_payment_id,
    v_clean_device
  )
  on conflict (organization_id, source_salary_payment_id) where source_salary_payment_id is not null do nothing;

  insert into public.activity_logs (
    organization_id,
    user_id,
    action,
    entity_type,
    entity_id,
    description,
    metadata,
    created_by_device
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
    ),
    v_clean_device
  );

  return v_payment_id;
end;
$$;

-- Lock down updated RPC signatures to authenticated & service_role only
do $$
declare
  fn_sig text;
  fn_list text[] := array[
    'public.create_or_renew_membership(uuid, uuid, uuid, date, numeric, text, numeric, date, uuid, uuid, text)',
    'public.record_membership_payment(uuid, uuid, uuid, numeric, text, date, text, text, text, text, uuid, text)',
    'public.check_in_member(uuid, uuid, text, boolean, text, text, uuid, timestamptz, date, text)',
    'public.check_in_trainer(uuid, uuid, text, uuid, timestamptz, date, text)',
    'public.record_trainer_salary_payment(uuid, uuid, numeric, date, text, text, text, uuid, uuid, text)'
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

-- ----------------------------------------------------------------------------
-- 5. Supabase Realtime Publication & Replica Identity Setup
-- Keeps existing publication intact and keeps all RLS policies enabled.
-- ----------------------------------------------------------------------------
alter table public.organizations replica identity full;
alter table public.organization_settings replica identity full;
alter table public.gym_members replica identity full;
alter table public.membership_plans replica identity full;
alter table public.memberships replica identity full;
alter table public.payments replica identity full;
alter table public.attendance replica identity full;
alter table public.trainers replica identity full;
alter table public.trainer_member_assignments replica identity full;
alter table public.trainer_attendance replica identity full;
alter table public.trainer_salary_payments replica identity full;
alter table public.expenses replica identity full;
alter table public.notifications replica identity full;
alter table public.activity_logs replica identity full;

do $$
declare
  tbl text;
  realtime_tables text[] := array[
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
    'activity_logs'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array realtime_tables loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end;
$$;

-- >>> END supabase/migrations/0010_local_first_realtime_sync.sql <<<

