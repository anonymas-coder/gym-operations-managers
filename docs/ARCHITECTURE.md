# System Architecture

## Layer Separation
1. **Runtime Server & Environment Config (`server.ts`, `src/core/config/env.ts`)**
   - `server.ts`: Express server running on port 3000 (mounting `vite.middlewares` in development and `dist/` static assets in production). Reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from the server environment and exposes `GET /api/public-config` returning only those two public values. Secret/service-role credentials and database passwords are never read or exposed.
   - `env.ts`: Loads runtime configuration from `/api/public-config` without relying on Vite build-time `VITE_SUPABASE_*` variables.

2. **Supabase Browser Client & Auth (`src/lib/supabaseClient.ts`, `src/services/authService.ts`, `src/contexts/AuthContext.tsx`, `src/components/auth/ProtectedRoute.tsx`)**
   - `supabaseClient.ts`: Official `@supabase/supabase-js` singleton initialized with the public config from `/api/public-config` and configured with `persistSession`, `autoRefreshToken`, and `detectSessionInUrl`.
   - `authService.ts`: Owner login, multi-record owner registration (Auth user + `profiles` + `organizations` + `owner` `organization_memberships` without client-supplied roles), password recovery email, OTP recovery token verification, password update, and sign-out.
   - `AuthContext.tsx`: Restores sessions, listens to `onAuthStateChange`, detects password recovery links, loads organization memberships, and verifies active `'owner'` authorization.
   - `ProtectedRoute.tsx` + `authGuard.ts`: Enforces session and `'owner'` membership checks on all private workspace routes, redirecting unauthenticated requests to `/login`.

3. **Domain Types & Module Registry (`src/core/types/`, `src/core/modules/`)**
   - `database.ts`: Strict TypeScript interfaces mirroring all 16 PostgreSQL tables, `membership_balances` view, and `get_gym_dashboard_metrics` RPC response.
   - `platform.ts`: `IndustryModuleDefinition`, `NavigationItem`, and `ServiceResult<T>` contracts.
   - `registry.ts`: Decoupled industry registry supporting `gym` in Release 1 and future vertical modules.

4. **Validation & Pure Utilities (`src/core/validation/`, `src/core/utils/`, `src/modules/gym/utils/`)**
   - Pure, unit-tested form validators (`validators.ts`), currency/date/slug formatters (`formatters.ts`), membership status/expiry/renewal calculations (`membershipCalculations.ts`), payment/receipt/summary calculations (`paymentCalculations.ts`), attendance duration/daily metrics/Recharts trend/frequency rankings/absenteeism calculations (`attendanceCalculations.ts`), trainer validations/payroll/expense deduplication calculations (`trainerCalculations.ts`), operating expense validations/trends (`expenseCalculations.ts`), and settings validation/normalization/CSV export/audit log filters (`settingsCalculations.ts`).

5. **Repositories & Storage (`src/core/services/`, `src/modules/gym/services/`, `src/pages/auth/`)**
   - `baseRepository.ts` & `errorMapper.ts`: Standardize `ServiceResult<T>` (`ok`, `data`, `error`) and translate PostgreSQL/PostgREST constraint and missing-schema errors into actionable UI messages.
   - `storageService.ts`: Enforces file validation and organization-prefixed private bucket paths for member photos (`gym-member-photos`), trainer photos (`gym-trainer-photos`), expense receipts (`gym-receipts`), and organization logos (`organization-logos`) with short-lived signed URL retrieval.
   - `organizationService.ts`, `memberService.ts`, `membershipService.ts`, `paymentService.ts`, `attendanceService.ts`, `trainerService.ts`, `expenseService.ts`, `dashboardService.ts`, `reportsService.ts`, `notificationService.ts`, `settingsService.ts`: Decoupled Supabase repositories using factory injection for unit testability and strict `organization_id` tenant scoping.
   - `Login.tsx`, `Register.tsx`, `ForgotPassword.tsx`: Dedicated authentication views with field validation, password visibility toggles, loading states, and clear error feedback.

6. **Reusable UI Design System & Gym Pages (`src/components/ui/`, `src/components/layout/`, `src/components/sync/`, `src/modules/gym/`)**
   - `Sidebar`, `Topbar`, `AppShell`, UI primitives (`DataTable` with sorting & pagination), Member/Plan/Membership/Payment/Receipt/CheckIn/Trainer/Salary/Expense modals, modular Settings panels (`GymInfoSettingsPanel`, `AppPreferencesSettingsPanel`, `OwnerAccountSettingsPanel`, `ActivityLogsSettingsPanel`, `BackupExportSettingsPanel`), `SyncIndicator` + `SyncStatusPanel`, and all 10 Gym pages behind `ProtectedRoute`.

7. **Local-First IndexedDB, Two-Way Sync & Multi-Device Realtime (`src/database/`, `src/services/sync/`, `src/services/realtime/`, `src/hooks/`)**
   - `localDatabase.ts` & `databaseSchema.ts`: Dexie.js IndexedDB store (`atlasgym_local_first_v1`, `AtlasGymLocalDB`) maintaining all 14 organization-owned domain tables plus `sync_queue`, `sync_metadata`, and `sync_conflicts` locally on each device.
   - `gymRepositories.ts`: Local query layer enforcing strict financial integrity (`computeLocalMembershipBalances` excludes `local_sync_status !== 'synced'` payments from confirmed paid totals while tracking `pending_local_amount`).
   - `syncQueue.ts`, `pushSync.ts`, `pullSync.ts`, `conflictHandler.ts`, `syncEngine.ts`: Ordered dependency push (`PUSH_DEPENDENCY_ORDER`) with deferred offline `Blob` storage uploads, incremental timestamp cursor delta pulls, single-flight sync locks, online/offline/visibility triggers, idempotent offline UUID RPC execution, and domain conflict detection/resolution (`version_mismatch`, `financial_immutable`, `expense_locked`, `duplicate_attendance`).
   - `realtimeService.ts` & `subscriptionManager.ts`: Organization-scoped Supabase Realtime `postgres_changes` listener reconciling remote `INSERT`/`UPDATE`/`DELETE` events directly into IndexedDB with tenant verification, self-echo loop prevention, and reconnect catch-up sync.
   - `useLocalLiveSignal.ts` & `useSyncStatus.ts`: Reactive Dexie `useLiveQuery` hooks silently updating active gym pages, modals, and the header sync/notification panels when local or remote changes land without manual refreshes.

