import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabaseClient';
import { errorResult, okResult } from '../../../core/services/baseRepository';
import {
  uploadExpenseReceipt,
  getExpenseReceiptSignedUrl,
  removeExpenseReceipt,
} from '../../../core/services/storageService';
import type { ExpenseCategory, ExpenseRecord } from '../../../core/types/database';
import type { ServiceResult } from '../../../core/types/platform';
import { validateUuid } from '../../../core/validation/validators';
import { createGymLocalRepository } from '../../../database/repositories/gymRepositories';
import { enqueueMutation } from '../../../services/sync/syncQueue';
import { mapGymDatabaseError } from './errorMapper';
import { validateExpensePayload, type ExpenseFormPayload } from '../utils/expenseCalculations';
import {
  ensureHydratedTables,
  generateClientUuid,
  isOnlineNow,
  pushAndInspectMutationOutcome,
  resolveLocalContext,
  stampLocalPendingFields,
  type LocalServiceOptions,
} from './localFirstHelper';

export interface ExpenseItem extends ExpenseRecord {
  receiptSignedUrl: string | null;
}

export function createExpenseService(
  resolveClient: () => SupabaseClient | null = getSupabaseClient,
  serviceOptions?: LocalServiceOptions
) {
  function requireClient(
    organizationId: string
  ): { client: SupabaseClient } | { error: ServiceResult<never> } {
    const orgCheck = validateUuid(organizationId);
    if (!orgCheck.valid) {
      return {
        error: errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        ),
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const { db, client } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const hydrateErr = await ensureHydratedTables(db, client, organizationId, ['expenses']);
        if (hydrateErr) return hydrateErr;

        const repo = createGymLocalRepository(db);
        const filtered = await repo.listExpenses(organizationId, filter);

        const items: ExpenseItem[] = [];
        for (const exp of filtered) {
          let signedUrl: string | null = null;
          if (exp.receipt_url && client && isOnlineNow()) {
            signedUrl = await getExpenseReceiptSignedUrl(client, exp.receipt_url, 3600);
          }
          items.push({
            ...exp,
            receiptSignedUrl: signedUrl,
          });
        }

        return okResult(items);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      let query = directClient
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

      const items: ExpenseItem[] = [];
      for (const exp of filtered) {
        let signedUrl: string | null = null;
        if (exp.receipt_url) {
          signedUrl = await getExpenseReceiptSignedUrl(directClient, exp.receipt_url, 3600);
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const validationError = validateExpensePayload(payload);
      if (validationError) {
        return errorResult('INVALID_EXPENSE_DATA', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const expenseId = generateClientUuid();
        const pendingMeta = await stampLocalPendingFields(db, 1);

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

        const localExpense: ExpenseRecord = {
          id: expenseId,
          ...insertData,
          source_salary_payment_id: null,
          created_at: pendingMeta.updated_at,
          updated_at: pendingMeta.updated_at,
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.expenses, db.sync_queue, db.sync_metadata],
          async () => {
            await db.expenses.put(localExpense);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'expenses',
              record_id: expenseId,
              operation: 'INSERT',
              payload: insertData,
              base_version: 1,
              pending_blob: receiptFile ?? null,
              pending_blob_kind: receiptFile ? 'expense_receipt' : null,
              pending_blob_name: receiptFile?.name ?? null,
              pending_blob_mime: receiptFile?.type ?? null,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'expenses',
          recordId: expenseId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        const latest = await db.expenses.get(expenseId);
        return okResult(latest ?? localExpense);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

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

      const { data, error } = await directClient
        .from('expenses')
        .insert(insertData)
        .select('*')
        .single();

      if (error || !data) {
        const mapped = mapGymDatabaseError(error, 'Failed to create expense record.');
        return errorResult(mapped.code, mapped.message, mapped.details);
      }

      const created = data as ExpenseRecord;

      if (receiptFile) {
        const uploadRes = await uploadExpenseReceipt(
          directClient,
          organizationId,
          created.id,
          receiptFile
        );
        if (!uploadRes.ok || !uploadRes.data) {
          return errorResult(
            uploadRes.error?.code || 'UPLOAD_FAILED',
            uploadRes.error?.message || 'Expense was saved, but the receipt file failed to upload.'
          );
        }

        const receiptPath = uploadRes.data;
        const { data: updateData, error: updateError } = await directClient
          .from('expenses')
          .update({ receipt_url: receiptPath })
          .eq('id', created.id)
          .eq('organization_id', organizationId)
          .select('*')
          .single();

        if (updateError || !updateData) {
          await removeExpenseReceipt(directClient, receiptPath);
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const idCheck = validateUuid(expenseId);
      if (!idCheck.valid) {
        return errorResult('INVALID_EXPENSE_ID', 'Invalid expense ID.');
      }

      const validationError = validateExpensePayload(payload);
      if (validationError) {
        return errorResult('INVALID_EXPENSE_DATA', validationError);
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.expenses.get(expenseId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('EXPENSE_NOT_FOUND', 'Expense record not found.');
        }

        if (existing.source_salary_payment_id) {
          return errorResult(
            'SALARY_EXPENSE_LOCKED',
            'Salary-linked expenses are locked financial records and cannot be edited directly.'
          );
        }

        const previousReceiptPath = existing.receipt_url;
        const baseVersion = Number(existing.version ?? 1);
        const pendingMeta = await stampLocalPendingFields(db, baseVersion);

        const updatePayload: Record<string, unknown> = {
          category: payload.category,
          title: payload.title.trim(),
          description: payload.description ? payload.description.trim() : null,
          amount: Number(payload.amount),
          expense_date: payload.expense_date,
          payment_method: payload.payment_method,
          receipt_url: removeExistingReceipt ? null : existing.receipt_url,
        };

        const updatedLocal: ExpenseRecord = {
          ...existing,
          ...(updatePayload as Partial<ExpenseRecord>),
          ...pendingMeta,
        };

        await db.transaction(
          'rw',
          [db.expenses, db.sync_queue, db.sync_metadata],
          async () => {
            await db.expenses.put(updatedLocal);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'expenses',
              record_id: expenseId,
              operation: 'UPDATE',
              payload: updatePayload,
              base_version: baseVersion,
              pending_blob: receiptFile ?? null,
              pending_blob_kind: receiptFile ? 'expense_receipt' : null,
              pending_blob_name: receiptFile?.name ?? null,
              pending_blob_mime: receiptFile?.type ?? null,
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'expenses',
          recordId: expenseId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) return pushRes.error;
        if (
          pushRes.syncedNow &&
          (receiptFile || removeExistingReceipt) &&
          previousReceiptPath &&
          client
        ) {
          await removeExpenseReceipt(client, previousReceiptPath);
        }

        const latest = await db.expenses.get(expenseId);
        return okResult(latest ?? updatedLocal);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data: existing, error: fetchError } = await directClient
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
        await removeExpenseReceipt(directClient, existing.receipt_url);
        newReceiptUrl = null;
      }

      if (receiptFile) {
        if (existing.receipt_url) {
          await removeExpenseReceipt(directClient, existing.receipt_url);
        }
        const uploadRes = await uploadExpenseReceipt(
          directClient,
          organizationId,
          expenseId,
          receiptFile
        );
        if (uploadRes.ok && uploadRes.data) {
          newReceiptUrl = uploadRes.data;
        } else {
          return errorResult(
            uploadRes.error?.code || 'UPLOAD_FAILED',
            uploadRes.error?.message || 'Failed to upload receipt.'
          );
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

      const { data, error } = await directClient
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
      const orgCheck = validateUuid(organizationId);
      if (!orgCheck.valid) {
        return errorResult(
          'INVALID_ORGANIZATION',
          orgCheck.error || 'Invalid organization ID.'
        );
      }

      const idCheck = validateUuid(expenseId);
      if (!idCheck.valid) {
        return errorResult('INVALID_EXPENSE_ID', 'Invalid expense ID.');
      }

      const { db, client, syncNow } = resolveLocalContext(resolveClient, serviceOptions);

      if (db) {
        const existing = await db.expenses.get(expenseId);
        if (!existing || existing.organization_id !== organizationId) {
          return errorResult('EXPENSE_NOT_FOUND', 'Expense record not found.');
        }

        if (existing.source_salary_payment_id) {
          return errorResult(
            'SALARY_EXPENSE_LOCKED',
            'This expense is linked to an official trainer salary disbursement and cannot be deleted directly. Delete the salary payment from the trainer profile instead.'
          );
        }

        await db.transaction(
          'rw',
          [db.expenses, db.sync_queue, db.sync_metadata],
          async () => {
            await db.expenses.delete(expenseId);
            await enqueueMutation(db, {
              organization_id: organizationId,
              table_name: 'expenses',
              record_id: expenseId,
              operation: 'DELETE',
              payload: { id: expenseId },
              base_version: Number(existing.version ?? 1),
            });
          }
        );

        const pushRes = await pushAndInspectMutationOutcome({
          db,
          client,
          organizationId,
          tableName: 'expenses',
          recordId: expenseId,
          resolveClient,
          syncNowFn: syncNow,
        });

        if (pushRes.error) {
          await db.expenses.put(existing);
          return pushRes.error;
        }

        if (pushRes.syncedNow && existing.receipt_url && client) {
          await removeExpenseReceipt(client, existing.receipt_url);
        }

        return okResult(undefined);
      }

      const resolved = requireClient(organizationId);
      if ('error' in resolved) return resolved.error;
      const directClient = resolved.client;

      const { data: existing, error: fetchError } = await directClient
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
        await removeExpenseReceipt(directClient, existing.receipt_url);
      }

      const { error } = await directClient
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
