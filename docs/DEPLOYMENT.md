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

## 2. Vercel project `zappro`

**Observed (read-only):**
- every push to this branch produces a `Vercel – zappro` deployment (commit status "success");
- branch previews of this team answer with a Vercel SSO redirect (Deployment Protection), so they are not public. This was checked on the team's `zap` preview alias, because the `zappro` alias cannot be derived from the API;
- there was no access to the project's settings (no Vercel token), and **nothing was changed in them**.

**Settings to confirm in Vercel → `zappro` → Settings.** They are not overwritten blindly; compare with these values:

| Setting | Value | Why |
|---|---|---|
| Root Directory | *(empty — repository root)* | `vercel.json` (headers, SPA fallback, build) lives at the root. If the Root Directory is `web`, Vercel **ignores** it, and the deployment has no security headers. |
| Framework Preset | Other | `vercel.json` sets `"framework": null` |
| Install Command | `npm ci --prefix web` | from `vercel.json` |
| Build Command | `npm run build --prefix web` | from `vercel.json` |
| Output Directory | `web/dist` | from `vercel.json` |
| Node.js | 22.x | same as CI |
| Deployment Protection | Vercel Authentication on **Preview** | previews must stay private |
| Production Branch | `main` | nothing is promoted from this phase |

`vercel.json` provides:
- **SPA fallback:** every path except `/assets/*` → `index.html`, so a missing asset is a real 404, never HTML cached as immutable;
- **security headers:**
  - CSP: no inline or eval script; only Supabase, Turnstile and Sentry ingest origins;
  - HSTS (2 years, subdomains), `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`;
  - `Referrer-Policy: strict-origin-when-cross-origin`;
  - `Permissions-Policy` (camera and microphone only for the app itself, for evidence capture; no geolocation, payment or USB);
  - COOP and CORP `same-origin`;
- **caching:** immutable for `/assets/*`, `no-cache` for `index.html`, `sw.js`, `manifest.webmanifest` and `version.json`.

The production build is tested under exactly these headers (`web/playwright.prod.config.ts`, CI step "Production-build tests").

### Environment variables (Vercel → Settings → Environment Variables)

| Variable | Production | Preview | Secret? |
|---|---|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` | a staging project (never production data) | public |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | the project's publishable key | staging key | public (the secret key must **never** be a `VITE_` variable; CI runs `scripts/check-bundle-secrets.mjs` on the bundle) |
| `VITE_PUBLIC_FORM_BASE_URL` | `https://<final-domain>` | **empty**: previews must never generate QR codes (blocked with a clear error) | public |
| `VITE_PUBLIC_APP_URL` | `https://<final-domain>` | the preview's own URL, or empty | public |
| `VITE_VAPID_PUBLIC_KEY` | production VAPID public key | staging key or empty | public |
| `VITE_TURNSTILE_SITE_KEY` | Turnstile site key, only together with the secret in Supabase | empty | public |
| `VITE_SENTRY_DSN` | public DSN | optional | public |
| `VITE_DESKTOP_DOWNLOAD_URL` | the https URL of a **hosted, signed** installer; empty until one exists | empty | public |

`VITE_APP_ENV` is optional (Vercel's `VERCEL_ENV` is used). The release shown in the app and in `/version.json` is `<package version>+<commit>`.

### Domain

When the final domain exists: Vercel → Domains → add `<final-domain>` (and `www` redirect if wanted), then set it in `VITE_PUBLIC_FORM_BASE_URL` / `VITE_PUBLIC_APP_URL`, Supabase Auth URLs, `ALLOWED_ORIGINS`, e-mail DNS and uptime variables. **The QR base URL is permanent**: printed codes carry it forever.

## 3. Supabase production project (instructions; nothing created)

No production project exists yet. To create one without resets or surprise charges:

1. supabase.com → New project: region close to the users (e.g. `sa-east-1` São Paulo) and a strong database password kept in a password manager.
   - Plan: **Pro** is recommended for production (daily backups, no pausing). The Free plan pauses after inactivity and has no backups.
   - Creating it is the owner's decision (it is billed).
2. Link and push the schema **incrementally**. Never `db reset`, never seed:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push          # applies supabase/migrations in order; shows the list first
   ```
3. Edge Functions and secrets:
   ```bash
   npx supabase functions deploy admin-users occurrence-media public-form dispatch-push health
   npx supabase secrets set ALLOWED_ORIGINS="https://<final-domain>,http://tauri.localhost" \
     VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… VAPID_SUBJECT=mailto:… \
     SENTRY_DSN=… ZPC_RELEASE=<version+commit> ZPC_ENVIRONMENT=production
   ```
   `public-form`, `dispatch-push` and `health` need **Verify JWT off** (as in `config.jsonc`).
4. Authentication settings: mirror `supabase/config.jsonc` → `auth`:
   - sign-up off, confirm e-mail on, secure e-mail change on, secure password change on, OTP expiry 3600;
   - minimum password length and requirements;
   - Site URL `https://<final-domain>`; redirect URLs `https://<final-domain>/reset-password` and `zappro://reset-password`;
   - templates and subjects from `supabase/templates` (see [EMAIL.md](EMAIL.md)), and custom SMTP;
   - **Auth Hooks → Password verification attempt** → Postgres function `public.zpc_password_verification_attempt`, for per-account lockout;
   - **Bot protection (CAPTCHA)**, only together with `VITE_TURNSTILE_SITE_KEY`.
5. Storage: buckets are created by the migrations. Raise the project's global upload limit to 100 MB (resident videos).
6. Database → Webhooks/cron: the `dispatch-push` wake-up uses `pg_net` with the secret stored by the migrations (docs/NOTIFICATION_SYSTEM.md).
7. The **first admin** is created by hand: Authentication → Add user (auto-confirm), then insert the `admin` profile in SQL. Demo data must never be loaded into production (`npm run check:demo` guards the build).

## 4. Pre-release checklist (for the owner's go-live decision)

- [ ] Vercel settings match § 2; previews protected; production env vars set
- [ ] Supabase production project created, `db push` applied, functions deployed, secrets set
- [ ] One real e-mail of each kind received from the production sender (EMAIL.md § 3.7)
- [ ] A monitoring event seen in the hosted project; uptime variables set (MONITORING.md)
- [ ] Final domain live with HTTPS; QR base URL set; a test QR scanned on a real phone
- [ ] Real-device checks (iPhone/Android: public form, camera upload; push on a phone)
- [ ] Windows installer built with production variables and signed, then hosted; download URL set
- [ ] Backup plan active (Pro plan / PITR) and a restore drill performed on a disposable project ([BACKUPS.md](BACKUPS.md))
