# Backups and restore (Phase 10)

> Nothing here was run against a hosted project: no production project exists yet. The restore drill below runs only on **disposable local stacks**.

## 1. What must be backed up

| Data | Where | Covered by |
|---|---|---|
| Database: users and profiles, condominiums, structure, QR codes, occurrences, history, notifications, preferences | Supabase Postgres | Supabase daily backups / PITR, plus the logical dump (§ 3) |
| Auth users (passwords hashed) | `auth` schema in the same database | same |
| Files (manifestation attachments, evidence) | Supabase Storage (S3) | **Not** included in database backups. See § 2.3. |
| Code, migrations, templates, configuration | This Git repository | GitHub |
| Secrets (VAPID private key, SMTP, signing keys, DSN) | Supabase / GitHub secrets, owner's password manager | Owner. Losing the VAPID key forces every push subscription to re-subscribe; losing the updater key means installed apps can't verify new updates. |

## 2. Strategy for production

1. **Supabase Pro plan**: daily backups kept for 7 days, restorable from the dashboard.
   - Add **Point-in-Time Recovery** (paid add-on) if losing up to one day of occurrences is not acceptable. Recommended: PITR, so any minute can be restored.
   - The Free plan has no backups and pauses inactive projects; it is unsuitable for production.
2. **Independent logical dump**: weekly, kept off Supabase (e.g. encrypted in the owner's storage, 90 days):
   ```bash
   npx supabase db dump --db-url "$PROD_DB_URL" -f roles.sql --role-only
   npx supabase db dump --db-url "$PROD_DB_URL" -f schema.sql
   npx supabase db dump --db-url "$PROD_DB_URL" -f data.sql --use-copy --data-only
   ```
   `PROD_DB_URL` is the session-pooler connection string. It contains the database password, so keep it in a secret store, never in the repository. If this is automated in GitHub Actions, use an encrypted secret and a private artifact destination; it is not configured.
3. **Storage**: files are not in database backups. Either:
   - schedule a copy of the buckets with the Storage S3 protocol (e.g. `rclone sync` to another bucket); or
   - accept that a database restore can reference files that still exist in Storage (they are never deleted by the app, except expired unused upload slots).

   Not configured: this is an owner decision (cost and destination).

## 3. Restore drill (proven locally, disposable only)

`scripts/restore-drill.sh` (CI job "Upgrade from the previous release (data kept) and backup restore drill"):

1. starts a disposable stack (own project id `zpc-restore-drill`, never the developer's) and creates realistic records, including users who can sign in and an occurrence with history;
2. takes the same logical dump as § 2.2 (roles, schema, data with COPY);
3. **destroys** that stack and its volumes;
4. starts a new empty stack and restores the dump, as `supabase_admin` with triggers disabled during the load (`session_replication_role = replica`). The new stack's default rows are cleared first, so the restore is exact;
5. requires an **identical fingerprint** of every public table, Auth users and identities, and Storage metadata, plus successful sign-in.

Last local run: **PASSED** (Phase 10).

## 4. Restoring production (runbook)

1. **Stop writes:** set Vercel to a maintenance deployment, or pause the project's Edge Functions.
2. **Restore:**
   - Prefer the dashboard: Database → Backups → restore (daily) or PITR to a time just before the incident.
   - From the logical dump: restore into a **new** project first, compare, then switch `VITE_SUPABASE_URL`/keys. Never restore over the only copy.
3. **After restore:**
   - re-deploy the Edge Functions and secrets if it is a new project;
   - check `/functions/v1/health`, a sign-in, a QR form submission and an occurrence list.
4. **Record** the incident and the data window lost.

A drill on a disposable **hosted** project (create, restore a dump, verify, delete) is recommended before go-live. It has not been done.
