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
