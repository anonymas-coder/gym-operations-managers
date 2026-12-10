import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Wallet,
  Download,
  Trash2,
  Edit,
  Receipt,
  Calendar,
  Layers,
  TrendingDown,
  AlertCircle,
} from 'lucide-react';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import { useAuth } from '../../../core/contexts/AuthContext';
import { formatCurrencyCents } from '../../../core/utils/formatters';
import {
  Button,
  Card,
  ChartCard,
  ConfirmationDialog,
  DataTable,
  FilterDropdown,
  PageHeader,
  StatCard,
  type DataTableColumn,
} from '../../../components/ui';
import type { ExpenseCategory, ExpenseRecord } from '../../../core/types/database';
import { expenseService, type ExpenseItem } from '../services/expenseService';
import {
  computeExpenseMetrics,
  computeMonthlyExpenseTrends,
  formatExpensesCsv,
  type ExpenseFormPayload,
} from '../utils/expenseCalculations';
import { ExpenseFormDialog } from '../components/ExpenseFormDialog';
import { ExpenseReceiptModal } from '../components/ExpenseReceiptModal';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';

export function ExpensesPage() {
  const { activeOrganization } = useAuth();
  const currency = activeOrganization?.currency ?? 'USD';
  const orgId = activeOrganization?.id;

  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);

  const [viewingExpense, setViewingExpense] = useState<ExpenseRecord | null>(null);
  const [viewingReceiptUrl, setViewingReceiptUrl] = useState<string | null>(null);

  const [deletingExpenseId, setDeletingExpenseId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const liveSignal = useLocalTableSignal(
    ['expenses', 'trainer_salary_payments'],
    orgId
  );

  const loadExpenses = useCallback(
    async (silent = false) => {
      if (!orgId) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError(null);

      const res = await expenseService.listExpenses(orgId, {
        category: categoryFilter,
        search: searchQuery,
      });

      if (res.ok && res.data) {
        setExpenses(res.data);
      } else {
        setError(res.error?.message || 'Failed to load expenses list.');
      }
      if (!silent) {
        setIsLoading(false);
      }
    },
    [orgId, categoryFilter, searchQuery]
  );

  useEffect(() => {
    void loadExpenses(false);
  }, [loadExpenses]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadExpenses(true);
    }
  }, [liveSignal, loadExpenses]);

  // Metrics
  const metrics = useMemo(() => computeExpenseMetrics(expenses), [expenses]);
  const monthlyTrends = useMemo(() => computeMonthlyExpenseTrends(expenses, 6), [expenses]);

  const trendChartData = useMemo(
    () =>
      monthlyTrends.map((t) => ({
        label: t.monthLabel,
        amount: t.totalAmount,
      })),
    [monthlyTrends]
  );

  const categoryChartData = useMemo(
    () =>
      metrics.categoryBreakdown.map((c) => ({
        label: c.category.toUpperCase(),
        amount: c.totalAmount,
      })),
    [metrics.categoryBreakdown]
  );

  const handleOpenAdd = () => {
    setEditingExpense(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (expense: ExpenseRecord) => {
    setEditingExpense(expense);
    setIsFormOpen(true);
  };

  const handleFormSubmit = async (
    payload: ExpenseFormPayload,
    receiptFile: File | null,
    removeReceipt: boolean
  ) => {
    if (!orgId) return;

    if (editingExpense) {
      const res = await expenseService.updateExpense(
        orgId,
        editingExpense.id,
        payload,
        receiptFile,
        removeReceipt
      );
      if (!res.ok) {
        throw new Error(res.error?.message || 'Failed to update expense.');
      }
    } else {
      const res = await expenseService.createExpense(orgId, payload, receiptFile);
      if (!res.ok) {
        throw new Error(res.error?.message || 'Failed to log expense.');
      }
    }

    await loadExpenses();
  };

  const handleDeleteConfirm = async () => {
    if (!orgId || !deletingExpenseId) return;
    setActionError(null);
    setIsDeleting(true);
    const res = await expenseService.deleteExpense(orgId, deletingExpenseId);
    setIsDeleting(false);
    setDeletingExpenseId(null);

    if (res.ok) {
      await loadExpenses();
    } else {
      setActionError(res.error?.message || 'Failed to delete expense.');
    }
  };

  const handleViewReceipt = (item: ExpenseItem) => {
    setViewingExpense(item);
    setViewingReceiptUrl(item.receiptSignedUrl);
  };

  const handleExportCsv = () => {
    const csvContent = formatExpensesCsv(expenses);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `gym-expenses-${getTodayIsoDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const columns: DataTableColumn<ExpenseItem>[] = useMemo(
    () => [
      {
        key: 'title',
        header: 'Expense Title / Vendor',
        render: (r) => (
          <div>
            <div className="font-semibold text-slate-900 dark:text-white">{r.title}</div>
            {r.description && (
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                {r.description}
              </div>
            )}
            {r.source_salary_payment_id && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 px-1.5 py-0.5 rounded mt-0.5">
                Trainer Salary Payroll
              </span>
            )}
          </div>
        ),
      },
      {
        key: 'category',
        header: 'Category',
        render: (r) => (
          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 capitalize">
            {r.category}
          </span>
        ),
      },
      {
        key: 'expense_date',
        header: 'Date',
        render: (r) => (
          <span className="text-sm text-slate-700 dark:text-slate-300">{r.expense_date}</span>
        ),
      },
      {
        key: 'payment_method',
        header: 'Method',
        render: (r) => (
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 uppercase">
            {r.payment_method}
          </span>
        ),
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        render: (r) => (
          <span className="font-semibold text-slate-900 dark:text-white">
            {formatCurrencyCents(Math.round(Number(r.amount || 0) * 100), currency)}
          </span>
        ),
      },
      {
        key: 'receipt',
        header: 'Receipt',
        render: (r) =>
          r.receipt_url ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<Receipt className="h-3.5 w-3.5 text-indigo-500" />}
              onClick={() => handleViewReceipt(r)}
            >
              View Receipt
            </Button>
          ) : (
            <span className="text-xs text-slate-400">None</span>
          ),
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (r) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => handleOpenEdit(r)}
              title="Edit Expense"
            >
              <Edit className="h-3.5 w-3.5 text-slate-500" />
            </Button>
            {!r.source_salary_payment_id && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDeletingExpenseId(r.id)}
                title="Delete Expense"
              >
                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
              </Button>
            )}
          </div>
        ),
      },
    ],
    [currency]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operating Expenses"
        description="Track gym rent, utilities, equipment maintenance, vendor bills, and synchronized salary payroll."
        metadata={['Financials', 'Supabase Database']}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="h-4 w-4" />}
              onClick={handleExportCsv}
            >
              Export CSV
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={handleOpenAdd}
            >
              Log Expense
            </Button>
          </div>
        }
      />

      {actionError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-medium underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Today's Expenses"
          value={formatCurrencyCents(Math.round(metrics.todayTotal * 100), currency)}
          contextText="Logged today"
          icon={<Wallet className="h-4 w-4 text-emerald-500" />}
        />
        <StatCard
          label="This Month's Expenses"
          value={formatCurrencyCents(Math.round(metrics.monthTotal * 100), currency)}
          contextText="Current billing month"
          icon={<Calendar className="h-4 w-4 text-indigo-500" />}
        />
        <StatCard
          label="Total Annual Expenses"
          value={formatCurrencyCents(Math.round(metrics.annualTotal * 100), currency)}
          contextText="Year to date"
          icon={<TrendingDown className="h-4 w-4 text-amber-500" />}
        />
        <StatCard
          label="Tracked Entries"
          value={String(expenses.length)}
          contextText="Total records"
          icon={<Layers className="h-4 w-4 text-violet-500" />}
        />
      </div>

      {/* Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ChartCard
          title="Monthly Expense Trend"
          description="Operating expenditures over the last 6 months"
          data={trendChartData}
          dataKey="amount"
          chartType="area"
          accentColor="#6366f1"
          isLoading={isLoading}
          error={error}
          emptyTitle="No expense trend data"
          emptyDescription="Monthly expense curves will plot here once vendor bills are logged."
        />
        <ChartCard
          title="Category Breakdown"
          description="Expenditures grouped by operational category"
          data={categoryChartData}
          dataKey="amount"
          chartType="bar"
          accentColor="#10b981"
          isLoading={isLoading}
          error={error}
          emptyTitle="No category breakdown data"
          emptyDescription="Category charts will display once expenses are recorded."
        />
      </div>

      {/* Expenses Table */}
      <Card>
        <DataTable
          rows={expenses}
          columns={columns}
          getRowKey={(r) => r.id}
          isLoading={isLoading}
          error={error}
          searchPlaceholder="Search expenses by title, vendor, or category..."
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          filterSlot={
            <FilterDropdown
              id="expense-category-filter"
              label="Filter by category"
              value={categoryFilter}
              onChange={(val) => setCategoryFilter(val as ExpenseCategory | 'all')}
              options={[
                { value: 'all', label: 'All categories' },
                { value: 'rent', label: 'Rent' },
                { value: 'utilities', label: 'Utilities' },
                { value: 'equipment', label: 'Equipment' },
                { value: 'salaries', label: 'Salaries' },
                { value: 'maintenance', label: 'Maintenance' },
                { value: 'marketing', label: 'Marketing' },
                { value: 'supplies', label: 'Supplies' },
                { value: 'other', label: 'Other' },
              ]}
            />
          }
          emptyTitle="No expenses logged yet"
          emptyDescription="Record gym rent, vendor bills, and utility expenses to maintain financial accuracy."
          emptyActionLabel="Log First Expense"
          onEmptyAction={handleOpenAdd}
        />
      </Card>

      {/* Add / Edit Expense Dialog */}
      <ExpenseFormDialog
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        onSubmit={handleFormSubmit}
        editingExpense={editingExpense}
        currency={currency}
      />

      {/* Receipt View Modal */}
      <ExpenseReceiptModal
        isOpen={Boolean(viewingExpense)}
        onClose={() => setViewingExpense(null)}
        expense={viewingExpense}
        receiptSignedUrl={viewingReceiptUrl}
        currency={currency}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        isOpen={Boolean(deletingExpenseId)}
        onClose={() => setDeletingExpenseId(null)}
        onConfirm={handleDeleteConfirm}
        title="Delete Expense Record"
        description="Are you sure you want to delete this expense record? This action cannot be undone and will update financial reports."
        confirmLabel="Delete Expense"
        variant="danger"
        isLoading={isDeleting}
      />
    </div>
  );
}
