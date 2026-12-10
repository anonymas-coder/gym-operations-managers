# Project Brief — AtlasGym

## Objective
Build a commercial-grade, secure, modular, responsive Gym Management System for gym owners using React, TypeScript, Tailwind CSS, Recharts, and Supabase (PostgreSQL, Auth, Storage, and Row Level Security).

## Release 1 Scope (Gym Industry)
- Authorized Owner Role per gym organization (extensible RBAC designed for future staff/trainer/accountant roles).
- End-to-end management capabilities to be delivered sequentially per feature prompt:
  1. Architecture & Multi-Tenant Foundation (Phase 1 — Current)
  2. Members & Profiles
  3. Membership Plans & Subscriptions
  4. Fees, Invoices & Immutable Payment Ledger
  5. Member Attendance Logging
  6. Trainers & Assignments
  7. Operating Expenses
  8. Notifications & Reminders
  9. Analytics & Financial Reports

## Future Multi-Industry Extensibility
The shared platform core (`organizations`, `roles`, `organization_members`, `notifications`, `audit_logs`, and `src/core/modules/registry.ts`) is isolated from gym-specific modules so future industry verticals (`restaurant`, `retail`, `school`, `mess`, `hostel`) can be registered independently without rewriting authentication, tenant isolation, or UI design primitives.
