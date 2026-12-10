# Architectural Decisions Log

## ADR-001: Organization-Scoped Multi-Tenancy & Composite FKs
- **Decision**: Every operational and financial table includes `organization_id UUID NOT NULL REFERENCES public.organizations(id)` and is guarded by PostgreSQL RLS helper functions (`is_org_member`, `is_org_owner`). Domain parent tables declare `UNIQUE (organization_id, id)` so child tables enforce composite foreign keys `(organization_id, <fk_id>)`.
- **Rationale**: Prevents cross-tenant leaks and cross-organization foreign key spoofing at the database layer regardless of client state.

## ADR-002: Immutable Financial, Payroll & Attendance History
- **Decision**: `payments`, `trainer_salary_payments`, and `activity_logs` block `UPDATE` and `DELETE` via `prevent_immutable_mutation()` triggers; `attendance` and `trainer_attendance` block `DELETE`.
- **Rationale**: Preserves financial and operational auditability and prevents silent overwrites.

## ADR-003: Exact Decimal Currency (`NUMERIC(12, 2)`) & Membership Snapshots
- **Decision**: Monetary fields (`membership_plans.price`, `memberships.total_fee`, `memberships.discount`, `payments.amount`, `trainers.salary_amount`, `trainer_salary_payments.amount`, `expenses.amount`) use fixed-point `NUMERIC(12, 2)`, and `memberships` captures `plan_name_snapshot`, `duration_days_snapshot`, and `total_fee` at assignment time.
- **Rationale**: Eliminates binary floating-point rounding drift while aligning directly with PostgreSQL decimal arithmetic and preserving historical pricing when plans are edited.

## ADR-004: Balance-Guarded Partial Payments via Database Locking
- **Decision**: `payments` allows multiple partial payments per `membership_id`, while `validate_payment_against_balance()` locks the target `memberships` row `FOR UPDATE` and rejects any completed payment exceeding `total_fee - discount`.
- **Rationale**: Prevents race-condition overpayments safely inside PostgreSQL transactions.

## ADR-005: Unified `organization_memberships` Role Model
- **Decision**: `organization_memberships` stores a constrained `role` column (`owner` in Release 1, extensible to `manager`, `trainer`, `receptionist`, `accountant`) rather than a separate role join table for Release 1.
- **Rationale**: Keeps RLS helper functions (`is_org_owner`, `is_org_member`) fast and straightforward while leaving an obvious migration path for granular future RBAC.

## ADR-006: Strict Route Protection & No Fake Authentication
- **Decision**: When `SUPABASE_URL` or `SUPABASE_PUBLISHABLE_KEY` are not configured, `authService` returns explicit `SUPABASE_NOT_CONFIGURED` errors without simulating login via `localStorage`. All private gym routes require an active Supabase session and an `'owner'` membership verified by `ProtectedRoute` and PostgreSQL RLS.
- **Rationale**: Guarantees strict honesty about persistence, prevents client-side bypasses, and ensures only verified gym owners enter workspace routes.

## ADR-007: Modular Industry Registry
- **Decision**: Shared core services (`authService`, `organizationService`, `ThemeContext`, `components/ui`, `components/layout`) are decoupled from `src/modules/gym/`, connected via `registerIndustryModule`.
- **Rationale**: Enables adding future industries (`restaurant`, `retail`, `school`, `mess`, `hostel`) cleanly without modifying core shell components.

## ADR-008: Standardized Server-Side Runtime Supabase Config
- **Decision**: `server.ts` reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from the server environment and exposes `GET /api/public-config` returning only those two public values, rejecting secret/service-role keys and removing unused `VITE_SUPABASE_*` build-time variables.
- **Rationale**: Keeps configuration unified in Google AI Studio Settings > Secrets without exposing privileged credentials to the browser.
