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
