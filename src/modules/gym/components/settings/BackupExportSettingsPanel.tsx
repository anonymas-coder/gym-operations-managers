import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FolderLock,
} from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Modal,
} from '../../../../components/ui';
import {
  settingsService,
  type ExportDatasetType,
} from '../../services/settingsService';

interface BackupExportSettingsPanelProps {
  organizationId: string;
  organizationName: string;
  userId: string | null;
  onExportLogged: () => void;
}

const EXPORT_ITEMS: Array<{
  dataset: ExportDatasetType;
  title: string;
  description: string;
  recordsNote: string;
}> = [
  {
    dataset: 'members',
    title: 'Member Directory CSV',
    description:
      'Active and inactive member profiles, member IDs, contact details, joining dates, and latest membership status.',
    recordsNote: 'Excludes soft-deleted members; omits private photo binaries.',
  },
  {
    dataset: 'payments',
    title: 'Fee & Payment Ledger CSV',
    description:
      'All membership fee transactions, receipt numbers, payment methods, statuses, and calculated balances.',
    recordsNote: 'Includes voided/refunded status labels for financial audit.',
  },
  {
    dataset: 'expenses',
    title: 'Operating Expenses CSV',
    description:
      'Facility utility bills, rent, maintenance, purchases, and synchronized trainer payroll expenses.',
    recordsNote: 'Includes salary payroll marker; receipt files stored separately.',
  },
  {
    dataset: 'attendance',
    title: 'Daily Attendance CSV',
    description:
      'Historical check-in/check-out timestamps, session durations, methods, and expiry override notes.',
    recordsNote: 'Scoped exclusively to your organization.',
  },
  {
    dataset: 'reports',
    title: 'Financial & Operations Report CSV',
    description:
      'Profit & loss summary, 6-month revenue vs expense statement, membership counts, and plan revenue shares.',
    recordsNote: 'Computed live from current PostgreSQL tables.',
  },
];

const PRIVATE_BUCKETS = [
  {
    name: 'gym-member-photos',
    limit: '5 MB / file',
    contents: 'Member profile portraits (JPEG, PNG, WebP)',
  },
  {
    name: 'gym-trainer-photos',
    limit: '5 MB / file',
    contents: 'Trainer profile portraits (JPEG, PNG, WebP)',
  },
  {
    name: 'gym-receipts',
    limit: '10 MB / file',
    contents: 'Expense invoices & receipts (JPEG, PNG, WebP, PDF)',
  },
  {
    name: 'organization-logos',
    limit: '5 MB / file',
    contents: 'Gym logos displayed on settings & receipts (JPEG, PNG, WebP, SVG)',
  },
];

