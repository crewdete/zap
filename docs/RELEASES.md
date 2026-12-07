# Releases and versioning (Phase 10)

## Version and release id

| Item | Value | Source |
|---|---|---|
| Version | **1.0.0** (Semantic Versioning) | `web/package.json`. The desktop app reads the same file (`desktop/src-tauri/tauri.conf.json` → `version`). |
| Release id | `<version>+<commit12>`, e.g. `1.0.0+1bcd931a2b3c` | `web/vite.config.ts` |
| Environment | `production` / `preview` / `development` (Vercel `VERCEL_ENV`, or `VITE_APP_ENV`) | build |
| Where shown | Account menu (`app-version`), the login footer, `GET /version.json`, every monitoring event | — |

**Rules:**
- **MAJOR**: a change that needs action from users or breaks an old client (e.g. a removed function the installed desktop app still calls).
- **MINOR**: new capability, backwards compatible.
- **PATCH**: fixes.

Web and desktop share one version. Bump it in `web/package.json` only.

## Release procedure (for the owner; nothing is published in Phase 10)

1. Bump `web/package.json` → `version`, and add a section to [CHANGELOG.md](CHANGELOG.md) with these parts:
   - changes;
   - **migration notes**: the new files, whether they backfill, expected duration;
   - compatibility.
2. CI must be green, including the **upgrade test** (below) and the Windows desktop workflow.
3. Database first: `npx supabase db push`, which is incremental and lists the migrations before applying them. Then deploy the Edge Functions, and update the secret `ZPC_RELEASE`.
4. Web: merge to the production branch; Vercel builds `zappro`. Check `/version.json`.
5. Desktop: push the tag `v<version>` on the released `main` commit. `.github/workflows/desktop-release.yml` builds the production installer (production Supabase project, public values only), tests install/launch/upgrade/uninstall on a clean Windows runner, and publishes a GitHub Release with `Zap Pro Connect_<version>_x64-setup.exe` and `SHA256SUMS.txt`. The installer is **not code-signed** (SmartScreen warning: More info → Run anyway) and has **no automatic updater**; users install new versions manually from the Releases page. Signed builds with the updater (DESKTOP.md) need a code-signing certificate and an updater key and host.

Order matters: migrations are **additive**, so the old web/desktop client keeps working against the new database while users update.

## Migration rules (data preservation)

- Incremental only. **A released migration file is never edited**: the upgrade test fails if one changed since the baseline.
- Never `db reset`, `drop`/`truncate` of data tables, seed data in production, or regeneration of QR tokens.
- A migration that could lose or reinterpret data must abort with a list of the affected rows instead of guessing (as Phase 08's structure migration does).
- Backfills update only empty or derived values, and never overwrite a user's preference. Example: `20261210100200_auth_locale_metadata.sql` copies the profile language into Auth metadata and keeps any other metadata keys.

## Upgrade test

`scripts/upgrade-test.sh [BASE_REF]` (CI job "Upgrade from the previous release (data kept) and backup restore drill"):

1. starts a **disposable** stack from the previous release (`83ff846`, the last commit before Phase 10) with that release's migrations;
2. creates realistic records through that release's own functions (`supabase/upgrade-test/seed-baseline.sql`):
   - admin, coordinator and supervisor accounts that can sign in;
   - condominium, environment, QR code, push subscription;
   - a public-form manifestation with an attachment in Storage;
   - an occurrence acknowledged, started and observed (history events);
3. fingerprints every public table, `auth.users` (minus the column the new migration adds), identities and `storage.objects`;
4. applies this commit's migrations **incrementally** (`supabase migration up`);
5. requires:
   - an identical fingerprint;
   - the language preference mirrored without losing other metadata;
   - successful sign-in after the update.

Last local run: **PASSED** (Phase 10). The Windows installer upgrade (1.0.0 → 1.0.1 keeps local data) is tested in `desktop.yml` (DESKTOP.md).

## Compatibility

| Client | Supported |
|---|---|
| Browsers | Current Chrome, Edge, Firefox and Safari (iOS 16.4+ for Web Push from the Home Screen) |
| Windows app | Windows 10/11 x64 with WebView2 (installed by the installer if missing) |
| Database | Supabase Postgres 17 (CLI 3.5.0 locally) |
