import { useCallback, useEffect, useState } from 'react';
import { Dumbbell, Printer } from 'lucide-react';
import {
  Button,
  ErrorState,
  LoadingState,
  Modal,
  StatusText,
} from '../../../components/ui';
import { formatCurrencyAmount, formatIsoDate } from '../../../core/utils/formatters';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import {
  paymentService,
  type PaymentReceiptData,
} from '../services/paymentService';
import {
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  isPaymentConfirmedSynced,
} from '../utils/paymentCalculations';

interface PaymentReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  paymentId: string | null;
}

export function PaymentReceiptModal({
  isOpen,
  onClose,
  organizationId,
  paymentId,
}: PaymentReceiptModalProps) {
  const [receipt, setReceipt] = useState<PaymentReceiptData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveSignal = useLocalTableSignal(
    ['payments', 'memberships'],
    isOpen ? organizationId : null
  );

  const loadReceipt = useCallback(
    async (silent = false) => {
      if (!isOpen || !organizationId || !paymentId) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError(null);
      const res = await paymentService.getReceiptDetails(organizationId, paymentId);
      if (!silent) {
        setIsLoading(false);
      }

      if (!res.ok || !res.data) {
        setError(res.error?.message || 'Unable to load payment receipt.');
        setReceipt(null);
        return;
      }

      setReceipt(res.data);
    },
    [isOpen, organizationId, paymentId]
  );

  useEffect(() => {
    if (isOpen) {
      void loadReceipt(false);
    }
  }, [isOpen, loadReceipt]);

  useEffect(() => {
    if (isOpen && liveSignal > 0) {
      void loadReceipt(true);
    }
  }, [isOpen, liveSignal, loadReceipt]);

  const handlePrint = () => {
    window.print();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Payment Receipt"
      description={
        receipt
          ? `Official receipt ${receipt.payment.receipt_number || receipt.payment.id.slice(0, 8).toUpperCase()}`
          : 'Loading printable receipt...'
      }
      maxWidthClass="max-w-2xl"
      footer={
        receipt ? (
          <div className="no-print flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Printer className="h-4 w-4" />}
              onClick={handlePrint}
            >
              Print Receipt
            </Button>
          </div>
        ) : undefined
      }
    >
      {isLoading ? (
        <LoadingState rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadReceipt(false)} />
      ) : receipt ? (
        <div
          id="printable-payment-receipt"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-6 space-y-6 text-slate-900 dark:text-slate-100"
        >
          {/* Gym Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-start gap-3.5">
              <div className="h-12 w-12 rounded-xl bg-emerald-600/10 border border-emerald-600/20 flex items-center justify-center overflow-hidden shrink-0">
                {receipt.logoSignedUrl ? (
                  <img
                    src={receipt.logoSignedUrl}
                    alt={receipt.organization.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Dumbbell className="h-6 w-6 text-emerald-600" aria-hidden="true" />
                )}
              </div>
              <div>
                <h3 className="text-lg font-bold tracking-tight">
                  {receipt.organization.name}
                </h3>
                <div className="mt-1 space-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {receipt.organization.address ? (
                    <p>{receipt.organization.address}</p>
                  ) : null}
                  <p>
                    {[receipt.organization.contact_number, receipt.organization.email]
                      .filter(Boolean)
                      .join(' · ') || 'Authorized Gym Facility'}
                  </p>
                </div>
              </div>
            </div>

            <div className="sm:text-right space-y-1">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
                Official Payment Receipt
              </p>
              <p className="text-base font-bold font-mono-data">
                {receipt.payment.receipt_number ||
                  `RCP-${receipt.payment.id.slice(0, 8).toUpperCase()}`}
              </p>
              <StatusText
                label={formatPaymentStatusLabel(receipt.payment.payment_status)}
                tone={
                  receipt.payment.payment_status === 'completed'
                    ? 'success'
                    : receipt.payment.payment_status === 'voided' ||
                        receipt.payment.payment_status === 'failed'
                      ? 'danger'
                      : 'warning'
                }
              />
            </div>
          </div>

          {receipt.payment.payment_status === 'voided' ? (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
              <p className="font-semibold">VOIDED RECEIPT — NOT COUNTED AS INCOME</p>
              {receipt.payment.void_reason ? (
                <p className="mt-0.5">Reason: {receipt.payment.void_reason}</p>
              ) : null}
            </div>
          ) : null}

          {!isPaymentConfirmedSynced(receipt.payment) ? (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <p className="font-semibold">PENDING SYNC — AWAITING CLOUD CONFIRMATION</p>
              <p className="mt-0.5">
                This payment was queued locally and will count toward confirmed revenue totals once synchronized with Supabase.
              </p>
            </div>
          ) : null}

          {/* Member & Transaction Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-3.5 space-y-1">
              <p className="text-[11px] uppercase tracking-wide font-semibold text-slate-500 dark:text-slate-400">
                Received From
              </p>
              <p className="font-semibold">{receipt.member.full_name}</p>
              <p className="text-xs font-mono-data text-slate-600 dark:text-slate-300">
                Member ID: {receipt.member.member_code || 'Unassigned'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {receipt.member.phone}
              </p>
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-3.5 space-y-1">
              <p className="text-[11px] uppercase tracking-wide font-semibold text-slate-500 dark:text-slate-400">
                Payment Details
              </p>
              <p className="text-xs">
                <span className="text-slate-500 dark:text-slate-400">Date: </span>
                <span className="font-medium">
                  {formatIsoDate(receipt.payment.payment_date)}
                </span>
              </p>
              <p className="text-xs">
                <span className="text-slate-500 dark:text-slate-400">Method: </span>
                <span className="font-medium">
                  {formatPaymentMethodLabel(receipt.payment.payment_method)}
                </span>
              </p>
              <p className="text-xs">
                <span className="text-slate-500 dark:text-slate-400">Reference: </span>
                <span className="font-mono-data">
                  {receipt.payment.reference_number || '—'}
                </span>
              </p>
              <p className="text-xs">
                <span className="text-slate-500 dark:text-slate-400">Membership: </span>
                <span className="font-medium">
                  {receipt.membership.plan_name_snapshot} (
                  {formatIsoDate(receipt.membership.start_date)} –{' '}
                  {formatIsoDate(receipt.membership.expiry_date)})
                </span>
              </p>
            </div>
          </div>

          {/* Ledger Breakdown */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <table className="w-full text-sm border-collapse">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                    Membership Plan
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium">
                    {receipt.membership.plan_name_snapshot}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                    Total Membership Fee
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-data tabular-nums">
                    {formatCurrencyAmount(
                      receipt.breakdown.totalFee,
                      receipt.organization.currency
                    )}
                  </td>
                </tr>
                {receipt.breakdown.discount > 0 ? (
                  <tr>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      Discount Applied
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-data tabular-nums text-emerald-700 dark:text-emerald-400">
                      -
                      {formatCurrencyAmount(
                        receipt.breakdown.discount,
                        receipt.organization.currency
                      )}
                    </td>
                  </tr>
                ) : null}
                <tr>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                    Previous Balance
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-data tabular-nums">
                    {formatCurrencyAmount(
                      receipt.breakdown.previousBalance,
                      receipt.organization.currency
                    )}
                  </td>
                </tr>
                <tr className="bg-emerald-50/70 dark:bg-emerald-950/30">
                  <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">
                    Amount Received ({formatPaymentMethodLabel(receipt.payment.payment_method)})
                  </td>
                  <td className="px-4 py-3 text-right font-bold font-mono-data tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatCurrencyAmount(
                      receipt.payment.payment_status === 'completed'
                        ? receipt.payment.amount
                        : 0,
                      receipt.organization.currency
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Remaining Balance
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold font-mono-data tabular-nums">
                    {formatCurrencyAmount(
                      receipt.breakdown.remainingBalance,
                      receipt.organization.currency
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                    Membership Payment Status
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold uppercase text-xs">
                    {receipt.breakdown.resultingPaymentState}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {receipt.payment.notes ? (
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold">Notes: </span>
              <span>{receipt.payment.notes}</span>
            </div>
          ) : null}

          {/* Authorization Footer */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <div>
              <p>Recorded By: {receipt.recordedByLabel}</p>
              <p className="mt-0.5">
                Generated on {formatIsoDate(receipt.payment.created_at)}
              </p>
            </div>
            <div className="sm:text-right">
              <div className="w-44 border-b border-slate-300 dark:border-slate-700 mb-1 sm:ml-auto" />
              <p>Authorized Signature ({receipt.organization.name})</p>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
