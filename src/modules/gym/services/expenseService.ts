import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import {
  uploadExpenseReceipt,
  getExpenseReceiptSignedUrl,
  removeExpenseReceipt,
} from '../../../core/services/storageService';
import type { ExpenseCategory, ExpenseRecord, PaymentMethod } from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { mapGymDatabaseError } from './errorMapper';
import { validateExpensePayload, type ExpenseFormPayload } from '../utils/expenseCalculations';

export interface ExpenseItem extends ExpenseRecord {
  receiptSignedUrl: string | null;
}

export function createExpenseService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult('INVALID_ORGANIZATION', orgCheck.error || 'Invalid organization ID.'),
      };
    }
    const client = resolveClient();
    if (!client) {
      return {
        error: errorResult(
          'SUPABASE_NOT_CONFIGURED',
          'Supabase client is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.'
        ),
      };
    }
    return { client };
  }

  return {
    async listExpenses(
      organizationId: string,
      filter?: {
        category?: ExpenseCategory | 'all';
        search?: string;
      }
    ): Promise<ServiceResult<ExpenseItem[]>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      let query = client
        .from('expenses')
        .select('*')
        .eq('organization_id', organizationId)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false });

      if (filter?.category && filter.category !== 'all') {
        query = query.eq('category', filter.category);
      }

      const { data, error } = await query;

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to fetch expenses list.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const rawExpenses = (data ?? []) as ExpenseRecord[];
      const search = (filter?.search || '').trim().toLowerCase();

      const filtered = rawExpenses.filter((exp) => {
        if (!search) return true;
        const matchTitle = (exp.title || '').toLowerCase().includes(search);
        const matchDesc = (exp.description || '').toLowerCase().includes(search);
        const matchCat = (exp.category || '').toLowerCase().includes(search);
        return matchTitle || matchDesc || matchCat;
      });

      // Fetch signed URLs for receipts
      const items: ExpenseItem[] = [];
      for (const exp of filtered) {
        let signedUrl: string | null = null;
        if (exp.receipt_url) {
          signedUrl = await getExpenseReceiptSignedUrl(client, exp.receipt_url, 3600);
        }
        items.push({
          ...exp,
          receiptSignedUrl: signedUrl,
        });
      }

      return okResult(items);
    },

    async createExpense(
      organizationId: string,
      payload: ExpenseFormPayload,
      receiptFile?: File | null
    ): Promise<ServiceResult<ExpenseRecord>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const validationError = validateExpensePayload(payload);
      if (validationError) {
        return errorResult('INVALID_EXPENSE_DATA', validationError);
      }

      // Insert initial record without receipt_url first to get ID
      const insertData = {
        organization_id: organizationId,
        category: payload.category,
        title: payload.title.trim(),
        description: payload.description ? payload.description.trim() : null,
        amount: Number(payload.amount),
        expense_date: payload.expense_date,
        payment_method: payload.payment_method,
        receipt_url: null,
      };

      const { data, error } = await client
        .from('expenses')
        .insert(insertData)
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to create expense record.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const created = data as ExpenseRecord;

      // Handle receipt upload if provided
      if (receiptFile) {
        const uploadRes = await uploadExpenseReceipt(client, organizationId, created.id, receiptFile);
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code || 'UPLOAD_FAILED',
            uploadRes.error?.message || 'Expense was saved, but the receipt file failed to upload.'
          );
        }

        const receiptPath = uploadRes.data;
        const { data: updateData, error: updateError } = await client
          .from('expenses')
          .update({ receipt_url: receiptPath })
          .eq('id', created.id)
          .eq('organization_id', organizationId)
          .select('*')
          .single();

        if (updateError || !updateData) {
          await removeExpenseReceipt(client, receiptPath);
          const mapped = mapGymDatabaseError(
            updateError,
            'Expense was saved, but attaching the uploaded receipt failed.'
          );
          return errorResult(mapped.code, mapped.message, mapped.details);
        }

        return okResult(updateData as ExpenseRecord);
      }

      return okResult(created);
    },

    async updateExpense(
      organizationId: string,
      expenseId: string,
      payload: ExpenseFormPayload,
      receiptFile?: File | null,
      removeExistingReceipt = false
    ): Promise<ServiceResult<ExpenseRecord>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const idCheck = validateUuid(expenseId);
      if (!idCheck.valid) {
        return errorResult('INVALID_EXPENSE_ID', 'Invalid expense ID.');
      }

      const validationError = validateExpensePayload(payload);
      if (validationError) {
        return errorResult('INVALID_EXPENSE_DATA', validationError);
      }

      // Fetch existing expense
      const { data: existing, error: fetchError } = await client
        .from('expenses')
        .select('*')
        .eq('id', expenseId)
        .eq('organization_id', organizationId)
        .single();

      if (fetchError || !existing) {
        return errorResult('EXPENSE_NOT_FOUND', 'Expense record not found.');
      }

      let newReceiptUrl = existing.receipt_url;

      if (removeExistingReceipt && existing.receipt_url) {
        await removeExpenseReceipt(client, existing.receipt_url);
        newReceiptUrl = null;
      }

      if (receiptFile) {
        if (existing.receipt_url) {
          await removeExpenseReceipt(client, existing.receipt_url);
        }
        const uploadRes = await uploadExpenseReceipt(client, organizationId, expenseId, receiptFile);
        if (uploadRes.ok && uploadRes.data) {
          newReceiptUrl = uploadRes.data;
        } else {
          return errorResult(uploadRes.error?.code || 'UPLOAD_FAILED', uploadRes.error?.message || 'Failed to upload receipt.');
        }
      }

      const updatePayload = {
        category: payload.category,
        title: payload.title.trim(),
        description: payload.description ? payload.description.trim() : null,
        amount: Number(payload.amount),
        expense_date: payload.expense_date,
        payment_method: payload.payment_method,
        receipt_url: newReceiptUrl,
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await client
        .from('expenses')
        .update(updatePayload)
        .eq('id', expenseId)
        .eq('organization_id', organizationId)
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to update expense record.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(data as ExpenseRecord);
    },

    async deleteExpense(
      organizationId: string,
      expenseId: string
    ): Promise<ServiceResult<void>> {
      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const { client } = resolved;

      const idCheck = validateUuid(expenseId);
      if (!idCheck.valid) {
        return errorResult('INVALID_EXPENSE_ID', 'Invalid expense ID.');
      }

      // Fetch expense first to verify existence and salary-lock status
      const { data: existing, error: fetchError } = await client
        .from('expenses')
        .select('receipt_url, source_salary_payment_id')
        .eq('id', expenseId)
        .eq('organization_id', organizationId)
        .single();

      if (fetchError || !existing) {
        const mapped = mapGymDatabaseError(fetchError, 'Expense record not found.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      if (existing.source_salary_payment_id) {
        return errorResult(
          'SALARY_EXPENSE_LOCKED',
          'This expense is linked to an official trainer salary disbursement and cannot be deleted directly. Delete the salary payment from the trainer profile instead.'
        );
      }

      if (existing.receipt_url) {
        await removeExpenseReceipt(client, existing.receipt_url);
      }

      const { error } = await client
        .from('expenses')
        .delete()
        .eq('id', expenseId)
        .eq('organization_id', organizationId);

      if (error) {
        const mapped = mapGymDatabaseError(error, 'Failed to delete expense record.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      return okResult(undefined);
    },
  };
}

export const expenseService = createExpenseService();
