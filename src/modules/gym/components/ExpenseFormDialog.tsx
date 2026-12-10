import { useState, useEffect, type FormEvent } from 'react';
import { Upload, FileText, X } from 'lucide-react';
import type { ExpenseCategory, ExpenseRecord, PaymentMethod } from '../../../core/types/database';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
} from '../../../components/ui';
import { validateExpensePayload, type ExpenseFormPayload } from '../utils/expenseCalculations';
import { getTodayIsoDate } from '../utils/membershipCalculations';

interface ExpenseFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: ExpenseFormPayload, receiptFile: File | null, removeReceipt: boolean) => Promise<void>;
  editingExpense?: ExpenseRecord | null;
  currency: string;
}

export function ExpenseFormDialog({
  isOpen,
  onClose,
  onSubmit,
  editingExpense,
  currency,
}: ExpenseFormDialogProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('utilities');
  const [amountInput, setAmountInput] = useState('');
  const [expenseDate, setExpenseDate] = useState(() => getTodayIsoDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [description, setDescription] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [removeReceipt, setRemoveReceipt] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (editingExpense) {
      setTitle(editingExpense.title || '');
      setCategory(editingExpense.category || 'utilities');
      setAmountInput(String(editingExpense.amount || ''));
      setExpenseDate(editingExpense.expense_date ? editingExpense.expense_date.slice(0, 10) : getTodayIsoDate());
      setPaymentMethod(editingExpense.payment_method || 'bank_transfer');
      setDescription(editingExpense.description || '');
      setReceiptFile(null);
      setRemoveReceipt(false);
    } else {
      setTitle('');
      setCategory('utilities');
      setAmountInput('');
      setExpenseDate(getTodayIsoDate());
      setPaymentMethod('bank_transfer');
      setDescription('');
      setReceiptFile(null);
      setRemoveReceipt(false);
    }
    setErrorMsg(null);
  }, [editingExpense, isOpen]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const payload: ExpenseFormPayload = {
      title,
      category,
      amount: Number(amountInput || 0),
      expense_date: expenseDate,
      payment_method: paymentMethod,
      description: description.trim() || null,
    };

    const validationError = validateExpensePayload(payload);
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit(payload, receiptFile, removeReceipt);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save expense record.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={editingExpense ? 'Edit Operating Expense' : 'Log Operating Expense'}
      description="Record vendor bills, utilities, equipment purchases, or maintenance costs."
      submitLabel={editingExpense ? 'Save Changes' : 'Log Expense'}
      formNotice={errorMsg}
    >
      <div className="space-y-4">
        <FormInput
          id="expense-title-input"
          label="Expense Title / Vendor"
          placeholder="e.g. Monthly Electricity Bill"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormSelect
            id="expense-category-select"
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
          >
            <option value="rent">Rent</option>
            <option value="utilities">Utilities</option>
            <option value="equipment">Equipment</option>
            <option value="salaries">Salaries</option>
            <option value="maintenance">Maintenance</option>
            <option value="marketing">Marketing</option>
            <option value="supplies">Supplies</option>
            <option value="other">Other</option>
          </FormSelect>

          <FormInput
            id="expense-amount-input"
            label={`Amount (${currency})`}
            type="number"
            step="0.01"
            min="0"
            placeholder="250.00"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormInput
            id="expense-date-input"
            label="Payment Date"
            type="date"
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            required
          />

          <FormSelect
            id="expense-method-select"
            label="Payment Method"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
          >
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="upi">UPI</option>
            <option value="online">Online</option>
            <option value="other">Other</option>
          </FormSelect>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
            Description / Notes (Optional)
          </label>
          <textarea
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            rows={2}
            placeholder="Add invoice number, meter reading, or vendor contact notes..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        {/* Receipt Attachment */}
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-4 bg-slate-50/50 dark:bg-slate-800/50 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-indigo-500" />
              Receipt Attachment (Optional)
            </span>
            {editingExpense?.receipt_url && !removeReceipt && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-rose-600 hover:text-rose-700"
                onClick={() => setRemoveReceipt(true)}
              >
                Remove Existing
              </Button>
            )}
          </div>

          {editingExpense?.receipt_url && !removeReceipt && !receiptFile && (
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <span className="font-medium text-emerald-600">✓ Receipt attached in storage</span>
            </div>
          )}

          {removeReceipt && (
            <div className="text-xs text-amber-600 dark:text-amber-400 font-medium">
              Existing receipt will be removed upon saving.
            </div>
          )}

          <div className="flex items-center gap-3">
            <label className="cursor-pointer inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shadow-xs">
              <Upload className="h-4 w-4 text-indigo-500" />
              {receiptFile ? 'Change File' : 'Upload Receipt'}
              <input
                type="file"
                className="hidden"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setReceiptFile(file);
                    setRemoveReceipt(false);
                  }
                }}
              />
            </label>
            {receiptFile && (
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <span className="truncate max-w-[200px]">{receiptFile.name}</span>
                <button
                  type="button"
                  onClick={() => setReceiptFile(null)}
                  className="text-slate-400 hover:text-rose-500"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
          <p className="text-[11px] text-slate-400">Supports JPEG, PNG, WebP or PDF up to 10MB.</p>
        </div>
      </div>
    </FormDialog>
  );
}
