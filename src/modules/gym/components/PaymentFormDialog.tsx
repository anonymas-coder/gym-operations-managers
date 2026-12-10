import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
  StatusText,
} from '../../../components/ui';
import type {
  GymMemberRecord,
  PaymentMethod,
} from '../../../core/types/database';
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import {
  paymentService,
  validatePaymentPayload,
  type MembershipBalanceItem,
} from '../services/paymentService';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import {
  calculateRemainingBalance,
  computeMembershipPaymentState,
  roundCurrency,
} from '../utils/paymentCalculations';

interface PaymentFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  currency: string;
  members: GymMemberRecord[];
  balances: MembershipBalanceItem[];
  preselectedMemberId?: string | null;
  preselectedMembershipId?: string | null;
  onRecorded: (paymentId: string) => void;
}

function generateSubmissionKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function PaymentFormDialog({
  isOpen,
  onClose,
  organizationId,
  currency,
  members,
  balances,
  preselectedMemberId = null,
  preselectedMembershipId = null,
  onRecorded,
}: PaymentFormDialogProps) {
  const [memberId, setMemberId] = useState('');
  const [membershipId, setMembershipId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayIsoDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentStatus, setPaymentStatus] = useState<'completed' | 'pending' | 'failed'>(
    'completed'
  );
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const memberMemberships = useMemo(
    () =>
      balances.filter(
        (b) => b.member_id === memberId && b.status !== 'cancelled'
      ),
    [balances, memberId]
  );

  const selectedMembership = useMemo(
    () => memberMemberships.find((m) => m.membership_id === membershipId) ?? null,
    [memberMemberships, membershipId]
  );

  useEffect(() => {
    if (!isOpen) return;

    const activeMembers = members.filter((m) => !m.deleted_at);
    const defaultMember =
      preselectedMemberId ||
      balances.find((b) => b.status !== 'cancelled' && b.remaining_balance > 0)?.member_id ||
      activeMembers[0]?.id ||
      '';

    const forMember = balances.filter(
      (b) => b.member_id === defaultMember && b.status !== 'cancelled'
    );
    const preferredBalance =
      (preselectedMembershipId
        ? forMember.find((b) => b.membership_id === preselectedMembershipId)
        : null) ??
      forMember.find((b) => b.remaining_balance > 0) ??
      forMember[0] ??
      null;

    setMemberId(defaultMember);
    setMembershipId(preferredBalance?.membership_id ?? '');
    setAmountInput(
      preferredBalance && preferredBalance.remaining_balance > 0
        ? String(preferredBalance.remaining_balance)
        : ''
    );
    setPaymentDate(getTodayIsoDate());
    setPaymentMethod('cash');
    setPaymentStatus('completed');
    setReferenceNumber('');
    setNotes('');
    setIdempotencyKey(generateSubmissionKey());
    setFormError(null);
    setIsSubmitting(false);
  }, [isOpen, members, balances, preselectedMemberId, preselectedMembershipId]);

  const handleMemberChange = (nextMemberId: string) => {
    setMemberId(nextMemberId);
    const forMember = balances.filter(
      (b) => b.member_id === nextMemberId && b.status !== 'cancelled'
    );
    const nextMembership =
      forMember.find((b) => b.remaining_balance > 0) ?? forMember[0] ?? null;
    setMembershipId(nextMembership?.membership_id ?? '');
    setAmountInput(
      nextMembership && nextMembership.remaining_balance > 0
        ? String(nextMembership.remaining_balance)
        : ''
    );
  };

  const handleMembershipChange = (nextMembershipId: string) => {
    setMembershipId(nextMembershipId);
    const target = memberMemberships.find((m) => m.membership_id === nextMembershipId);
    if (target && target.remaining_balance > 0) {
      setAmountInput(String(target.remaining_balance));
    } else {
      setAmountInput('');
    }
  };

  const parsedAmount = Number.parseFloat(amountInput || '0');
  const safeParsedAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? roundCurrency(parsedAmount) : 0;

  const projectedRemaining = useMemo(() => {
    if (!selectedMembership) return 0;
    if (paymentStatus !== 'completed') {
      return selectedMembership.remaining_balance;
    }
    return calculateRemainingBalance(
      selectedMembership.net_fee,
      selectedMembership.paid_amount + safeParsedAmount
    );
  }, [selectedMembership, paymentStatus, safeParsedAmount]);

  const projectedState = useMemo(() => {
    if (!selectedMembership) return 'unpaid';
    const nextPaid =
      paymentStatus === 'completed'
        ? selectedMembership.paid_amount + safeParsedAmount
        : selectedMembership.paid_amount;
    return computeMembershipPaymentState(selectedMembership.net_fee, nextPaid);
  }, [selectedMembership, paymentStatus, safeParsedAmount]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    const payload = {
      member_id: memberId,
      membership_id: membershipId,
      amount: Number.isNaN(parsedAmount) ? 0 : parsedAmount,
      payment_method: paymentMethod,
      payment_date: paymentDate,
      payment_status: paymentStatus,
      reference_number: referenceNumber.trim() || null,
      notes: notes.trim() || null,
      idempotency_key: idempotencyKey,
    };

    const validationError = validatePaymentPayload(
      payload,
      selectedMembership?.remaining_balance
    );
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    const result = await paymentService.recordPayment(
      organizationId,
      payload,
      selectedMembership?.remaining_balance
    );
    setIsSubmitting(false);

    if (!result.ok || !result.data) {
      setFormError(result.error?.message || 'Failed to record payment.');
      return;
    }

    onRecorded(result.data);
    onClose();
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title="Record Payment"
      description="Record a full or partial payment against a member's membership. Finalized payments are immutable."
      submitLabel="Record Payment"
      isSubmitting={isSubmitting}
      formError={formError}
      maxWidthClass="max-w-xl"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormSelect
          id="payment-member-select"
          label="Member *"
          value={memberId}
          onChange={(e) => handleMemberChange(e.target.value)}
          disabled={Boolean(preselectedMemberId)}
        >
          <option value="">Select a member...</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.full_name} ({m.member_code || m.phone})
            </option>
          ))}
        </FormSelect>

        <FormSelect
          id="payment-membership-select"
          label="Membership *"
          value={membershipId}
          onChange={(e) => handleMembershipChange(e.target.value)}
          disabled={Boolean(preselectedMembershipId) || memberMemberships.length === 0}
        >
          {memberMemberships.length === 0 ? (
            <option value="">No active/billable memberships</option>
          ) : (
            memberMemberships.map((ms) => (
              <option key={ms.membership_id} value={ms.membership_id}>
                {ms.plan_name_snapshot} ({formatIsoDate(ms.start_date)}) · Bal:{' '}
                {formatCurrencyAmount(ms.remaining_balance, currency)}
              </option>
            ))
          )}
        </FormSelect>
      </div>

      {selectedMembership ? (
        <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 text-sm">
          <div>
            <span className="block text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Total Fee
            </span>
            <span className="font-semibold font-mono-data tabular-nums text-slate-900 dark:text-slate-100">
              {formatCurrencyAmount(selectedMembership.net_fee, currency)}
            </span>
            {selectedMembership.discount > 0 ? (
              <span className="block text-[11px] text-slate-500">
                Disc. {formatCurrencyAmount(selectedMembership.discount, currency)}
              </span>
            ) : null}
          </div>
          <div>
            <span className="block text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Previous Paid
            </span>
            <span className="font-semibold font-mono-data tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatCurrencyAmount(selectedMembership.paid_amount, currency)}
            </span>
          </div>
          <div>
            <span className="block text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Remaining Balance
            </span>
            <span
              className={`font-semibold font-mono-data tabular-nums ${
                selectedMembership.remaining_balance > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatCurrencyAmount(selectedMembership.remaining_balance, currency)}
            </span>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <FormInput
            id="payment-amount-input"
            label={`Current Payment Amount (${currency}) *`}
            type="number"
            min="0.01"
            step="0.01"
            placeholder="0.00"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            required
          />
          {selectedMembership && selectedMembership.remaining_balance > 0 ? (
            <div className="mt-1.5 flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setAmountInput(String(selectedMembership.remaining_balance))
                }
              >
                Pay Full Balance (
                {formatCurrencyAmount(selectedMembership.remaining_balance, currency)})
              </Button>
            </div>
          ) : null}
        </div>

        <FormInput
          id="payment-date-input"
          label="Payment Date *"
          type="date"
          value={paymentDate}
          onChange={(e) => setPaymentDate(e.target.value)}
          required
        />

        <FormSelect
          id="payment-method-select"
          label="Payment Method *"
          value={paymentMethod}
          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
        >
          <option value="cash">Cash</option>
          <option value="bank_transfer">Bank Transfer</option>
          <option value="other">Other</option>
        </FormSelect>

        <FormSelect
          id="payment-status-select"
          label="Payment Status *"
          value={paymentStatus}
          onChange={(e) =>
            setPaymentStatus(
              e.target.value as 'completed' | 'pending' | 'failed'
            )
          }
          hint="Only completed payments count as received income."
        >
          <option value="completed">Completed (Received)</option>
          <option value="pending">Pending Verification</option>
          <option value="failed">Failed Attempt</option>
        </FormSelect>
      </div>

      <FormInput
        id="payment-reference-input"
        label="Reference Number"
        placeholder="Bank transfer ref, slip #, or transaction ID"
        value={referenceNumber}
        onChange={(e) => setReferenceNumber(e.target.value)}
      />

      {selectedMembership ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs">
          <div>
            <span className="text-slate-500 dark:text-slate-400">
              Balance After Payment:{' '}
            </span>
            <span className="font-semibold font-mono-data text-slate-900 dark:text-slate-100">
              {formatCurrencyAmount(projectedRemaining, currency)}
            </span>
          </div>
          <StatusText
            label={`Membership Status: ${
              projectedState.charAt(0).toUpperCase() + projectedState.slice(1)
            }`}
            tone={
              projectedState === 'paid'
                ? 'success'
                : projectedState === 'partial'
                  ? 'warning'
                  : 'neutral'
            }
          />
        </div>
      ) : null}

      <FormTextarea
        id="payment-notes-input"
        label="Notes"
        placeholder="Installment details, payer note, or authorization memo..."
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
    </FormDialog>
  );
}
