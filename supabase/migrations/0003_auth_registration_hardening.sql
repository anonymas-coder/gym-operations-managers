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