function triggerCsvDownload(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function BackupExportSettingsPanel({
  organizationId,
  organizationName,
  userId,
  onExportLogged,
}: BackupExportSettingsPanelProps) {
  const [exportingDataset, setExportingDataset] =
    useState<ExportDatasetType | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastExportMsg, setLastExportMsg] = useState<string | null>(null);
  const [isRecoveryModalOpen, setIsRecoveryModalOpen] = useState(false);

  const handleExport = async (dataset: ExportDatasetType) => {
    setErrorMsg(null);
    setLastExportMsg(null);
    setExportingDataset(dataset);

    const res = await settingsService.exportDatasetCsv(
      organizationId,
      userId,
      dataset
    );
    setExportingDataset(null);

    if (!res.ok || !res.data) {
      setErrorMsg(res.error?.message || `Unable to export ${dataset} CSV.`);
      return;
    }

    triggerCsvDownload(res.data.filename, res.data.csvContent);
    setLastExportMsg(
      `Downloaded ${res.data.filename} (${res.data.rowCount} records exported).`
    );
    onExportLogged();
  };

  return (
    <div className="space-y-6">
      {/* Honest Scope Warning Banner */}
      <div
        role="note"
        className="rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 p-4 flex items-start gap-3.5"
      >
        <AlertTriangle
          className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            CSV Exports Are Not a Complete Database Backup
          </p>
          <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-300">
            CSV downloads give you portable spreadsheet copies of operational tables for{' '}
            <span className="font-semibold">{organizationName}</span>, but they do not capture
            PostgreSQL schema DDL, foreign keys, RLS security policies, database functions,
            Supabase Auth accounts, or binary files stored in private Storage buckets. See the
            full backup &amp; recovery procedure below before performing disaster recovery.
          </p>
        </div>
      </div>

      {/* CSV Exports Grid */}
      <Card>
        <CardHeader
          title="Organization Data Exports (CSV)"
          description="Live exports generated directly from your organization-scoped Supabase records."
        />
        <CardContent className="space-y-4">
          {errorMsg ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              {errorMsg}
            </div>
          ) : null}

          {lastExportMsg ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{lastExportMsg}</span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {EXPORT_ITEMS.map((item) => (
              <div
                key={item.dataset}
                className="flex flex-col justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet
                      className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </h4>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.description}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {item.recordsNote}
                  </p>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    isLoading={exportingDataset === item.dataset}
                    disabled={exportingDataset !== null}
                    leftIcon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => void handleExport(item.dataset)}
                  >
                    Export CSV
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Private Storage Inventory & Disaster Recovery Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Private Storage Files (Separate from Database)"
            description="Supabase PostgreSQL backups do not contain Storage bucket objects. Back up these 4 private buckets separately."
          />
          <CardContent className="space-y-3">
            {PRIVATE_BUCKETS.map((bucket) => (
              <div
                key={bucket.name}
                className="flex items-start justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800"
              >
                <div className="flex items-start gap-2.5">
                  <FolderLock
                    className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-xs font-semibold font-mono-data text-slate-900 dark:text-slate-100">
                      {bucket.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {bucket.contents}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-mono-data text-slate-400 shrink-0">
                  {bucket.limit}
                </span>
              </div>
            ))}
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All files use the prefix{' '}
              <code className="font-mono-data">
                {organizationId}/&lt;entity_id&gt;/&lt;filename&gt;
              </code>{' '}
              for tenant isolation.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Database Backup & Disaster Recovery"
            description="Recommended full-system backup architecture for production gyms."
          />
          <CardContent className="space-y-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <div className="flex items-start gap-2.5">
              <Database
                className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  1. Automated Daily PostgreSQL Backups &amp; PITR
                </p>
                <p className="mt-0.5">
                  Enable daily database snapshots (or Point-in-Time Recovery) in your Supabase
                  project dashboard, or schedule encrypted <code className="font-mono-data">pg_dump</code>{' '}
                  runs via CI using direct PostgreSQL credentials stored outside the frontend.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <FolderLock
                className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  2. Independent Private Storage Sync
                </p>
                <p className="mt-0.5">
                  Sync all 4 private buckets alongside DB dumps using the Supabase Storage API or S3
                  protocol so member photos, expense receipts, and gym logos remain intact during
                  restores.
                </p>
              </div>
            </div>

            <div className="pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<BookOpen className="h-4 w-4" />}
                onClick={() => setIsRecoveryModalOpen(true)}
              >
                View Backup &amp; Recovery Guide
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Modal
        isOpen={isRecoveryModalOpen}
        onClose={() => setIsRecoveryModalOpen(false)}
        title="Backup & Recovery Architecture"
        description="Reference guide matching docs/BACKUP_AND_RECOVERY.md."
        maxWidthClass="max-w-2xl"
        footer={
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsRecoveryModalOpen(false)}
          >
            Close
          </Button>
        }
      >
        <div className="space-y-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <div>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              1. Why CSV Export ≠ Complete Backup
            </h4>
            <p className="mt-1">
              CSV files flatten table rows and omit <code className="font-mono-data">auth.users</code>,
              UUID primary/foreign-key constraints, PostgreSQL RLS policies, SQL views (
              <code className="font-mono-data">membership_balances</code>), RPC functions, immutable triggers,
              and private Storage objects.
            </p>
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              2. Full Database Restore Checklist
            </h4>
            <ol className="mt-1 list-decimal list-inside space-y-1">
              <li>
                Provision target Supabase project and run migrations{' '}
                <code className="font-mono-data">0001</code> through{' '}
                <code className="font-mono-data">0007</code> (or restore via Supabase PITR /{' '}
                <code className="font-mono-data">pg_restore</code>).
              </li>
              <li>
                Verify <code className="font-mono-data">storage.buckets</code> contains all 4 private buckets
                with matching MIME types and RLS policies.
              </li>
              <li>
                Restore Storage objects into each bucket while preserving the exact{' '}
                <code className="font-mono-data">&lt;organization_id&gt;/&lt;entity_id&gt;/&lt;filename&gt;</code>{' '}
                paths referenced by <code className="font-mono-data">photo_url</code>,{' '}
                <code className="font-mono-data">receipt_url</code>, and{' '}
                <code className="font-mono-data">logo_url</code>.
              </li>
              <li>
                Verify signed URL generation and owner RLS isolation before reopening gym check-ins.
              </li>
            </ol>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Full technical commands and disaster recovery drills are documented in{' '}
            <code className="font-mono-data">docs/BACKUP_AND_RECOVERY.md</code>.
          </p>
        </div>
      </Modal>
    </div>
  );
}
