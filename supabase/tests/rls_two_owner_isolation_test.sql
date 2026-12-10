-- ============================================================================
-- AtlasGym Two-Owner RLS & Security Isolation Verification Suite
-- Run in Supabase SQL Editor after applying migrations 0001 through 0009.
-- Executes inside a transaction and rolls back cleanly so zero test data persists.
-- ============================================================================

begin;

do $$
declare
  v_owner_a uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_staff_a uuid := gen_random_uuid();
  v_org_a uuid;
  v_org_b uuid;
  v_member_a uuid;
  v_plan_a uuid;
  v_membership_a uuid;
  v_payment_a uuid;
  v_trainer_a uuid;
  v_salary_a uuid;
  v_expense_manual_a uuid;
  v_expense_salary_a uuid;
  v_count integer;
  v_err_caught boolean;
begin
  -- 1. Seed two synthetic auth.users + profiles + organizations + non-owner staff user
  insert into auth.users (id, email, raw_user_meta_data, aud, role)
  values
    (v_owner_a, 'rls-owner-a-' || substr(v_owner_a::text, 1, 8) || '@example.test', '{"full_name":"Owner A"}'::jsonb, 'authenticated', 'authenticated'),
    (v_owner_b, 'rls-owner-b-' || substr(v_owner_b::text, 1, 8) || '@example.test', '{"full_name":"Owner B"}'::jsonb, 'authenticated', 'authenticated'),
    (v_staff_a, 'rls-staff-a-' || substr(v_staff_a::text, 1, 8) || '@example.test', '{"full_name":"Staff A"}'::jsonb, 'authenticated', 'authenticated');

  -- Switch session to Owner A and create Org A + baseline records
  perform set_config('request.jwt.claim.sub', v_owner_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;

  v_org_a := public.create_organization_with_owner('Org Alpha', 'org-alpha-' || substr(v_owner_a::text, 1, 6));

  insert into public.gym_members (organization_id, full_name, phone)
  values (v_org_a, 'Alice Member', '+15551110001')
  returning id into v_member_a;

  insert into public.membership_plans (organization_id, plan_name, duration_days, price)
  values (v_org_a, 'Alpha Monthly', 30, 5000)
  returning id into v_plan_a;

  v_membership_a := public.create_or_renew_membership(v_org_a, v_member_a, v_plan_a, current_date, 0, null);
  v_payment_a := public.record_membership_payment(v_org_a, v_member_a, v_membership_a, 2000, 'cash', current_date, 'completed', null, null, 'rls-test-key-1');

  insert into public.trainers (organization_id, full_name, phone, salary_type, salary_amount)
  values (v_org_a, 'Coach Alpha', '+15551110002', 'fixed', 30000)
  returning id into v_trainer_a;

  v_salary_a := public.record_trainer_salary_payment(v_org_a, v_trainer_a, 30000, current_date, 'Dec 2026', 'bank_transfer', null);

  insert into public.expenses (organization_id, category, title, amount, expense_date, payment_method)
  values (v_org_a, 'utilities', 'Power Bill', 4500, current_date, 'cash')
  returning id into v_expense_manual_a;

  select id into v_expense_salary_a
  from public.expenses
  where organization_id = v_org_a and source_salary_payment_id = v_salary_a;

  -- Switch session to Owner B and create Org B
  reset role;
  perform set_config('request.jwt.claim.sub', v_owner_b::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;

  v_org_b := public.create_organization_with_owner('Org Beta', 'org-beta-' || substr(v_owner_b::text, 1, 6));

  -- --------------------------------------------------------------------------
  -- TEST A: Owner B cannot SELECT Owner A records across any table or view
  -- --------------------------------------------------------------------------
  select count(*) into v_count from public.organizations where id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A organization row.'; end if;

  select count(*) into v_count from public.gym_members where organization_id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A gym_members.'; end if;

  select count(*) into v_count from public.memberships where organization_id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A memberships.'; end if;

  select count(*) into v_count from public.membership_balances where organization_id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A membership_balances view.'; end if;

  select count(*) into v_count from public.payments where organization_id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A payments.'; end if;

  select count(*) into v_count from public.expenses where organization_id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A expenses.'; end if;

  select count(*) into v_count from public.trainer_salary_payments where organization_id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B selected Org A trainer_salary_payments.'; end if;

  -- --------------------------------------------------------------------------
  -- TEST B: Owner B cannot INSERT into Org A
  -- --------------------------------------------------------------------------
  v_err_caught := false;
  begin
    insert into public.gym_members (organization_id, full_name, phone)
    values (v_org_a, 'Cross Tenant', '+15559990001');
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: Owner B inserted into Org A gym_members.'; end if;

  v_err_caught := false;
  begin
    insert into public.expenses (organization_id, category, title, amount, expense_date, payment_method)
    values (v_org_a, 'other', 'Cross Tenant Expense', 500, current_date, 'cash');
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: Owner B inserted into Org A expenses.'; end if;

  -- --------------------------------------------------------------------------
  -- TEST C: Owner B cannot UPDATE or DELETE Org A records
  -- --------------------------------------------------------------------------
  update public.gym_members set full_name = 'Tampered' where id = v_member_a;
  get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B updated Org A member.'; end if;

  delete from public.expenses where id = v_expense_manual_a;
  get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'RLS FAIL: Owner B deleted Org A expense.'; end if;

  -- --------------------------------------------------------------------------
  -- TEST D: Owner B cannot call Org A RPCs
  -- --------------------------------------------------------------------------
  v_err_caught := false;
  begin
    perform public.get_gym_dashboard_metrics(v_org_a);
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: Owner B called Org A dashboard RPC.'; end if;

  -- --------------------------------------------------------------------------
  -- TEST E: Role escalation & organization_id tampering blocked
  -- --------------------------------------------------------------------------
  v_err_caught := false;
  begin
    insert into public.organization_memberships (organization_id, user_id, role)
    values (v_org_a, v_owner_b, 'owner');
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: Owner B added self to Org A.'; end if;

  v_err_caught := false;
  begin
    update public.organization_memberships
    set role = 'manager'
    where organization_id = v_org_b and user_id = v_owner_b;
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: Owner B mutated own membership role.'; end if;

  -- Owner A cannot change organization_id on existing records to Org B (even if somehow authorized)
  reset role;
  perform set_config('request.jwt.claim.sub', v_owner_a::text, true);
  set local role authenticated;

  v_err_caught := false;
  begin
    update public.gym_members set organization_id = v_org_b where id = v_member_a;
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: organization_id was mutable on gym_members.'; end if;

  -- --------------------------------------------------------------------------
  -- TEST F: Financial protection (Payments & Salary-Synced Expenses immutable)
  -- --------------------------------------------------------------------------
  v_err_caught := false;
  begin
    update public.payments set amount = 1 where id = v_payment_a;
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'SECURITY FAIL: Payment amount was mutable.'; end if;

  delete from public.expenses where id = v_expense_salary_a;
  get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'SECURITY FAIL: Salary-synced expense was deleted directly.'; end if;

  -- Non-owner staff user cannot access Org A
  reset role;
  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_org_a, v_staff_a, 'trainer');

  perform set_config('request.jwt.claim.sub', v_staff_a::text, true);
  set local role authenticated;

  select count(*) into v_count from public.organizations where id = v_org_a;
  if v_count <> 0 then raise exception 'RLS FAIL: Non-owner trainer accessed organizations.'; end if;

  v_err_caught := false;
  begin
    update public.organization_memberships set role = 'owner' where user_id = v_staff_a;
  exception when others then
    v_err_caught := true;
  end;
  if not v_err_caught then raise exception 'RLS FAIL: Non-owner promoted self to owner.'; end if;

  reset role;
  raise notice 'ALL TWO-OWNER RLS, IMMUTABILITY, ROLE ESCALATION & FINANCIAL SECURITY TESTS PASSED.';
end;
$$;

rollback;
