import { useState } from 'react';
import { useAuth } from '../../../core/contexts/AuthContext';
import { Button, Modal } from '../../../components/ui';
import { AttendancePage } from '../pages/AttendancePage';
import { DashboardPage } from '../pages/DashboardPage';
import { ExpensesPage } from '../pages/ExpensesPage';
import { MembersPage } from '../pages/MembersPage';
import { MembershipsPage } from '../pages/MembershipsPage';
import { NotificationsPage } from '../pages/NotificationsPage';
import { PaymentsPage } from '../pages/PaymentsPage';
import { ReportsPage } from '../pages/ReportsPage';
import { SettingsPage } from '../pages/SettingsPage';
import { TrainersPage } from '../pages/TrainersPage';

interface GymWorkspaceProps {
  activeNavId: string;
  onSelectNav: (id: string) => void;
  onOpenAuth: () => void;
}

export function GymWorkspace({
  activeNavId,
  onSelectNav,
  onOpenAuth,
}: GymWorkspaceProps) {
  const { env } = useAuth();
  const [isChecklistOpen, setIsChecklistOpen] = useState(false);

  const renderPage = () => {
    switch (activeNavId) {
      case 'dashboard':
        return (
          <DashboardPage
            onNavigate={onSelectNav}
            onOpenChecklist={() => setIsChecklistOpen(true)}
          />
        );
      case 'members':
        return <MembersPage />;
      case 'memberships':
        return <MembershipsPage />;
      case 'payments':
        return <PaymentsPage />;
      case 'attendance':
        return <AttendancePage />;
      case 'trainers':
        return <TrainersPage />;
      case 'expenses':
        return <ExpensesPage />;
      case 'reports':
        return <ReportsPage />;
      case 'notifications':
        return <NotificationsPage />;
      case 'settings':
        return (
          <SettingsPage
            onOpenChecklist={() => setIsChecklistOpen(true)}
            onOpenAuth={onOpenAuth}
          />
        );
      default:
        return (
          <DashboardPage
            onNavigate={onSelectNav}
            onOpenChecklist={() => setIsChecklistOpen(true)}
          />
        );
    }
  };

  return (
    <>
      {renderPage()}

      <Modal
        isOpen={isChecklistOpen}
        onClose={() => setIsChecklistOpen(false)}
        title="Supabase Connection & Integration Status"
        description="Live Supabase status for authentication, database migrations, and gym modules."
        footer={
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsChecklistOpen(false)}
          >
            Close
          </Button>
        }
      >
        <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              1. Public Runtime Configuration
            </div>
            <p className="mt-1 text-xs leading-relaxed">
              {env.isConfigured
                ? 'SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are loaded securely from /api/public-config.'
                : `Missing: ${env.missingVars.join(', ')}. Configure these in Settings > Secrets before enabling live authentication.`}
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              2. PostgreSQL Schema & RLS Migrations
            </div>
            <p className="mt-1 text-xs leading-relaxed">
              Apply{' '}
              <code className="font-mono-data">
                supabase/migrations/0001_initial_foundation.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0002_views_and_storage.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0003_auth_registration_hardening.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0004_members_and_memberships_enhancements.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0005_payments_and_receipts.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0006_attendance_enhancements.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0007_trainer_enhancements.sql
              </code>
              , and{' '}
              <code className="font-mono-data">
                0008_audit_security_and_consistency_fixes.sql
              </code>
              ,{' '}
              <code className="font-mono-data">
                0009_rls_and_financial_security_finalization.sql
              </code>
              , and{' '}
              <code className="font-mono-data">
                0010_local_first_realtime_sync.sql
              </code>{' '}
              to provision all 16 organization-scoped tables, version tracking, idempotent RPCs, Realtime publication channels, member codes, renewal links, receipt numbers, attendance tracking, duplicate session guards, trainer roster, synchronized salary payroll, hardened RLS/immutability policies, and Storage buckets.
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              3. Connected Gym Modules
            </div>
            <p className="mt-1 text-xs leading-relaxed">
              Authentication, Members (photo Storage), Memberships (plans, renewals, alerts), Fees &amp; Payments (partial payments, receipts), Attendance (check-in/out, duplicate session guards, reports), Trainers (roster, coaching cohorts, floor attendance, synchronized salary payroll), Expenses (receipt Storage, charts, payroll integration), Dashboard, Reports &amp; Analytics, Notifications &amp; Reminders, and Gym Settings &amp; Owner Account (logos, audit logs, CSV exports) are connected to Supabase.
            </p>
          </div>
        </div>
      </Modal>
    </>
  );
}
