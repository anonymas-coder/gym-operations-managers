import test from 'node:test';
import assert from 'node:assert';
import { createExpenseService } from './expenseService';

test('expenseService requires valid organization ID', async () => {
  const service = createExpenseService(() => null);
  const result = await service.listExpenses('not-a-uuid');
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.error?.code, 'INVALID_ORGANIZATION');
});

test('expenseService returns SUPABASE_NOT_CONFIGURED when client is null', async () => {
  const service = createExpenseService(() => null);
  const result = await service.listExpenses('123e4567-e89b-12d3-a456-426614174000');
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.error?.code, 'SUPABASE_NOT_CONFIGURED');
});

test('deleteExpense blocks locked salary-linked expenses before touching storage or deleting row', async () => {
  let storageRemoveCalled = false;
  let deleteCalled = false;

  const fakeClient = {
    storage: {
      from: () => ({
        remove: async () => {
          storageRemoveCalled = true;
          return { data: [], error: null };
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({
              data: {
                receipt_url: 'org/exp/receipt.pdf',
                source_salary_payment_id: '55555555-5555-4555-8555-555555555555',
              },
              error: null,
            }),
          }),
        }),
      }),
      delete: () => {
        deleteCalled = true;
        return { eq: () => ({ eq: async () => ({ error: null }) }) };
      },
    }),
  } as unknown as import('@supabase/supabase-js').SupabaseClient;

  const service = createExpenseService(() => fakeClient);
  const res = await service.deleteExpense(
    '123e4567-e89b-12d3-a456-426614174000',
    '223e4567-e89b-12d3-a456-426614174000'
  );

  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error?.code, 'SALARY_EXPENSE_LOCKED');
  assert.strictEqual(storageRemoveCalled, false);
  assert.strictEqual(deleteCalled, false);
});
