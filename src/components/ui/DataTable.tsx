import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchBar } from './SearchBar';
import { EmptyState, ErrorState, LoadingState } from './StateViews';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  rows: T[];
  columns: DataTableColumn<T>[];
  getRowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  filterSlot?: ReactNode;
  toolbarSlot?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  pageSize?: number;
  enablePagination?: boolean;
}

export function DataTable<T>({
  rows,
  columns,
  getRowKey,
  onRowClick,
  isLoading = false,
  error = null,
  onRetry,
  searchPlaceholder = 'Search records...',
  searchFilter,
  searchValue,
  onSearchChange,
  filterSlot,
  toolbarSlot,
  emptyTitle = 'No records yet',
  emptyDescription = 'Records added to your gym organization will appear here.',
  emptyActionLabel,
  onEmptyAction,
  pageSize: initialPageSize = 10,
  enablePagination = true,
}: DataTableProps<T>) {
  const [internalQuery, setInternalQuery] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);

  const query = searchValue !== undefined ? searchValue : internalQuery;
  const setQuery = onSearchChange ?? setInternalQuery;

  const filteredRows = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    let result = rows;
    if (trimmed && searchFilter) {
      result = rows.filter((row) => searchFilter(row, trimmed));
    }

    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      if (col?.sortValue) {
        const getVal = col.sortValue;
        result = [...result].sort((a, b) => {
          const av = getVal(a);
          const bv = getVal(b);
          if (av < bv) return sortDirection === 'asc' ? -1 : 1;
          if (av > bv) return sortDirection === 'asc' ? 1 : -1;
          return 0;
        });
      }
    }
    return result;
  }, [rows, query, searchFilter, sortKey, sortDirection, columns]);

  const totalPages = enablePagination
    ? Math.max(1, Math.ceil(filteredRows.length / pageSize))
    : 1;

  useEffect(() => {
    setCurrentPage(1);
  }, [query, rows.length, pageSize]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const visibleRows = useMemo(() => {
    if (!enablePagination) return filteredRows;
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [enablePagination, filteredRows, currentPage, pageSize]);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
  };

  const showToolbar = Boolean(
    searchFilter || onSearchChange || filterSlot || toolbarSlot
  );

  const startIndex = (currentPage - 1) * pageSize + 1;
  const endIndex = Math.min(currentPage * pageSize, filteredRows.length);

  return (
    <div>
      {showToolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            {searchFilter || onSearchChange ? (
              <SearchBar
                value={query}
                onChange={setQuery}
                placeholder={searchPlaceholder}
              />
            ) : null}
            {filterSlot}
          </div>
          {toolbarSlot ? (
            <div className="flex items-center gap-2 shrink-0">{toolbarSlot}</div>
          ) : null}
        </div>
      ) : null}

      {isLoading ? (
        <div className="px-6">
          <LoadingState rows={4} />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={onRetry} />
      ) : filteredRows.length === 0 ? (
        <EmptyState
          title={query ? 'No matching records' : emptyTitle}
          description={
            query
              ? 'Try clearing or adjusting your search query.'
              : emptyDescription
          }
          actionLabel={query ? undefined : emptyActionLabel}
          onAction={query ? undefined : onEmptyAction}
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      scope="col"
                      className={`px-6 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {col.sortable && col.sortValue ? (
                        <button
                          type="button"
                          onClick={() => handleSort(col.key)}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer ${
                            col.align === 'right' ? 'flex-row-reverse' : ''
                          }`}
                        >
                          <span>{col.header}</span>
                          <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleRows.map((row) => (
                  <tr
                    key={getRowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={`transition-colors ${
                      onRowClick
                        ? 'hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-6 py-3 text-sm text-slate-700 dark:text-slate-300 ${
                          col.align === 'right'
                            ? 'text-right tabular-nums font-mono-data'
                            : 'text-left'
                        }`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {enablePagination && filteredRows.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <div className="tabular-nums">
                Showing {startIndex}–{endIndex} of {filteredRows.length}
              </div>

              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span>Rows:</span>
                  <select
                    aria-label="Rows per page"
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="h-7 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-700 dark:text-slate-200"
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </label>

                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous page"
                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <span className="px-2 tabular-nums">
                    Page {currentPage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() =>
                      setCurrentPage((p) => Math.min(totalPages, p + 1))
                    }
                    aria-label="Next page"
                    className="h-7 w-7 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
