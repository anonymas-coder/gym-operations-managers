# Backup, Export & Disaster Recovery Guide

## 1. CSV Exports vs. Complete Database Backups

The **Backup & Export** tab inside **Settings** provides live, organization-scoped CSV downloads for:
- **Member Directory CSV** (`gym_members` + latest membership status)
- **Fee & Payment Ledger CSV** (`payments` + computed receipt balances)
- **Operating Expenses CSV** (`expenses` + trainer salary payroll markers)
- **Daily Attendance CSV** (`attendance` check-in/out logs)
- **Financial & Operations Report CSV** (P&L summary + 6-month revenue/expense statement)

> **Important:** **CSV exports are portable spreadsheet snapshots—they are NOT a complete database backup.**

### What CSV Exports Omit
1. **Authentication & Ownership**: `auth.users` credentials, MFA/session state, password hashes, and `organization_memberships` links.
2. **Schema, Constraints & Security**: PostgreSQL table definitions, UUID primary/foreign keys, partial unique indexes, RLS policies (`is_org_owner`), views (`membership_balances`), RPCs (`record_membership_payment`, `check_in_member`, etc.), and immutable `activity_logs` triggers.
3. **Audit History & Configuration**: Full `organization_settings` JSONB structures, historical `activity_logs`, and `notifications` state.
4. **Binary Media & Documents**: All uploaded images and PDF receipts stored in Supabase Storage buckets.

---

## 2. Private Supabase Storage Assets (Backed Up Separately)

PostgreSQL database dumps (`pg_dump`) and Supabase automated database backups **only store the object path strings** (such as `<organization_id>/logo/...`) inside table columns—they **do NOT include the actual binary files** inside Supabase Storage.

You must back up and restore these **4 private buckets** independently from PostgreSQL:

| Bucket ID | Referenced By Table Column | Max File Size | Allowed MIME Types |
| :--- | :--- | :--- | :--- |
| `gym-member-photos` | `gym_members.photo_url` | 5 MB | `image/jpeg`, `image/png`, `image/webp` |
| `gym-trainer-photos` | `trainers.photo_url` | 5 MB | `image/jpeg`, `image/png`, `image/webp` |
| `gym-receipts` | `expenses.receipt_url` | 10 MB | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` |
| `organization-logos` | `organizations.logo_url` | 5 MB | `image/jpeg`, `image/png`, `image/webp`, `image/svg+xml` |

### Key Path Convention (`storage_object_org_id`)
All private Storage objects use the folder layout:
```
<organization_id>/<entity_or_folder>/<timestamp>-<sanitized_filename>
```
During any Storage migration or restore, preserve the exact bucket name and `<organization_id>/...` path prefix so:
1. Signed URL generation in `storageService.ts` resolves every photo, receipt, and gym logo cleanly.
2. `storage.objects` RLS policies (`public.storage_object_org_id(name)`) keep cross-organization isolation enforced.

---

## 3. Recommended Production Database Backup Procedure

### Option A: Supabase Managed Backups & Point-in-Time Recovery (PITR)
- Enable **Daily Automated Backups** (or **PITR** for continuous WAL archiving) in your Supabase Project Dashboard under **Database → Backups**.
- Ensure retention meets your gym's financial compliance needs (minimum 7–30 days).

### Option B: Scheduled Encrypted `pg_dump` (External Cold Storage)
Run `pg_dump` from a secure server or CI runner (never embed `DATABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` in client code):

```bash
# Create compressed custom-format dump (includes schema, data, functions, and policies)
pg_dump "$SUPABASE_DIRECT_DB_URL" \
  --format=custom \
  --no-owner \
  --no-acl \
  --file="gym-backup-$(date +%Y-%m-%d).dump"

# Encrypt before uploading to cold object storage
gpg --symmetric --cipher-algo AES256 "gym-backup-$(date +%Y-%m-%d).dump"
```

### Independent Private Storage Sync
Using the Supabase Storage S3-compatible endpoint or an authenticated admin job in a secure backend environment:
- Sync all 4 buckets (`gym-member-photos`, `gym-trainer-photos`, `gym-receipts`, `organization-logos`) into encrypted off-site archive storage (`aws s3 sync` or `rclone sync`).

---

## 4. Disaster Recovery Restore Checklist

1. **Provision Target Database**: Create a clean Supabase project (or target PostgreSQL instance) and either restore from Supabase PITR or apply migrations `0001_initial_foundation.sql` through `0007_trainer_enhancements.sql` followed by `pg_restore`.
2. **Verify Auth & Ownership**: Confirm `auth.users`, `profiles`, `organizations`, and `organization_memberships` map owners correctly (`role = 'owner'`).
3. **Restore Storage Buckets**: Ensure all 4 private buckets exist with `public = false`, restore all object prefixes `<organization_id>/...`, and confirm `storage.objects` RLS policies are active.
4. **Verification Smoke Test**:
   - Sign in as organization owner.
   - Open **Settings → Gym Information** and confirm the signed gym logo loads cleanly.
   - Open **Members**, **Trainers**, and **Expenses** to confirm private photo/receipt signed URLs resolve.
   - Review **Settings → Activity Logs** to confirm historical audit rows remain intact.
