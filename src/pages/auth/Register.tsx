import { useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { authService } from '../../services/authService';
import {
  validateConfirmPassword,
  validateEmail,
  validatePassword,
  validatePhone,
  validateRequiredText,
} from '../../core/validation/validators';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { Button } from '../../components/ui/Button';
import { FormInput } from '../../components/ui/FormField';

interface RegisterProps {
  onNavigateLogin: () => void;
  onRegistrationSuccess?: () => void;
}

export function Register({
  onNavigateLogin,
  onRegistrationSuccess,
}: RegisterProps) {
  const { refreshOrganizations } = useAuth();

  const [fullName, setFullName] = useState('');
  const [gymName, setGymName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<{
    fullName?: string | null;
    gymName?: string | null;
    email?: string | null;
    phone?: string | null;
    password?: string | null;
    confirmPassword?: string | null;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFieldErrors({});
    setFormError(null);
    setFormSuccess(null);

    const nameCheck = validateRequiredText(fullName, 'Owner full name');
    const gymCheck = validateRequiredText(gymName, 'Gym name');
    const emailCheck = validateEmail(email);
    const phoneCheck = validatePhone(phone);
    const passwordCheck = validatePassword(password);
    const confirmCheck = validateConfirmPassword(password, confirmPassword);

    const nextErrors: typeof fieldErrors = {};
    if (!nameCheck.valid) nextErrors.fullName = nameCheck.error;
    if (!gymCheck.valid) nextErrors.gymName = gymCheck.error;
    if (!emailCheck.valid) nextErrors.email = emailCheck.error;
    if (!phoneCheck.valid) nextErrors.phone = phoneCheck.error;
    if (!passwordCheck.valid) nextErrors.password = passwordCheck.error;
    if (!confirmCheck.valid) nextErrors.confirmPassword = confirmCheck.error;

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    const result = await authService.registerOwner({
      fullName,
      gymName,
      email,
      phone,
      password,
      confirmPassword,
    });

    if (!result.ok || !result.data) {
      setIsSubmitting(false);
      setFormError(
        result.error?.message ?? 'Unable to complete owner registration.'
      );
      return;
    }

    if (result.data.requiresEmailConfirmation) {
      setIsSubmitting(false);
      setFormSuccess(
        'Your owner account has been created. Please confirm your email address using the link sent to your inbox, then sign in.'
      );
      return;
    }

    await refreshOrganizations();
    setIsSubmitting(false);
    onRegistrationSuccess?.();
  };

  return (
    <AuthLayout
      title="Create Gym Owner Account"
      subtitle="Register as an authorized gym owner and provision your organization workspace."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>Already have an owner account?</span>
          <button
            type="button"
            onClick={onNavigateLogin}
            className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            Sign In Instead
          </button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormInput
            id="register-full-name"
            label="Owner Full Name"
            type="text"
            autoComplete="name"
            placeholder="Jordan Mercer"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            error={fieldErrors.fullName}
          />

          <FormInput
            id="register-gym-name"
            label="Gym Name"
            type="text"
            autoComplete="organization"
            placeholder="Iron Peak Athletics"
            value={gymName}
            onChange={(e) => setGymName(e.target.value)}
            error={fieldErrors.gymName}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormInput
            id="register-email"
            label="Email Address"
            type="email"
            autoComplete="email"
            placeholder="owner@yourgym.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
          />

          <FormInput
            id="register-phone"
            label="Phone Number"
            type="tel"
            autoComplete="tel"
            placeholder="+1 555 234 5678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={fieldErrors.phone}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="relative">
            <FormInput
              id="register-password"
              label="Password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Minimum 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2 top-[29px] h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="relative">
            <FormInput
              id="register-confirm-password"
              label="Confirm Password"
              type={showConfirmPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Re-enter password"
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
          Create Owner Account & Workspace
        </Button>
      </form>
    </AuthLayout>
  );
}
