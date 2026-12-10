import type { SupabaseClient } from '@supabase/supabase-js';
import type { ServiceResult } from '../types/platform';
import { errorResult, okResult } from './baseRepository';

export const MEMBER_PHOTO_BUCKET = 'gym-member-photos';
export const MAX_MEMBER_PHOTO_BYTES = 5 * 1024 * 1024;
export const ALLOWED_MEMBER_PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export function validateMemberPhotoFile(file: File): string | null {
  if (!ALLOWED_MEMBER_PHOTO_TYPES.includes(file.type as (typeof ALLOWED_MEMBER_PHOTO_TYPES)[number])) {
    return 'Please choose a JPEG, PNG, or WebP image file.';
  }
  if (file.size <= 0) {
    return 'Selected photo file is empty.';
  }
  if (file.size > MAX_MEMBER_PHOTO_BYTES) {
    return 'Member photo must be 5 MB or smaller.';
  }
  return null;
}

function sanitizeFilename(filename: string): string {
  const cleaned = filename
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'member-photo.jpg';
}

export async function uploadMemberPhoto(
  client: SupabaseClient,
  organizationId: string,
  memberId: string,
  file: File
): Promise<ServiceResult<string>> {
  const validationError = validateMemberPhotoFile(file);
  if (validationError) {
    return errorResult('INVALID_PHOTO_FILE', validationError);
  }

  const objectPath = `${organizationId}/${memberId}/${Date.now()}-${sanitizeFilename(file.name)}`;

  const { error } = await client.storage
    .from(MEMBER_PHOTO_BUCKET)
    .upload(objectPath, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    return errorResult(
      'STORAGE_UPLOAD_FAILED',
      error.message || 'Unable to upload member photo to private storage.'
    );
  }

  return okResult(objectPath);
}

