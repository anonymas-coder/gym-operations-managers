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
