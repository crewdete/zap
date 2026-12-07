# Production release readiness — infrastructure preparation, Part 2

Date: 2026-12-07 · Branch `claude/zap-pro-connect-phase-01-aqg6yl` · Part 1 `423aacf` · Part 2 `bc6bae4` · Official URL `https://zappro-beige.vercel.app`

> **Superseded (2026-12-07):** the production Supabase project now exists (`wuoctfmpcxwanspeyxcb`),
> e-mail is **no longer needed** (username accounts, [EMAIL.md](EMAIL.md)), and the launch status is in
> [LAUNCH_REPORT.md](LAUNCH_REPORT.md). The text below is the Part 2 record.

## Verdict (Part 2): **NOT READY** for production release

The code is ready, but the production infrastructure does not exist yet. Releasing still requires:
- a production Supabase project;
- a sending domain for e-mail;
- the Turnstile keys;
- the go-ahead to deploy `main`.

None of these can be created by the assistant. With them in place, and the checks in § I passing, the verdict becomes **READY FOR AUTHORIZED PRODUCTION RELEASE**. The remaining limitations (unsigned Windows installer, real-device checks) can be accepted as documented.

## A. Verified

- **Supabase production:** none exists, and there is no access token in this environment. Nothing was assumed, created or linked.
- **Schema upgrade path:**
  - 16 migrations, all additive;
  - no `DROP TABLE`, `TRUNCATE` or column drops;
  - no fixtures in migrations, and no seed file;
  - the three Phase 10 migrations are unchanged since their release test.
- **Notifications** (in-app/Realtime, Web Push, Windows native, e-mail):
  - recipients read only their own rows (`notifications_select_own`);
  - residents are anonymous and receive nothing;
  - lock-screen text: type + protocol (Windows also shows the condominium name), never occurrence text;
  - occurrences send no e-mail notifications.
- **E-mail:**
  - four branded templates (invite, recovery, e-mail change on both addresses, reauthentication) in pt-BR/en/es, unchanged;
  - no option sends reliably without a domain you control (EMAIL.md § 3).
- **Monitoring** (Phase 10, unchanged):
  - web and Edge reporting, release/environment tags, PII and token scrubbing, error boundary;
  - `health` endpoint; uptime workflow (inactive until configured).
- **Database catalogue:**
  - 0 `anon`-executable public functions, 0 tables without RLS, 0 `anon` grants, 0 public buckets;
  - `npm audit`: 0 vulnerabilities.

## B. Implemented (commit `bc6bae4`)

| Change | Files |
|---|---|
| CAPTCHA enforcement test: real Supabase Auth and real Cloudflare API, browser included; added to CI | `scripts/captcha-test.sh`, `web/e2e/captcha/login-with-turnstile.mjs`, `.github/workflows/ci.yml` |
| Edge CORS fails closed: a hosted/production project without `ALLOWED_ORIGINS` allows only the official URL + Windows app | `supabase/functions/_shared/corsPolicy.ts`, `cors.ts`, `web/src/lib/cors.test.ts` |
| Independent update-signature verifier; Windows CI verifies both installers and refuses a tampered one | `desktop/scripts/verify-update-signature.mjs`, `.github/workflows/desktop.yml` |
| GET-only production configuration check | `scripts/prod-readonly-check.sh` |
| Exact Supabase production configuration, e-mail sender evaluation, Windows signing/distribution, audit | `docs/DEPLOYMENT.md` § 3, `docs/EMAIL.md`, `docs/DESKTOP.md`, `docs/SECURITY_AUDIT.md` |

## C. Tested

