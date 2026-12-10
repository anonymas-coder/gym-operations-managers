import { getSupabaseClient } from '../supabase/client';
import type {
  IndustryType,
  OrganizationMembershipRecord,
  OrganizationRecord,
} from '../types/database';
import type { ServiceResult } from '../types/platform';
import {
  errorResult,
  normalizePostgrestError,
  okResult,
} from './baseRepository';
import { validateRequiredText, validateSlug } from '../validation/validators';

export interface CreateOrganizationPayload {
  name: string;
  slug: string;
  industryType?: IndustryType;
  currency?: string;
  timezone?: string;
  contactNumber?: string;
  email?: string;
  address?: string;
}

export const organizationService = {
  async listUserOrganizations(
    userId: string
  ): Promise<ServiceResult<OrganizationMembershipRecord[]>> {
    const client = getSupabaseClient();
    if (!client) {
      return errorResult(
        'SUPABASE_NOT_CONFIGURED',
        'Supabase is not configured.'
      );
    }

    const { data, error } = await client
      .from('organization_memberships')
      .select(
        `
        id,
        organization_id,
        user_id,
        role,
        created_at,
        organization:organizations (*)
      `
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: true });

    if (error) {
      const normalized = normalizePostgrestError(
        error,
        'Failed to load organization memberships.'
      );
      return errorResult(normalized.code, normalized.message, normalized.details);
    }

    const records = ((data ?? []) as unknown[]).map((row) => {
      const typed = row as Record<string, unknown>;
      return {
        ...typed,
        organization: Array.isArray(typed.organization)
          ? typed.organization[0]
          : typed.organization,
      } as OrganizationMembershipRecord;
    });

    return okResult(records);
  },

  async createOrganizationWithOwner(
    payload: CreateOrganizationPayload
  ): Promise<ServiceResult<OrganizationRecord>> {
    const nameCheck = validateRequiredText(payload.name, 'Gym Name');
    if (!nameCheck.valid) {
      return errorResult('VALIDATION_ERROR', nameCheck.error ?? 'Invalid name.');
    }

    const slugCheck = validateSlug(payload.slug);
    if (!slugCheck.valid) {
      return errorResult('VALIDATION_ERROR', slugCheck.error ?? 'Invalid slug.');
    }

    const client = getSupabaseClient();
    if (!client) {
      return errorResult(
        'SUPABASE_NOT_CONFIGURED',
        'Supabase is not configured.'
      );
    }

    const { data: orgId, error: rpcError } = await client.rpc(
      'create_organization_with_owner',
      {
        p_name: payload.name.trim(),
        p_slug: payload.slug.trim().toLowerCase(),
        p_industry_type: payload.industryType ?? 'gym',
        p_currency: (payload.currency ?? 'USD').toUpperCase(),
        p_timezone: payload.timezone ?? 'UTC',
        p_contact_number: payload.contactNumber?.trim() || null,
        p_email: payload.email?.trim() || null,
        p_address: payload.address?.trim() || null,
      }
    );

    if (rpcError || !orgId) {
      const normalized = normalizePostgrestError(
        rpcError,
        'Failed to provision organization.'
      );
      return errorResult(normalized.code, normalized.message, normalized.details);
    }

    const { data: org, error: fetchError } = await client
      .from('organizations')
      .select('*')
      .eq('id', orgId)
      .single();

    if (fetchError || !org) {
      const normalized = normalizePostgrestError(
        fetchError,
        'Organization created, but record could not be fetched.'
      );
      return errorResult(normalized.code, normalized.message, normalized.details);
    }

    return okResult(org as OrganizationRecord);
  },
};
