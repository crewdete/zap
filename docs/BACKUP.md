# Production backup and restore

The Supabase Free plan has no Point-in-Time Recovery. Backups are therefore taken **outside**
Supabase. Each backup contains the database **and** the Storage files: photos and videos are
not part of a Postgres dump.

## What a backup contains

`zpc-backup-<UTC>/`:

| File | Content |
|---|---|
| `db.json` | Every `public` table (condominiums, levels, environments, QR Codes with their tokens, manifestations, occurrences, events, attachments metadata, notifications, profiles, assignments, audit log) and `auth.users` + `auth.identities` (password hashes included, so accounts keep working). It also holds the configuration rows of `private.*_settings`, the list of Storage buckets and objects, the schema version and an **md5 fingerprint per table**. |
| `storage/<bucket>/<path>` | Every Storage object (manifestation attachments, occurrence evidence), byte for byte; sizes checked against Storage metadata. |
| `SHA256SUMS` | Checksums of all files. |
| `…tar.gz.gpg` | Everything above, AES-256 encrypted with `BACKUP_PASSPHRASE` (when set). |

The following are left out on purpose:
- server secrets: a restored project gets its own;
- short-lived attempt ledgers;
- the migration ledger: the schema comes from this repository's migrations.

**The files contain personal data and password hashes.** Keep them private. Never commit them;
the repository is public.

## How it runs

- `supabase/functions/backup-export` is a read-only Edge Function. It accepts only
  `Authorization: Bearer <token>` when the token's SHA-256 equals
  `private.backup_settings.token_sha256`. The hash is set with SQL; the token itself is stored nowhere in Supabase.
  - `?part=db` returns the tables as JSON.
  - `?part=object&bucket=&name=` streams one file.
- `scripts/backup-run.sh <dir>` downloads both, verifies them, writes the checksums and encrypts the archive.
- `.github/workflows/backup.yml` runs daily at 03:17 São Paulo time, plus on demand. It keeps the encrypted archive as a workflow artifact for 90 days. It needs the repository secrets **`BACKUP_TOKEN`** and **`BACKUP_PASSPHRASE`**; without them it only warns.

Rotate the token:
1. Generate a new one: `openssl rand -hex 32`.
2. Store its hash in production: `update private.backup_settings set token_sha256 = '<sha256 hex>', updated_at = now();`.
3. Update the GitHub secret.

## Restore (into a NEW project; never over production)

1. Create an empty Supabase project. Apply this repository's migrations up to the backup's
   `schema_version`: `supabase link` then `supabase db push`.
2. Generate and run the SQL:
   - `node scripts/backup-restore.mjs zpc-backup-…/db.json > restore.sql`
   - `psql "$TARGET_DB_URL" -f restore.sql`

   The SQL refuses a non-empty target. It restores every row exactly (same ids, same QR
   tokens, triggers bypassed), then prints `fingerprint_ok = t` per table when the data matches
   the backup.
3. Upload the Storage files with the same bucket, path and content type; each file is read
   back and compared with the backup's SHA-256:
   `TARGET_URL=https://<new>.supabase.co TARGET_SERVICE_KEY=… scripts/backup-restore-storage.sh zpc-backup-…`
4. Point the website and the Windows build at the new project's URL and publishable key. Deploy the Edge Functions and set their secrets (see DEPLOYMENT.md).

   Printed QR Codes keep working: they carry the website URL and their token, and both are
   preserved.

## Verification

The restore was tested on a disposable local stack: production backup, then restore, then
every table's fingerprint compared. Results are in the release report (CHANGELOG 1.1.0).
