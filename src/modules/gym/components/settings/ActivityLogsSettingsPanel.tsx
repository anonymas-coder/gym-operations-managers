import { useMemo, useState } from 'react';
import { RefreshCw, Shield } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  DataTable,
  FilterDropdown,
  StatusText,
  type DataTableColumn,
} from '../../../../components/ui';
import type { ActivityLogRecord } from '../../../../core/types/database';
import {
  filterActivityLogs,
  formatActivityActionLabel,
} from '../../utils/settingsCalculations';

interface ActivityLogsSettingsPanelProps {
  logs: ActivityLogRecord[];
  isLoading: boolean;
  onRefresh: () => Promise<void> | void;
}

function formatLogTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getActionTone(
  action: string
): 'success' | 'warning' | 'danger' | 'neutral' {
  if (action.includes('password') || action.includes('removed')) return 'warning';
  if (action.includes('updated') || action.includes('exported')) return 'success';
  return 'neutral';
}

export function ActivityLogsSettingsPanel({
  logs,
  isLoading,
  onRefresh,
}: ActivityLogsSettingsPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');

  const filteredLogs = useMemo(
    () => filterActivityLogs(logs, searchQuery, entityFilter),
    [logs, searchQuery, entityFilter]
  );

  const columns: DataTableColumn<ActivityLogRecord>[] = [
    {
      key: 'created_at',
      header: 'Date & Time',
      sortable: true,
      sortValue: (row) => row.created_at,
      render: (row) => (
        <span className="text-xs font-mono-data text-slate-600 dark:text-slate-300 whitespace-nowrap">
          {formatLogTimestamp(row.created_at)}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Administrative Action',
      sortable: true,
      sortValue: (row) => row.action,
      render: (row) => (
        <StatusText
          label={formatActivityActionLabel(row.action)}
          tone={getActionTone(row.action)}
        />
      ),
    },
    {
      key: 'entity_type',
      header: 'Area',
      render: (row) => (
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {row.entity_type.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'description',
      header: 'Change Summary',
      render: (row) => (
        <p className="text-sm text-slate-800 dark:text-slate-200 max-w-xl">
          {row.description}
        </p>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Immutable Activity & Audit Logs"
          description="PostgreSQL triggers prevent editing or deleting historical logs. Administrative updates, security actions, and CSV exports are recorded automatically."
          action={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              isLoading={isLoading}
              onClick={() => void onRefresh()}
            >
              Refresh Logs
            </Button>
          }
        />
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
            <Shield className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>
              Protected by Row Level Security (<code className="font-mono-data">is_org_owner</code>) and append-only triggers in Supabase.
            </span>
          </div>

          <DataTable
            rows={filteredLogs}
            columns={columns}
            getRowKey={(row) => row.id}
            isLoading={isLoading}
            searchPlaceholder="Search activity action, description, or area..."
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            pageSize={10}
            filterSlot={
              <FilterDropdown
                id="activity-entity-filter"
                label="Filter area"
                value={entityFilter}
                onChange={setEntityFilter}
                options={[
                  { value: 'all', label: 'All Events' },
                  { value: 'organization', label: 'Gym Information' },
                  { value: 'organization_settings', label: 'App Settings' },
                  { value: 'owner_account', label: 'Owner Security' },
                  { value: 'data_export', label: 'CSV Exports' },
                ]}
              />
            }
            emptyTitle="No activity logs recorded yet"
            emptyDescription="Changes to gym details, application preferences, password security, or exports will appear here."
          />
        </CardContent>
      </Card>
    </div>
  );
}
