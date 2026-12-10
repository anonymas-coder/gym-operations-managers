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
