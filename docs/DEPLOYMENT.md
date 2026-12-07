# Deployment (Phase 10): Vercel `zappro` + Supabase production

> Phase 10 **prepares** production. The final public release is a separate, explicit decision of the owner and is **not** performed here.

## 1. What runs where

| Part | Host | Source |
|---|---|---|
| Web app (staff + public QR form) | Vercel project **`zappro`** (connected to this repository) | `web/`, configured by the repository-root [`vercel.json`](../vercel.json) |
| Database, Auth, Storage, Realtime, Edge Functions | Supabase project (production, to be created) | `supabase/migrations`, `supabase/functions`, `supabase/templates` |
| Windows app | Installer on a download host | `desktop/` ([DESKTOP.md](DESKTOP.md)) |
| E-mail | none: the system sends no e-mail | [EMAIL.md](EMAIL.md) |
| Monitoring / uptime | Sentry-compatible server, GitHub Actions | [MONITORING.md](MONITORING.md) |

## 2. Vercel project `zappro` and the official URL

**Official public URL: `https://zappro-beige.vercel.app`**, the production alias of the Vercel project `zappro`. It is defined once, in `web/src/config/officialUrl.ts`.

### 2.1 Observed state (2026-12-07, read-only; no Vercel token in this environment)

| Check | Result |
|---|---|
| Git connection | Every push to the working branch gets a `Vercel – zappro` commit status ("Deployment has completed"), so the repository is connected. |
| `https://zappro-beige.vercel.app/` | **HTTP 404 `NOT_FOUND`** (served by Vercel; only Vercel's default HSTS header). **Cause:** the production branch `main` contains only `README.md` (the "Initial commit"). The application exists only on `claude/zap-pro-connect-phase-01-aqg6yl`, 24 commits ahead. A production deployment of `main` has nothing to serve. |
| Second project | The same repository also builds a Vercel project **`zap`** (`Vercel – zap` statuses). Two projects deploy every push. Unless `zap` is wanted, disconnect it from the repository (Settings → Git) so only `zappro` deploys. |
| Previews | The team's preview aliases redirect to Vercel SSO (Deployment Protection), so they are not public. The `zappro` preview alias could not be derived without the API. |
| Project settings (Root Directory, preset, commands, production branch, env vars, domains) | **Not visible** (no token or dashboard access). Nothing was changed. |

### 2.2 Root Directory: both values work

Vercel reads `vercel.json` only from the project's **Root Directory**. The repository now carries the configuration in both places:

| Root Directory | File applied | Install / build / output |
|---|---|---|
| *(empty — repository root)* (**recommended**) | `vercel.json` | `npm ci --prefix web` / `npm run build --prefix web` / `web/dist` |
| `web` | `web/vercel.json` | `npm ci` / `npm run build` / `dist` |

- **Generated, not hand-copied:** `web/vercel.json` is generated from the root file by `node web/scripts/vercel-config.mjs`. CI fails if the two differ in routing or headers (`--check`).
- **With Root Directory `web`:** keep "Include files outside the Root Directory in the Build Step" **enabled** (Vercel's default). The web build imports shared code from `supabase/functions/_shared`.
- **Framework Preset:** Other. Both files set `"framework": null`, and their commands override the preset's.
- **Override switches:** leave the dashboard's Build/Install/Output overrides **off**, so the files decide.

### 2.3 Settings to confirm or correct in Vercel → `zappro` → Settings

| Setting | Value |
|---|---|
| Git → Production Branch | `main` |
| Root Directory | empty (or `web`; see 2.2) |
| Node.js Version | 22.x (same as CI) |
| Domains | `zappro-beige.vercel.app` assigned to **Production** |
| Deployment Protection | Vercel Authentication **on for Preview**, and none for the production URL (residents open QR codes without an account) |
| Environment Variables | the table in 2.5, with Production and Preview values separated |

### 2.4 What vercel.json provides

- **SPA fallback:** every path except `/assets/*` → `index.html`, so a missing asset is a real 404, never HTML cached as immutable. Entry points `/`, `/login`, `/q/<token>`, `/admin/…`, `/app/…` all resolve.
- **Security headers:**
  - CSP: no inline or eval script; only Supabase, Turnstile and Sentry ingest origins; `frame-ancestors 'none'`; `upgrade-insecure-requests`;
  - HSTS (2 years, subdomains), `X-Frame-Options: DENY`, `nosniff`;
  - `Referrer-Policy: strict-origin-when-cross-origin`;
  - `Permissions-Policy` (camera and microphone for the app itself only, for evidence capture);
  - COOP and CORP `same-origin`.
- **Caching:** immutable for `/assets/*`, `no-cache` for `index.html`, `sw.js`, `manifest.webmanifest` and `version.json`.

The production build is tested under exactly these headers (`web/playwright.prod.config.ts`: a `VERCEL_ENV=production` build served by `web/scripts/serve-vercel.mjs`).

### 2.5 Environment variables (Vercel → Settings → Environment Variables)

| Variable | Production | Preview | Note |
|---|---|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` | a staging project (never production data) | public |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | the project's publishable key | staging key | public (the secret key must **never** be a `VITE_` variable; CI scans the bundle) |
| `VITE_PUBLIC_FORM_BASE_URL` | *leave unset*: defaults to `https://zappro-beige.vercel.app` | **leave unset**: previews never generate QR codes | QR base, permanent |
| `VITE_PUBLIC_APP_URL` | *leave unset*: defaults to the official URL | unset | not used for links (no e-mail exists) |
| `VITE_VAPID_PUBLIC_KEY` | production VAPID public key | staging key or empty | public |
| `VITE_TURNSTILE_SITE_KEY` | only together with the Turnstile secret in Supabase | empty | public |
| `VITE_SENTRY_DSN` | public DSN | optional | public |
| `VITE_DESKTOP_DOWNLOAD_URL` | https URL of a **hosted, signed** installer; empty until one exists | empty | public |

**How the official URL is applied:**
- Only **production builds** get it as the default for `VITE_PUBLIC_FORM_BASE_URL` / `VITE_PUBLIC_APP_URL`. These are the builds where Vercel sets `VERCEL_ENV=production`, and the Windows app (Vite mode `desktop`).
- Preview and local builds get **no** default.
- A value set in Vercel always wins. Set one only to move to another domain.
- Unit tests: `web/src/config/officialUrl.test.ts`.

**QR host rule:** printed QR codes may use the exact host `zappro-beige.vercel.app`. Every other `*.vercel.app` host is still refused (per-deployment and branch URLs change), and so are localhost, IPs and desktop origins (`web/src/lib/publicUrl.ts`, unit-tested).
- Existing QR codes are unaffected: tokens are never regenerated, and the URL is composed when a label is shown or printed.
- **The QR base URL is permanent:** if a custom domain is adopted later, `zappro-beige.vercel.app` must keep redirecting to it, because printed codes carry it forever.

`VITE_APP_ENV` is optional (Vercel's `VERCEL_ENV` is used). The release shown in the app and in `/version.json` is `<package version>+<commit>`.

### 2.6 Every external entry point and where it is configured

| Entry point | Value | Configured in |
|---|---|---|
| Web app | `https://zappro-beige.vercel.app/` | Vercel production alias |
| Resident QR form | `https://zappro-beige.vercel.app/q/<token>` | build default (2.5) |
| Staff sign-in | `https://zappro-beige.vercel.app/login` → Edge Function `auth-login` | deployed function (no redirect URL: no e-mail links exist) |
| Edge Function CORS | `https://zappro-beige.vercel.app`, `http://tauri.localhost` | built-in hosted default (`_shared/corsPolicy.ts`); `ALLOWED_ORIGINS` secret only to override |
| Uptime check | `UPTIME_APP_URL=https://zappro-beige.vercel.app` | GitHub Actions variables |

**Supabase → Authentication → URL Configuration:**
- Site URL `https://zappro-beige.vercel.app`;
- Redirect URLs: **none** (no e-mail links exist). Never add `https://*.vercel.app/**`.

### 2.7 Making the production URL serve the app (owner's decision; not done)

`zappro-beige.vercel.app` serves whatever is deployed from the production branch. To make it serve the app, `main` must receive the application, i.e. the working branch merged into `main`. **That merge triggers a production deployment and is the publication step**, so it is deferred to the authorized release. Before it:
- set the Production env vars (Supabase project from Part 2);
- confirm 2.3.

Alternative: promote a verified preview deployment to production in the Vercel dashboard. That is also a publication.

## 3. Supabase production project

**Status (2026-12-07):** project `wuoctfmpcxwanspeyxcb` (São Paulo, `sa-east-1`) created by the
owner's decision. All 17 migrations applied and recorded under their repository versions; the
schema fingerprint (functions, policies, columns, constraints, triggers, grants, indexes,
buckets, realtime, cron) equals the tested local stack. All six Edge Functions deployed.

**Separation:**
- development = the local stack (`supabase/config.jsonc`, `supabase/.env`, gitignored);
- preview builds use the same public URL/key variables but production data is protected by RLS
  and by the absence of any account they could sign in with; demo data never goes to production;
- production keys exist only in Vercel variables and Supabase secrets.

### 3.1 Migrate and deploy

1. Schema, **incrementally**, never `db reset` or seed (there is no seed file, and `db push` never seeds):
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push          # applies the pending migrations in order
   ```
   Every migration is additive. A released migration is never edited (enforced by `scripts/upgrade-test.sh`).
2. Edge Functions: `npx supabase functions deploy auth-login admin-users occurrence-media public-form dispatch-push health`.
   - **Verify JWT** off for `auth-login`, `public-form`, `dispatch-push` and `health`; on for `admin-users` and `occurrence-media` (as in `config.jsonc`).

### 3.2 Edge Function secrets (Dashboard → Edge Functions → Secrets)

| Secret | Value | Required |
|---|---|---|
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | a **new** production key pair (`node web/scripts/generate-vapid.mjs`), subject `mailto:<address>` or an https URL | for push only. Until set, `dispatch-push` answers `push_not_configured` and deliveries stay queued; in-app and realtime notifications work. |
| `ALLOWED_ORIGINS` | unset | no: on a hosted project the functions allow exactly `https://zappro-beige.vercel.app` and `http://tauri.localhost`, never `*` (`_shared/corsPolicy.ts`). Set only to change that list. |
| `PUBLIC_FORM_CLIENT_IP` | unset | no: on a hosted project the client address (rate limits, sign-in lockout) is read from `cf-connecting-ip`, set by the platform edge and not forgeable by clients; verified on the production project, where it equals the gateway's `x-real-ip` (`_shared/clientIp.ts`, decision D-04). |
| `ZPC_ENVIRONMENT`, `ZPC_RELEASE` | `production`, `<version>+<commit12>` | optional (labels of monitoring events) |
| `SENTRY_DSN` | the DSN (MONITORING.md) | optional |
| `OCCURRENCE_MEDIA_URL_TTL` | unset (300 s) | no |
| `PUSH_TEST_ENDPOINT_ORIGINS` | **must not exist** in production | — |

`SUPABASE_URL`, the service key and the anon key are provided by the platform. The VAPID public
key also goes into Vercel as `VITE_VAPID_PUBLIC_KEY`. Secrets are entered by the owner in the
dashboard, never in chat or in the repository.

### 3.3 Authentication (Dashboard → Authentication)

See [AUTHENTICATION.md § 4.1](AUTHENTICATION.md#41-hosted-project-configuration-supabase-dashboard--authentication):
sign-ups **off**; minimum password length **8** with no character-class requirement; secure
password change off; *Send Email* hook → `public.zpc_send_email_discard`; Site URL
`https://zappro-beige.vercel.app`; **no** redirect URLs; no SMTP; CAPTCHA optional (Turnstile,
only together with `VITE_TURNSTILE_SITE_KEY` in Vercel; enforcement verified by
`scripts/captcha-test.sh`). Refresh-token rotation on. No session time-box, no inactivity
timeout, no ADM MFA (product decisions).

The *password verification attempt* hook is not available on the Free plan; sign-in lockout is
enforced by `auth-login` and the `private.login_attempts` ledger instead, which covers every
username-based sign-in.

### 3.4 Storage, push, first administrator

- Storage buckets and policies come from the migrations (private buckets). Videos are limited to
  50 MB (migration `20261212100000`), the Free plan's global upload limit: settings and buckets
  match it. Keep Storage → Settings → global upload limit at **50 MB** (or higher) so it never
  refuses a file the app has accepted.
- Push dispatch URL (done on `wuoctfmpcxwanspeyxcb`):
  ```sql
  update private.push_settings set dispatch_url = 'https://<ref>.supabase.co/functions/v1/dispatch-push';
  ```
  The shared secret is generated by the migration.
- First administrator: [AUTHENTICATION.md § 6](AUTHENTICATION.md#6-first-administrator-provisioning).
  Demo data never goes to production (`npm run check:demo` guards the build).

### 3.5 Read-only verification

`SUPABASE_ACCESS_TOKEN=… scripts/prod-readonly-check.sh <ref>` uses **GET requests only**
(Management API) and compares the Auth settings above, the deployed functions and their JWT
setting, secret **names** (never values) and the health endpoint.

## 4. Pre-release checklist (for the owner's go-live decision)

- [ ] Vercel settings match § 2; previews protected; production env vars set
- [ ] Supabase production project created, `db push` applied, functions deployed, secrets set; `scripts/prod-readonly-check.sh` passes
- [ ] First administrator created (AUTHENTICATION.md § 6) and signed in on the production URL
- [ ] A monitoring event seen in the hosted project; uptime variables set (MONITORING.md)
- [ ] `https://zappro-beige.vercel.app` serves the app (§ 2.7); a test QR scanned on a real phone
- [ ] Real-device checks (iPhone/Android: public form, camera upload; push on a phone)
- [ ] Windows installer built with production variables and signed, then hosted; download URL set
- [ ] Backup plan active (Pro plan / PITR) and a restore drill performed on a disposable project ([BACKUPS.md](BACKUPS.md))
