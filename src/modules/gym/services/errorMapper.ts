import type { PostgrestError } from '@supabase/supabase-js';
import type { ServiceError } from '../../../core/types/platform';

function formatOriginalDiagnostics(
  pgErr: Partial<PostgrestError> & { message?: string; details?: string; hint?: string },
  rawMessage: string
): string {
  const parts: string[] = [];
  if (pgErr.code) parts.push(`code=${pgErr.code}`);
  if (rawMessage) parts.push(`message=${rawMessage}`);
  if (pgErr.details) parts.push(`details=${pgErr.details}`);
  if (pgErr.hint) parts.push(`hint=${pgErr.hint}`);
  return parts.join(' | ') || rawMessage;
}

function extractPgrst204ColumnAndTable(
  rawMessage: string
): { column: string; table: string } | null {
  const schemaCacheMatch = rawMessage.match(
    /could not find the ['"]([^'"]+)['"] column of ['"]([^'"]+)['"]/i
  );
  if (schemaCacheMatch) {
    return {
      column: schemaCacheMatch[1],
      table: schemaCacheMatch[2],
    };
  }

  const relationMatch = rawMessage.match(
    /column ['"]?([^'"\s]+)['"]? of relation ['"]?([^'"\s]+)['"]?/i
  );
  if (relationMatch) {
    return {
      column: relationMatch[1],
      table: relationMatch[2],
    };
  }

  return null;
}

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

  const pgErr = error as Partial<PostgrestError> & { message?: string; details?: string; hint?: string };
  const rawMessage = pgErr.message || fallbackMessage;
  const rawDetails = [pgErr.details, pgErr.hint].filter(Boolean).join(' ').trim();
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();
  const code = pgErr.code || 'DATABASE_ERROR';
  const fullDiagnostics = formatOriginalDiagnostics(pgErr, rawMessage);

  if (
    code === 'PGRST204' ||
    (combined.includes('could not find the') && combined.includes('column'))
  ) {
    const extracted = extractPgrst204ColumnAndTable(rawMessage);
    const message = extracted
      ? `Column '${extracted.column}' does not exist on table '${extracted.table}' in Supabase (PGRST204): ${rawMessage}`
      : `Column mismatch error in Supabase (PGRST204): ${rawMessage}`;
    return {
      code: 'PGRST204',
      message,
      details: fullDiagnostics,
    };
  }

  if (code === 'PGRST205' || combined.includes('could not find the table') || combined.includes('relation') && combined.includes('does not exist')) {
    return {
      code: 'MISSING_TABLE',
      message: `Database table or relation missing in Supabase: ${rawMessage}`,
      details: fullDiagnostics,
    };
  }

  if (code === 'PGRST202' || code === '42883' || combined.includes('could not find the function') || combined.includes('function') && combined.includes('does not exist')) {
    return {
      code: 'MISSING_FUNCTION',
      message: `Database RPC function missing or parameter mismatch in Supabase: ${rawMessage}`,
      details: fullDiagnostics,
    };
  }

  if (code === '42P01') {
    return {
      code: 'MISSING_RELATION',
      message: `PostgreSQL table relation does not exist: ${rawMessage}`,
      details: fullDiagnostics,
    };
  }

  if (combined.includes('schema cache')) {
    return {
      code: 'SCHEMA_CACHE_OUTDATED',
      message: 'Supabase API schema cache is refreshing. Please wait a moment and retry.',
      details: fullDiagnostics,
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
      message: 'You do not have permission to access or modify this organization record or RLS policy rejected the query.',
      details: fullDiagnostics,
    };
  }

  if (code === '23503') {
    return {
      code: 'FOREIGN_KEY_ERROR',
      message: 'Referenced record was not found or belongs to another organization.',
      details: fullDiagnostics,
    };
  }

  return {
    code,
    message: rawMessage,
    details: fullDiagnostics || undefined,
  };
}
