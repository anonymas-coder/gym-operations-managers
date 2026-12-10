import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import type { SyncConflictRecord } from '../../database/databaseSchema';
import { formatSyncDisplayLabel } from '../../services/sync/syncStatus';
import { Button } from '../ui/Button';

interface SyncStatusPanelProps {
  organizationId?: string | null;
  onClose: () => void;
}

function formatRealtimeLabel(state: string): {
  label: string;
  toneClass: string;
} {
  switch (state) {
    case 'subscribed':
      return {
        label: 'Live Connected',
        toneClass:
          'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
      };
    case 'connecting':
    case 'reconnecting':
      return {
        label: state === 'connecting' ? 'Connecting' : 'Reconnecting',
        toneClass:
          'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
      };
    case 'error':
      return {
        label: 'Channel Error',
        toneClass:
          'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
      };
    default:
      return {
        label: 'Paused',
        toneClass:
          'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
  }
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Not synced yet';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Not synced yet';
  return parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatTableLabel(table: string): string {
  return table
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatFieldValue(val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function isConflictFinancialProtected(conflict: SyncConflictRecord): boolean {
  return (
    conflict.conflict_type === 'financial_immutable' ||
    conflict.conflict_type === 'expense_locked' ||
    conflict.table_name === 'payments' ||
    conflict.table_name === 'trainer_salary_payments'
  );
}

export function SyncStatusPanel({
  organizationId,
  onClose,
}: SyncStatusPanelProps) {
  const {
    status,
    openConflicts,
    pendingQueueItems,
    failedQueueItems,
    syncNow,
    retryFailed,
    discardQueueItem,
    resolveKeepLocal,
    resolveAcceptRemote,
  } = useSyncStatus(organizationId);

  const [busyId, setBusyId] = useState<string | null>(null);

  const realtimeBadge = formatRealtimeLabel(status.realtimeStatus);
  const displayLabel = formatSyncDisplayLabel(status.displayState);

  const handleSyncNow = async () => {
    setBusyId('sync-now');
    try {
      await syncNow();
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryAll = async () => {
    setBusyId('retry-all');
    try {
      await retryFailed();
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscard = async (id: string) => {
    setBusyId(`discard-${id}`);
    try {
      await discardQueueItem(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveAcceptRemote = async (id: string) => {
    setBusyId(`remote-${id}`);
    try {
      await resolveAcceptRemote(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveKeepLocal = async (id: string) => {
    setBusyId(`local-${id}`);
    try {
      await resolveKeepLocal(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      role="region"
      aria-label="Synchronization status panel"
      className="absolute right-0 mt-2 w-[24rem] max-w-[calc(100vw-1.5rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg z-40 overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          {status.isOnline ? (
            <Wifi
              className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <WifiOff
              className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Device Sync &amp; Realtime
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Last synced: {formatTimestamp(status.lastSyncedAt)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close synchronization panel"
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Engine:
            </span>
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {displayLabel}
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${realtimeBadge.toneClass}`}
          >
            {status.realtimeStatus === 'subscribed' ? (
              <span
                className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                aria-hidden="true"
              />
            ) : null}
            {realtimeBadge.label}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-2.5 py-2">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Pending
            </div>
            <div className="text-base font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {pendingQueueItems.length}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-2.5 py-2">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Failed
            </div>
            <div
              className={`text-base font-semibold tabular-nums mt-0.5 ${
                failedQueueItems.length > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {failedQueueItems.length}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-2.5 py-2">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Conflicts
            </div>
            <div
              className={`text-base font-semibold tabular-nums mt-0.5 ${
                openConflicts.length > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {openConflicts.length}
            </div>
          </div>
        </div>

        {status.lastError ? (
          <div className="rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 p-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words">{status.lastError}</span>
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            className="flex-1"
            disabled={!status.isOnline || status.isSyncing || busyId === 'sync-now'}
            onClick={() => void handleSyncNow()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 mr-1.5 ${status.isSyncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {status.isSyncing ? 'Syncing...' : 'Sync Now'}
          </Button>

          {failedQueueItems.length > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={!status.isOnline || status.isSyncing || busyId === 'retry-all'}
              onClick={() => void handleRetryAll()}
            >
              Retry Failed
            </Button>
          ) : null}
        </div>

        {failedQueueItems.length > 0 ? (
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Failed Queue Operations
              </span>
              <span className="text-[11px] text-rose-600 dark:text-rose-400 tabular-nums">
                {failedQueueItems.length} item(s)
              </span>
            </div>

            <ul className="space-y-2">
              {failedQueueItems.map((item) => (
                <li
                  key={item.id}
                  className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/20 p-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {formatTableLabel(item.table_name)} · {item.operation}
                    </span>
                    <button
                      type="button"
                      disabled={busyId === `discard-${item.id}`}
                      onClick={() => void handleDiscard(item.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:underline cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      Discard
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 break-words">
                    {item.last_error ?? 'Sync attempt failed. Retry when online.'}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {openConflicts.length > 0 ? (
          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <ShieldAlert
                  className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                Sync Conflicts Requiring Review
              </span>
              <span className="text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                {openConflicts.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {openConflicts.map((conflict) => {
                const financialProtected = isConflictFinancialProtected(conflict);
                const fields = conflict.conflicting_fields.slice(0, 4);

                return (
                  <div
                    key={conflict.id}
                    className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatTableLabel(conflict.table_name)}
                      </span>
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                        {conflict.conflict_type.replace('_', ' ')}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {conflict.summary}
                    </p>

                    {fields.length > 0 ? (
                      <div className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                        {fields.map((field) => (
                          <div key={field} className="px-2 py-1.5 space-y-0.5">
                            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              {field}
                            </div>
                            <div className="grid grid-cols-2 gap-2 text-[11px]">
                              <div className="text-slate-700 dark:text-slate-300 truncate">
                                Local:{' '}
                                <span className="font-medium">
                                  {formatFieldValue(conflict.local_snapshot[field])}
                                </span>
                              </div>
                              <div className="text-emerald-700 dark:text-emerald-300 truncate">
                                Server:{' '}
                                <span className="font-medium">
                                  {formatFieldValue(conflict.remote_snapshot[field])}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        disabled={busyId === `remote-${conflict.id}`}
                        onClick={() => void handleResolveAcceptRemote(conflict.id)}
                      >
                        Accept Server
                      </Button>

                      {!financialProtected ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          disabled={busyId === `local-${conflict.id}`}
                          onClick={() => void handleResolveKeepLocal(conflict.id)}
                        >
                          Keep Local
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {failedQueueItems.length === 0 && openConflicts.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
            <CheckCircle2
              className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <span>
              {pendingQueueItems.length > 0
                ? `${pendingQueueItems.length} local change(s) queued for cloud sync.`
                : 'Local database and cloud state are aligned.'}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
