# Deployment (Phase 10): Vercel `zappro` + Supabase production

> Phase 10 **prepares** production. The final public release is a separate, explicit decision of the owner and is **not** performed here.

## 1. What runs where

| Part | Host | Source |
|---|---|---|
| Web app (staff + public QR form) | Vercel project **`zappro`** (connected to this repository) | `web/`, configured by the repository-root [`vercel.json`](../vercel.json) |
| Database, Auth, Storage, Realtime, Edge Functions | Supabase project (production, to be created) | `supabase/migrations`, `supabase/functions`, `supabase/templates` |
| Windows app | Installer on a download host | `desktop/` ([DESKTOP.md](DESKTOP.md)) |
| E-mail | Transactional SMTP provider | [EMAIL.md](EMAIL.md) |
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

- **SPA fallback:** every path except `/assets/*` → `index.html`, so a missing asset is a real 404, never HTML cached as immutable. Entry points `/`, `/login`, `/q/<token>`, `/reset-password`, `/admin/…`, `/app/…` all resolve.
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
| `VITE_PUBLIC_APP_URL` | *leave unset*: defaults to the official URL | unset: auth links use the preview's own origin | e-mail link base |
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
| Invite / password set | `https://zappro-beige.vercel.app/reset-password?token_hash=…&type=invite` | `redirect_to` from the app → Supabase allowlist |
| Password recovery (web) | `https://zappro-beige.vercel.app/reset-password?token_hash=…&type=recovery` | same |
| Password recovery (Windows app) | `zappro://reset-password` | Supabase allowlist (DESKTOP.md) |
| E-mail change confirmation | `{{ .ConfirmationURL }}` → Supabase verify → **Site URL** | Supabase Site URL |
| Edge Function CORS | `ALLOWED_ORIGINS=https://zappro-beige.vercel.app,http://tauri.localhost` | Supabase secrets |
| Uptime check | `UPTIME_APP_URL=https://zappro-beige.vercel.app` | GitHub Actions variables |

**Supabase → Authentication → URL Configuration** (Part 2):
- Site URL `https://zappro-beige.vercel.app`;
- Redirect URLs `https://zappro-beige.vercel.app/reset-password` and `zappro://reset-password`.

Do not add `https://*.vercel.app/**`: it would let any Vercel deployment receive auth tokens.

### 2.7 Making the production URL serve the app (owner's decision; not done)

`zappro-beige.vercel.app` serves whatever is deployed from the production branch. To make it serve the app, `main` must receive the application, i.e. the working branch merged into `main`. **That merge triggers a production deployment and is the publication step**, so it is deferred to the authorized release. Before it:
- set the Production env vars (Supabase project from Part 2);
- confirm 2.3.

Alternative: promote a verified preview deployment to production in the Vercel dashboard. That is also a publication.

## 3. Supabase production project (exact configuration; nothing created)

**Status (2026-12-07):** no production project exists, and this environment has no Supabase access token. Nothing was created, linked or changed.

**Separation:**
- development = the local stack (`supabase/config.jsonc`, `supabase/.env`, gitignored);
- preview builds use a staging project or none, never production data;
- production = a separate hosted project whose keys exist only in Vercel **Production** variables and Supabase secrets.

### 3.1 Create and migrate (owner; billed)

1. supabase.com → New project:
   - region close to the users (e.g. `sa-east-1` São Paulo);
   - a strong database password in a password manager;
   - **Pro** plan recommended (daily backups, no pausing; BACKUPS.md).
