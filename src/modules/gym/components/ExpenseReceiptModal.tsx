import { FileText, Download, ExternalLink } from 'lucide-react';
import { Button, Modal } from '../../../components/ui';
import type { ExpenseRecord } from '../../../core/types/database';
import { formatCurrencyCents } from '../../../core/utils/formatters';

interface ExpenseReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  expense: ExpenseRecord | null;
  receiptSignedUrl: string | null;
  currency: string;
}

export function ExpenseReceiptModal({
  isOpen,
  onClose,
  expense,
  receiptSignedUrl,
  currency,
}: ExpenseReceiptModalProps) {
  if (!expense) return null;

  const isPdf = expense.receipt_url?.toLowerCase().endsWith('.pdf') || receiptSignedUrl?.toLowerCase().includes('.pdf');

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Expense Receipt & Details"
      description={`Viewing details for ${expense.title}`}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Category</span>
            <span className="text-sm font-medium text-slate-900 dark:text-white capitalize">{expense.category}</span>
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Amount</span>
            <span className="text-sm font-semibold text-slate-900 dark:text-white">
              {formatCurrencyCents(Math.round(Number(expense.amount || 0) * 100), currency)}
            </span>
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Date</span>
            <span className="text-sm text-slate-900 dark:text-white">{expense.expense_date}</span>
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">Payment Method</span>
            <span className="text-sm text-slate-900 dark:text-white capitalize">{expense.payment_method}</span>
          </div>
        </div>

        {expense.description && (
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">Description</span>
            <p className="text-sm text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
              {expense.description}
            </p>
          </div>
        )}

        {expense.source_salary_payment_id && (
          <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/50 text-xs text-indigo-700 dark:text-indigo-300">
            <strong>Trainer Payroll Integration:</strong> This expense was automatically recorded from an official trainer salary payment disbursement with zero double-counting.
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <FileText className="h-4 w-4 text-indigo-500" />
              Attached Receipt
            </span>
            {receiptSignedUrl && (
              <div className="flex items-center gap-2">
                <a
                  href={receiptSignedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in New Tab
                </a>
              </div>
            )}
          </div>

          {receiptSignedUrl ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-900 p-2 flex flex-col items-center justify-center min-h-[250px]">
              {isPdf ? (
                <div className="text-center py-10 space-y-3">
                  <FileText className="h-12 w-12 text-indigo-500 mx-auto" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">PDF Receipt Document</p>
                  <a
                    href={receiptSignedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700 transition-colors"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Download / View PDF
                  </a>
                </div>
              ) : (
                <img
                  src={receiptSignedUrl}
                  alt={expense.title}
                  className="max-h-[400px] w-auto object-contain rounded-lg shadow-sm"
                />
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-8 text-center bg-slate-50 dark:bg-slate-800/50">
              <FileText className="h-8 w-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-400">No receipt file attached to this expense.</p>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
