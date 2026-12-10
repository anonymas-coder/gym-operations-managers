export interface ValidationResult {
  valid: boolean;
  error: string | null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PHONE_REGEX = /^\+?[0-9\s()-]{7,20}$/;

export function validateEmail(email: string): ValidationResult {
  const trimmed = email.trim();
  if (!trimmed) {
    return { valid: false, error: 'Email address is required.' };
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return { valid: false, error: 'Enter a valid email address.' };
  }
  return { valid: true, error: null };
}

export function validatePassword(password: string): ValidationResult {
  if (!password) {
    return { valid: false, error: 'Password is required.' };
  }
  if (password.length < 8) {
    return {
      valid: false,
      error: 'Password must be at least 8 characters long.',
    };
  }
  return { valid: true, error: null };
}

export function validateConfirmPassword(
  password: string,
  confirmPassword: string
): ValidationResult {
  if (!confirmPassword) {
    return { valid: false, error: 'Please confirm your password.' };
  }
  if (password !== confirmPassword) {
    return { valid: false, error: 'Passwords do not match.' };
  }
  return { valid: true, error: null };
}

export function validateRequiredText(
  value: string,
  fieldLabel: string,
  minLength = 2
): ValidationResult {
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: false, error: `${fieldLabel} is required.` };
  }
  if (trimmed.length < minLength) {
    return {
      valid: false,
      error: `${fieldLabel} must be at least ${minLength} characters.`,
    };
  }
  return { valid: true, error: null };
}

export function validateSlug(slug: string): ValidationResult {
  const trimmed = slug.trim().toLowerCase();
  if (!trimmed) {
    return { valid: false, error: 'Organization slug is required.' };
  }
  if (!SLUG_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Slug may contain only lowercase letters, numbers, and hyphens.',
    };
  }
  return { valid: true, error: null };
}

export function validatePhone(phone: string): ValidationResult {
  const trimmed = phone.trim();
  if (!trimmed) {
    return { valid: false, error: 'Phone number is required.' };
  }
  if (!PHONE_REGEX.test(trimmed)) {
    return { valid: false, error: 'Enter a valid phone number.' };
  }
  return { valid: true, error: null };
}

export function validatePositiveAmountCents(amountCents: number): ValidationResult {
  if (!Number.isFinite(amountCents) || !Number.isInteger(amountCents)) {
    return { valid: false, error: 'Amount must be a whole minor-unit integer.' };
  }
  if (amountCents <= 0) {
    return { valid: false, error: 'Amount must be greater than zero.' };
  }
  return { valid: true, error: null };
}

export function validateUuid(value: string): ValidationResult {
  if (!UUID_REGEX.test(value.trim())) {
    return { valid: false, error: 'Invalid UUID identifier.' };
  }
  return { valid: true, error: null };
}
