import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, CheckCheck, RefreshCw, AlertCircle, CheckCircle2, DollarSign, UserPlus, Shield } from 'lucide-react';
import { useAuth } from '../../../core/contexts/AuthContext';
import {
  Button,
  Card,
  DataTable,
  FilterDropdown,
  PageHeader,
  StatusText,
  type DataTableColumn,
  type SemanticTone,
} from '../../../components/ui';
import type { NotificationType } from '../../../core/types/database';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import { notificationService, type NotificationItem } from '../services/notificationService';

function getNotificationTypeBadge(type: NotificationType): { label: string; tone: SemanticTone } {
  switch (type) {
    case 'membership_expiry':
      return { label: 'Expiry Reminder', tone: 'danger' };
    case 'payment_due':
      return { label: 'Fee Due', tone: 'warning' };
    case 'payment_received':
      return { label: 'Payment Received', tone: 'success' };
    case 'system':
      return { label: 'System Notice', tone: 'neutral' };
    default:
      return { label: 'General', tone: 'neutral' };
  }
}

export function NotificationsPage() {
  const { activeOrganization } = useAuth();
  const orgId = activeOrganization?.id;

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<NotificationType | 'all'>('all');
  const [segment, setSegment] = useState<'all' | 'unread' | 'alerts'>('all');
  const [notice, setNotice] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const liveSignal = useLocalTableSignal(['notifications', 'gym_members'], orgId);

  const loadNotifications = useCallback(
    async (silent = false) => {
      if (!orgId) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError(null);

      const res = await notificationService.listNotifications(orgId, {
        unreadOnly: segment === 'unread',
        type: segment === 'alerts' ? 'membership_expiry' : typeFilter,
      });

      if (res.ok && res.data) {
        setNotifications(res.data);
      } else {
        setError(res.error?.message || 'Failed to fetch notifications.');
      }
      if (!silent) {
        setIsLoading(false);
      }
    },
    [orgId, segment, typeFilter]
  );

  useEffect(() => {
    void loadNotifications(false);
  }, [loadNotifications]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadNotifications(true);
    }
  }, [liveSignal, loadNotifications]);

  const handleMarkAsRead = useCallback(
    async (id: string) => {
      if (!orgId) return;
      const res = await notificationService.markAsRead(orgId, id);
      if (res.ok) {
        await loadNotifications();
      } else {
        setNotice(res.error?.message || 'Failed to mark notification as read.');
      }
    },
    [orgId, loadNotifications]
  );

  const handleMarkAllRead = async () => {
    if (!orgId) return;
    const res = await notificationService.markAllAsRead(orgId);
    if (res.ok) {
      setNotice('All notifications marked as read.');
      await loadNotifications();
    } else {
      setNotice(res.error?.message || 'Failed to mark all notifications as read.');
    }
  };

  const handleGenerateReminders = async () => {
    if (!orgId) return;
    setIsGenerating(true);
    setNotice(null);

    const res = await notificationService.generateAutomatedReminders(orgId);
    setIsGenerating(false);

    if (res.ok) {
      const count = res.data ?? 0;
      setNotice(`Successfully generated ${count} new automated reminder(s).`);
      await loadNotifications();
    } else {
      setNotice(res.error?.message || 'Failed to generate reminders.');
    }
  };

  const columns: DataTableColumn<NotificationItem>[] = useMemo(
    () => [
      {
        key: 'title',
        header: 'Notification & Message',
        render: (r) => {
          const badge = getNotificationTypeBadge(r.notification_type);
          return (
            <div className="space-y-1 py-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-white text-sm">{r.title}</span>
                {!r.is_read && (
                  <span className="h-2 w-2 rounded-full bg-indigo-600 animate-pulse" title="Unread" />
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{r.message}</p>
              {r.relatedMemberName && (
                <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
                  Related Member: {r.relatedMemberName}
                </p>
              )}
            </div>
          );
        },
      },
      {
        key: 'type',
        header: 'Category',
        render: (r) => {
          const badge = getNotificationTypeBadge(r.notification_type);
          return <StatusText label={badge.label} tone={badge.tone} />;
        },
      },
      {
        key: 'created_at',
        header: 'Timestamp',
        render: (r) => (
          <span className="text-xs text-slate-500 font-mono-data">
            {new Date(r.created_at).toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        ),
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (r) =>
          !r.is_read ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => handleMarkAsRead(r.id)}
            >
              Mark Read
            </Button>
          ) : (
            <span className="text-xs text-slate-400">Read</span>
          ),
      },
    ],
    [handleMarkAsRead]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications & Automated Reminders"
        description="Membership expiry alerts, overdue payment fee notices, and real-time gym activity logs."
        metadata={['Administration', 'Supabase Database']}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className={`h-4 w-4 ${isGenerating ? 'animate-spin' : ''}`} />}
              onClick={handleGenerateReminders}
              disabled={isGenerating}
            >
              Run Reminder Scan
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<CheckCheck className="h-4 w-4" />}
              onClick={handleMarkAllRead}
            >
              Mark All Read
            </Button>
          </div>
        }
      />

      {notice ? (
        <div
          role="status"
          className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50 dark:bg-indigo-950/40 px-4 py-3 text-xs text-indigo-800 dark:text-indigo-300 font-medium"
        >
          {notice}
        </div>
      ) : null}

      <div
        className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800"
        role="tablist"
        aria-label="Notification filter tabs"
      >
        {(
          [
            { id: 'all', label: 'All Notifications' },
            { id: 'unread', label: 'Unread Only' },
            { id: 'alerts', label: 'Expiry Alerts' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={segment === tab.id}
            onClick={() => setSegment(tab.id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
              segment === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Card>
        <DataTable
          rows={notifications}
          columns={columns}
          getRowKey={(r) => r.id}
          isLoading={isLoading}
          error={error}
          searchPlaceholder="Search notifications by title or message..."
          searchFilter={(r, q) =>
            r.title.toLowerCase().includes(q) || r.message.toLowerCase().includes(q)
          }
          filterSlot={
            <FilterDropdown
              id="notification-type-filter"
              label="Filter by type"
              value={typeFilter}
              onChange={(val) => setTypeFilter(val as NotificationType | 'all')}
              options={[
                { value: 'all', label: 'All types' },
                { value: 'membership_expiry', label: 'Membership Expiry' },
                { value: 'payment_due', label: 'Payment Due' },
                { value: 'payment_received', label: 'Payment Received' },
                { value: 'system', label: 'System Notice' },
              ]}
            />
          }
          emptyTitle="No notifications found"
          emptyDescription="Click 'Run Reminder Scan' above to scan active memberships and generate automated expiry and fee due alerts."
          emptyActionLabel="Run Reminder Scan"
          onEmptyAction={handleGenerateReminders}
        />
      </Card>
    </div>
  );
}
