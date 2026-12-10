# Security & QA Audit Walkthrough

# Security Summary

### Reviewed Files
| Component / File | Scope Audited |
| :--- | :--- |
| `supabase/migrations/0001_initial_foundation.sql` – `0009_rls_and_financial_security_finalization.sql` | Table RLS coverage, tenant immutability, role elevation controls, financial triggers, Storage isolation, and transactional RPC privileges |
| `src/core/services/storageService.ts` & `organizationService.ts` | Organization-prefixed Storage path validation and owner-scoped runtime queries |
| `src/modules/gym/services/*.ts` (`dashboardService`, `reportsService`, `notificationService`, `trainerService`, `expenseService`, `paymentService`, `membershipService`) | Error propagation, balance validation, receipt attachment lifecycle, and payroll sync guards |
| `server.ts` & `/api/public-config` | Server-side environment handling (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` only; zero secret keys exposed) |
| `package.json` & `bun.lock` | Dependency vulnerability scan (`bun audit`: 0 vulnerabilities across 307 packages) |

### Issues Resolved
| Issue | Impact | Fix Implemented in Migration `0009` |
| :--- | :--- | :--- |
| Mutable `organization_id` on existing tenant rows | An authenticated user owning multiple gyms or invoking direct updates could reassign a record's tenant boundary | Added `prevent_organization_id_change()` `BEFORE UPDATE` trigger across all 14 organization-owned tables, plus `prevent_profile_id_change()` on `profiles` |
| Potential `organization_memberships` role tampering & non-owner `organizations` read access | Non-owner staff roles or self-updates on `organization_memberships` could read organization details or attempt role promotion | Locked `organizations` & `organization_memberships` `SELECT`/`INSERT` strictly to `owner` role (`is_org_owner`), removed `UPDATE` policy, and added `prevent_org_membership_mutation()` blocking `role`, `user_id`, and `organization_id` changes |
| Salary-linked expense records lacked composite tenant FK and direct mutation blocks | Direct `INSERT`/`UPDATE`/`DELETE` on `expenses` could tamper with auto-synced payroll rows or alter financial totals | Added composite FK `fk_expenses_org_salary_payment(organization_id, source_salary_payment_id)` (`ON DELETE RESTRICT`), `protect_salary_synced_expenses()` trigger gated by `app.allow_salary_expense_sync`, and `source_salary_payment_id IS NULL` RLS conditions |
| Overly broad `FOR ALL` table policies allowing hard deletion of financial/member history | Hard `DELETE` could remove historical members, memberships, plans, trainers, notifications, or gym settings | Replaced `FOR ALL` policies with granular `TO authenticated` command policies omitting `DELETE` on archival/historical tables and hardening `payments_owner_insert` (`voided_* IS NULL`, `created_by` check) and `activity_logs_owner_insert` |
| Pre-ownership payment trigger ordering | `validate_payment_against_balance()` queried `memberships` before validating `is_org_owner(new.organization_id)` | Added `is_org_owner(new.organization_id)` authorization check at the top of `validate_payment_against_balance()` |
| Permissive `PUBLIC`/`anon` execution privileges on transactional RPCs | Unauthenticated sessions could invoke `SECURITY DEFINER` RPCs before internal `is_org_owner` checks | Revoked `EXECUTE` from `PUBLIC, anon` and granted exclusively to `authenticated, service_role` on all 17 transactional RPCs |
| Storage path helper edge-case tolerance | `storage_object_org_id(name)` did not reject empty paths or missing folder segments explicitly before UUID validation | Hardened `storage_object_org_id(text)` null/empty/array-length/regex checks and recreated all 4 `storage.objects` policies `TO authenticated` |

### Safeguards Verified
| Safeguard | Coverage | Verification Method |
| :--- | :--- | :--- |
| Row-Level Security on all 16 tables | `organizations`, `profiles`, `organization_memberships`, `organization_settings`, `gym_members`, `membership_plans`, `memberships`, `payments`, `attendance`, `trainers`, `trainer_member_assignments`, `trainer_attendance`, `trainer_salary_payments`, `expenses`, `notifications`, `activity_logs` | Static schema audit test (`rlsSchemaAudit.test.ts`) + live unauthenticated Supabase probe (`verify-rls-isolation.ts`: 16/16 tables returned 0 rows, `INSERT` denied) |
| Private Storage bucket tenant isolation | `gym-member-photos`, `gym-trainer-photos`, `gym-receipts`, `organization-logos` | Live unauthenticated upload probe across all 4 buckets (`verify-rls-isolation.ts`: 4/4 rejected by Storage RLS) + SQL prefix enforcement (`storage_object_org_id`) |
| RPC authorization boundary | All 17 `SECURITY DEFINER` functions | Live unauthenticated RPC probe (`get_gym_dashboard_metrics`: rejected with `Unauthorized organization access.`) + `0009` privilege revocation |
| Dependency supply-chain hygiene | 307 resolved npm packages | `bun audit`: 0 vulnerabilities found |
| Public secret hygiene | Client runtime & built production bundle (`dist/`) | `/api/public-config` returns only `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; zero private keys or secrets in bundle |

## PoC Verification

- **Live Unauthenticated Database, RPC & Storage Isolation (`npx --yes tsx scripts/verify-rls-isolation.ts`)**:
  - Verified against the live configured Supabase project via `/api/public-config`:
    - `SELECT` probes across all **16** tables returned `count=0` (`16/16 passed`).
    - Direct `INSERT` on `organizations` and `gym_members` rejected with `new row violates row-level security policy` (`2/2 passed`).
    - Direct `RPC` call to `get_gym_dashboard_metrics` rejected with `Unauthorized organization access.` (`1/1 passed`).
    - Direct `Storage` image upload probes across all **4** private buckets (`gym-member-photos`, `gym-trainer-photos`, `gym-receipts`, `organization-logos`) rejected with `new row violates row-level security policy` (`4/4 passed`).
  - Total live unauthenticated probes executed: **23/23 passed**.
- **Two-Owner Cross-Tenant Isolation Suites (`supabase/tests/rls_two_owner_isolation_test.sql` & `scripts/verify-rls-isolation.ts`)**:
  - `supabase/tests/rls_two_owner_isolation_test.sql` executes inside `BEGIN ... ROLLBACK` in Supabase SQL Editor, provisioning synthetic `Owner A` (`Org A`), `Owner B` (`Org B`), and `Staff A` (`trainer`), and asserting:
    1. Owner B receives `0` rows from `SELECT` on Org A tables and `membership_balances` view.
    2. Owner B receives RLS errors on `INSERT` into Org A (`gym_members`, `expenses`), `0` affected rows on cross-tenant `UPDATE`/`DELETE`, and `Unauthorized` errors on cross-tenant `get_gym_dashboard_metrics` RPC calls.
    3. Cross-tenant `organization_id` mutation on existing rows, role self-promotion on `organization_memberships`, direct `payments` tampering, and direct deletion of salary-synced `expenses` all fail with errors or `0` rows affected.
  - Note on live multi-owner test execution in this workspace: live Auth `signUp` requires email confirmation (`mailer_autoconfirm: false`) and no database admin/service key is stored in the environment, so applying migration `0009` and running the two-owner SQL suite in Supabase SQL Editor (or running `scripts/verify-rls-isolation.ts` with `TEST_OWNER_A_*` and `TEST_OWNER_B_*` credentials) must be executed against the target project by the project owner.
- **Automated Regression Suite, Schema Audit & Build Checks**:
  - `npx --yes tsx --test src/core/**/*.test.ts src/services/*.test.ts src/modules/gym/utils/*.test.ts src/modules/gym/services/*.test.ts` -> **All tests passed (0 failures)** including `rlsSchemaAudit.test.ts`.
  - `bun audit` -> **0 vulnerabilities found (307 packages checked)**.
  - `npm run lint` (`tsc --noEmit`) & `npm run build` -> verified clean compilation.
