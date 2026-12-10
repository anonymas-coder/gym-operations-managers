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
