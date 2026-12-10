import { useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { authService } from '../../services/authService';
import {
  validateConfirmPassword,
  validateEmail,
  validatePassword,
} from '../../core/validation/validators';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { Button } from '../../components/ui/Button';
import { FormInput } from '../../components/ui/FormField';

interface ForgotPasswordProps {
  onNavigateLogin: () => void;
  onPasswordUpdated?: () => void;
}

export function ForgotPassword({
  onNavigateLogin,
  onPasswordUpdated,
}: ForgotPasswordProps) {
  const { isPasswordRecoveryMode, clearPasswordRecoveryMode, user } = useAuth();

  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<{
    email?: string | null;
    newPassword?: string | null;
    confirmPassword?: string | null;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleRequestReset = async (event: FormEvent) => {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);
    setFormSuccess(null);

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setFieldErrors({ email: emailCheck.error });
      return;
    }

    setIsSubmitting(true);
    const result = await authService.sendPasswordReset(email);
    setIsSubmitting(false);

    if (!result.ok) {
      setFormError(
        result.error?.message ?? 'Unable to send password recovery email.'
      );
      return;
    }

    setFormSuccess(
      'If an owner account matches that email address, a password recovery link has been sent.'
    );
  };

  const handleUpdatePassword = async (event: FormEvent) => {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);
    setFormSuccess(null);

    const passwordCheck = validatePassword(newPassword);
    const confirmCheck = validateConfirmPassword(newPassword, confirmPassword);
    const nextErrors: typeof fieldErrors = {};
    if (!passwordCheck.valid) nextErrors.newPassword = passwordCheck.error;
    if (!confirmCheck.valid) nextErrors.confirmPassword = confirmCheck.error;

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    const result = await authService.updatePassword(
      newPassword,
      confirmPassword
    );
    setIsSubmitting(false);

    if (!result.ok) {
      setFormError(
        result.error?.message ??
          'Unable to update password. Please request a fresh recovery link.'
      );
      return;
    }

    setFormSuccess('Your owner password has been updated.');
    clearPasswordRecoveryMode();
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState({}, '', '/forgot-password');
    }
    onPasswordUpdated?.();
  };

  if (isPasswordRecoveryMode) {
    return (
      <AuthLayout
        title="Set New Owner Password"
        subtitle={
          user?.email
            ? `Updating password for ${user.email}.`
            : 'Enter and confirm your new password below.'
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.location.hash) {
                  window.history.replaceState({}, '', '/forgot-password');
                }
                clearPasswordRecoveryMode();
              }}
              className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:underline cursor-pointer"
            >
              Request New Recovery Link
            </button>
            <button
              type="button"
              onClick={() => {
                clearPasswordRecoveryMode();
                onNavigateLogin();
              }}
              className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        }
      >
        <form onSubmit={handleUpdatePassword} noValidate className="space-y-4">
          <div className="relative">
            <FormInput
              id="reset-new-password"
              label="New Password"
              type={showNewPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Minimum 8 characters"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              error={fieldErrors.newPassword}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowNewPassword((prev) => !prev)}
              aria-label={
                showNewPassword ? 'Hide new password' : 'Show new password'
              }
              className="absolute right-2 top-[29px] h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              {showNewPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="relative">
            <FormInput
              id="reset-confirm-password"
              label="Confirm New Password"
              type={showConfirmPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Re-enter new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              error={fieldErrors.confirmPassword}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword((prev) => !prev)}
              aria-label={
                showConfirmPassword
                  ? 'Hide confirm password'
                  : 'Show confirm password'
              }
              className="absolute right-2 top-[29px] h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              {showConfirmPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {formError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              {formError}
            </div>
          ) : null}

          {formSuccess ? (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300"
            >
              {formSuccess}
            </div>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isSubmitting}
            className="w-full mt-2"
          >
            Update Password
          </Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Reset Owner Password"
      subtitle="Enter your registered email address and we will send you a password recovery link."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>Remembered your password?</span>
          <button
            type="button"
            onClick={onNavigateLogin}
            className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            Back to Sign In
          </button>
        </div>
      }
    >
      <form onSubmit={handleRequestReset} noValidate className="space-y-4">
        <FormInput
          id="forgot-email"
          label="Registered Email Address"
          type="email"
          autoComplete="email"
          placeholder="owner@yourgym.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
        />

        {formError ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
          >
            {formError}
          </div>
        ) : null}

        {formSuccess ? (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300"
          >
            {formSuccess}
          </div>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          isLoading={isSubmitting}
          className="w-full mt-2"
        >
          Send Recovery Link
        </Button>
      </form>
    </AuthLayout>
  );
}
