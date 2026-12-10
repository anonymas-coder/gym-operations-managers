import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRouteAccess } from './authGuard';
import type { OrganizationMembershipRecord } from '../../core/types/database';

const SAMPLE_ORG = {
  id: 'org-1',
  name: 'Iron Peak',
  slug: 'iron-peak',
  industry_type: 'gym' as const,
  contact_number: '+1 555 0100',
  email: 'owner@ironpeak.com',
  address: null,
  logo_url: null,
  currency: 'USD',
  timezone: 'UTC',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const OWNER_MEMBERSHIP: OrganizationMembershipRecord = {
  id: 'mem-1',
  organization_id: 'org-1',
  user_id: 'user-1',
  role: 'owner',
  created_at: '2026-01-01T00:00:00Z',
  organization: SAMPLE_ORG,
};

test('evaluateRouteAccess blocks unauthenticated users and redirects to login', () => {
  const decision = evaluateRouteAccess({
    isLoading: false,
    isLoadingOrganizations: false,
    hasSession: false,
    isPasswordRecoveryMode: false,
    memberships: [],
    activeOrganizationId: null,
  });
  assert.equal(decision, 'redirect_login');
});

test('evaluateRouteAccess routes recovery sessions to password reset', () => {
  const decision = evaluateRouteAccess({
    isLoading: false,
    isLoadingOrganizations: false,
    hasSession: true,
    isPasswordRecoveryMode: true,
    memberships: [OWNER_MEMBERSHIP],
    activeOrganizationId: 'org-1',
  });
  assert.equal(decision, 'redirect_recovery');
});

test('evaluateRouteAccess rejects non-owner memberships as unauthorized', () => {
  const decision = evaluateRouteAccess({
    isLoading: false,
    isLoadingOrganizations: false,
    hasSession: true,
    isPasswordRecoveryMode: false,
    memberships: [{ ...OWNER_MEMBERSHIP, role: 'trainer' }],
    activeOrganizationId: 'org-1',
  });
  assert.equal(decision, 'unauthorized');
});

test('evaluateRouteAccess sends authenticated users with no orgs to onboarding', () => {
  const decision = evaluateRouteAccess({
    isLoading: false,
    isLoadingOrganizations: false,
    hasSession: true,
    isPasswordRecoveryMode: false,
    memberships: [],
    activeOrganizationId: null,
  });
  assert.equal(decision, 'onboarding');
});

test('evaluateRouteAccess permits authorized owner memberships only', () => {
  const decision = evaluateRouteAccess({
    isLoading: false,
    isLoadingOrganizations: false,
    hasSession: true,
    isPasswordRecoveryMode: false,
    memberships: [OWNER_MEMBERSHIP],
    activeOrganizationId: 'org-1',
  });
  assert.equal(decision, 'authorized');
});
