import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
  StatusText,
} from '../../../components/ui';
import type {
  GymMemberRecord,
  MembershipPlanRecord,
  MembershipRecord,
} from '../../../core/types/database';
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import {
  membershipService,
  validateMembershipAssignmentPayload,
} from '../services/membershipService';
import {
  addDaysToIsoDate,
  calculateNetPayable,
  computeMembershipStatus,
  getTodayIsoDate,
  suggestRenewalStartDate,
} from '../utils/membershipCalculations';

interface MembershipFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  currency: string;
  members: GymMemberRecord[];
  plans: MembershipPlanRecord[];
  preselectedMemberId?: string | null;
  renewingMembership?: MembershipRecord | null;
  onSaved: (membershipId: string) => void;
}

export function MembershipFormDialog({
  isOpen,
  onClose,
  organizationId,
  currency,
  members,
  plans,
  preselectedMemberId = null,
  renewingMembership = null,
  onSaved,
}: MembershipFormDialogProps) {
  const isRenewal = Boolean(renewingMembership);

  const [memberId, setMemberId] = useState('');
  const [planId, setPlanId] = useState('');
  const [startDate, setStartDate] = useState(getTodayIsoDate());
  const [expiryDate, setExpiryDate] = useState(getTodayIsoDate());
  const [expiryManuallyEdited, setExpiryManuallyEdited] = useState(false);
  const [totalFee, setTotalFee] = useState('0');
  const [discount, setDiscount] = useState('0');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const availablePlans = useMemo(
    () =>
      plans.filter(
        (p) => p.is_active || (renewingMembership && p.id === renewingMembership.plan_id)
      ),
    [plans, renewingMembership]
  );

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === planId) ?? null,
    [plans, planId]
  );

  useEffect(() => {
    if (!isOpen) return;

    const today = getTodayIsoDate();
    const defaultMember =
      renewingMembership?.member_id ??
      preselectedMemberId ??
      members[0]?.id ??
      '';

    const preferredPlan =
      (renewingMembership
        ? plans.find((p) => p.id === renewingMembership.plan_id)
        : null) ??
      availablePlans[0] ??
      plans[0] ??
      null;

    const initialStart = renewingMembership
      ? suggestRenewalStartDate(renewingMembership.expiry_date, today)
      : today;

    const initialExpiry = preferredPlan
      ? addDaysToIsoDate(initialStart, preferredPlan.duration_days)
      : initialStart;

    setMemberId(defaultMember);
    setPlanId(preferredPlan?.id ?? '');
    setStartDate(initialStart);
    setExpiryDate(initialExpiry);
    setExpiryManuallyEdited(false);
    setTotalFee(preferredPlan ? String(preferredPlan.price) : '0');
    setDiscount('0');
    setNotes('');
    setFormError(null);
    setIsSubmitting(false);
  }, [isOpen, renewingMembership, preselectedMemberId, members, plans, availablePlans]);

  const handlePlanChange = (nextPlanId: string) => {
    setPlanId(nextPlanId);
    const plan = plans.find((p) => p.id === nextPlanId);
    if (plan) {
      setTotalFee(String(plan.price));
      if (!expiryManuallyEdited && startDate) {
        setExpiryDate(addDaysToIsoDate(startDate, plan.duration_days));
      }
    }
  };

  const handleStartDateChange = (nextStartDate: string) => {
    setStartDate(nextStartDate);
    if (!expiryManuallyEdited && selectedPlan && nextStartDate) {
      setExpiryDate(addDaysToIsoDate(nextStartDate, selectedPlan.duration_days));
    }
  };

  const parsedTotalFee = Number.parseFloat(totalFee || '0');
  const parsedDiscount = Number.parseFloat(discount || '0');
  const netPayable = calculateNetPayable(parsedTotalFee, parsedDiscount);

  const previewStatus = useMemo(() => {
    if (!startDate || !expiryDate) return 'active';
    return computeMembershipStatus({
      start_date: startDate,
      expiry_date: expiryDate,
      status: 'active',
    });
  }, [startDate, expiryDate]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const payload = {
      member_id: memberId,
      plan_id: planId,
      start_date: startDate,
      expiry_date: expiryDate,
      total_fee: Number.isNaN(parsedTotalFee) ? -1 : parsedTotalFee,
      discount: Number.isNaN(parsedDiscount) ? -1 : parsedDiscount,
      notes: notes.trim() || null,
    };

    const validationError = validateMembershipAssignmentPayload(payload);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    const result =
      isRenewal && renewingMembership
        ? await membershipService.renewMembership(
            organizationId,
            renewingMembership.id,
            payload
          )
        : await membershipService.createMembership(organizationId, payload);
    setIsSubmitting(false);

    if (!result.ok || !result.data) {
      setFormError(result.error?.message || 'Unable to save membership record.');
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
      title={isRenewal ? 'Renew Membership' : 'Assign Membership'}
      description={
        isRenewal
          ? 'Create a new linked renewal record while preserving the previous membership history.'
          : 'Assign a membership plan to a member with automatic expiry calculation.'
      }
      submitLabel={isRenewal ? 'Confirm Renewal' : 'Assign Membership'}
      isSubmitting={isSubmitting}
      formError={formError}
      maxWidthClass="max-w-xl"
    >
      {isRenewal && renewingMembership ? (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
          <p className="font-semibold">
            Renewing from: {renewingMembership.plan_name_snapshot}
          </p>
          <p>
            Previous period: {formatIsoDate(renewingMembership.start_date)} →{' '}
            {formatIsoDate(renewingMembership.expiry_date)}. The previous record remains
            preserved in member history.
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormSelect
          id="membership-member-select"
          label="Member *"
          value={memberId}
          onChange={(e) => setMemberId(e.target.value)}
          disabled={isRenewal || Boolean(preselectedMemberId)}
        >
          <option value="">Select a member...</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.full_name} ({m.member_code || m.phone})
            </option>
          ))}
        </FormSelect>

        <FormSelect
          id="membership-plan-select"
          label="Membership Plan *"
          value={planId}
          onChange={(e) => handlePlanChange(e.target.value)}
        >
          <option value="">Select a plan...</option>
          {availablePlans.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.plan_name} ({plan.duration_days}d ·{' '}
              {formatCurrencyAmount(plan.price, currency)})
              {!plan.is_active ? ' [Inactive]' : ''}
            </option>
          ))}
        </FormSelect>

        <FormInput
          id="membership-start-date"
          label="Start Date *"
          type="date"
          value={startDate}
          onChange={(e) => handleStartDateChange(e.target.value)}
          required
        />

        <FormInput
          id="membership-expiry-date"
          label="Expiry Date *"
          type="date"
          value={expiryDate}
          onChange={(e) => {
            setExpiryManuallyEdited(true);
            setExpiryDate(e.target.value);
          }}
          hint={
            selectedPlan
              ? `Auto-calculated for ${selectedPlan.duration_days} days`
              : undefined
          }
          required
        />

        <FormInput
          id="membership-total-fee"
          label={`Total Fee (${currency}) *`}
          type="number"
          min="0"
          step="0.01"
          value={totalFee}
          onChange={(e) => setTotalFee(e.target.value)}
          required
        />

        <FormInput
          id="membership-discount"
          label={`Discount (${currency})`}
          type="number"
          min="0"
          step="0.01"
          value={discount}
          onChange={(e) => setDiscount(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3 text-sm">
        <div>
          <span className="text-xs text-slate-500 dark:text-slate-400">Net Payable</span>
          <p className="font-semibold font-mono-data tabular-nums text-slate-900 dark:text-slate-100">
            {formatCurrencyAmount(netPayable, currency)}
          </p>
        </div>
        <div className="text-right">
          <span className="text-xs text-slate-500 dark:text-slate-400 block mb-0.5">
            Initial Status
          </span>
          <StatusText
            label={
              previewStatus.charAt(0).toUpperCase() + previewStatus.slice(1)
            }
            tone={
              previewStatus === 'active'
                ? 'success'
                : previewStatus === 'expired'
                  ? 'danger'
                  : 'neutral'
            }
          />
        </div>
      </div>

      <FormTextarea
        id="membership-notes"
        label="Notes"
        placeholder="Payment terms, promo details, or renewal notes..."
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
    </FormDialog>
  );
}
