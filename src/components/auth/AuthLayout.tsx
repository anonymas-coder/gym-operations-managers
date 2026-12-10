import type { ReactNode } from 'react';
import { Dumbbell, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../core/contexts/ThemeContext';
import { Card, CardContent } from '../ui/Card';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: AuthLayoutProps) {
  const { env, connectionError, isLoading } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const hasConnectionIssue = !isLoading && (!env.isConfigured || Boolean(connectionError));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-6">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-emerald-600 dark:bg-emerald-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
            <Dumbbell className="h-4 w-4" aria-hidden="true" />
          </div>
          <span className="text-lg font-bold tracking-tight font-display whitespace-nowrap">
            AtlasGym
          </span>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <section className="order-2 lg:order-1 lg:col-span-5 flex flex-col justify-between p-6 sm:p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Commercial Gym Management System
              </p>
              <h1 className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                Secure Owner Operations, Powered by PostgreSQL RLS
              </h1>
              <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Every member record, membership plan, payment ledger entry, attendance session, and expense is isolated to your gym organization and verified by Supabase Authentication.
              </p>

              <dl className="mt-8 space-y-4 pt-6 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <dt className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Owner-Verified Access
                  </dt>
                  <dd className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Private workspace routes verify both your active Supabase session and your organization owner membership.
                  </dd>
                </div>
                <div>
                  <dt className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Immutable Financial History
                  </dt>
                  <dd className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Payments, salary disbursements, and attendance sessions preserve complete audit trails.
                  </dd>
                </div>
              </dl>
            </div>

            {hasConnectionIssue ? (
              <div
                role="alert"
                className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800"
              >
                <div className="flex items-start gap-3">
                  <ShieldCheck
                    className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-sm font-semibold text-red-700 dark:text-red-300">
                      {env.isConfigured
                        ? 'Supabase Connection Failed'
                        : 'Supabase Configuration Required'}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {connectionError ??
                        'Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in Settings > Secrets to activate live authentication and database access.'}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          <section className="order-1 lg:order-2 lg:col-span-7">
            <Card className="h-full">
              <CardContent className="p-6 sm:p-8 flex flex-col justify-between h-full">
                <div>
                  <div className="mb-6">
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      {title}
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                      {subtitle}
                    </p>
                  </div>

                  {children}
                </div>

                {footer ? (
                  <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                    {footer}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </section>
        </div>
      </main>
    </div>
  );
}
