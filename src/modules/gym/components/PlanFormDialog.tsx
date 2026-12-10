import { useEffect, useState, type FormEvent } from 'react';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../../components/ui';
import type { MembershipPlanRecord } from '../../../core/types/database';
import {
  membershipService,
  validatePlanPayload,
  type MembershipPlanPayload,
} from '../services/membershipService';

interface PlanFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  currency: string;
  initialPlan?: MembershipPlanRecord | null;
  onSaved: (plan: MembershipPlanRecord) => void;
}

const DURATION_PRESETS = [
  { label: 'Monthly (30d)', days: 30 },
  { label: '3 Months (90d)', days: 90 },
  { label: '6 Months (180d)', days: 180 },
  { label: 'Yearly (365d)', days: 365 },
];

export function PlanFormDialog({
  isOpen,
  onClose,
  organizationId,
  currency,
  initialPlan = null,
  onSaved,
}: PlanFormDialogProps) {
  const isEditing = Boolean(initialPlan);

  const [planName, setPlanName] = useState('');
  const [durationDays, setDurationDays] = useState('30');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState('true');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    if (initialPlan) {
      setPlanName(initialPlan.plan_name);
      setDurationDays(String(initialPlan.duration_days));
      setPrice(String(initialPlan.price));
      setDescription(initialPlan.description ?? '');
      setIsActive(initialPlan.is_active ? 'true' : 'false');
    } else {
      setPlanName('');
      setDurationDays('30');
      setPrice('');
      setDescription('');
      setIsActive('true');
    }

    setFormError(null);
    setIsSubmitting(false);
  }, [isOpen, initialPlan]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const parsedDuration = Number.parseInt(durationDays, 10);
    const parsedPrice = Number.parseFloat(price);

    const payload: MembershipPlanPayload = {
      plan_name: planName,
      duration_days: Number.isNaN(parsedDuration) ? 0 : parsedDuration,
      price: Number.isNaN(parsedPrice) ? -1 : parsedPrice,
      description: description.trim() || null,
      is_active: isActive === 'true',
    };

    const validationError = validatePlanPayload(payload);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    const result =
      isEditing && initialPlan
        ? await membershipService.updatePlan(organizationId, initialPlan.id, payload)
        : await membershipService.createPlan(organizationId, payload);
    setIsSubmitting(false);

    if (!result.ok || !result.data) {
      setFormError(result.error?.message || 'Unable to save membership plan.');
      return;
    }

    onSaved(result.data);
    onClose();
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={isEditing ? 'Edit Membership Plan' : 'Create Membership Plan'}
      description="Configure plan pricing, duration in days, and availability for member enrollment."
      submitLabel={isEditing ? 'Save Plan' : 'Create Plan'}
      isSubmitting={isSubmitting}
      formError={formError}
      maxWidthClass="max-w-lg"
    >
      <FormInput
        id="plan-name-input"
        label="Plan Name *"
        placeholder="e.g., Monthly, 3 Months, Yearly"
        value={planName}
        onChange={(e) => setPlanName(e.target.value)}
        required
      />

      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
          Quick Duration Presets
        </span>
        <div className="flex flex-wrap gap-2">
          {DURATION_PRESETS.map((preset) => (
            <Button
              key={preset.days}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setDurationDays(String(preset.days))}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormInput
          id="plan-duration-input"
          label="Duration (Days) *"
          type="number"
          min="1"
          step="1"
          value={durationDays}
          onChange={(e) => setDurationDays(e.target.value)}
          required
        />
        <FormInput
          id="plan-price-input"
          label={`Price (${currency}) *`}
          type="number"
          min="0"
          step="0.01"
          placeholder="49.00"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          required
        />
      </div>

      <FormSelect
        id="plan-active-select"
        label="Plan Status"
        value={isActive}
        onChange={(e) => setIsActive(e.target.value)}
      >
        <option value="true">Active (available for enrollment)</option>
        <option value="false">Inactive (hidden from new assignments)</option>
      </FormSelect>

      <FormTextarea
        id="plan-description-input"
        label="Description"
        placeholder="Included facilities, class access, or terms..."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
    </FormDialog>
  );
}
