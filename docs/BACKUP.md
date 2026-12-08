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

Tested on 2026-12-08:

- **Local round-trip with Storage files.** A local stack held test data: 22 tables, 5,242 rows
  and 28 Storage files (photos and videos).
  1. `backup-run.sh` exported everything and encrypted the archive.
  2. The archive was decrypted and its `SHA256SUMS` checked.
  3. The data was restored into a freshly reset database: **22/22 tables `fingerprint_ok`**.
  4. `backup-restore-storage.sh` re-uploaded the files: **28/28 byte-identical**.
- **First production backup (2026-12-08 17:39 UTC).**
  - Content: schema `20261214100000`, 22 tables, 82 rows. Production had 0 Storage objects at that time.
  - Wrong or missing tokens are refused with 401; POST with 405.
  - Verification: the encrypted archive was decrypted, its checksums passed, and it was restored into an empty local database, never into production. **22/22 tables `fingerprint_ok`**.
  - The local copy was then wiped.

## Permanent deletion and backups

"Excluir" (team account or condominium, BR-104/BR-105) removes data from the **live system only**.
Backups taken before the deletion are not modified or deleted: they stay where they are kept (e.g. the
daily workflow artifacts, 90 days) until that retention expires them, and a deletion can be reverted only by restoring such a backup
into a new project (see *Restore*). The application never edits or prunes backup files.
