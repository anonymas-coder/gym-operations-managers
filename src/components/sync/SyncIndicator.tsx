import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudUpload,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import { SyncStatusPanel } from './SyncStatusPanel';

interface SyncIndicatorProps {
  organizationId?: string | null;
  isAuthenticated: boolean;
}

export function SyncIndicator({
  organizationId,
  isAuthenticated,
}: SyncIndicatorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { status } = useSyncStatus(organizationId);

  useEffect(() => {
    if (!isOpen) return;

    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  if (!isAuthenticated || !organizationId) {
    return null;
  }

  const issueCount = status.failedCount + status.conflictCount;

  let buttonClass =
    'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800';
  let label = 'Online';
  let icon = <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;

  if (status.displayState === 'offline') {
    buttonClass =
      'border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100/80 dark:hover:bg-amber-950/60';
    label =
      status.pendingCount > 0
        ? `Offline (${status.pendingCount})`
        : 'Offline';
    icon = <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  } else if (status.displayState === 'syncing') {
    buttonClass =
      'border-sky-200 dark:border-sky-800/70 text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100/80 dark:hover:bg-sky-950/60';
    label = 'Syncing';
    icon = (
      <RefreshCw
        className="h-3.5 w-3.5 shrink-0 animate-spin"
        aria-hidden="true"
      />
    );
  } else if (status.displayState === 'sync_failed') {
    buttonClass =
      'border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100/80 dark:hover:bg-rose-950/60';
    label = `Sync Issue (${issueCount})`;
    icon = (
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    );
  } else if (status.displayState === 'pending_changes') {
    buttonClass =
      'border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100/80 dark:hover:bg-amber-950/60';
    label = `Pending (${status.pendingCount})`;
    icon = <CloudUpload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  } else if (status.displayState === 'synchronized') {
    buttonClass =
      'border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50';
    label = 'Synced';
    icon = <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }

  const realtimeAria =
    status.realtimeStatus === 'subscribed'
      ? 'Realtime live'
      : `Realtime ${status.realtimeStatus}`;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={`Sync status: ${label}, ${realtimeAria}`}
        aria-expanded={isOpen}
        className={`h-9 px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${buttonClass}`}
      >
        {icon}
        <span className="hidden sm:inline">{label}</span>
        {status.realtimeStatus === 'subscribed' ? (
          <span
            title="Realtime live connected"
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0"
          />
        ) : null}
      </button>

      {isOpen ? (
        <SyncStatusPanel
          organizationId={organizationId}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </div>
  );
}