export async function getMemberPhotoSignedUrl(
  client: SupabaseClient,
  pathOrUrl: string | null | undefined,
  expiresInSeconds = 3600
): Promise<string | null> {
  if (!pathOrUrl) {
    return null;
  }
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
    return pathOrUrl;
  }

  const { data, error } = await client.storage
    .from(MEMBER_PHOTO_BUCKET)
    .createSignedUrl(pathOrUrl, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

export async function getMemberPhotoSignedUrls(
  client: SupabaseClient,
  paths: Array<string | null | undefined>,
  expiresInSeconds = 3600
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  const storagePaths: string[] = [];

  for (const item of paths) {
    if (!item) continue;
    if (item.startsWith('http://') || item.startsWith('https://')) {
      resolved[item] = item;
    } else if (!storagePaths.includes(item)) {
      storagePaths.push(item);
    }
  }

  if (storagePaths.length === 0) {
    return resolved;
  }

  const { data, error } = await client.storage
    .from(MEMBER_PHOTO_BUCKET)
    .createSignedUrls(storagePaths, expiresInSeconds);

  if (error || !data) {
    return resolved;
  }

  for (const entry of data) {
    if (entry.path && entry.signedUrl) {
      resolved[entry.path] = entry.signedUrl;
    }
  }

  return resolved;
}

export async function removeMemberPhoto(
  client: SupabaseClient,
  path: string | null | undefined
): Promise<void> {
  if (!path || path.startsWith('http://') || path.startsWith('https://')) {
    return;
  }
  await client.storage.from(MEMBER_PHOTO_BUCKET).remove([path]);
}

export const TRAINER_PHOTO_BUCKET = 'gym-trainer-photos';

export async function uploadTrainerPhoto(
  client: SupabaseClient,
  organizationId: string,
  trainerId: string,
  file: File
): Promise<ServiceResult<string>> {
  const validationError = validateMemberPhotoFile(file);
  if (validationError) {
    return errorResult('INVALID_PHOTO_FILE', validationError);
  }

  const objectPath = `${organizationId}/${trainerId}/${Date.now()}-${sanitizeFilename(file.name)}`;

  const { error } = await client.storage
    .from(TRAINER_PHOTO_BUCKET)
    .upload(objectPath, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    return errorResult(
      'STORAGE_UPLOAD_FAILED',
      error.message || 'Unable to upload trainer photo to private storage.'
    );
  }

  return okResult(objectPath);
}

export async function getTrainerPhotoSignedUrl(
  client: SupabaseClient,
  pathOrUrl: string | null | undefined,
  expiresInSeconds = 3600
): Promise<string | null> {
  if (!pathOrUrl) {
    return null;
  }
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
    return pathOrUrl;
  }

  const { data, error } = await client.storage
    .from(TRAINER_PHOTO_BUCKET)
    .createSignedUrl(pathOrUrl, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

export async function getTrainerPhotoSignedUrls(
  client: SupabaseClient,
  paths: Array<string | null | undefined>,
  expiresInSeconds = 3600
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  const storagePaths: string[] = [];

  for (const item of paths) {
    if (!item) continue;
    if (item.startsWith('http://') || item.startsWith('https://')) {
      resolved[item] = item;
    } else if (!storagePaths.includes(item)) {
      storagePaths.push(item);
    }
  }

  if (storagePaths.length === 0) {
    return resolved;
  }

  const { data, error } = await client.storage
    .from(TRAINER_PHOTO_BUCKET)
    .createSignedUrls(storagePaths, expiresInSeconds);

  if (error || !data) {
    return resolved;
  }

  for (const entry of data) {
    if (entry.path && entry.signedUrl) {
      resolved[entry.path] = entry.signedUrl;
    }
  }

  return resolved;
}

export async function removeTrainerPhoto(
  client: SupabaseClient,
  path: string | null | undefined
): Promise<void> {
  if (!path || path.startsWith('http://') || path.startsWith('https://')) {
    return;
  }
  await client.storage.from(TRAINER_PHOTO_BUCKET).remove([path]);
}

export const GYM_RECEIPTS_BUCKET = 'gym-receipts';
export const MAX_RECEIPT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_RECEIPT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export function validateExpenseReceiptFile(file: File): string | null {
  if (!ALLOWED_RECEIPT_TYPES.includes(file.type as (typeof ALLOWED_RECEIPT_TYPES)[number])) {
    return 'Please choose a JPEG, PNG, WebP image or PDF document.';
  }
  if (file.size <= 0) {
    return 'Selected receipt file is empty.';
  }
  if (file.size > MAX_RECEIPT_FILE_BYTES) {
    return 'Expense receipt must be 10 MB or smaller.';
  }
  return null;
}

export async function uploadExpenseReceipt(
  client: SupabaseClient,
  organizationId: string,
  expenseId: string,
  file: File
): Promise<ServiceResult<string>> {
  const validationError = validateExpenseReceiptFile(file);
  if (validationError) {
    return errorResult('INVALID_RECEIPT_FILE', validationError);
  }

  const objectPath = `${organizationId}/${expenseId}/${Date.now()}-${sanitizeFilename(file.name)}`;

  const { error } = await client.storage
    .from(GYM_RECEIPTS_BUCKET)
    .upload(objectPath, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    return errorResult(
      'STORAGE_UPLOAD_FAILED',
      error.message || 'Unable to upload expense receipt to private storage.'
    );
  }

  return okResult(objectPath);
}

export async function getExpenseReceiptSignedUrl(
  client: SupabaseClient,
  pathOrUrl: string | null | undefined,
  expiresInSeconds = 3600
): Promise<string | null> {
  if (!pathOrUrl) {
    return null;
  }
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
    return pathOrUrl;
  }

  const { data, error } = await client.storage
    .from(GYM_RECEIPTS_BUCKET)
    .createSignedUrl(pathOrUrl, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

export async function removeExpenseReceipt(
  client: SupabaseClient,
  path: string | null | undefined
): Promise<void> {
  if (!path || path.startsWith('http://') || path.startsWith('https://')) {
    return;
  }
  await client.storage.from(GYM_RECEIPTS_BUCKET).remove([path]);
}

export const ORGANIZATION_LOGO_BUCKET = 'organization-logos';
export const MAX_ORGANIZATION_LOGO_BYTES = 5 * 1024 * 1024;
export const ALLOWED_ORGANIZATION_LOGO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/svg+xml',
] as const;

export function validateOrganizationLogoFile(file: File): string | null {
  if (
    !ALLOWED_ORGANIZATION_LOGO_TYPES.includes(
      file.type as (typeof ALLOWED_ORGANIZATION_LOGO_TYPES)[number]
    )
  ) {
    return 'Please choose a JPEG, PNG, WebP, or SVG logo file.';
  }
  if (file.size <= 0) {
    return 'Selected logo file is empty.';
  }
  if (file.size > MAX_ORGANIZATION_LOGO_BYTES) {
    return 'Organization logo must be 5 MB or smaller.';
  }
  return null;
}

export async function uploadOrganizationLogo(
  client: SupabaseClient,
  organizationId: string,
  file: File
): Promise<ServiceResult<string>> {
  const validationError = validateOrganizationLogoFile(file);
  if (validationError) {
    return errorResult('INVALID_LOGO_FILE', validationError);
  }

  const objectPath = `${organizationId}/logo/${Date.now()}-${sanitizeFilename(file.name)}`;

  const { error } = await client.storage
    .from(ORGANIZATION_LOGO_BUCKET)
    .upload(objectPath, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    return errorResult(
      'STORAGE_UPLOAD_FAILED',
      error.message || 'Unable to upload organization logo to private storage.'
    );
  }

  return okResult(objectPath);
}

export async function getOrganizationLogoSignedUrl(
  client: SupabaseClient,
  pathOrUrl: string | null | undefined,
  expiresInSeconds = 3600
): Promise<string | null> {
  if (!pathOrUrl) {
    return null;
  }
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) {
    return pathOrUrl;
  }

  const { data, error } = await client.storage
    .from(ORGANIZATION_LOGO_BUCKET)
    .createSignedUrl(pathOrUrl, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

export async function removeOrganizationLogo(
  client: SupabaseClient,
  path: string | null | undefined
): Promise<void> {
  if (!path || path.startsWith('http://') || path.startsWith('https://')) {
    return;
  }
  await client.storage.from(ORGANIZATION_LOGO_BUCKET).remove([path]);
}

