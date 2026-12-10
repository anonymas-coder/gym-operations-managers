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
