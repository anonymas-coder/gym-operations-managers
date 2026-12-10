import 'dotenv/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

interface TestOutcome {
  name: string;
  passed: boolean;
  detail: string;
}

async function resolvePublicSupabaseConfig(): Promise<{
  supabaseUrl: string;
  supabasePublishableKey: string;
}> {
  const envUrl =
    process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const envKey =
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (envUrl && envKey) {
    return { supabaseUrl: envUrl, supabasePublishableKey: envKey };
  }

  const res = await fetch('http://localhost:3000/api/public-config');
  if (!res.ok) {
    throw new Error(`Unable to fetch /api/public-config (HTTP ${res.status})`);
  }
  const cfg = (await res.json()) as {
    supabaseUrl?: string | null;
    supabasePublishableKey?: string | null;
  };
  if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    throw new Error('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not configured.');
  }
  return {
    supabaseUrl: cfg.supabaseUrl,
    supabasePublishableKey: cfg.supabasePublishableKey,
  };
}

function makeClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function runAnonChecks(
  sb: SupabaseClient,
  results: TestOutcome[]
): Promise<void> {
  const tables = [
    'organizations',
    'profiles',
    'organization_memberships',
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
    'activity_logs',
  ];

  for (const t of tables) {
    const res = await sb.from(t).select('*', { count: 'exact', head: true });
    results.push({
      name: `Anon SELECT ${t} returns 0 rows / denied`,
      passed: Boolean(res.error) || res.count === 0,
      detail: res.error ? `Denied: ${res.error.message}` : `count=${res.count}`,
    });
  }

  const insOrg = await sb.from('organizations').insert({
    name: 'Anon Probe Org',
    currency: 'USD',
    timezone: 'UTC',
  });
  results.push({
    name: 'Anon INSERT organizations rejected',
    passed: Boolean(insOrg.error),
    detail: insOrg.error?.message || 'Unexpectedly allowed',
  });

  const insMem = await sb.from('gym_members').insert({
    organization_id: '00000000-0000-0000-0000-000000000000',
    full_name: 'Anon Probe Member',
    phone: '+15550000000',
  });
  results.push({
    name: 'Anon INSERT gym_members rejected',
    passed: Boolean(insMem.error),
    detail: insMem.error?.message || 'Unexpectedly allowed',
  });

  const rpcProbe = await sb.rpc('get_gym_dashboard_metrics', {
    p_organization_id: '00000000-0000-0000-0000-000000000000',
  });
  results.push({
    name: 'Anon RPC get_gym_dashboard_metrics rejected',
    passed: Boolean(rpcProbe.error),
    detail: rpcProbe.error?.message || 'Unexpectedly allowed',
  });

  const dummyPng = new Blob(
    [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])],
    { type: 'image/png' }
  );
  for (const bucket of [
    'gym-member-photos',
    'gym-trainer-photos',
    'gym-receipts',
    'organization-logos',
  ]) {
    const up = await sb.storage
      .from(bucket)
      .upload('00000000-0000-0000-0000-000000000000/probe.png', dummyPng);
    results.push({
      name: `Anon Storage INSERT ${bucket} rejected`,
      passed: Boolean(up.error),
      detail: up.error?.message || 'Unexpectedly allowed',
    });
  }
}

