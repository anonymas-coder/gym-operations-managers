import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import {
  getMemberPhotoSignedUrls,
  getMemberPhotoSignedUrl,
} from '../../../core/services/storageService';
import type {
  AttendanceRecord,
  GymMemberRecord,
  MembershipRecord,
  MembershipStatus,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import { runPullSync } from '../../../services/sync/pullSync';
import { enqueueMutation } from '../../../services/sync/syncQueue';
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
import {
  ensureHydratedTables,
  generateClientUuid,
  isOnlineNow,
  pushAndInspectMutationOutcome,
  resolveLocalContext,
  stampLocalPendingFields,
  type LocalServiceOptions,
} from './localFirstHelper';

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
  resolveClient: () => SupabaseClient | null = getSupabaseClient,
  serviceOptions?: LocalServiceOptions
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        ),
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'attendance',
          'gym_members',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [rawRecords, allMembers] = await Promise.all([
          repo.listAttendance(organizationId, filter),
          repo.listAllMembersIncludingDeleted(organizationId),
        ]);

        const membersLookup = new Map<string, GymMemberRecord>();
        for (const m of allMembers) {
          membersLookup.set(m.id, m);
        }

        const signedUrls =
          client && isOnlineNow()
            ? await getMemberPhotoSignedUrls(
                client,
                allMembers.map((m) => m.photo_url)
              )
            : {};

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
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      let query = directClient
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
        directClient
          .from('gym_members')
          .select('id, member_code, full_name, phone, photo_url')
          .eq('organization_id', organizationId),
      ]);

      if (attendanceRes.error) {
        const mapped = mapGymDatabaseError(
          attendanceRes.error,
          'Failed to load attendance records.'
        );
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
        directClient,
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const memberCheck = validateUuid(payload.member_id);
      if (!memberCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', 'Please select a valid member.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const todayIso = getTodayIsoDate();
        const repo = createGymLocalRepository(db);
        const openSession = await repo.findOpenMemberAttendance(
          organizationId,
          payload.member_id,
          todayIso
        );

        if (openSession) {
          return errorResult(
            'DUPLICATE_OPEN_SESSION',
            'Member or trainer already has an open check-in session today.'
          );
        }

        const attId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);
        const nowIso = pendingMeta.updated_at;

        const optimisticAttendance: AttendanceRecord = {
          id: attId,
          organization_id: organizationId,
          member_id: payload.member_id,
          attendance_date: todayIso,
          check_in_time: nowIso,
          check_out_time: null,
          check_in_method: payload.check_in_method || 'manual',
          is_override: Boolean(payload.is_override),
          override_reason: payload.override_reason?.trim() || null,
          notes: payload.notes?.trim() || null,
          created_at: nowIso,
          created_by: null,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.attendance, db.sync_queue, db.sync_metadata],
          async () => {
            await db.attendance.put(optimisticAttendance);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'attendance',
              record_id: attId,
              operation: 'RPC',
              rpc_name: 'check_in_member',
              payload: {
                p_organization_id: organizationId,
                p_member_id: payload.member_id,
                p_notes: payload.notes?.trim() || null,
                p_is_override: Boolean(payload.is_override),
                p_override_reason: payload.override_reason?.trim() || null,
                p_check_in_method: payload.check_in_method || 'manual',
                p_check_in_time: nowIso,
                p_attendance_date: todayIso,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'attendance',
          recordId: attId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const stillThere = await db.attendance.get(attId);
        if (stillThere) return okResult(stillThere.id);

        const matched = await repo.findOpenMemberAttendance(
          organizationId,
          payload.member_id,
          todayIso
        );
        return okResult(matched?.id ?? attId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('check_in_member', {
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const attCheck = validateUuid(attendanceId);
      if (!attCheck.valid) {
        return errorResult('INVALID_ATTENDANCE_ID', 'Invalid attendance session ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.attendance.get(attendanceId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Attendance session not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        await db.transaction(
          'rw',
          [db.attendance, db.sync_queue, db.sync_metadata],
          async () => {
            await db.attendance.put({
              ...existing,
              check_out_time: pendingMeta.updated_at,
              notes: notes?.trim() || existing.notes,
              ...pendingMeta,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'attendance',
              record_id: attendanceId,
              operation: 'RPC',
              rpc_name: 'check_out_member',
              payload: {
                p_organization_id: organizationId,
                p_attendance_id: attendanceId,
                p_notes: notes?.trim() || null,
              },
              base_version: baseVersion,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'attendance',
          recordId: attendanceId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.attendance.put(existing);
          return pushRes.error;
        }
        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient.rpc('check_out_member', {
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const memberCheck = validateUuid(memberId);
      if (!memberCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', 'Invalid member ID.');
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const todayIso = getTodayIsoDate();
        const repo = createGymLocalRepository(db);
        const openSession = await repo.findOpenMemberAttendance(
          organizationId,
          memberId,
          todayIso
        );

        if (openSession) {
          const outRes = await this.checkOut(organizationId, openSession.id, notes);
          if (!outRes.ok) {
            return errorResult(
              outRes.error?.code || 'CHECKOUT_FAILED',
              outRes.error?.message || 'Failed to check out member.',
              outRes.error?.details
            );
          }
          return okResult(openSession.id);
        }

        if (client && isOnlineNow()) {
          const { data, error } = await client.rpc('check_out_member_session', {
            p_organization_id: organizationId,
            p_member_id: memberId,
            p_notes: notes?.trim() || null,
          });
          if (error || !data) {
            const mapped = mapGymDatabaseError(error, 'Failed to check out member.');
            return errorResult(mapped.code, mapped.message, mapped.details);
          }
          await runPullSync(db, client, organizationId, { tables: ['attendance'] });
          return okResult(String(data));
        }

        return errorResult(
          'NOT_FOUND',
          'No active open attendance session found for this member today.'
        );
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('check_out_member_session', {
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const memberCheck = validateUuid(memberId);
      if (!memberCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', 'Invalid member ID.');
      }

      const todayIso = getTodayIsoDate();
      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'gym_members',
          'memberships',
          'attendance',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const member = await repo.getMemberById(organizationId, memberId);
        if (!member) {
          return errorResult('NOT_FOUND', 'Active member not found.');
        }

        const [allMemberships, activeTodaySession] = await Promise.all([
          repo.listMemberships(organizationId),
          repo.findOpenMemberAttendance(organizationId, memberId, todayIso),
        ]);

        const memberships = allMemberships.filter((m) => m.member_id === memberId);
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

        const photoSignedUrl =
          client && isOnlineNow() && member.photo_url
            ? await getMemberPhotoSignedUrl(client, member.photo_url)
            : null;

        return okResult({
          member,
          photoSignedUrl,
          effectiveStatus,
          currentMembership,
          membershipStatus,
          isExpired,
          activeTodaySession,
        });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [memberRes, membershipsRes, openSessionRes] = await Promise.all([
        directClient
          .from('gym_members')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('id', memberId)
          .is('deleted_at', null)
          .single(),
        directClient
          .from('memberships')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('member_id', memberId)
          .order('start_date', { ascending: false }),
        directClient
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

      const photoSignedUrl = await getMemberPhotoSignedUrl(directClient, member.photo_url);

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
