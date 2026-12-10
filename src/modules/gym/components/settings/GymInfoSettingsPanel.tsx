import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Building2, CheckCircle2, Dumbbell, Trash2, Upload } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../../../components/ui';
import { validateOrganizationLogoFile } from '../../../../core/services/storageService';
import type { OrganizationRecord } from '../../../../core/types/database';
import { settingsService } from '../../services/settingsService';
import {
  SUPPORTED_CURRENCIES,
  SUPPORTED_TIMEZONES,
  validateGymInfoPayload,
  type BusinessProfileSettings,
} from '../../utils/settingsCalculations';

interface GymInfoSettingsPanelProps {
  organization: OrganizationRecord;
  userId: string | null;
  initialLogoSignedUrl: string | null;
  initialBusinessProfile: BusinessProfileSettings;
  onGymUpdated: (result: {
    organization: OrganizationRecord;
    logoSignedUrl: string | null;
    businessProfile: BusinessProfileSettings;
  }) => Promise<void> | void;
}

export function GymInfoSettingsPanel({
  organization,
  userId,
  initialLogoSignedUrl,
  initialBusinessProfile,
  onGymUpdated,
}: GymInfoSettingsPanelProps) {
  const [name, setName] = useState(organization.name);
  const [contactNumber, setContactNumber] = useState(
    organization.contact_number ?? ''
  );
  const [email, setEmail] = useState(organization.email ?? '');
  const [address, setAddress] = useState(organization.address ?? '');
  const [currency, setCurrency] = useState(organization.currency || 'USD');
  const [timezone, setTimezone] = useState(organization.timezone || 'UTC');
  const [businessProfile, setBusinessProfile] =
    useState<BusinessProfileSettings>(initialBusinessProfile);

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(
    initialLogoSignedUrl
  );
  const [removeLogo, setRemoveLogo] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setName(organization.name);
    setContactNumber(organization.contact_number ?? '');
    setEmail(organization.email ?? '');
    setAddress(organization.address ?? '');
    setCurrency(organization.currency || 'USD');
    setTimezone(organization.timezone || 'UTC');
    setBusinessProfile(initialBusinessProfile);
    setLogoFile(null);
    setLogoPreviewUrl(initialLogoSignedUrl);
    setRemoveLogo(false);
  }, [organization, initialLogoSignedUrl, initialBusinessProfile]);

  useEffect(() => {
    if (!logoFile) return;
    const objectUrl = URL.createObjectURL(logoFile);
    setLogoPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [logoFile]);

  const handleLogoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    const validationErr = validateOrganizationLogoFile(file);
    if (validationErr) {
      setErrorMsg(validationErr);
      event.target.value = '';
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setLogoFile(file);
    setRemoveLogo(false);
  };

  const handleRemoveLogo = () => {
    setLogoFile(null);
    setLogoPreviewUrl(null);
    setRemoveLogo(true);
    setSuccessMsg(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const payload = {
      name,
      contact_number: contactNumber,
      email,
      address,
      currency,
      timezone,
      businessProfile,
    };

    const clientError = validateGymInfoPayload(payload);
    if (clientError) {
      setErrorMsg(clientError);
      return;
    }

    setIsSaving(true);
    const res = await settingsService.updateGymInformation(
      organization.id,
      userId,
      payload,
      {
        logoFile,
        removeLogo,
        currentLogoPath: organization.logo_url,
      }
    );
    setIsSaving(false);

    if (!res.ok || !res.data) {
      setErrorMsg(res.error?.message || 'Unable to update gym information.');
      return;
    }

    setLogoFile(null);
    setRemoveLogo(false);
    setSuccessMsg('Gym profile and branding saved to Supabase.');
    await onGymUpdated(res.data);
  };

  const hasCustomCurrency =
    Boolean(currency) && !SUPPORTED_CURRENCIES.some((c) => c.code === currency);
  const hasCustomTimezone =
    Boolean(timezone) && !SUPPORTED_TIMEZONES.some((t) => t.value === timezone);

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card>
        <CardHeader
          title="Gym Identity & Branding"
          description="Displayed across member receipts, printed statements, and workspace headers. Logos are stored in private organization storage."
        />
        <CardContent className="space-y-6">
          {/* Logo Upload Section */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-5 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="h-20 w-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
              {logoPreviewUrl ? (
                <img
                  src={logoPreviewUrl}
                  alt={name || 'Gym logo preview'}
                  className="h-full w-full object-contain p-1.5"
                />
              ) : (
                <Dumbbell
                  className="h-8 w-8 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              )}
            </div>

            <div className="flex-1 space-y-2">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Official Gym Logo
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  JPEG, PNG, WebP, or SVG up to 5 MB. Stored in private bucket{' '}
                  <code className="font-mono-data">organization-logos</code>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  htmlFor="gym-logo-upload"
                  className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {logoPreviewUrl ? 'Replace Logo' : 'Upload Logo'}
                  <input
                    id="gym-logo-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/svg+xml"
                    className="sr-only"
                    onChange={handleLogoChange}
                  />
                </label>

                {logoPreviewUrl || organization.logo_url ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={handleRemoveLogo}
                  >
                    Remove Logo
                  </Button>
                ) : null}

                {logoFile ? (
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    Pending upload: {logoFile.name}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Core Gym Details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormInput
              id="gym-name"
              label="Gym Name *"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Iron Forge Fitness Club"
              required
            />
            <FormInput
              id="gym-contact-number"
              label="Contact Number"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="e.g., +92 300 1234567"
            />
            <FormInput
              id="gym-email"
              label="Business Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g., billing@ironforge.pk"
            />
            <FormInput
              id="gym-address"
              label="Street Address & City"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g., 42 Main Boulevard, Gulberg III, Lahore"
            />
            <FormSelect
              id="gym-currency"
              label="Primary Currency *"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              hint="Used across membership fees, payment receipts, expenses, and KPIs."
            >
              {hasCustomCurrency ? (
                <option value={currency}>{currency} (Current)</option>
              ) : null}
              {SUPPORTED_CURRENCIES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </FormSelect>
            <FormSelect
              id="gym-timezone"
              label="Local Timezone *"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              hint="Controls date grouping for attendance check-ins and daily metrics."
            >
              {hasCustomTimezone ? (
                <option value={timezone}>{timezone} (Current)</option>
              ) : null}
              {SUPPORTED_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </FormSelect>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader
          title="Business Registration & Operational Profile"
          description="Supplementary business details used for formal payment receipts, tax compliance, and administrative records."
        />
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormInput
              id="business-registration-number"
              label="Business Registration Number"
              value={businessProfile.registrationNumber}
              onChange={(e) =>
                setBusinessProfile((prev) => ({
                  ...prev,
                  registrationNumber: e.target.value,
                }))
              }
              placeholder="Optional trade license or registration ID"
            />
            <FormInput
              id="business-tax-id"
              label="Tax ID / NTN / VAT Number"
              value={businessProfile.taxId}
              onChange={(e) =>
                setBusinessProfile((prev) => ({ ...prev, taxId: e.target.value }))
              }
              placeholder="Optional tax identifier printed on receipts"
            />
            <FormInput
              id="business-website"
              label="Official Website"
              value={businessProfile.website}
              onChange={(e) =>
                setBusinessProfile((prev) => ({
                  ...prev,
                  website: e.target.value,
                }))
              }
              placeholder="https://yourgym.com"
            />
            <FormInput
              id="business-hours"
              label="Operating Hours"
              value={businessProfile.operatingHours}
              onChange={(e) =>
                setBusinessProfile((prev) => ({
                  ...prev,
                  operatingHours: e.target.value,
                }))
              }
              placeholder="e.g., Mon–Sat · 6:00 AM – 10:00 PM"
            />
          </div>

          <FormInput
            id="business-tagline"
            label="Gym Tagline"
            value={businessProfile.tagline}
            onChange={(e) =>
              setBusinessProfile((prev) => ({ ...prev, tagline: e.target.value }))
            }
            placeholder="Short motto displayed on member onboarding or receipts"
          />

          <FormTextarea
            id="business-notes"
            label="Business Notes & Facility Policies"
            value={businessProfile.businessNotes}
            onChange={(e) =>
              setBusinessProfile((prev) => ({
                ...prev,
                businessNotes: e.target.value,
              }))
            }
            placeholder="Internal notes, locker rules, or billing instructions..."
          />

          {errorMsg ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              {errorMsg}
            </div>
          ) : null}

          {successMsg ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{successMsg}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button
              type="submit"
              variant="primary"
              size="md"
              isLoading={isSaving}
              leftIcon={<Building2 className="h-4 w-4" />}
            >
              Save Gym Information
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
