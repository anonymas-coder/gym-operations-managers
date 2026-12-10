import { useState, type FormEvent } from 'react';
import { useAuth } from '../../core/contexts/AuthContext';
import { organizationService } from '../../core/services/organizationService';
import { slugifyName } from '../../core/utils/formatters';
import { validateRequiredText, validateSlug } from '../../core/validation/validators';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader } from '../../components/ui/Card';
import { FormInput, FormSelect } from '../../components/ui/FormField';

export function OrganizationOnboarding() {
  const { user, refreshOrganizations, signOut } = useAuth();
  const [gymName, setGymName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [currency, setCurrency] = useState('USD');
  const [timezone, setTimezone] = useState('UTC');

  const [errors, setErrors] = useState<{
    gymName?: string | null;
    slug?: string | null;
  }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleNameChange = (value: string) => {
    setGymName(value);
    if (!slugManuallyEdited) {
      setSlug(slugifyName(value));
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    setSubmitError(null);

    const nameCheck = validateRequiredText(gymName, 'Gym Name');
    const slugCheck = validateSlug(slug);
    if (!nameCheck.valid || !slugCheck.valid) {
      setErrors({
        gymName: nameCheck.error,
        slug: slugCheck.error,
      });
      return;
    }

    setIsSubmitting(true);
    const result = await organizationService.createOrganizationWithOwner({
      name: gymName,
      slug,
      industryType: 'gym',
      currency,
      timezone,
    });
    setIsSubmitting(false);

    if (!result.ok) {
      setSubmitError(
        result.error?.message ?? 'Unable to create gym organization.'
      );
      return;
    }

    await refreshOrganizations();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
      <div className="w-full max-w-lg">
        <Card>
          <CardHeader
            title="Create Your Gym Organization"
            description={`Signed in as ${user?.email ?? 'owner'}. Provision your multi-tenant gym workspace to continue.`}
            action={
              <Button variant="ghost" size="sm" onClick={() => void signOut()}>
                Sign out
              </Button>
            }
          />
          <CardContent>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <FormInput
                id="org-gym-name"
                label="Gym Business Name"
                placeholder="Iron Peak Athletics"
                value={gymName}
                onChange={(e) => handleNameChange(e.target.value)}
                error={errors.gymName}
              />

              <FormInput
                id="org-slug"
                label="Organization Slug"
                placeholder="iron-peak-athletics"
                value={slug}
                onChange={(e) => {
                  setSlugManuallyEdited(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                error={errors.slug}
                hint="Unique URL-safe identifier for your gym organization."
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormSelect
                  id="org-currency"
                  label="Reporting Currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="INR">INR (₹)</option>
                  <option value="AUD">AUD (A$)</option>
                  <option value="CAD">CAD (C$)</option>
                </FormSelect>

                <FormSelect
                  id="org-timezone"
                  label="Primary Timezone"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  <option value="UTC">UTC</option>
                  <option value="America/New_York">America/New_York</option>
                  <option value="America/Los_Angeles">America/Los_Angeles</option>
                  <option value="Europe/London">Europe/London</option>
                  <option value="Asia/Kolkata">Asia/Kolkata</option>
                  <option value="Asia/Singapore">Asia/Singapore</option>
                </FormSelect>
              </div>

              {submitError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
                >
                  {submitError}
                </div>
              ) : null}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                isLoading={isSubmitting}
                className="w-full"
              >
                Create Gym Workspace
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
