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
