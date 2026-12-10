import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import {
  errorResult,
  okResult,
} from '../../../core/services/baseRepository';
import {
  getMemberPhotoSignedUrl,
  getMemberPhotoSignedUrls,
  removeMemberPhoto,
  uploadMemberPhoto,
  validateMemberPhotoFile,
} from '../../../core/services/storageService';
import type {
  AttendanceRecord,
  GymMemberRecord,
  MemberAccountStatus,
  MemberGender,
  MembershipBalanceRecord,
  MembershipRecord,
  MembershipStatus,
  PaymentRecord,
  TrainerRecord,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import {
  validateEmail,
  validatePhone,
  validateRequiredText,
  validateUuid,
} from '../../../core/validation/validators';
import {
  computeMembershipStatus,
  computeTotalOutstandingBalance,
  deriveMemberEffectiveStatus,
  getTodayIsoDate,
  parseIsoDateParts,
  pickCurrentMembership,
  type MemberEffectiveStatus,
} from '../utils/membershipCalculations';
import { mapGymDatabaseError } from './errorMapper';

export interface MemberFormPayload {
  full_name: string;
  member_code?: string | null;
  phone: string;
  email?: string | null;
  gender?: MemberGender | null;
  date_of_birth?: string | null;
  address?: string | null;
  emergency_contact?: string | null;
  joining_date: string;
  status: MemberAccountStatus;
  notes?: string | null;
}

export interface MemberListItem {
  member: GymMemberRecord;
  photoSignedUrl: string | null;
  currentMembership: MembershipRecord | null;
  currentMembershipStatus: MembershipStatus | null;
  effectiveStatus: MemberEffectiveStatus;
  outstandingBalance: number;
  membershipsCount: number;
}

export interface MemberAssignedTrainer {
  assignmentId: string;
  assignedAt: string;
  trainer: TrainerRecord;
}

export interface MemberProfileDetails {
  member: GymMemberRecord;
  photoSignedUrl: string | null;
  effectiveStatus: MemberEffectiveStatus;
  currentMembership: MembershipRecord | null;
  currentMembershipStatus: MembershipStatus | null;
  membershipHistory: Array<MembershipRecord & { computedStatus: MembershipStatus; balance: MembershipBalanceRecord | null }>;
  paymentHistory: PaymentRecord[];
  attendanceHistory: AttendanceRecord[];
  outstandingBalance: number;
  assignedTrainers: MemberAssignedTrainer[];
}

export function validateMemberPayload(payload: MemberFormPayload): string | null {
  const nameCheck = validateRequiredText(payload.full_name, 'Full name', 2);
  if (!nameCheck.valid) return nameCheck.error;

  const phoneCheck = validatePhone(payload.phone);
  if (!phoneCheck.valid) return phoneCheck.error;

  const emailTrimmed = payload.email?.trim() || '';
  if (emailTrimmed) {
    const emailCheck = validateEmail(emailTrimmed);
    if (!emailCheck.valid) return emailCheck.error;
  }

  if (!parseIsoDateParts(payload.joining_date)) {
    return 'Joining date must be a valid date (YYYY-MM-DD).';
  }

  const dobTrimmed = payload.date_of_birth?.trim() || '';
  if (dobTrimmed) {
    if (!parseIsoDateParts(dobTrimmed)) {
      return 'Date of birth must be a valid date (YYYY-MM-DD).';
    }
    if (dobTrimmed > getTodayIsoDate()) {
      return 'Date of birth cannot be in the future.';
    }
  }

  if (payload.member_code && payload.member_code.trim().length > 32) {
    return 'Member ID must be 32 characters or fewer.';
  }

  return null;
}

function normalizeNullableText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function createMemberService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient
) {
  function requireClient(organizationId: string): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return { error: errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.') };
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

  async function checkDuplicateMember(
    client: SupabaseClient,
    organizationId: string,
    payload: MemberFormPayload,
    excludeMemberId?: string
  ): Promise<ServiceResult<void>> {
    const phoneTrimmed = payload.phone.trim();
    const emailTrimmed = normalizeNullableText(payload.email)?.toLowerCase() || null;
    const codeTrimmed = normalizeNullableText(payload.member_code)?.toUpperCase() || null;

    let phoneQuery = client
      .from('gym_members')
      .select('id')
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .eq('phone', phoneTrimmed)
      .limit(1);

    if (excludeMemberId) {
      phoneQuery = phoneQuery.neq('id', excludeMemberId);
    }

    const { data: phoneMatches, error: phoneErr } = await phoneQuery;
    if (phoneErr) {
      const mapped = mapGymDatabaseError(phoneErr, 'Unable to verify member uniqueness.');
      return errorResult(mapped.code, mapped.message, mapped.details);
    }
    if (phoneMatches && phoneMatches.length > 0) {
      return errorResult('DUPLICATE_PHONE', 'A member with this phone number already exists in your gym.');
    }

    if (emailTrimmed) {
      let emailQuery = client
        .from('gym_members')
        .select('id')
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .ilike('email', emailTrimmed)
        .limit(1);

      if (excludeMemberId) {
        emailQuery = emailQuery.neq('id', excludeMemberId);
      }

      const { data: emailMatches, error: emailErr } = await emailQuery;
      if (emailErr) {
        const mapped = mapGymDatabaseError(emailErr, 'Unable to verify email uniqueness.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (emailMatches && emailMatches.length > 0) {
        return errorResult('DUPLICATE_EMAIL', 'A member with this email address already exists in your gym.');
      }
    }

    if (codeTrimmed) {
      let codeQuery = client
        .from('gym_members')
        .select('id')
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .ilike('member_code', codeTrimmed)
        .limit(1);

      if (excludeMemberId) {
        codeQuery = codeQuery.neq('id', excludeMemberId);
      }

      const { data: codeMatches, error: codeErr } = await codeQuery;
      if (codeErr) {
        const mapped = mapGymDatabaseError(codeErr, 'Unable to verify Member ID uniqueness.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (codeMatches && codeMatches.length > 0) {
        return errorResult('DUPLICATE_MEMBER_CODE', 'This Member ID is already assigned to another active member.');
      }
    }

    return okResult(undefined);
  }

  return {
    async listMembers(organizationId: string): Promise<ServiceResult<MemberListItem[]>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const [membersRes, membershipsRes, balancesRes] = await Promise.all([
        client
          .from('gym_members')
          .select('*')
          .eq('organization_id', organizationId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        client
          .from('memberships')
          .select('*')
          .eq('organization_id', organizationId)
          .order('start_date', { ascending: false }),
        client
          .from('membership_balances')
          .select('*')
          .eq('organization_id', organizationId),
      ]);

      if (membersRes.error) {
        const mapped = mapGymDatabaseError(membersRes.error, 'Failed to load gym members.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (membershipsRes.error) {
        const mapped = mapGymDatabaseError(membershipsRes.error, 'Failed to load member memberships.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }
      if (balancesRes.error) {
        const mapped = mapGymDatabaseError(balancesRes.error, 'Failed to load membership balances.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const members = (membersRes.data ?? []) as GymMemberRecord[];
      const memberships = (membershipsRes.data ?? []) as MembershipRecord[];
      const balances = (balancesRes.data ?? []) as MembershipBalanceRecord[];

      const membershipsByMember = new Map<string, MembershipRecord[]>();
      for (const m of memberships) {
        const list = membershipsByMember.get(m.member_id) ?? [];
        list.push(m);
        membershipsByMember.set(m.member_id, list);
      }

      const balancesByMember = new Map<string, MembershipBalanceRecord[]>();
      for (const b of balances) {
        const list = balancesByMember.get(b.member_id) ?? [];
        list.push(b);
        balancesByMember.set(b.member_id, list);
      }

      const signedUrls = await getMemberPhotoSignedUrls(
        client,
        members.map((item) => item.photo_url)
      );

      const todayIso = getTodayIsoDate();
      const items: MemberListItem[] = members.map((member) => {
        const memberMemberships = membershipsByMember.get(member.id) ?? [];
        const memberBalances = balancesByMember.get(member.id) ?? [];
        const currentMembership = pickCurrentMembership(memberMemberships, todayIso);
        const currentMembershipStatus = currentMembership
          ? computeMembershipStatus(currentMembership, todayIso)
          : null;
        const effectiveStatus = deriveMemberEffectiveStatus(
          member.status ?? 'active',
          memberMemberships,
          todayIso
        );

        return {
          member,
          photoSignedUrl: member.photo_url ? signedUrls[member.photo_url] ?? null : null,
          currentMembership,
          currentMembershipStatus,
          effectiveStatus,
          outstandingBalance: computeTotalOutstandingBalance(memberBalances),
          membershipsCount: memberMemberships.length,
        };
      });

      return okResult(items);
    },

    async getMemberProfile(
      organizationId: string,
      memberId: string
    ): Promise<ServiceResult<MemberProfileDetails>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const memberIdCheck = validateUuid(memberId);
      if (!memberIdCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', memberIdCheck.error || 'Invalid member ID.');
      }

      const [memberRes, membershipsRes, balancesRes, paymentsRes, attendanceRes, trainerAssignRes] =
        await Promise.all([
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
            .order('start_date', { ascending: false })
            .order('created_at', { ascending: false }),
          client
            .from('membership_balances')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('member_id', memberId),
          client
            .from('payments')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('member_id', memberId)
            .order('payment_date', { ascending: false }),
          client
            .from('attendance')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('member_id', memberId)
            .order('attendance_date', { ascending: false })
            .order('check_in_time', { ascending: false })
            .limit(100),
          client
            .from('trainer_member_assignments')
            .select('id, assigned_at, trainer:trainers(*)')
            .eq('organization_id', organizationId)
            .eq('member_id', memberId)
            .order('assigned_at', { ascending: false }),
        ]);

      if (memberRes.error || !memberRes.data) {
        const mapped = mapGymDatabaseError(memberRes.error, 'Member record not found.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const member = memberRes.data as GymMemberRecord;
      const memberships = (membershipsRes.data ?? []) as MembershipRecord[];
      const balances = (balancesRes.data ?? []) as MembershipBalanceRecord[];
      const balanceByMembershipId = new Map<string, MembershipBalanceRecord>();
      for (const b of balances) {
        balanceByMembershipId.set(b.membership_id, b);
      }

      const todayIso = getTodayIsoDate();
      const currentMembership = pickCurrentMembership(memberships, todayIso);
      const currentMembershipStatus = currentMembership
        ? computeMembershipStatus(currentMembership, todayIso)
        : null;
      const effectiveStatus = deriveMemberEffectiveStatus(
        member.status ?? 'active',
        memberships,
        todayIso
      );

      const photoSignedUrl = await getMemberPhotoSignedUrl(client, member.photo_url);

      const rawAssignments = (trainerAssignRes.data ?? []) as Array<{
        id: string;
        assigned_at: string;
        trainer: TrainerRecord | TrainerRecord[] | null;
      }>;

      const assignedTrainers: MemberAssignedTrainer[] = [];
      for (const row of rawAssignments) {
        const trainerRecord = Array.isArray(row.trainer) ? row.trainer[0] : row.trainer;
        if (trainerRecord) {
          assignedTrainers.push({
            assignmentId: row.id,
            assignedAt: row.assigned_at,
            trainer: trainerRecord,
          });
        }
      }

      return okResult({
        member,
        photoSignedUrl,
        effectiveStatus,
        currentMembership,
        currentMembershipStatus,
        membershipHistory: memberships.map((item) => ({
          ...item,
          computedStatus: computeMembershipStatus(item, todayIso),
          balance: balanceByMembershipId.get(item.id) ?? null,
        })),
        paymentHistory: (paymentsRes.data ?? []) as PaymentRecord[],
        attendanceHistory: (attendanceRes.data ?? []) as AttendanceRecord[],
        outstandingBalance: computeTotalOutstandingBalance(balances),
        assignedTrainers,
      });
    },

    async createMember(
      organizationId: string,
      payload: MemberFormPayload,
      photoFile?: File | null
    ): Promise<ServiceResult<GymMemberRecord>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const validationError = validateMemberPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      if (photoFile) {
        const photoErr = validateMemberPhotoFile(photoFile);
        if (photoErr) {
          return errorResult('INVALID_PHOTO_FILE', photoErr);
        }
      }

      const duplicateCheck = await checkDuplicateMember(client, organizationId, payload);
      if (!duplicateCheck.ok) {
        return errorResult(
          duplicateCheck.error?.code || 'DUPLICATE_RECORD',
          duplicateCheck.error?.message || 'Duplicate member detected.'
        );
      }

      const insertPayload = {
        organization_id: organizationId,
        member_code: normalizeNullableText(payload.member_code)?.toUpperCase() ?? null,
        full_name: payload.full_name.trim(),
        phone: payload.phone.trim(),
        email: normalizeNullableText(payload.email)?.toLowerCase() ?? null,
        gender: payload.gender ?? null,
        date_of_birth: normalizeNullableText(payload.date_of_birth),
        address: normalizeNullableText(payload.address),
        emergency_contact: normalizeNullableText(payload.emergency_contact),
        joining_date: payload.joining_date,
        status: payload.status ?? 'active',
        notes: normalizeNullableText(payload.notes),
      };

      const { data: created, error: insertError } = await client
        .from('gym_members')
        .insert(insertPayload)
        .select('*')
        .single();

      if (insertError || !created) {
        const mapped = mapGymDatabaseError(insertError, 'Failed to create member.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      let finalMember = created as GymMemberRecord;

      if (photoFile) {
        const uploadRes = await uploadMemberPhoto(client, organizationId, finalMember.id, photoFile);
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code || 'STORAGE_UPLOAD_FAILED',
            `Member created, but photo upload failed: ${uploadRes.error?.message || 'Unknown upload error'}`
          );
        }

        const { data: updatedPhotoRow, error: photoUpdateError } = await client
          .from('gym_members')
          .update({ photo_url: uploadRes.data })
          .eq('id', finalMember.id)
          .eq('organization_id', organizationId)
          .select('*')
          .single();

        if (!photoUpdateError && updatedPhotoRow) {
          finalMember = updatedPhotoRow as GymMemberRecord;
        }
      }

      await client.from('activity_logs').insert({
        organization_id: organizationId,
        action: 'member_created',
        entity_type: 'gym_member',
        entity_id: finalMember.id,
        description: `Registered member ${finalMember.full_name}`,
        metadata: {
          member_code: finalMember.member_code,
          joining_date: finalMember.joining_date,
        },
      });

      return okResult(finalMember);
    },

    async updateMember(
      organizationId: string,
      memberId: string,
      payload: MemberFormPayload,
      options?: { photoFile?: File | null; removePhoto?: boolean; previousPhotoPath?: string | null }
    ): Promise<ServiceResult<GymMemberRecord>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const memberIdCheck = validateUuid(memberId);
      if (!memberIdCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', memberIdCheck.error || 'Invalid member ID.');
      }

      const validationError = validateMemberPayload(payload);
      if (validationError) {
        return errorResult('VALIDATION_ERROR', validationError);
      }

      if (options?.photoFile) {
        const photoErr = validateMemberPhotoFile(options.photoFile);
        if (photoErr) {
          return errorResult('INVALID_PHOTO_FILE', photoErr);
        }
      }

      const duplicateCheck = await checkDuplicateMember(client, organizationId, payload, memberId);
      if (!duplicateCheck.ok) {
        return errorResult(
          duplicateCheck.error?.code || 'DUPLICATE_RECORD',
          duplicateCheck.error?.message || 'Duplicate member detected.'
        );
      }

      let nextPhotoPath: string | undefined;
      if (options?.photoFile) {
        const uploadRes = await uploadMemberPhoto(client, organizationId, memberId, options.photoFile);
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code || 'STORAGE_UPLOAD_FAILED',
            uploadRes.error?.message || 'Failed to upload member photo.'
          );
        }
        nextPhotoPath = uploadRes.data;
      }

      const updateFields: Record<string, unknown> = {
        full_name: payload.full_name.trim(),
        phone: payload.phone.trim(),
        email: normalizeNullableText(payload.email)?.toLowerCase() ?? null,
        gender: payload.gender ?? null,
        date_of_birth: normalizeNullableText(payload.date_of_birth),
        address: normalizeNullableText(payload.address),
        emergency_contact: normalizeNullableText(payload.emergency_contact),
        joining_date: payload.joining_date,
        status: payload.status ?? 'active',
        notes: normalizeNullableText(payload.notes),
      };

      if (payload.member_code !== undefined) {
        const normalizedCode = normalizeNullableText(payload.member_code)?.toUpperCase() ?? null;
        if (normalizedCode) {
          updateFields.member_code = normalizedCode;
        }
      }

      if (nextPhotoPath !== undefined) {
        updateFields.photo_url = nextPhotoPath;
      } else if (options?.removePhoto) {
        updateFields.photo_url = null;
      }

      const { data: updated, error: updateError } = await client
        .from('gym_members')
        .update(updateFields)
        .eq('id', memberId)
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .select('*')
        .single();

      if (updateError || !updated) {
        if (nextPhotoPath) {
          await removeMemberPhoto(client, nextPhotoPath);
        }
        const mapped = mapGymDatabaseError(updateError, 'Failed to update member details.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if ((nextPhotoPath || options?.removePhoto) && options?.previousPhotoPath) {
        await removeMemberPhoto(client, options.previousPhotoPath);
      }

      await client.from('activity_logs').insert({
        organization_id: organizationId,
        action: 'member_updated',
        entity_type: 'gym_member',
        entity_id: memberId,
        description: `Updated member profile for ${(updated as GymMemberRecord).full_name}`,
        metadata: {
          status: (updated as GymMemberRecord).status,
        },
      });

      return okResult(updated as GymMemberRecord);
    },

    async softDeleteMember(
      organizationId: string,
      memberId: string
    ): Promise<ServiceResult<void>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const memberIdCheck = validateUuid(memberId);
      if (!memberIdCheck.valid) {
        return errorResult('INVALID_MEMBER_ID', memberIdCheck.error || 'Invalid member ID.');
      }

      const { error } = await client.rpc('soft_delete_gym_member', {
        p_organization_id: organizationId,
        p_member_id: memberId,
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to delete member.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },
  };
}

export const memberService = createMemberService();
