import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  DatabaseBackup,
  Lock,
  SlidersHorizontal,
  UserCog,
} from 'lucide-react';
import { useAuth } from '../../../core/contexts/AuthContext';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '../../../components/ui';
import { listFutureIndustryPlaceholders } from '../../../core/modules/registry';
import { GYM_MODULE_DEFINITION } from '../module';
import {
  settingsService,
  type SettingsWorkspaceData,
} from '../services/settingsService';
import { useLocalTableSignal } from '../../../hooks/useLocalLiveSignal';
import { ActivityLogsSettingsPanel } from '../components/settings/ActivityLogsSettingsPanel';
import { AppPreferencesSettingsPanel } from '../components/settings/AppPreferencesSettingsPanel';
import { BackupExportSettingsPanel } from '../components/settings/BackupExportSettingsPanel';
import { GymInfoSettingsPanel } from '../components/settings/GymInfoSettingsPanel';
import { OwnerAccountSettingsPanel } from '../components/settings/OwnerAccountSettingsPanel';

interface SettingsPageProps {
  onOpenChecklist: () => void;
  onOpenAuth: () => void;
}

type SettingsTabId = 'gym' | 'preferences' | 'account' | 'logs' | 'backup';

const SETTINGS_TABS: Array<{
  id: SettingsTabId;
  label: string;
  icon: typeof Building2;
}> = [
  { id: 'gym', label: 'Gym Information', icon: Building2 },
  { id: 'preferences', label: 'Application Settings', icon: SlidersHorizontal },
  { id: 'account', label: 'Owner Account', icon: UserCog },
  { id: 'logs', label: 'Activity Logs', icon: Activity },
  { id: 'backup', label: 'Backup & Export', icon: DatabaseBackup },
];

