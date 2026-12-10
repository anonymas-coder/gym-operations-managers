# Testing & Verification Guide

## Automated Unit Tests (`node:test` via `tsx`)
All core, authentication, and gym module unit tests live alongside their source files:
- `src/core/validation/validators.test.ts` — Validates email, password strength, required text, slug format, positive integer minor-unit amounts, and RFC 4122 UUIDs.
- `src/core/utils/formatters.test.ts` — Validates currency formatting, percentage delta formatting, safe ISO date formatting, and organization slug generation.
- `src/core/modules/registry.test.ts` — Validates industry module registration and planned vertical placeholders.
- `src/services/authService.test.ts` & `src/core/auth/authGuard.test.ts` — Validates auth login, registration, password reset, and route authorization guards.
- `src/core/supabase/rlsSchemaAudit.test.ts` — Verifies migration `0009` RLS enablement, immutable `organization_id` triggers, salary-synced expense protections, Storage bucket policies, and RPC privilege revocations.
- `src/modules/gym/utils/*.test.ts` — Pure domain tests (`membershipCalculations`, `paymentCalculations`, `attendanceCalculations`, `trainerCalculations`, `expenseCalculations`, `settingsCalculations`).
- `src/modules/gym/services/*.test.ts` — Mocked Supabase repository & regression tests (`memberService`, `membershipService`, `paymentService`, `attendanceService`, `trainerService`, `expenseService`, `dashboardService`, `reportsService`, `notificationService`, `settingsService`).

### Running Full Unit Test Suite
```bash
npx --yes tsx --test src/core/**/*.test.ts src/services/*.test.ts src/modules/gym/utils/*.test.ts src/modules/gym/services/*.test.ts
```

## Two-Owner RLS & Tenant Isolation Verification

### Option 1: Transactional SQL Verification (`supabase/tests/rls_two_owner_isolation_test.sql`)
Run directly in Supabase Dashboard -> **SQL Editor** after applying migrations `0001`–`0009`. Executes inside `BEGIN ... ROLLBACK` with synthetic `Owner A`, `Owner B`, and non-owner `Staff A` accounts, leaving zero test rows behind.

### Option 2: Live `@supabase/supabase-js` Script (`scripts/verify-rls-isolation.ts`)
Runs live unauthenticated checks across all 16 tables, RPCs, and all 4 private Storage buckets, and optionally exercises two confirmed owner accounts when environment credentials are supplied:
```bash
TEST_OWNER_A_EMAIL=... TEST_OWNER_A_PASSWORD=... TEST_OWNER_B_EMAIL=... TEST_OWNER_B_PASSWORD=... npx --yes tsx scripts/verify-rls-isolation.ts
```

## Build & Typecheck
```bash
npm run lint
npm run build
```

## Browser UI Verification Scope & Checklist
1. **Verified in Headless Chromium (`playwright-cli` on `http://localhost:3000`)**:
   - Public auth routes (`/login`, `/register`, `/forgot-password`) render cleanly without console/page errors or horizontal overflow across `1440x900`, `1280x800`, `768x1024`, and `390x844` viewports.
   - All 10 protected workspace routes (`/dashboard`, `/members`, `/memberships`, `/payments`, `/attendance`, `/trainers`, `/expenses`, `/reports`, `/notifications`, `/settings`) enforce `ProtectedRoute` owner authentication and redirect unauthenticated sessions to `/login`.
2. **Live Authenticated Supabase Workflow Checklist (Requires Live Owner Credentials & Applied Migrations `0001`–`0009`)**:
   - Register/sign in, test forgot/reset password, and verify reload persistence across all 10 workspace pages.
   - Exercise multi-tenant isolation by running `supabase/tests/rls_two_owner_isolation_test.sql` or `scripts/verify-rls-isolation.ts` with two separate owner accounts.
   - Inside **Settings**, verify private logo upload (`organization-logos`), app settings persistence, owner password updates, activity log auditing, and CSV exports.

