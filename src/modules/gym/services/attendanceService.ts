import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import { getMemberPhotoSignedUrls, getMemberPhotoSignedUrl } from '../../../core/services/storageService';
import type {
  AttendanceRecord,
  GymMemberRecord,
  MembershipRecord,
  MembershipStatus,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import {
  computeMembershipStatus,
  deriveMemberEffectiveStatus,
  getTodayIsoDate,
  pickCurrentMembership,
  type MemberEffectiveStatus,
} from '../utils/membershipCalculations';
import {
  calculateSessionMinutes,
  formatDurationFromMinutes,
  type AttendanceItemWithMember,
} from '../utils/attendanceCalculations';
import { mapGymDatabaseError } from './errorMapper';

export interface CheckInPayload {
  member_id: string;
  check_in_method?: string;
  notes?: string | null;
  is_override?: boolean;
  override_reason?: string | null;
}

export interface MemberCheckInProfile {
  member: GymMemberRecord;
  photoSignedUrl: string | null;
  effectiveStatus: MemberEffectiveStatus;
  currentMembership: MembershipRecord | null;
  membershipStatus: MembershipStatus | null;
  isExpired: boolean;
  activeTodaySession: AttendanceRecord | null;
}

export function createAttendanceService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.'),
      };
    }
    const client = resolveClient();
    if (!client) {
      return {
        error: errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase client is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.'
        ),
      };
    }
    return { client };
  }

  return {
    async listAttendance(
      organizationId: string,
      filter?: {
        dateFrom?: string;
        dateTo?: string;
        memberId?: string;
        openOnly?: boolean;
      }
    ): Promise<ServiceResult<AttendanceItemWithMember[]>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      let query = client
        .from('attendance')
        .select('*')
        .eq('organization_id', organizationId)
        .order('attendance_date', { ascending: false })
        .order('check_in_time', { ascending: false });

      if (filter?.dateFrom) {
        query = query.gte('attendance_date', filter.dateFrom);
      }
      if (filter?.dateTo) {
        query = query.lte('attendance_date', filter.dateTo);
      }
      if (filter?.memberId) {
        query = query.eq('member_id', filter.memberId);
      }
      if (filter?.openOnly) {
        query = query.is('check_out_time', null);
      }

      const [attendanceRes, membersRes] = await Promise.all([
        query,
        client
          .from('gym_members')
          .select('id, member_code, full_name, phone, photo_url')
          .eq('organization_id', organizationId),
      ]);

      if (attendanceRes.error) {
        const mapped = mapGymDatabaseError(attendanceRes.error, 'Failed to load attendance records.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membersRes.error) {
        const mapped = mapGymDatabaseError(membersRes.error, 'Failed to load member records.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const rawRecords = (attendanceRes.data ?? []) as AttendanceRecord[];
      const rawMembers = (membersRes.data ?? []) as Array<
        Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone' | 'photo_url'>
      >;

      const membersLookup = new Map<
        string,
        Pick<GymMemberRecord, 'id' | 'member_code' | 'full_name' | 'phone' | 'photo_url'>
      >();
      for (const m of rawMembers) {
        membersLookup.set(m.id, m);
      }

      const signedUrls = await getMemberPhotoSignedUrls(
        client,
        rawMembers.map((m) => m.photo_url)
      );

      const now = new Date();
      const items: AttendanceItemWithMember[] = rawRecords.map((r) => {
        const member = membersLookup.get(r.member_id);
        const isActiveSession = !r.check_out_time;
        const durationMins = calculateSessionMinutes(r.check_in_time, r.check_out_time, now);
        const durationFormatted = isActiveSession
          ? `Active (${formatDurationFromMinutes(durationMins)})`
          : formatDurationFromMinutes(durationMins);

        return {
          ...r,
          memberName: member?.full_name ?? 'Archived Member',
          memberCode: member?.member_code ?? null,
          memberPhone: member?.phone ?? '',
          photoUrl: member?.photo_url ?? null,
          photoSignedUrl: member?.photo_url ? signedUrls[member.photo_url] ?? null : null,
          durationFormatted,
          durationMinutes: durationMins,
          isActiveSession,
        };
      });

      return okResult(items);
    },

    async checkIn(
      organizationId: string,
      payload: CheckInPayload
    ): Promise<ServiceResult<string>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const memberCheck = validateUuid(payload.member_id);
      if (!memberCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', 'Please select a valid member.');
      }

      const { data, error } = await client.rpc('check_in_member', {
        p_organization_id: organizationId,
        p_member_id: payload.member_id,
        p_notes: payload.notes?.trim() || null,
        p_is_override: Boolean(payload.is_override),
        p_override_reason: payload.override_reason?.trim() || null,
        p_check_in_method: payload.check_in_method || 'manual',
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to check in member.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async checkOut(
      organizationId: string,
      attendanceId: string,
      notes?: string
    ): Promise<ServiceResult<void>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const attCheck = validateUuid(attendanceId);
      if (!attCheck.valid) {
        return errorResult('INVALID_ATTENDANCE_ID', 'Invalid attendance session ID.');
      }

      const { error } = await client.rpc('check_out_member', {
        p_organization_id: organizationId,
        p_attendance_id: attendanceId,
        p_notes: notes?.trim() || null,
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to record check-out.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async checkOutMemberSession(
      organizationId: string,
      memberId: string,
      notes?: string
    ): Promise<ServiceResult<string>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const memberCheck = validateUuid(memberId);
      if (!memberCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', 'Invalid member ID.');
      }

      const { data, error } = await client.rpc('check_out_member_session', {
        p_organization_id: organizationId,
        p_member_id: memberId,
        p_notes: notes?.trim() || null,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to check out member.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async getMemberCheckInProfile(
      organizationId: string,
      memberId: string
    ): Promise<ServiceResult<MemberCheckInProfile>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const memberCheck = validateUuid(memberId);
      if (!memberCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', 'Invalid member ID.');
      }

      const todayIso = getTodayIsoDate();

      const [memberRes, membershipsRes, openSessionRes] = await Promise.all([
        client
          .from('gym_members')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('id', memberId)
          .is('deleted_at', null)
          .single(),
        client
          .from('memberships')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('member_id', memberId)
          .order('start_date', { ascending: false }),
        client
          .from('attendance')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('member_id', memberId)
          .eq('attendance_date', todayIso)
          .is('check_out_time', null)
          .maybeSingle(),
      ]);

      if (memberRes.error || !memberRes.data) {
        const mapped = mapGymDatabaseError(memberRes.error, 'Active member not found.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const member = memberRes.data as GymMemberRecord;
      const memberships = (membershipsRes.data ?? []) as MembershipRecord[];
      const activeTodaySession = (openSessionRes.data ?? null) as AttendanceRecord | null;

      const currentMembership = pickCurrentMembership(memberships, todayIso);
      const membershipStatus = currentMembership
        ? computeMembershipStatus(currentMembership, todayIso)
        : null;
      const effectiveStatus = deriveMemberEffectiveStatus(
        member.status ?? 'active',
        memberships,
        todayIso
      );

      const isExpired =
        effectiveStatus === 'expired' ||
        effectiveStatus === 'no_membership' ||
        (membershipStatus !== 'active' && membershipStatus !== 'upcoming');

      const photoSignedUrl = await getMemberPhotoSignedUrl(client, member.photo_url);

      return okResult({
        member,
        photoSignedUrl,
        effectiveStatus,
        currentMembership,
        membershipStatus,
        isExpired,
        activeTodaySession,
      });
    },
  };
}

export const attendanceService = createAttendanceService();
