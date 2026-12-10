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