export function SettingsPage({
  onOpenChecklist,
  onOpenAuth,
}: SettingsPageProps) {
  const {
    activeOrganization,
    activeRole,
    isAuthorizedOwner,
    user,
    refreshOrganizations,
    signOut,
  } = useAuth();

  const orgId = activeOrganization?.id;
  const [activeTab, setActiveTab] = useState<SettingsTabId>('gym');
  const [workspaceData, setWorkspaceData] =
    useState<SettingsWorkspaceData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshingLogs, setIsRefreshingLogs] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveSignal = useLocalTableSignal(
    ['organizations', 'organization_settings', 'activity_logs'],
    orgId
  );

  const loadWorkspace = useCallback(
    async (silent = false) => {
      if (!orgId || !isAuthorizedOwner) {
        setIsLoading(false);
        return;
      }

      if (!silent) {
        setIsLoading(true);
      }
      setError(null);

      const res = await settingsService.getSettingsWorkspaceData(orgId, user?.id);
      if (res.ok && res.data) {
        setWorkspaceData(res.data);
      } else {
        setError(res.error?.message || 'Unable to load gym settings.');
      }
      if (!silent) {
        setIsLoading(false);
      }
    },
    [orgId, isAuthorizedOwner, user?.id]
  );

  useEffect(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  useEffect(() => {
    if (liveSignal > 0) {
      void loadWorkspace(true);
    }
  }, [liveSignal, loadWorkspace]);

  const refreshLogs = useCallback(async () => {
    if (!orgId || !isAuthorizedOwner) return;
    setIsRefreshingLogs(true);
    const res = await settingsService.listActivityLogs(orgId, 200);
    if (res.ok && res.data) {
      setWorkspaceData((prev) =>
        prev ? { ...prev, activityLogs: res.data ?? prev.activityLogs } : prev
      );
    }
    setIsRefreshingLogs(false);
  }, [orgId, isAuthorizedOwner]);

  const futureIndustries = listFutureIndustryPlaceholders();

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Settings"
          description="Organization settings, application preferences, owner account security, activity audit trail, and data exports."
        />
        <EmptyState
          title="Owner Sign-In Required"
          description="Sign in with your gym owner account to configure organization settings, manage security, or export data."
          actionLabel="Owner Sign In"
          onAction={onOpenAuth}
        />
      </div>
    );
  }

  if (!isAuthorizedOwner || !activeOrganization) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Settings"
          description="Restricted to authorized organization owners."
        />
        <Card>
          <CardContent className="py-10 flex flex-col items-center text-center space-y-3">
            <div className="h-12 w-12 rounded-full bg-amber-50 dark:bg-amber-950/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Owner Authorization Required
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md">
              Only authorized organization owners (<code className="font-mono-data">owner</code> role)
              can view or modify gym configuration, security settings, activity logs, and backups.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Owner Account"
        description="Manage gym branding, application rules, owner security, immutable activity logs, and CSV exports."
        metadata={[
          activeOrganization.name,
          `${activeOrganization.currency} · ${activeOrganization.timezone}`,
          GYM_MODULE_DEFINITION.displayName,
        ]}
        actions={
          <Button variant="secondary" size="sm" onClick={onOpenChecklist}>
            Supabase Setup Checklist
          </Button>
        }
      />

      {/* Horizontal Settings Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Gym settings sections"
        className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
      >
        {SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                selected
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <LoadingState rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadWorkspace(false)} />
      ) : workspaceData ? (
        <div role="tabpanel">
          {activeTab === 'gym' ? (
            <GymInfoSettingsPanel
              organization={workspaceData.organization}
              userId={user.id}
              initialLogoSignedUrl={workspaceData.logoSignedUrl}
              initialBusinessProfile={workspaceData.settings.businessProfile}
              onGymUpdated={async (updated) => {
                setWorkspaceData((prev) =>
                  prev
                    ? {
                        ...prev,
                        organization: updated.organization,
                        logoSignedUrl: updated.logoSignedUrl,
                        settings: {
                          ...prev.settings,
                          businessProfile: updated.businessProfile,
                        },
                      }
                    : prev
                );
                await refreshOrganizations();
                await refreshLogs();
              }}
            />
          ) : null}

          {activeTab === 'preferences' ? (
            <div className="space-y-6">
              <AppPreferencesSettingsPanel
                organizationId={workspaceData.organization.id}
                organizationName={workspaceData.organization.name}
                currency={workspaceData.organization.currency}
                userId={user.id}
                initialSettings={workspaceData.settings}
                onSettingsSaved={(nextSettings) => {
                  setWorkspaceData((prev) =>
                    prev ? { ...prev, settings: nextSettings } : prev
                  );
                  void refreshLogs();
                }}
              />

              <Card>
                <CardHeader
                  title="Modular Multi-Industry Architecture"
                  description="Release 1 delivers the Gym industry module. The shared organization schema supports future verticals without modifying core auth or billing."
                />
                <CardContent>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {futureIndustries.map((industry) => (
                      <div
                        key={industry.id}
                        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {industry.name}
                          </span>
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            Future vertical
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                          {industry.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {activeTab === 'account' ? (
            <OwnerAccountSettingsPanel
              organizationId={workspaceData.organization.id}
              organizationName={workspaceData.organization.name}
              user={user}
              activeRole={activeRole}
              ownerProfile={workspaceData.ownerProfile}
              onProfileUpdated={(profile) => {
                setWorkspaceData((prev) =>
                  prev ? { ...prev, ownerProfile: profile } : prev
                );
              }}
              onActivityLogged={() => {
                void refreshLogs();
              }}
              onSignOut={signOut}
            />
          ) : null}

          {activeTab === 'logs' ? (
            <ActivityLogsSettingsPanel
              logs={workspaceData.activityLogs}
              isLoading={isRefreshingLogs}
              onRefresh={refreshLogs}
            />
          ) : null}

          {activeTab === 'backup' ? (
            <BackupExportSettingsPanel
              organizationId={workspaceData.organization.id}
              organizationName={workspaceData.organization.name}
              userId={user.id}
              onExportLogged={() => {
                void refreshLogs();
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
