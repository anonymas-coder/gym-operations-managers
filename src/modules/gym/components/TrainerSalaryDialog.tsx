import { useEffect, useState, type FormEvent } from 'react';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../../components/ui';
import type { PaymentMethod, TrainerRecord } from '../../../core/types/database';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import {
  validateSalaryPaymentPayload,
  type TrainerSalaryPaymentPayload,
} from '../utils/trainerCalculations';

interface TrainerSalaryDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: TrainerSalaryPaymentPayload) => Promise<boolean>;
  trainers: TrainerRecord[];
  preselectedTrainerId?: string | null;
  currency?: string;
}

function formatSalaryType(type: string): string {
  switch (type) {
    case 'fixed':
      return 'Fixed Monthly';
    case 'hourly':
      return 'Hourly';
    case 'commission':
      return 'Commission';
    case 'hybrid':
      return 'Hybrid';
    default:
      return type;
  }
}

export function TrainerSalaryDialog({
  isOpen,
  onClose,
  onSubmit,
  trainers,
  preselectedTrainerId,
  currency = 'USD',
}: TrainerSalaryDialogProps) {
  const [trainerId, setTrainerId] = useState('');
  const [amount, setAmount] = useState('0');
  const [paymentDate, setPaymentDate] = useState(getTodayIsoDate());
  const [paymentPeriod, setPaymentPeriod] = useState(getTodayIsoDate().slice(0, 7)); // YYYY-MM
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [notes, setNotes] = useState('');

  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const activeTrainer = trainers.find((t) => t.id === trainerId);

  useEffect(() => {
    if (!isOpen) return;

    if (preselectedTrainerId) {
      setTrainerId(preselectedTrainerId);
      const t = trainers.find((tr) => tr.id === preselectedTrainerId);
      if (t) {
        setAmount(String(t.salary_amount));
      }
    } else if (trainers.length > 0) {
      setTrainerId(trainers[0].id);
      setAmount(String(trainers[0].salary_amount));
    }
    setPaymentDate(getTodayIsoDate());
    setPaymentPeriod(getTodayIsoDate().slice(0, 7));
    setPaymentMethod('bank_transfer');
    setNotes('');
    setErrors({});
  }, [isOpen, preselectedTrainerId, trainers]);

  const handleTrainerChange = (newId: string) => {
    setTrainerId(newId);
    const t = trainers.find((tr) => tr.id === newId);
    if (t) {
      setAmount(String(t.salary_amount));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});

    const parsedAmount = Number.parseFloat(amount);
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrors({ amount: 'Enter a valid payment amount greater than zero.' });
      return;
    }

    const payload: TrainerSalaryPaymentPayload = {
      trainer_id: trainerId,
      amount: parsedAmount,
      payment_date: paymentDate,
      payment_period: paymentPeriod,
      payment_method: paymentMethod,
      notes: notes.trim() || null,
    };

    const validationError = validateSalaryPaymentPayload(payload);
    if (validationError) {
      setErrors({ form: validationError });
      return;
    }

    try {
      setIsSubmitting(true);
      const success = await onSubmit(payload);
      if (success) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title="Disburse Trainer Salary"
      description="Record an official trainer salary payment. Automatically synchronizes with gym expenses with zero double-counting."
      submitLabel="Disburse & Record Payroll"
      isSubmitting={isSubmitting}
    >
      <div className="space-y-4">
        {errors.form && (
          <div className="p-3 text-xs bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400 border border-red-200 dark:border-red-900/50 rounded-lg">
            {errors.form}
          </div>
        )}

        {/* Trainer Selector */}
        <FormSelect
          id="salary-trainer-id"
          label="Select Trainer *"
          value={trainerId}
          onChange={(e) => handleTrainerChange(e.target.value)}
        >
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name} ({formatSalaryType(t.salary_type)} — {t.salary_amount} {currency})
            </option>
          ))}
        </FormSelect>

        {activeTrainer && (
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs flex justify-between items-center rounded-lg">
            <div>
              <span className="text-slate-500">Contracted Rate:</span>{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono-data">
                {activeTrainer.salary_amount} {currency}
              </span>{' '}
              <span className="text-slate-400">({formatSalaryType(activeTrainer.salary_type)})</span>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              {activeTrainer.status}
            </span>
          </div>
        )}

        {/* Amount & Date */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            id="salary-amount"
            label={`Payment Amount (${currency}) *`}
            type="number"
            min="0"
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={errors.amount}
            required
          />
          <FormInput
            id="salary-payment-date"
            label="Payment Date *"
            type="date"
            value={paymentDate}
            onChange={(e) => setPaymentDate(e.target.value)}
            required
          />
        </div>

        {/* Payment Period & Method */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            id="salary-payment-period"
            label="Payroll Period (YYYY-MM) *"
            placeholder="2026-06"
            value={paymentPeriod}
            onChange={(e) => setPaymentPeriod(e.target.value)}
            required
          />
          <FormSelect
            id="salary-method"
            label="Payment Method *"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
          >
            <option value="bank_transfer">Bank Transfer (IBFT/Direct)</option>
            <option value="cash">Cash</option>
            <option value="card">Debit / Credit Card</option>
            <option value="upi">UPI</option>
            <option value="online">Online / Gateway</option>
            <option value="other">Other</option>
          </FormSelect>
        </div>

        {/* Notes */}
        <FormTextarea
          id="salary-notes"
          label="Payroll Notes / Deduction details (Optional)"
          rows={2}
          placeholder="Includes overtime bonus + sales commission."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
