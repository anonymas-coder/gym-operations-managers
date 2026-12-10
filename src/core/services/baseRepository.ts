import type { PostgrestError } from '@supabase/supabase-js';
import type { ServiceError, ServiceResult } from '../types/platform';

export function okResult<T>(data: T): ServiceResult<T> {
  return { ok: true, data, error: null };
}

export function errorResult<T>(
  code: string,
  message: string,
  details?: string
): ServiceResult<T> {
  return {
    ok: false,
    data: null,
    error: { code, message, details },
  };
}

export function normalizePostgrestError(
  error: PostgrestError | Error | unknown,
  fallbackMessage = 'A database operation failed.'
): ServiceError {
  if (error && typeof error === 'object' && 'message' in error) {
    const pgErr = error as Partial<PostgrestError>;
    return {
      code: pgErr.code || 'DATABASE_ERROR',
      message: pgErr.message || fallbackMessage,
      details: pgErr.details || pgErr.hint,
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    message: fallbackMessage,
  };
}
