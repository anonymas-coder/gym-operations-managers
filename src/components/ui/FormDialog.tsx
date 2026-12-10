import type { FormEvent, ReactNode } from 'react';
import { Button } from './Button';
import { Modal } from './Modal';

interface FormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  title: string;
  description?: string;
  submitLabel?: string;
  cancelLabel?: string;
  isSubmitting?: boolean;
  formError?: string | null;
  formNotice?: string | null;
  children: ReactNode;
  maxWidthClass?: string;
}

export function FormDialog({
  isOpen,
  onClose,
  onSubmit,
  title,
  description,
  submitLabel = 'Save',
  cancelLabel = 'Cancel',
  isSubmitting = false,
  formError = null,
  formNotice = null,
  children,
  maxWidthClass = 'max-w-lg',
}: FormDialogProps) {
  const formId = 'atlas-form-dialog';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      description={description}
      maxWidthClass={maxWidthClass}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            {cancelLabel}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="space-y-4">
        {children}

        {formError ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
          >
            {formError}
          </div>
        ) : null}

        {formNotice ? (
          <div
            role="status"
            className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-300"
          >
            {formNotice}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