async function runTwoOwnerChecks(
  url: string,
  key: string,
  results: TestOutcome[]
): Promise<void> {
  const emailA = process.env.TEST_OWNER_A_EMAIL?.trim();
  const passA = process.env.TEST_OWNER_A_PASSWORD;
  const emailB = process.env.TEST_OWNER_B_EMAIL?.trim();
  const passB = process.env.TEST_OWNER_B_PASSWORD;

  if (!emailA || !passA || !emailB || !passB) {
    console.log(
      '\nSkipping live authenticated two-owner checks: set TEST_OWNER_A_EMAIL, TEST_OWNER_A_PASSWORD, TEST_OWNER_B_EMAIL, TEST_OWNER_B_PASSWORD to run them against live accounts.'
    );
    return;
  }

  const clientA = makeClient(url, key);
  const clientB = makeClient(url, key);

  const authA = await clientA.auth.signInWithPassword({ email: emailA, password: passA });
  const authB = await clientB.auth.signInWithPassword({ email: emailB, password: passB });

  if (authA.error || !authA.data.user || authB.error || !authB.data.user) {
    throw new Error(
      `Failed to sign in both owner accounts: ${authA.error?.message || authB.error?.message}`
    );
  }

  const orgResA = await clientA
    .from('organization_memberships')
    .select('organization_id')
    .eq('user_id', authA.data.user.id)
    .eq('role', 'owner')
    .limit(1)
    .single();

  const orgResB = await clientB
    .from('organization_memberships')
    .select('organization_id')
    .eq('user_id', authB.data.user.id)
    .eq('role', 'owner')
    .limit(1)
    .single();

  const orgA = orgResA.data?.organization_id as string;
  const orgB = orgResB.data?.organization_id as string;
  if (!orgA || !orgB || orgA === orgB) {
    throw new Error('Owner A and Owner B must belong to two distinct organizations.');
  }

  // Create a temporary member in Org A (soft-deleted or left clean after test)
  const testPhone = `+1555${Date.now().toString().slice(-7)}`;
  const { data: createdMemberA, error: createErrA } = await clientA
    .from('gym_members')
    .insert({
      organization_id: orgA,
      full_name: 'RLS Isolation Test Member',
      phone: testPhone,
    })
    .select('id')
    .single();

  results.push({
    name: 'Owner A can INSERT member into Org A',
    passed: Boolean(createdMemberA?.id) && !createErrA,
    detail: createErrA?.message || `Created member ${createdMemberA?.id}`,
  });

  if (createdMemberA?.id) {
    // Owner B SELECT Org A member
    const selB = await clientB
      .from('gym_members')
      .select('id')
      .eq('id', createdMemberA.id);
    results.push({
      name: 'Owner B cannot SELECT Owner A member',
      passed: !selB.error && (selB.data?.length ?? 0) === 0,
      detail: `rows=${selB.data?.length ?? 0}`,
    });

    // Owner B UPDATE Owner A member
    const updB = await clientB
      .from('gym_members')
      .update({ full_name: 'Cross-Tenant Tamper' })
      .eq('id', createdMemberA.id)
      .select('id');
    results.push({
      name: 'Owner B cannot UPDATE Owner A member',
      passed: (updB.data?.length ?? 0) === 0,
      detail: updB.error?.message || `updated=${updB.data?.length ?? 0}`,
    });

    // Owner A tries to mutate organization_id to Org B
    const mutOrg = await clientA
      .from('gym_members')
      .update({ organization_id: orgB })
      .eq('id', createdMemberA.id);
    results.push({
      name: 'Owner A cannot change organization_id to Org B',
      passed: Boolean(mutOrg.error),
      detail: mutOrg.error?.message || 'Unexpectedly allowed',
    });

    // Clean up test member via soft delete RPC
    await clientA.rpc('soft_delete_gym_member', {
      p_organization_id: orgA,
      p_member_id: createdMemberA.id,
    });
  }

  // Owner B INSERT into Org A
  const crossIns = await clientB.from('expenses').insert({
    organization_id: orgA,
    category: 'other',
    title: 'Cross Tenant Probe',
    amount: 100,
    expense_date: '2026-12-10',
    payment_method: 'cash',
  });
  results.push({
    name: 'Owner B cannot INSERT expense into Org A',
    passed: Boolean(crossIns.error),
    detail: crossIns.error?.message || 'Unexpectedly allowed',
  });

  // Owner B role promotion / joining Org A
  const roleEsc = await clientB.from('organization_memberships').insert({
    organization_id: orgA,
    user_id: authB.data.user.id,
    role: 'owner',
  });
  results.push({
    name: 'Owner B cannot INSERT self as owner of Org A',
    passed: Boolean(roleEsc.error),
    detail: roleEsc.error?.message || 'Unexpectedly allowed',
  });

  // Owner B storage upload into Org A folder
  const dummyPng = new Blob(
    [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])],
    { type: 'image/png' }
  );
  const storageCross = await clientB.storage
    .from('gym-member-photos')
    .upload(`${orgA}/cross-tenant/probe.png`, dummyPng);
  results.push({
    name: 'Owner B cannot upload into Org A storage prefix',
    passed: Boolean(storageCross.error),
    detail: storageCross.error?.message || 'Unexpectedly allowed',
  });
}

async function main() {
  const { supabaseUrl, supabasePublishableKey } = await resolvePublicSupabaseConfig();
  const anonClient = makeClient(supabaseUrl, supabasePublishableKey);
  const results: TestOutcome[] = [];

  await runAnonChecks(anonClient, results);
  await runTwoOwnerChecks(supabaseUrl, supabasePublishableKey, results);

  let failed = 0;
  for (const r of results) {
    console.log(`[${r.passed ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
    if (!r.passed) failed += 1;
  }

  console.log(`\nSummary: ${results.length - failed}/${results.length} checks passed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
