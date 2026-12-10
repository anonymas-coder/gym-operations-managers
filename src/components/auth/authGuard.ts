import type { OrganizationMembershipRecord } from '../../core/types/database';

export type RouteAccessDecision =
  | 'loading'
  | 'redirect_login'
  | 'redirect_recovery'
  | 'onboarding'
  | 'unauthorized'
  | 'authorized';

export interface RouteAccessInput {
  isLoading: boolean;
  isLoadingOrganizations: boolean;
  hasSession: boolean;
  isPasswordRecoveryMode: boolean;
  memberships: OrganizationMembershipRecord[];
  activeOrganizationId: string | null;
}

export function evaluateRouteAccess(
  input: RouteAccessInput
): RouteAccessDecision {
  if (input.isLoading || (input.hasSession && input.isLoadingOrganizations)) {
    return 'loading';
  }

  if (input.isPasswordRecoveryMode) {
    return 'redirect_recovery';
  }

  if (!input.hasSession) {
    return 'redirect_login';
  }

  if (input.memberships.length === 0) {
    return 'onboarding';
  }

  const authorizedMembership = input.memberships.find(
    (m) =>
      m.role === 'owner' &&
      Boolean(m.organization) &&
      (!input.activeOrganizationId ||
        m.organization_id === input.activeOrganizationId)
  );

  if (!authorizedMembership) {
    return 'unauthorized';
  }

  return 'authorized';
}
