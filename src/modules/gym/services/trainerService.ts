import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import {
  getTrainerPhotoSignedUrl,
  getTrainerPhotoSignedUrls,
  removeTrainerPhoto,
  uploadTrainerPhoto,
} from '../../../core/services/storageService';
import type {
  ExpenseRecord,
  GymMemberRecord,
  PaymentMethod,
  TrainerAttendanceRecord,
  TrainerMemberAssignmentRecord,
  TrainerRecord,
  TrainerSalaryPaymentRecord,
  TrainerStatus,
} from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import { runPullSync } from '../../../services/sync/pullSync';
import { enqueueMutation } from '../../../services/sync/syncQueue';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import {
  calculateSessionMinutes,
  formatDurationFromMinutes,
} from '../utils/attendanceCalculations';
import {
  validateSalaryPaymentPayload,
  validateTrainerPayload,
  type TrainerFormPayload,
  type TrainerSalaryPaymentPayload,
  type TrainerWithMeta,
} from '../utils/trainerCalculations';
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

export interface AssignedMemberItem {
  assignmentId: string;
  memberId: string;
  memberName: string;
  memberCode: string | null;
  memberPhone: string;
  memberStatus: string;
  assignedAt: string;
}

export interface TrainerDetailProfile {
  trainer: TrainerRecord;
  photoSignedUrl: string | null;
  assignedMembers: AssignedMemberItem[];
  attendanceHistory: TrainerAttendanceItem[];
  salaryHistory: TrainerSalaryPaymentItem[];
  todaySession: TrainerAttendanceRecord | null;
}

export interface TrainerAttendanceItem extends TrainerAttendanceRecord {
  trainerName: string;
  trainerPhone: string;
  durationFormatted: string;
  durationMinutes: number | null;
  isOnFloor: boolean;
}

export interface TrainerSalaryPaymentItem extends TrainerSalaryPaymentRecord {
  trainerName: string;
  trainerPhone: string;
  specialization: string | null;
  paymentMethod: PaymentMethod;
}