| Test | Result |
|---|---|
| CAPTCHA (disposable stack) | 9/9: missing, empty and rejected tokens refused for sign-in and recovery; valid token accepted; the browser widget's token reaches Auth and a session is issued |
| Update signatures (local) | valid → accepted; one byte changed → refused; other key → refused |
| Unit tests | 91/91 |
| E2E (local; security, public form, monitoring) | 15/15 |
| Production-build E2E (Part 1: real headers and CSP, QR on the official URL) | 4/4 |
| Full CI on `bc6bae4`: lint, types, unit, build, scans; pgTAP 500; all E2E suites; upgrade 83ff846 → bc6bae4; restore drill; CAPTCHA 9/9 | **success** ([run 47729693907](https://github.com/crewdete/zap/actions/runs/47729693907)) |
| Windows workflow on `bc6bae4`: install/upgrade/uninstall checks; both update signatures VALID; tampered package refused | **success** ([run 47729693836](https://github.com/crewdete/zap/actions/runs/47729693836)) |

## D. Data preservation

- **Environment:** the local development stack (237 users / 366 occurrences / 220 QR codes) was only read. It was intact before and after every step, including two Docker restarts.
- **Disposable stacks:** all destructive tests ran on separate project ids: CAPTCHA, upgrade, restore.
- **Upgrade and restore** (Phase 10 scripts, re-run by CI on every push):
  - previous release + data → incremental migrations → identical data fingerprint, preferences and sign-in;
  - backup → destroy → restore → identical data.
- **Production:** no production data exists, so nothing could be at risk. QR tokens are never regenerated, and the official URL change composes URLs at display time.

## E. Blocked

| Dependency | Needed for |
|---|---|
| Production Supabase project (Pro plan recommended) + access token | backend, migrations, secrets, read-only check |
| Domain you control for e-mail (subdomain is enough) + Resend (or similar) account + DNS records | invitations and password recovery |
| Cloudflare Turnstile site key + secret | CAPTCHA in production |
| Production VAPID key pair | Web Push |
| Sentry/GlitchTip DSN | error reporting |
| Vercel dashboard access (settings, Production env vars; disconnect the duplicate `zap` project) | build configuration |
| Authorization to merge into `main` | serving `https://zappro-beige.vercel.app` |
| Updater signing key + HTTPS download host; optional Authenticode signer | Windows distribution |
| Real phones and a real Windows desktop | camera upload, push and native notifications |

## F. Security audit

- **Critical:** none.
- **High:** none in code. Operational blocker: there is no production backend, and the production URL returns 404.
- **Medium:**
  - CORS wildcard fallback: fixed.
  - Public-form client-IP header must be confirmed on the hosted gateway.
  - CAPTCHA needs both halves configured together.
- **Low:**
  - condominium name in Windows notifications;
  - unsigned installer;
  - `cargo audit` not run.

Details: SECURITY_AUDIT.md (Part 2).

## G. Windows release

| Item | Status |
|---|---|
| Installer build, install, startup, deep links, single instance, autostart off, upgrade keeps data, uninstall keeps data | verified on `windows-latest` (Phase 10, re-run on every desktop change) |
| Update integrity | verified (signatures + tamper refusal) with a throwaway key |
| Native notifications on an interactive desktop | not verified |
| Release signing key, update endpoint, download host | blocked (owner) |
| Authenticode signing | not configured; requirements in DESKTOP.md |
| Public distribution | not done (not authorized) |

## H. Production readiness

**NOT READY.**

**Why:**
- the production backend does not exist;
- e-mail cannot reach staff without a sending domain;
- CAPTCHA and push need production keys;
- the production URL serves nothing until `main` is deployed.

**What is ready:**
- the application and its security controls are implemented and tested;
- the upgrade path is proven not to lose data;
- every configuration value is written down and checkable.

## I. Owner's actions (in order)

1. **Create the Supabase production project** (Pro, `sa-east-1`). Give an access token for the read-only check, or apply DEPLOYMENT.md § 3 yourself.
2. **Choose a domain for e-mail.** Use one you own or buy one (≈ US$10–15/year). Create a Resend account, verify `mail.<domain>`, and add the DNS records it shows. Then set SMTP and templates in Supabase (EMAIL.md § 3).
3. **Create a Cloudflare Turnstile widget** for `zappro-beige.vercel.app`. Put the secret in Supabase and the site key in Vercel Production.
4. **Vercel `zappro`:**
   - confirm the settings (DEPLOYMENT.md § 2.3);
   - add the Production variables: Supabase URL and publishable key, VAPID public key, Turnstile site key, optional Sentry DSN;
   - disconnect the `zap` project if unused.
5. **Edge secrets:** VAPID pair, `ZPC_ENVIRONMENT`, `ZPC_RELEASE`, `ALLOWED_ORIGINS`. Set the push dispatch URL, and create the first administrator.
6. **Run the read-only check:** `scripts/prod-readonly-check.sh <ref>`.
7. **Authorize the release:** merge into `main` → production deployment. Then send one real invitation to yourself and scan one printed QR code with a phone.
8. **Windows** (when wanted):
   - generate the updater key (`npx tauri signer generate`) and store it in GitHub secrets;
   - choose a download host;
   - optionally get Azure Artifact Signing or an OV certificate.

## CI

- CI [47729693907](https://github.com/crewdete/zap/actions/runs/47729693907): success, 3/3 jobs.
- Windows [47729693836](https://github.com/crewdete/zap/actions/runs/47729693836): success.
- Later commits change documentation only.
