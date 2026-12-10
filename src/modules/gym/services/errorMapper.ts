import type { PostgrestError } from '@supabase/supabase-js';
import type { ServiceError } from '../../../core/types/platform';

export function mapGymDatabaseError(
  error: PostgrestError | Error | unknown,
  fallbackMessage = 'A database operation failed.'
): ServiceError {
  if (!error || typeof error !== 'object') {
    return {
      code: 'UNKNOWN_ERROR',
      message: fallbackMessage,
    };
  }

  const pgErr = error as Partial<PostgrestError> & { message?: string };
  const rawMessage = pgErr.message || fallbackMessage;
  const rawDetails = pgErr.details || pgErr.hint || '';
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();
  const code = pgErr.code || 'DATABASE_ERROR';

  if (
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === '42883' ||
    combined.includes('could not find the table') ||
    combined.includes('could not find the function') ||
    combined.includes('schema cache')
  ) {
    return {
      code: 'SCHEMA_NOT_DEPLOYED',
      message:
        'Database tables or functions are not deployed in Supabase yet. Run supabase/complete_setup.sql (or migrations 0001 through 0010) in your Supabase SQL Editor.',
      details: rawMessage,
    };
  }

  if (
    combined.includes('open check-in session today') ||
    combined.includes('uq_attendance_open_session') ||
    combined.includes('uq_trainer_attendance_open') ||
    combined.includes('duplicate_open_session')
  ) {
    return {
      code: 'DUPLICATE_OPEN_SESSION',
      message: 'Member or trainer already has an open check-in session today.',
      details: rawMessage,
    };
  }

  if (code === '23505' || combined.includes('duplicate key')) {
    if (combined.includes('uq_payments_org_idempotency_key') || combined.includes('idempotency_key')) {
      return {
        code: 'DUPLICATE_PAYMENT_SUBMISSION',
        message: 'Duplicate payment submission blocked. This transaction was already recorded.',
        details: rawMessage,
      };
    }
    if (combined.includes('uq_gym_members_org_phone_active') || combined.includes('(organization_id, phone)')) {
      return {
        code: 'DUPLICATE_PHONE',
        message: 'A member with this phone number already exists in your gym.',
        details: rawMessage,
      };
    }
    if (combined.includes('uq_gym_members_org_email_active') || combined.includes('email')) {
      return {
        code: 'DUPLICATE_EMAIL',
        message: 'A member with this email address already exists in your gym.',
        details: rawMessage,
      };
    }
    if (combined.includes('uq_gym_members_org_code_active') || combined.includes('member_code')) {
      return {
        code: 'DUPLICATE_MEMBER_CODE',
        message: 'This Member ID is already assigned to another active member.',
        details: rawMessage,
      };
    }
    if (combined.includes('uq_membership_plans_org_name') || combined.includes('plan_name')) {
      return {
        code: 'DUPLICATE_PLAN_NAME',
        message: 'A membership plan with this name already exists.',
        details: rawMessage,
      };
    }
    return {
      code: 'DUPLICATE_RECORD',
      message: 'A matching record already exists.',
      details: rawMessage,
    };
  }

  if (code === '42501' || combined.includes('row-level security')) {
    return {
      code: 'UNAUTHORIZED',
      message: 'You do not have permission to access or modify this organization record.',
      details: rawMessage,
    };
  }

  if (code === '23503') {
    return {
      code: 'FOREIGN_KEY_ERROR',
      message: 'Referenced record was not found or belongs to another organization.',
      details: rawMessage,
    };
  }

  return {
    code,
    message: rawMessage,
    details: rawDetails || undefined,
  };
}
