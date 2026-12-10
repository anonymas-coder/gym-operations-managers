import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  ConfirmationDialog,
  FormInput,
  StatusText,
} from '../../../../components/ui';
import type { ProfileRecord, RoleCode } from '../../../../core/types/database';
import { formatIsoDate } from '../../../../core/utils/formatters';
import { settingsService } from '../../services/settingsService';
import {
  validateOwnerProfilePayload,
  validatePasswordChangePayload,
} from '../../utils/settingsCalculations';

interface OwnerAccountSettingsPanelProps {
  organizationId: string;
  organizationName: string;
  user: User;
  activeRole: RoleCode | null;
  ownerProfile: ProfileRecord | null;
  onProfileUpdated: (profile: ProfileRecord) => void;
  onActivityLogged: () => void;
  onSignOut: () => Promise<void>;
}

export function OwnerAccountSettingsPanel({
  organizationId,
  organizationName,
  user,
  activeRole,
  ownerProfile,
  onProfileUpdated,
  onActivityLogged,
  onSignOut,
}: OwnerAccountSettingsPanelProps) {
  const [fullName, setFullName] = useState(
    ownerProfile?.full_name ||
      (user.user_metadata?.full_name as string | undefined) ||
      ''
  );
  const [phone, setPhone] = useState(
    ownerProfile?.phone ||
      (user.user_metadata?.phone as string | undefined) ||
      ''
  );

  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  const [isSignOutDialogOpen, setIsSignOutDialogOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    setFullName(
      ownerProfile?.full_name ||
        (user.user_metadata?.full_name as string | undefined) ||
        ''
    );
    setPhone(
      ownerProfile?.phone ||
        (user.user_metadata?.phone as string | undefined) ||
        ''
    );
  }, [ownerProfile, user]);

  const handleSaveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);

    const validationError = validateOwnerProfilePayload({
      full_name: fullName,
      phone,
    });
    if (validationError) {
      setProfileError(validationError);
      return;
    }

    setIsSavingProfile(true);
    const res = await settingsService.updateOwnerProfile(
      organizationId,
      user.id,
      {
        full_name: fullName,
        phone,
      }
    );
    setIsSavingProfile(false);

    if (!res.ok || !res.data) {
      setProfileError(res.error?.message || 'Unable to update owner profile.');
      return;
    }

    setProfileSuccess('Owner personal profile updated across Supabase Auth & database.');
    onProfileUpdated(res.data);
    onActivityLogged();
  };

  const handleChangePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    const validationError = validatePasswordChangePayload({
      newPassword,
      confirmPassword,
    });
    if (validationError) {
      setPasswordError(validationError);
      return;
    }

    setIsChangingPassword(true);
    const res = await settingsService.changeOwnerPassword(
      organizationId,
      user.id,
      { newPassword, confirmPassword }
    );
    setIsChangingPassword(false);

    if (!res.ok) {
      setPasswordError(res.error?.message || 'Unable to change account password.');
      return;
    }

    setNewPassword('');
    setConfirmPassword('');
    setPasswordSuccess('Password updated securely via Supabase Auth.');
    onActivityLogged();
  };

  const handleSendPasswordReset = async () => {
    if (!user.email) {
      setResetError('No verified email address found on this owner account.');
      return;
    }
    setResetError(null);
    setResetMessage(null);
    setIsSendingReset(true);

    const res = await settingsService.sendOwnerPasswordReset(
      organizationId,
      user.id,
      user.email
    );
    setIsSendingReset(false);

    if (!res.ok) {
      setResetError(res.error?.message || 'Unable to send password recovery email.');
      return;
    }

    setResetMessage(
      `Password reset link sent to ${user.email}. Follow the link in your inbox to recover access anytime.`
    );
    onActivityLogged();
  };

  return (
    <div className="space-y-6">
      {/* Owner Account Overview */}
      <Card>
        <CardHeader
          title="Authenticated Owner Account"
          description="Your Supabase Auth identity and Row Level Security ownership assignment."
          action={
            <Button
              variant="danger"
              size="sm"
              leftIcon={<LogOut className="h-4 w-4" />}
              onClick={() => setIsSignOutDialogOpen(true)}
            >
              Sign Out
            </Button>
          }
        />
        <CardContent>
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div>
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Owner Email
              </dt>
              <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 break-all">
                {user.email || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Authorized Role & Gym
              </dt>
              <dd className="mt-1 flex items-center gap-2">
                <StatusText
                  label={
                    activeRole
                      ? activeRole.charAt(0).toUpperCase() + activeRole.slice(1)
                      : 'Owner'
                  }
                  tone="success"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {organizationName}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Account Created
              </dt>
              <dd className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {formatIsoDate(user.created_at)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                User Identifier
              </dt>
              <dd className="mt-1 text-xs font-mono-data text-slate-600 dark:text-slate-300 truncate">
                {user.id}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Personal Info Form */}
        <Card>
          <CardHeader
            title="Update Personal Information"
            description="Keeps your profile name and contact number synced across receipts and audit logs."
          />
          <CardContent>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <FormInput
                id="owner-full-name"
                label="Full Name *"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full name"
                required
              />
              <FormInput
                id="owner-phone"
                label="Phone Number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g., +92 300 1234567"
              />
              <FormInput
                id="owner-email-readonly"
                label="Primary Login Email"
                value={user.email ?? ''}
                disabled
                hint="Managed by Supabase Auth identity verification."
              />

              {profileError ? (
                <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                  {profileError}
                </p>
              ) : null}
              {profileSuccess ? (
                <div
                  role="status"
                  className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{profileSuccess}</span>
                </div>
              ) : null}

              <div className="pt-1 flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  isLoading={isSavingProfile}
                  leftIcon={<UserCheck className="h-4 w-4" />}
                >
                  Update Personal Info
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Change Password & Recovery */}
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Change Password"
              description="Update your Supabase Auth login password for this owner account."
            />
            <CardContent>
              <form onSubmit={handleChangePassword} className="space-y-4">
                <div className="relative">
                  <FormInput
                    id="owner-new-password"
                    label="New Password *"
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={
                      showNewPassword ? 'Hide new password' : 'Show new password'
                    }
                    className="absolute right-2.5 top-[34px] h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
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
                    id="owner-confirm-password"
                    label="Confirm New Password *"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword
                        ? 'Hide confirm password'
                        : 'Show confirm password'
                    }
                    className="absolute right-2.5 top-[34px] h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {passwordError ? (
                  <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                    {passwordError}
                  </p>
                ) : null}
                {passwordSuccess ? (
                  <div
                    role="status"
                    className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400"
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{passwordSuccess}</span>
                  </div>
                ) : null}

                <div className="pt-1 flex justify-end">
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    isLoading={isChangingPassword}
                    leftIcon={<KeyRound className="h-4 w-4" />}
                  >
                    Update Password
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader
              title="Forgotten Password Recovery Email"
              description="Send a secure Supabase password recovery link to your registered owner email."
            />
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Recovery destination:{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {user.email || 'Not set'}
                  </span>
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  isLoading={isSendingReset}
                  leftIcon={<Mail className="h-4 w-4" />}
                  onClick={handleSendPasswordReset}
                >
                  Send Recovery Link
                </Button>
              </div>
              {resetError ? (
                <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                  {resetError}
                </p>
              ) : null}
              {resetMessage ? (
                <p
                  className="text-xs text-emerald-700 dark:text-emerald-400"
                  role="status"
                >
                  {resetMessage}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmationDialog
        isOpen={isSignOutDialogOpen}
        onClose={() => setIsSignOutDialogOpen(false)}
        onConfirm={async () => {
          setIsSigningOut(true);
          await onSignOut();
          setIsSigningOut(false);
          setIsSignOutDialogOpen(false);
        }}
        isLoading={isSigningOut}
        title="Sign Out of Workspace"
        description="You will be signed out of your current Supabase session and returned to the owner sign-in page."
        confirmLabel="Sign Out"
      />
    </div>
  );
}