2. Schema, **incrementally**, never `db reset` or seed (there is no seed file, and `db push` never seeds):
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push          # lists the 16 migrations, then applies them in order
   ```
   Every migration is additive. A released migration is never edited (enforced by `scripts/upgrade-test.sh`). Destructive statements exist only inside business functions (session revocation, expiry of private temporary rows).
3. Edge Functions: `npx supabase functions deploy admin-users occurrence-media public-form dispatch-push health`.
   - **Verify JWT** off for `public-form`, `dispatch-push` and `health`; on for the others (as in `config.jsonc`).

### 3.2 Edge Function secrets (Dashboard → Edge Functions → Secrets)

| Secret | Value | Required |
|---|---|---|
| `ALLOWED_ORIGINS` | `https://zappro-beige.vercel.app,http://tauri.localhost` | yes. If missing on a hosted project, the functions fall back to exactly this list, never `*` (`_shared/corsPolicy.ts`). |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | a **new** production key pair (`node web/scripts/generate-vapid.mjs`), subject `mailto:<monitored address>` | yes, for push |
| `ZPC_ENVIRONMENT` | `production` | yes |
| `ZPC_RELEASE` | `<version>+<commit12>` of the deployed functions | yes |
| `SENTRY_DSN` | the DSN (MONITORING.md) | optional |
| `PUBLIC_FORM_CLIENT_IP` | leave unset (`xff-right`), **after checking** on the hosted project which `X-Forwarded-For` entry holds the client address (decision D-04). The public-form rate limit depends on it. | verify |
| `OCCURRENCE_MEDIA_URL_TTL` | unset (300 s) | no |
| `PUSH_TEST_ENDPOINT_ORIGINS` | **must not exist** in production | — |

`SUPABASE_URL`, the service key and the anon key are provided by the platform. The VAPID public key also goes into Vercel as `VITE_VAPID_PUBLIC_KEY`.

### 3.3 Authentication (Dashboard → Authentication), mirroring `config.jsonc`

| Setting | Value |
|---|---|
| Site URL | `https://zappro-beige.vercel.app` |
| Redirect URLs | `https://zappro-beige.vercel.app/reset-password`, `zappro://reset-password`. **No wildcard.** |
| Sign-ups | disabled (accounts are created by administrators) |
| Confirm e-mail | on; **Secure e-mail change** on (both addresses confirm); secure password change on |
| Password | minimum 10, lower + upper letters + digits |
| Refresh token rotation | on (reuse interval 10 s, as locally) |
| Sessions | no time-box and no inactivity timeout (product decision) |
| Auth Hooks → Password verification attempt | Postgres → `public.zpc_password_verification_attempt` (per-account lockout) |
| Attack Protection → CAPTCHA | Turnstile + secret key, **only together** with `VITE_TURNSTILE_SITE_KEY` in Vercel Production. Server-side enforcement is verified by `scripts/captcha-test.sh`. |
| SMTP and templates | EMAIL.md § 3 (blocked on a sending domain) |

There is deliberately no ADM MFA (product decision).

### 3.4 Storage, push, first administrator

- Storage buckets and policies come from the migrations (private buckets, 100 MB objects). Raise the project's global upload limit to 100 MB.
- Push dispatch: once the functions are deployed, run once in the SQL editor:
  ```sql
  update private.push_settings set dispatch_url = 'https://<ref>.supabase.co/functions/v1/dispatch-push';
  ```
  While it is null, no push is sent (in-app notifications still work). The shared secret is generated by the migration.
- First administrator:
  1. Authentication → Add user (auto-confirm);
  2. insert its `admin` profile in SQL.

  Demo data never goes to production (`npm run check:demo` guards the build).

### 3.5 Read-only verification

Once a project exists, run `SUPABASE_ACCESS_TOKEN=… scripts/prod-readonly-check.sh <ref>`. It uses **GET requests only** (Management API) and compares:
- Site URL and redirect allowlist;
- sign-up, e-mail and password settings, rotation, lockout hook, CAPTCHA and SMTP;
- deployed functions and their JWT setting;
- secret **names** (never values) and the health endpoint.

It has not yet run against a real project. Treat its first run as part of the verification.

## 4. Pre-release checklist (for the owner's go-live decision)

- [ ] Vercel settings match § 2; previews protected; production env vars set
- [ ] Supabase production project created, `db push` applied, functions deployed, secrets set; `scripts/prod-readonly-check.sh` passes
- [ ] One real e-mail of each kind received from the production sender (EMAIL.md § 3.7)
- [ ] A monitoring event seen in the hosted project; uptime variables set (MONITORING.md)
- [ ] `https://zappro-beige.vercel.app` serves the app (§ 2.7); a test QR scanned on a real phone
- [ ] Real-device checks (iPhone/Android: public form, camera upload; push on a phone)
- [ ] Windows installer built with production variables and signed, then hosted; download URL set
- [ ] Backup plan active (Pro plan / PITR) and a restore drill performed on a disposable project ([BACKUPS.md](BACKUPS.md))
