import { useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { authService } from '../../services/authService';
import { validateEmail } from '../../core/validation/validators';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { Button } from '../../components/ui/Button';
import { FormInput } from '../../components/ui/FormField';

interface LoginProps {
  onNavigateRegister: () => void;
  onNavigateForgotPassword: () => void;
  onLoginSuccess?: () => void;
}

export function Login({
  onNavigateRegister,
  onNavigateForgotPassword,
  onLoginSuccess,
}: LoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<{
    email?: string | null;
    password?: string | null;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);

    const nextErrors: { email?: string | null; password?: string | null } = {};
    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      nextErrors.email = emailCheck.error;
    }
    if (!password) {
      nextErrors.password = 'Password is required.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    const result = await authService.signIn({ email, password });
    setIsSubmitting(false);

    if (!result.ok) {
      setFormError(
        result.error?.message ?? 'Unable to sign in. Check your credentials.'
      );
      return;
    }

    onLoginSuccess?.();
  };

  return (
    <AuthLayout
      title="Owner Sign In"
      subtitle="Sign in with your gym owner email and password to access your workspace."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>New gym organization?</span>
          <button
            type="button"
            onClick={onNavigateRegister}
            className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            Create Owner Account
          </button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <FormInput
          id="login-email"
          label="Email Address"
          type="email"
          autoComplete="email"
          placeholder="owner@yourgym.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
        />

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="login-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Password
            </label>
            <button
              type="button"
              onClick={onNavigateForgotPassword}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Forgot password?
            </button>
          </div>

          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(fieldErrors.password)}
              className={`w-full h-10 px-3 pr-10 text-sm rounded-lg border bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 transition-colors ${
                fieldErrors.password
                  ? 'border-red-500 focus:ring-red-500/20'
                  : 'border-slate-300 dark:border-slate-700 focus:border-emerald-600 focus:ring-emerald-600/20'
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2 top-1 h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {fieldErrors.password ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        {formError ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
          >
            {formError}
          </div>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          isLoading={isSubmitting}
          className="w-full mt-2"
        >
          Sign In
        </Button>
      </form>
    </AuthLayout>
  );
}