export function createTrainerService(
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
    async listTrainers(
      organizationId: string,
      filter?: {
        status?: string;
        search?: string;
      }
    ): Promise<ServiceResult<TrainerWithMeta[]>> {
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
          'trainers',
          'trainer_member_assignments',
          'trainer_attendance',
          'trainer_salary_payments',
        ]);
        if (hydrateErr) return hydrateErr;

        const todayIso = getTodayIsoDate();
        const repo = createGymLocalRepository(db);
        const [rawTrainers, rawAssignments, rawTodayAtt, rawSalary] = await Promise.all([
          repo.listTrainers(organizationId, filter),
          repo.listTrainerAssignments(organizationId),
          repo.listTrainerAttendance(organizationId, {
            dateFrom: todayIso,
            dateTo: todayIso,
          }),
          repo.listTrainerSalaryPayments(organizationId),
        ]);

        const countsByTrainer = new Map<string, number>();
        for (const a of rawAssignments) {
          countsByTrainer.set(a.trainer_id, (countsByTrainer.get(a.trainer_id) ?? 0) + 1);
        }

        const todayAttByTrainer = new Map<string, TrainerAttendanceRecord>();
        for (const att of rawTodayAtt) {
          todayAttByTrainer.set(att.trainer_id, att);
        }

        const salaryByTrainer = new Map<string, number>();
        for (const s of rawSalary) {
          salaryByTrainer.set(
            s.trainer_id,
            (salaryByTrainer.get(s.trainer_id) ?? 0) + Number(s.amount)
          );
        }

        const signedUrls =
          client && isOnlineNow()
            ? await getTrainerPhotoSignedUrls(
                client,
                rawTrainers.map((t) => t.photo_url)
              )
            : {};

        const items: TrainerWithMeta[] = rawTrainers.map((t) => {
          const todaySession = todayAttByTrainer.get(t.id) ?? null;
          const isOnFloor = Boolean(todaySession && !todaySession.check_out_time);

          return {
            ...t,
            assignedMembersCount: countsByTrainer.get(t.id) ?? 0,
            photoSignedUrl: t.photo_url ? signedUrls[t.photo_url] ?? null : null,
            todaySession,
            isOnFloor,
            totalSalaryPaidHistorical: salaryByTrainer.get(t.id) ?? 0,
          };
        });

        return okResult(items);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const todayIso = getTodayIsoDate();

      let query = directClient
        .from('trainers')
        .select('*')
        .eq('organization_id', organizationId)
        .order('full_name', { ascending: true });

      if (filter?.status && filter.status !== 'all') {
        query = query.eq('status', filter.status);
      }

      const [trainersRes, assignmentsRes, todayAttRes, salaryRes] = await Promise.all([
        query,
        directClient
          .from('trainer_member_assignments')
          .select('trainer_id')
          .eq('organization_id', organizationId),
        directClient
          .from('trainer_attendance')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('attendance_date', todayIso),
        directClient
          .from('trainer_salary_payments')
          .select('trainer_id, amount')
          .eq('organization_id', organizationId),
      ]);

      const queryError =
        trainersRes.error || assignmentsRes.error || todayAttRes.error || salaryRes.error;

      if (queryError) {
        const mapped = mapGymDatabaseError(queryError, 'Failed to fetch trainers list.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const rawTrainers = (trainersRes.data ?? []) as TrainerRecord[];
      const rawAssignments = (assignmentsRes.data ?? []) as Array<{ trainer_id: string }>;
      const rawTodayAtt = (todayAttRes.data ?? []) as TrainerAttendanceRecord[];
      const rawSalary = (salaryRes.data ?? []) as Array<{ trainer_id: string; amount: number }>;

      const countsByTrainer = new Map<string, number>();
      for (const a of rawAssignments) {
        countsByTrainer.set(a.trainer_id, (countsByTrainer.get(a.trainer_id) ?? 0) + 1);
      }

      const todayAttByTrainer = new Map<string, TrainerAttendanceRecord>();
      for (const att of rawTodayAtt) {
        todayAttByTrainer.set(att.trainer_id, att);
      }

      const salaryByTrainer = new Map<string, number>();
      for (const s of rawSalary) {
        salaryByTrainer.set(
          s.trainer_id,
          (salaryByTrainer.get(s.trainer_id) ?? 0) + Number(s.amount)
        );
      }

      const signedUrls = await getTrainerPhotoSignedUrls(
        directClient,
        rawTrainers.map((t) => t.photo_url)
      );

      const items: TrainerWithMeta[] = rawTrainers.map((t) => {
        const todaySession = todayAttByTrainer.get(t.id) ?? null;
        const isOnFloor = Boolean(todaySession && !todaySession.check_out_time);

        return {
          ...t,
          assignedMembersCount: countsByTrainer.get(t.id) ?? 0,
          photoSignedUrl: t.photo_url ? signedUrls[t.photo_url] ?? null : null,
          todaySession,
          isOnFloor,
          totalSalaryPaidHistorical: salaryByTrainer.get(t.id) ?? 0,
        };
      });

      return okResult(items);
    },

    async getTrainerDetails(
      organizationId: string,
      trainerId: string
    ): Promise<ServiceResult<TrainerDetailProfile>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const trainerCheck = validateUuid(trainerId);
      if (!trainerCheck.valid) {
        return errorResult('INVALID_TRAINER_ID', 'Invalid trainer ID.');
      }

      const todayIso = getTodayIsoDate();
      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, [
          'trainers',
          'trainer_member_assignments',
          'gym_members',
          'trainer_attendance',
          'trainer_salary_payments',
        ]);
        if (hydrateErr) return hydrateErr;

        const trainer = await db.trainers.get(trainerId);
        if (!trainer || trainer.organization_id !== organizationId || trainer.deleted_at) {
          return errorResult('NOT_FOUND', 'Trainer profile not found.');
        }

        const repo = createGymLocalRepository(db);
        const [rawAssignments, rawMembers, rawAtt, rawSalary] = await Promise.all([
          repo.listTrainerAssignments(organizationId, trainerId),
          repo.listAllMembersIncludingDeleted(organizationId),
          repo.listTrainerAttendance(organizationId, { trainerId }),
          repo.listTrainerSalaryPayments(organizationId, { trainerId }),
        ]);

        const membersLookup = new Map<string, GymMemberRecord>();
        for (const m of rawMembers) {
          membersLookup.set(m.id, m);
        }

        const assignedMembers: AssignedMemberItem[] = rawAssignments.map((a) => {
          const member = membersLookup.get(a.member_id);
          return {
            assignmentId: a.id,
            memberId: a.member_id,
            memberName: member?.full_name ?? 'Archived Member',
            memberCode: member?.member_code ?? null,
            memberPhone: member?.phone ?? '—',
            memberStatus: member?.status ?? 'active',
            assignedAt: a.assigned_at,
          };
        });

        const now = new Date();
        let todaySession: TrainerAttendanceRecord | null = null;

        const attendanceHistory: TrainerAttendanceItem[] = rawAtt.map((att) => {
          if (att.attendance_date === todayIso && !todaySession) {
            todaySession = att;
          }
          const isOnFloor = !att.check_out_time;
          const durationMins = calculateSessionMinutes(
            att.check_in_time,
            att.check_out_time,
            now
          );
          const durationFormatted = isOnFloor
            ? `Active (${formatDurationFromMinutes(durationMins)})`
            : formatDurationFromMinutes(durationMins);

          return {
            ...att,
            trainerName: trainer.full_name,
            trainerPhone: trainer.phone,
            durationFormatted,
            durationMinutes: durationMins,
            isOnFloor,
          };
        });

        const salaryHistory: TrainerSalaryPaymentItem[] = rawSalary.map((s) => ({
          ...s,
          trainerName: trainer.full_name,
          trainerPhone: trainer.phone,
          specialization: trainer.specialization,
          paymentMethod: (s.payment_method || 'bank_transfer') as PaymentMethod,
        }));

        const photoSignedUrl =
          client && isOnlineNow() && trainer.photo_url
            ? await getTrainerPhotoSignedUrl(client, trainer.photo_url)
            : null;

        return okResult({
          trainer,
          photoSignedUrl,
          assignedMembers,
          attendanceHistory,
          salaryHistory,
          todaySession,
        });
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [trainerRes, assignmentsRes, membersRes, attRes, salaryRes] = await Promise.all([
        directClient
          .from('trainers')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('id', trainerId)
          .single(),
        directClient
          .from('trainer_member_assignments')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('trainer_id', trainerId)
          .order('assigned_at', { ascending: false }),
        directClient
          .from('gym_members')
          .select('id, member_code, full_name, phone, status')
          .eq('organization_id', organizationId),
        directClient
          .from('trainer_attendance')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('trainer_id', trainerId)
          .order('attendance_date', { ascending: false })
          .order('check_in_time', { ascending: false }),
        directClient
          .from('trainer_salary_payments')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('trainer_id', trainerId)
          .order('payment_date', { ascending: false }),
      ]);

      const detailError =
        trainerRes.error ||
        assignmentsRes.error ||
        membersRes.error ||
        attRes.error ||
        salaryRes.error;

      if (detailError || !trainerRes.data) {
        const mapped = mapGymDatabaseError(detailError, 'Trainer profile not found.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const trainer = trainerRes.data as TrainerRecord;
      const rawAssignments = (assignmentsRes.data ?? []) as TrainerMemberAssignmentRecord[];
      const rawMembers = (membersRes.data ?? []) as GymMemberRecord[];
      const rawAtt = (attRes.data ?? []) as TrainerAttendanceRecord[];
      const rawSalary = (salaryRes.data ?? []) as TrainerSalaryPaymentRecord[];

      const membersLookup = new Map<string, GymMemberRecord>();
      for (const m of rawMembers) {
        membersLookup.set(m.id, m);
      }

      const assignedMembers: AssignedMemberItem[] = rawAssignments.map((a) => {
        const member = membersLookup.get(a.member_id);
        return {
          assignmentId: a.id,
          memberId: a.member_id,
          memberName: member?.full_name ?? 'Archived Member',
          memberCode: member?.member_code ?? null,
          memberPhone: member?.phone ?? '—',
          memberStatus: member?.status ?? 'active',
          assignedAt: a.assigned_at,
        };
      });

      const now = new Date();
      let todaySession: TrainerAttendanceRecord | null = null;

      const attendanceHistory: TrainerAttendanceItem[] = rawAtt.map((att) => {
        if (att.attendance_date === todayIso && !todaySession) {
          todaySession = att;
        }
        const isOnFloor = !att.check_out_time;
        const durationMins = calculateSessionMinutes(att.check_in_time, att.check_out_time, now);
        const durationFormatted = isOnFloor
          ? `Active (${formatDurationFromMinutes(durationMins)})`
          : formatDurationFromMinutes(durationMins);

        return {
          ...att,
          trainerName: trainer.full_name,
          trainerPhone: trainer.phone,
          durationFormatted,
          durationMinutes: durationMins,
          isOnFloor,
        };
      });

      const salaryHistory: TrainerSalaryPaymentItem[] = rawSalary.map((s) => ({
        ...s,
        trainerName: trainer.full_name,
        trainerPhone: trainer.phone,
        specialization: trainer.specialization,
        paymentMethod: (s.payment_method || 'bank_transfer') as PaymentMethod,
      }));

      const photoSignedUrl = await getTrainerPhotoSignedUrl(directClient, trainer.photo_url);

      return okResult({
        trainer,
        photoSignedUrl,
        assignedMembers,
        attendanceHistory,
        salaryHistory,
        todaySession,
      });
    },

    async createTrainer(
      organizationId: string,
      payload: TrainerFormPayload,
      photoFile?: File | null
    ): Promise<ServiceResult<TrainerRecord>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const validationError = validateTrainerPayload(payload);
      if (validationError) {
        return errorResult('INVALID_TRAINER_DATA', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const trainerId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);

        const insertPayload = {
          organization_id: organizationId,
          full_name: payload.full_name.trim(),
          phone: payload.phone.trim(),
          email: payload.email?.trim() || null,
          specialization: payload.specialization?.trim() || null,
          salary_type: payload.salary_type,
          salary_amount: payload.salary_amount,
          joining_date: payload.joining_date,
          status: payload.status,
          notes: payload.notes?.trim() || null,
        };

        const localTrainer: TrainerRecord = {
          id: trainerId,
          ...insertPayload,
          photo_url: null,
          created_at: pendingMeta.updated_at,
          updated_at: pendingMeta.updated_at,
          ...pendingMeta,
        };

        const hasPhoto = Boolean(photoFile && photoFile.size > 0);
        await db.transaction(
          'rw',
          [db.trainers, db.sync_queue, db.sync_metadata],
          async () => {
            await db.trainers.put(localTrainer);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainers',
              record_id: trainerId,
              operation: 'INSERT',
              payload: insertPayload,
              base_version: 1,
              pending_blob: hasPhoto ? photoFile : null,
              pending_blob_kind: hasPhoto ? 'trainer_photo' : null,
              pending_blob_name: hasPhoto ? photoFile?.name ?? null : null,
              pending_blob_mime: hasPhoto ? photoFile?.type ?? null : null,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'trainers',
          recordId: trainerId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const latest = await db.trainers.get(trainerId);
        return okResult(latest ?? localTrainer);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient
        .from('trainers')
        .insert({
          organization_id: organizationId,
          full_name: payload.full_name.trim(),
          phone: payload.phone.trim(),
          email: payload.email?.trim() || null,
          specialization: payload.specialization?.trim() || null,
          salary_type: payload.salary_type,
          salary_amount: payload.salary_amount,
          joining_date: payload.joining_date,
          status: payload.status,
          notes: payload.notes?.trim() || null,
        })
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to create trainer.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      let createdTrainer = data as TrainerRecord;

      if (photoFile && photoFile.size > 0) {
        const uploadRes = await uploadTrainerPhoto(
          directClient,
          organizationId,
          createdTrainer.id,
          photoFile
        );
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code || 'UPLOAD_FAILED',
            uploadRes.error?.message || 'Trainer saved, but photo upload failed.'
          );
        }

        const { data: updatedData, error: updateErr } = await directClient
          .from('trainers')
          .update({ photo_url: uploadRes.data })
          .eq('organization_id', organizationId)
          .eq('id', createdTrainer.id)
          .select('*')
          .single();

        if (updateErr || !updatedData) {
          await removeTrainerPhoto(directClient, uploadRes.data);
          const mapped = mapGymDatabaseError(
            updateErr,
            'Trainer saved, but attaching uploaded photo failed.'
          );
          return errorResult(mapped.code, mapped.message, mapped.details);
        }

        createdTrainer = updatedData as TrainerRecord;
      }

      return okResult(createdTrainer);
    },

    async updateTrainer(
      organizationId: string,
      trainerId: string,
      payload: TrainerFormPayload,
      photoFile?: File | null,
      removePhoto = false
    ): Promise<ServiceResult<TrainerRecord>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const trainerCheck = validateUuid(trainerId);
      if (!trainerCheck.valid) {
        return errorResult('INVALID_TRAINER_ID', 'Invalid trainer ID.');
      }

      const validationError = validateTrainerPayload(payload);
      if (validationError) {
        return errorResult('INVALID_TRAINER_DATA', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.trainers.get(trainerId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Trainer record not found.');
        }

        const previousPhotoPath = existing.photo_url;
        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        const updatePayload: Record<string, unknown> = {
          full_name: payload.full_name.trim(),
          phone: payload.phone.trim(),
          email: payload.email?.trim() || null,
          specialization: payload.specialization?.trim() || null,
          salary_type: payload.salary_type,
          salary_amount: payload.salary_amount,
          joining_date: payload.joining_date,
          status: payload.status,
          notes: payload.notes?.trim() || null,
        };

        if (removePhoto) {
          updatePayload.photo_url = null;
        }

        const updatedLocal: TrainerRecord = {
          ...existing,
          ...(updatePayload as Partial<TrainerRecord>),
          ...pendingMeta,
        };

        const hasPhoto = Boolean(photoFile && photoFile.size > 0);
        await db.transaction(
          'rw',
          [db.trainers, db.sync_queue, db.sync_metadata],
          async () => {
            await db.trainers.put(updatedLocal);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainers',
              record_id: trainerId,
              operation: 'UPDATE',
              payload: updatePayload,
              base_version: baseVersion,
              pending_blob: hasPhoto ? photoFile : null,
              pending_blob_kind: hasPhoto ? 'trainer_photo' : null,
              pending_blob_name: hasPhoto ? photoFile?.name ?? null : null,
              pending_blob_mime: hasPhoto ? photoFile?.type ?? null : null,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'trainers',
          recordId: trainerId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;

        if (pushRes.syncedNow && (hasPhoto || removePhoto) && previousPhotoPath && client) {
          await removeTrainerPhoto(client, previousPhotoPath);
        }

        const latest = await db.trainers.get(trainerId);
        return okResult(latest ?? updatedLocal);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data: existingTrainer, error: existingErr } = await directClient
        .from('trainers')
        .select('photo_url')
        .eq('organization_id', organizationId)
        .eq('id', trainerId)
        .single();

      if (existingErr || !existingTrainer) {
        const mapped = mapGymDatabaseError(existingErr, 'Trainer record not found.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const previousPhotoPath = existingTrainer.photo_url as string | null;
      let nextPhotoPath: string | null | undefined = undefined;

      if (photoFile && photoFile.size > 0) {
        const uploadRes = await uploadTrainerPhoto(
          directClient,
          organizationId,
          trainerId,
          photoFile
        );
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code || 'UPLOAD_FAILED',
            uploadRes.error?.message || 'Failed to upload trainer photo.'
          );
        }
        nextPhotoPath = uploadRes.data;
      } else if (removePhoto) {
        nextPhotoPath = null;
      }

      const updatePayload: Record<string, unknown> = {
        full_name: payload.full_name.trim(),
        phone: payload.phone.trim(),
        email: payload.email?.trim() || null,
        specialization: payload.specialization?.trim() || null,
        salary_type: payload.salary_type,
        salary_amount: payload.salary_amount,
        joining_date: payload.joining_date,
        status: payload.status,
        notes: payload.notes?.trim() || null,
      };

      if (nextPhotoPath !== undefined) {
        updatePayload.photo_url = nextPhotoPath;
      }

      const { data, error } = await directClient
        .from('trainers')
        .update(updatePayload)
        .eq('organization_id', organizationId)
        .eq('id', trainerId)
        .select('*')
        .single();

      if (error || !data) {
        if (nextPhotoPath && typeof nextPhotoPath === 'string') {
          await removeTrainerPhoto(directClient, nextPhotoPath);
        }
        const mapped = mapGymDatabaseError(error, 'Failed to update trainer details.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if ((photoFile || removePhoto) && previousPhotoPath && previousPhotoPath !== nextPhotoPath) {
        await removeTrainerPhoto(directClient, previousPhotoPath);
      }

      return okResult(data as TrainerRecord);
    },

    async deactivateTrainer(
      organizationId: string,
      trainerId: string,
      newStatus: TrainerStatus
    ): Promise<ServiceResult<void>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const trainerCheck = validateUuid(trainerId);
      if (!trainerCheck.valid) {
        return errorResult('INVALID_TRAINER_ID', 'Invalid trainer ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.trainers.get(trainerId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Trainer record not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        await db.transaction(
          'rw',
          [db.trainers, db.sync_queue, db.sync_metadata],
          async () => {
            await db.trainers.put({
              ...existing,
              status: newStatus,
              ...pendingMeta,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainers',
              record_id: trainerId,
              operation: 'UPDATE',
              payload: { status: newStatus },
              base_version: baseVersion,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'trainers',
          recordId: trainerId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.trainers.put(existing);
          return pushRes.error;
        }
        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient
        .from('trainers')
        .update({ status: newStatus })
        .eq('organization_id', organizationId)
        .eq('id', trainerId);

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to change trainer status.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async assignMembers(
      organizationId: string,
      trainerId: string,
      memberIds: string[]
    ): Promise<ServiceResult<number>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const trainerCheck = validateUuid(trainerId);
      if (!trainerCheck.valid) {
        return errorResult('INVALID_TRAINER_ID', 'Invalid trainer ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existingAssignments = await createGymLocalRepository(
          db
        ).listTrainerAssignments(organizationId, trainerId);
        const alreadyAssigned = new Set(existingAssignments.map((a) => a.member_id));
        const pendingMeta = await stampLocalPendingFields(db, 1);

        const toAdd = memberIds.filter((id) => !alreadyAssigned.has(id));
        const queueRecordId = generateClientUuid();

        await db.transaction(
          'rw',
          [db.trainer_member_assignments, db.sync_queue, db.sync_metadata],
          async () => {
            for (const memberId of toAdd) {
              const assignId = generateClientUuid();
              await db.trainer_member_assignments.put({
                id: assignId,
                organization_id: organizationId,
                trainer_id: trainerId,
                member_id: memberId,
                assigned_at: pendingMeta.updated_at,
                assigned_by: null,
                notes: null,
                ...pendingMeta,
              });
            }

            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainer_member_assignments',
              record_id: queueRecordId,
              operation: 'RPC',
              rpc_name: 'assign_members_to_trainer',
              payload: {
                p_organization_id: organizationId,
                p_trainer_id: trainerId,
                p_member_ids: memberIds,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'trainer_member_assignments',
          recordId: queueRecordId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        return okResult(toAdd.length);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('assign_members_to_trainer', {
        p_organization_id: organizationId,
        p_trainer_id: trainerId,
        p_member_ids: memberIds,
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to assign members to trainer.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(Number(data) || 0);
    },

    async unassignMember(
      organizationId: string,
      trainerId: string,
      memberId: string
    ): Promise<ServiceResult<void>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.trainer_member_assignments
          .where('organization_id')
          .equals(organizationId)
          .filter((a) => a.trainer_id === trainerId && a.member_id === memberId)
          .first();

        const recordId = existing?.id ?? generateClientUuid();

        await db.transaction(
          'rw',
          [db.trainer_member_assignments, db.sync_queue, db.sync_metadata],
          async () => {
            if (existing) {
              await db.trainer_member_assignments.delete(existing.id);
            }
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainer_member_assignments',
              record_id: recordId,
              operation: 'RPC',
              rpc_name: 'unassign_member_from_trainer',
              payload: {
                p_organization_id: organizationId,
                p_trainer_id: trainerId,
                p_member_id: memberId,
              },
              base_version: Number(existing?.version ?? 1),
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'trainer_member_assignments',
          recordId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          if (existing) {
            await db.trainer_member_assignments.put(existing);
          }
          return pushRes.error;
        }
        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient.rpc('unassign_member_from_trainer', {
        p_organization_id: organizationId,
        p_trainer_id: trainerId,
        p_member_id: memberId,
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to unassign member.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async checkInTrainer(
      organizationId: string,
      trainerId: string,
      notes?: string
    ): Promise<ServiceResult<string>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const todayIso = getTodayIsoDate();
        const repo = createGymLocalRepository(db);
        const openSession = await repo.findOpenTrainerAttendance(
          organizationId,
          trainerId,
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

        const optimisticSession: TrainerAttendanceRecord = {
          id: attId,
          organization_id: organizationId,
          trainer_id: trainerId,
          attendance_date: todayIso,
          check_in_time: nowIso,
          check_out_time: null,
          notes: notes?.trim() || null,
          created_at: nowIso,
          created_by: null,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.trainer_attendance, db.sync_queue, db.sync_metadata],
          async () => {
            await db.trainer_attendance.put(optimisticSession);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainer_attendance',
              record_id: attId,
              operation: 'RPC',
              rpc_name: 'check_in_trainer',
              payload: {
                p_organization_id: organizationId,
                p_trainer_id: trainerId,
                p_notes: notes?.trim() || null,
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
          tableName: 'trainer_attendance',
          recordId: attId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const stillThere = await db.trainer_attendance.get(attId);
        if (stillThere) return okResult(stillThere.id);

        const matched = await repo.findOpenTrainerAttendance(
          organizationId,
          trainerId,
          todayIso
        );
        return okResult(matched?.id ?? attId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('check_in_trainer', {
        p_organization_id: organizationId,
        p_trainer_id: trainerId,
        p_notes: notes?.trim() || null,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to check in trainer.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async checkOutTrainer(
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

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.trainer_attendance.get(attendanceId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('NOT_FOUND', 'Trainer attendance session not found.');
        }

        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        await db.transaction(
          'rw',
          [db.trainer_attendance, db.sync_queue, db.sync_metadata],
          async () => {
            await db.trainer_attendance.put({
              ...existing,
              check_out_time: pendingMeta.updated_at,
              notes: notes?.trim() || existing.notes,
              ...pendingMeta,
            });
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainer_attendance',
              record_id: attendanceId,
              operation: 'RPC',
              rpc_name: 'check_out_trainer',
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
          tableName: 'trainer_attendance',
          recordId: attendanceId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.trainer_attendance.put(existing);
          return pushRes.error;
        }
        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { error } = await directClient.rpc('check_out_trainer', {
        p_organization_id: organizationId,
        p_attendance_id: attendanceId,
        p_notes: notes?.trim() || null,
      });

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to check out trainer.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },

    async checkOutTrainerSession(
      organizationId: string,
      trainerId: string,
      notes?: string
    ): Promise<ServiceResult<string>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const todayIso = getTodayIsoDate();
        const repo = createGymLocalRepository(db);
        const openSession = await repo.findOpenTrainerAttendance(
          organizationId,
          trainerId,
          todayIso
        );

        if (openSession) {
          const outRes = await this.checkOutTrainer(organizationId, openSession.id, notes);
          if (!outRes.ok) {
            return errorResult(
              outRes.error?.code || 'CHECKOUT_FAILED',
              outRes.error?.message || 'Failed to check out trainer session.',
              outRes.error?.details
            );
          }
          return okResult(openSession.id);
        }

        if (client && isOnlineNow()) {
          const { data, error } = await client.rpc('check_out_trainer_session', {
            p_organization_id: organizationId,
            p_trainer_id: trainerId,
            p_notes: notes?.trim() || null,
          });
          if (error || !data) {
            const mapped = mapGymDatabaseError(error, 'Failed to check out trainer session.');
            return errorResult(mapped.code, mapped.message, mapped.details);
          }
          await runPullSync(db, client, organizationId, { tables: ['trainer_attendance'] });
          return okResult(String(data));
        }

        return errorResult(
          'NOT_FOUND',
          'No active open attendance session found for this trainer today.'
        );
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('check_out_trainer_session', {
        p_organization_id: organizationId,
        p_trainer_id: trainerId,
        p_notes: notes?.trim() || null,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to check out trainer session.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async recordSalaryPayment(
      organizationId: string,
      payload: TrainerSalaryPaymentPayload
    ): Promise<ServiceResult<string>> {
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const validationError = validateSalaryPaymentPayload(payload);
      if (validationError) {
        return errorResult('INVALID_SALARY_PAYMENT', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const salaryId = generateClientUuid();
        const expenseId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);
        const trainer = await db.trainers.get(payload.trainer_id);
        const trainerName = trainer?.full_name ?? 'Trainer';
        const cleanPeriod = payload.payment_period.trim();

        const optimisticSalary: TrainerSalaryPaymentRecord = {
          id: salaryId,
          organization_id: organizationId,
          trainer_id: payload.trainer_id,
          amount: payload.amount,
          payment_date: payload.payment_date,
          payment_period: cleanPeriod,
          payment_method: payload.payment_method,
          notes: payload.notes?.trim() || null,
          created_at: pendingMeta.updated_at,
          created_by: null,
          ...pendingMeta,
        };

        const optimisticExpense: ExpenseRecord = {
          id: expenseId,
          organization_id: organizationId,
          category: 'trainer_salaries',
          title: `Trainer Salary: ${trainerName} (${cleanPeriod})`,
          description: payload.notes?.trim() || null,
          amount: payload.amount,
          expense_date: payload.payment_date,
          payment_method: payload.payment_method,
          receipt_url: null,
          source_salary_payment_id: salaryId,
          created_at: pendingMeta.updated_at,
          updated_at: pendingMeta.updated_at,
          created_by: null,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [
            db.trainer_salary_payments,
            db.expenses,
            db.sync_queue,
            db.sync_metadata,
          ],
          async () => {
            await db.trainer_salary_payments.put(optimisticSalary);
            await db.expenses.put(optimisticExpense);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'trainer_salary_payments',
              record_id: salaryId,
              operation: 'RPC',
              rpc_name: 'record_trainer_salary_payment',
              payload: {
                p_organization_id: organizationId,
                p_trainer_id: payload.trainer_id,
                p_amount: payload.amount,
                p_payment_date: payload.payment_date,
                p_payment_period: cleanPeriod,
                p_payment_method: payload.payment_method,
                p_notes: payload.notes?.trim() || null,
                p_expense_id: expenseId,
              },
              base_version: 1,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'trainer_salary_payments',
          recordId: salaryId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.expenses.delete(expenseId);
          return pushRes.error;
        }

        const stillThere = await db.trainer_salary_payments.get(salaryId);
        if (stillThere) return okResult(stillThere.id);

        const matched = await db.trainer_salary_payments
          .where('organization_id')
          .equals(organizationId)
          .filter(
            (s) =>
              s.trainer_id === payload.trainer_id &&
              s.payment_period === cleanPeriod &&
              s.payment_date === payload.payment_date
          )
          .last();
        return okResult(matched?.id ?? salaryId);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data, error } = await directClient.rpc('record_trainer_salary_payment', {
        p_organization_id: organizationId,
        p_trainer_id: payload.trainer_id,
        p_amount: payload.amount,
        p_payment_date: payload.payment_date,
        p_payment_period: payload.payment_period.trim(),
        p_payment_method: payload.payment_method,
        p_notes: payload.notes?.trim() || null,
      });

      if (error || !data) {
        const mapped = mapGymDatabaseError(
          error,
          'Failed to record trainer salary payment.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(String(data));
    },

    async listSalaryPayments(
      organizationId: string,
      filter?: { trainerId?: string; period?: string }
    ): Promise<ServiceResult<TrainerSalaryPaymentItem[]>> {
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
          'trainer_salary_payments',
          'trainers',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [rawPayments, rawTrainers] = await Promise.all([
          repo.listTrainerSalaryPayments(organizationId, filter),
          repo.listTrainers(organizationId),
        ]);

        const trainersLookup = new Map<string, TrainerRecord>();
        for (const t of rawTrainers) {
          trainersLookup.set(t.id, t);
        }

        const items: TrainerSalaryPaymentItem[] = rawPayments.map((p) => {
          const trainer = trainersLookup.get(p.trainer_id);
          return {
            ...p,
            trainerName: trainer?.full_name ?? 'Archived Trainer',
            trainerPhone: trainer?.phone ?? '—',
            specialization: trainer?.specialization ?? null,
            paymentMethod: (p.payment_method || 'bank_transfer') as PaymentMethod,
          };
        });

        return okResult(items);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      let query = directClient
        .from('trainer_salary_payments')
        .select('*')
        .eq('organization_id', organizationId)
        .order('payment_date', { ascending: false });

      if (filter?.trainerId) {
        query = query.eq('trainer_id', filter.trainerId);
      }
      if (filter?.period) {
        query = query.ilike('payment_period', `%${filter.period}%`);
      }

      const [paymentsRes, trainersRes] = await Promise.all([
        query,
        directClient
          .from('trainers')
          .select('id, full_name, phone, specialization')
          .eq('organization_id', organizationId),
      ]);

      const payrollErr = paymentsRes.error || trainersRes.error;
      if (payrollErr) {
        const mapped = mapGymDatabaseError(
          payrollErr,
          'Failed to load salary payment records.'
        );
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const rawPayments = (paymentsRes.data ?? []) as TrainerSalaryPaymentRecord[];
      const rawTrainers = (trainersRes.data ?? []) as Array<
        Pick<TrainerRecord, 'id' | 'full_name' | 'phone' | 'specialization'>
      >;

      const trainersLookup = new Map<
        string,
        Pick<TrainerRecord, 'id' | 'full_name' | 'phone' | 'specialization'>
      >();
      for (const t of rawTrainers) {
        trainersLookup.set(t.id, t);
      }

      const items: TrainerSalaryPaymentItem[] = rawPayments.map((p) => {
        const trainer = trainersLookup.get(p.trainer_id);
        return {
          ...p,
          trainerName: trainer?.full_name ?? 'Archived Trainer',
          trainerPhone: trainer?.phone ?? '—',
          specialization: trainer?.specialization ?? null,
          paymentMethod: (p.payment_method || 'bank_transfer') as PaymentMethod,
        };
      });

      return okResult(items);
    },

    async listTrainerAttendance(
      organizationId: string,
      filter?: { dateFrom?: string; dateTo?: string; trainerId?: string }
    ): Promise<ServiceResult<TrainerAttendanceItem[]>> {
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
          'trainer_attendance',
          'trainers',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [rawAtt, rawTrainers] = await Promise.all([
          repo.listTrainerAttendance(organizationId, filter),
          repo.listTrainers(organizationId),
        ]);

        const trainersLookup = new Map<string, TrainerRecord>();
        for (const t of rawTrainers) {
          trainersLookup.set(t.id, t);
        }

        const now = new Date();
        const items: TrainerAttendanceItem[] = rawAtt.map((att) => {
          const trainer = trainersLookup.get(att.trainer_id);
          const isOnFloor = !att.check_out_time;
          const durationMins = calculateSessionMinutes(
            att.check_in_time,
            att.check_out_time,
            now
          );
          const durationFormatted = isOnFloor
            ? `Active (${formatDurationFromMinutes(durationMins)})`
            : formatDurationFromMinutes(durationMins);

          return {
            ...att,
            trainerName: trainer?.full_name ?? 'Archived Trainer',
            trainerPhone: trainer?.phone ?? '—',
            durationFormatted,
            durationMinutes: durationMins,
            isOnFloor,
          };
        });

        return okResult(items);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      let query = directClient
        .from('trainer_attendance')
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
      if (filter?.trainerId) {
        query = query.eq('trainer_id', filter.trainerId);
      }

      const [attRes, trainersRes] = await Promise.all([
        query,
        directClient
          .from('trainers')
          .select('id, full_name, phone')
          .eq('organization_id', organizationId),
      ]);

      const attErr = attRes.error || trainersRes.error;
      if (attErr) {
        const mapped = mapGymDatabaseError(attErr, 'Failed to load trainer attendance.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const rawAtt = (attRes.data ?? []) as TrainerAttendanceRecord[];
      const rawTrainers = (trainersRes.data ?? []) as Array<
        Pick<TrainerRecord, 'id' | 'full_name' | 'phone'>
      >;

      const trainersLookup = new Map<
        string,
        Pick<TrainerRecord, 'id' | 'full_name' | 'phone'>
      >();
      for (const t of rawTrainers) {
        trainersLookup.set(t.id, t);
      }

      const now = new Date();
      const items: TrainerAttendanceItem[] = rawAtt.map((att) => {
        const trainer = trainersLookup.get(att.trainer_id);
        const isOnFloor = !att.check_out_time;
        const durationMins = calculateSessionMinutes(att.check_in_time, att.check_out_time, now);
        const durationFormatted = isOnFloor
          ? `Active (${formatDurationFromMinutes(durationMins)})`
          : formatDurationFromMinutes(durationMins);

        return {
          ...att,
          trainerName: trainer?.full_name ?? 'Archived Trainer',
          trainerPhone: trainer?.phone ?? '—',
          durationFormatted,
          durationMinutes: durationMins,
          isOnFloor,
        };
      });

      return okResult(items);
    },

    async listAvailableMembersForAssignment(
      organizationId: string,
      trainerId: string
    ): Promise<ServiceResult<GymMemberRecord[]>> {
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
          'gym_members',
          'trainer_member_assignments',
        ]);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const [allActive, existingAssignments] = await Promise.all([
          repo.listMembers(organizationId, { status: 'active' }),
          repo.listTrainerAssignments(organizationId, trainerId),
        ]);

        const assignedIds = new Set(existingAssignments.map((a) => a.member_id));
        const available = allActive
          .filter((m) => !assignedIds.has(m.id))
          .sort((a, b) => a.full_name.localeCompare(b.full_name));
        return okResult(available);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const [membersRes, existingAssignmentsRes] = await Promise.all([
        directClient
          .from('gym_members')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('status', 'active')
          .is('deleted_at', null)
          .order('full_name', { ascending: true }),
        directClient
          .from('trainer_member_assignments')
          .select('member_id')
          .eq('organization_id', organizationId)
          .eq('trainer_id', trainerId),
      ]);

      const availErr = membersRes.error || existingAssignmentsRes.error;
      if (availErr) {
        const mapped = mapGymDatabaseError(availErr, 'Failed to load active members.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const allActive = (membersRes.data ?? []) as GymMemberRecord[];
      const assignedIds = new Set(
        ((existingAssignmentsRes.data ?? []) as Array<{ member_id: string }>).map(
          (a) => a.member_id
        )
      );

      const available = allActive.filter((m) => !assignedIds.has(m.id));
      return okResult(available);
    },
  };
}

export const trainerService = createTrainerService();
