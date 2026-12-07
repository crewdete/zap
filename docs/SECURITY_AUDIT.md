# Final production audit — username accounts, no e-mail (2026-12-07)

Scope: the username sign-in redesign and the production project `wuoctfmpcxwanspeyxcb`
(Supabase, São Paulo) + Vercel project `zappro`.

| Severity | Finding | Status |
|---|---|---|
| High (operational) | Production Auth had **sign-ups enabled** (`/auth/v1/settings` → `disable_signup: false`). A self-registered Auth user gets nothing (no profile ⇒ RLS returns nothing; the app signs it out), but it should not exist. | **owner action:** dashboard → Authentication → sign-ups off (AUTHENTICATION.md § 4.1). No MCP/API path available here. |
| Medium | 8-digit numeric passwords (10^8 values) are weak on their own. | mitigated: server-side lockout per username (5/15 min) and per client address (30/15 min), uniform answers, no enumeration; residual risk documented (AUTHENTICATION.md § 4) |
| Medium | Client address for rate limits depended on an unverified gateway header (former D-04). | **fixed:** hosted default `cf-connecting-ip` (set by the platform edge, equal to the gateway's `x-real-ip` in production logs); `_shared/clientIp.ts`, unit-tested |
| Info | Advisor `rls_enabled_no_policy` on `private.login_attempts`. | intended: service-role-only ledger, no API exposure (`private` schema), no grants to `anon`/`authenticated` |
| Info | Advisor `authenticated_security_definer_function_executable` (18 RPCs). | intended: each RPC re-checks the caller (`private.is_admin()` / effective user, scope) inside; none is executable by `anon` |

**Verified against production (read-only or non-data-changing):**
- schema fingerprint equal to the tested local stack; 17 migrations recorded;
- the six Edge Functions deployed with the intended `verify_jwt`; CORS allows only the official
  origin (and the Windows app), other origins get no `Access-Control-Allow-Origin`;
- `auth-login` answers an unknown username with the generic `401 invalid_credentials`;
- `admin-users` refuses a request without a token (gateway 401); `dispatch-push` refuses a wrong
  secret; `public-form` answers an unknown token with `unavailable`;
- no service-role or secret key in the Vercel variables (publishable key and URL only).

**Not verified against production (no account exists yet, and test data is not created in
production):** account creation, sign-in with real credentials, password reset. These are covered
by the local E2E suite (`web/e2e/accounts.spec.ts`, tests 1–9) and must be confirmed by the owner
with the first administrator (AUTHENTICATION.md § 6).

---

# Production infrastructure audit — Part 2 (2026-12-07)

Read-only review plus targeted tests, on the local stack and disposable stacks. **No hosted Supabase project exists**, so no hosted behaviour was observed.

| Severity | Finding | Status |
|---|---|---|
| Critical | none found | — |
| High | none found in code. **Operational:** the production URL serves nothing (`main` holds only `README.md`) and no production backend exists. A release blocker, not a vulnerability. | blocked on owner |
| Medium | Edge CORS fell back to `*` when `ALLOWED_ORIGINS` was forgotten. | **fixed:** on a hosted project, or with `ZPC_ENVIRONMENT=production`, it falls back to the official URL + Windows app only (`_shared/corsPolicy.ts`, unit-tested) |
| Medium | Public-form rate limiting trusts the last `X-Forwarded-For` entry. Correct only if the hosted gateway appends the client address there (D-04). | verify on the hosted project (DEPLOYMENT.md § 3.2) |
| Medium | CAPTCHA enforcement depends on two settings agreeing: Supabase secret + Vercel site key. Site key without the Supabase secret → no server check; secret without the site key → sign-in impossible. | documented pairing rule; `prod-readonly-check.sh` reports the Supabase side |
| Low | Windows native notification shows the occurrence type, protocol and condominium name (no occurrence text). Web push shows type + protocol only. | accepted (no resident data or descriptions) |
| Low | Windows installer not Authenticode-signed (SmartScreen warning). | blocked on a signing certificate (DESKTOP.md) |
| Low | `cargo audit` of the desktop crates not run (tool unavailable); dependencies pinned in `Cargo.lock`. | open |

**Verified in this pass:**
- **CAPTCHA:** the real Supabase Auth server and the real Cloudflare API reject a missing, empty or failed token for sign-in and recovery, and accept a valid token, including from the real sign-in page in a browser (`scripts/captcha-test.sh`, disposable stack, Cloudflare test keys).
- **Update integrity:** signatures checked independently, and a tampered package is refused (`desktop/scripts/verify-update-signature.mjs`, Windows CI).
- **Notifications:**
  - recipients only ever read their own notifications (RLS, pgTAP 04/05);
  - residents are anonymous and receive nothing;
  - push payloads carry no occurrence text;
  - the test-only push origins secret must not exist in production.
- **Unchanged since Phase 10:**
  - RLS on every public table;
  - no `anon` function or table grants;
  - private buckets;
  - refresh-token reuse ends the session (H-1);
  - per-account lockout (M-1);
  - no ADM MFA and no session time-box, as decided.

---

# Security and privacy audit — Phase 10 (final pre-production audit)

Date: 2026-12-07. Scope: the repository at the end of Phase 10, on the **local** Supabase stack (CLI 3.5.0), the local production build served with the real `vercel.json` headers, and the Windows installer on a GitHub `windows-latest` runner. **No hosted environment was tested**: production security on Vercel/Supabase is *not* proven by this audit. It is not a penetration test.

## P10-1. Findings carried into Phase 10 and their fixes

| Id | Finding (Phase 09 audit) | Fix | Evidence |
|---|---|---|---|
| H-1 | Refresh-token reuse: Supabase Auth's legacy token path revoked the family but kept the session alive, re-opening the reuse window. | Migration `20261210100000_refresh_token_reuse_hardening.sql`: a deferred trigger ends the session when its whole token family is revoked. The one-step rotation tolerance is kept. | E2E `phase10-security` H-1; pgTAP `07_phase10` |
| M-1 | No per-account brute-force protection on sign-in (only Auth's per-IP rate limit). | Auth hook `public.zpc_password_verification_attempt` (`20261210100100`): 10 failures in 15 min lock the account; attempts during a lock are not counted; unknown e-mails behave the same. The hook is not executable by `anon`/`authenticated`. | E2E M-1 (2 tests), pgTAP |
| L-2 | Edge Function CORS was `*`. | `ALLOWED_ORIGINS` allowlist, checked in the runtime itself (wildcard only when unset locally). | E2E L-2 |
| — | No HTTP security headers. | `vercel.json`: CSP (no inline/eval), HSTS, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP, caching. | `prod/production-build` (headers; the full app under the CSP with no violations) |
| — | CAPTCHA | Cloudflare Turnstile wired on sign-in and recovery, **off** until real keys exist (no fake key shipped). | config `auth.captcha`; DEPLOYMENT.md § 3 |
| — | QR codes could be generated with a non-permanent base URL. | An absolute `https` public base is required; localhost, IPs, Vercel preview hosts and desktop origins are refused. | `prod/production-build` (blocked label); unit tests |

## P10-2. Re-audit of the whole system (this phase)

| Check | Result |
|---|---|
| Functions in `public` executable by `anon` | **0** |
| `SECURITY DEFINER` functions in `public`/`private` without a pinned `search_path` | **0** |
| Tables in `public` without RLS | **0** |
| `anon` table grants in `public` | **0** |
| Public Storage buckets | **0** |
| `npm audit --omit=dev` (web), `npm audit` (desktop CLI) | 0 vulnerabilities each |
| Privileged keys in the built bundle (`check:secrets`), demo code in the production build (`check:demo`) | none (CI) |
| Secrets in the repository | none. The updater signing key and SMTP/VAPID/DSN values are external; CI uses a throwaway update key. |
| Monitoring privacy | Events carry no user id, e-mail, body, headers or query strings; QR tokens, JWTs, bearer tokens and long secrets are scrubbed (unit + E2E) |
| E-mail flows | E-mail change needs confirmation on **both** addresses (`enable_confirmations`); links carry one-time hashes only (E2E `phase10-email`, Mailpit, **local only**) |
| Desktop shell | Bundled assets only; same CSP plus the IPC origin; capabilities limited to deep-link, notification, autostart, updater, process restart; deep links allowlisted to the app's own screens; single instance; autostart off by default; updates signature-verified (Windows CI) |
| Data preservation | Upgrade from the previous release keeps every record and preference (`scripts/upgrade-test.sh`); a logical backup restores identically on a new stack (`scripts/restore-drill.sh`) |

New issue found and fixed in this phase: the sign-in header overflowed 320 px screens by 3 px (found by the emulated-device suite). This was a layout issue, not a security issue.

## P10-3. Not verified (do not treat as done)

- **Hosted infrastructure**:
  - the headers actually served by the Vercel project `zappro` (previews are SSO-protected, and the project settings, including Root Directory, were not visible);
  - TLS, real-domain CORS, Auth redirect allowlist;
  - Supabase Attack Protection settings, and the password hook enabled in the hosted dashboard.
- **CAPTCHA** in real use (no Turnstile keys).
- **Production e-mail** delivery, SPF/DKIM/DMARC (no domain or provider yet).
- **Real-device** checks (phones, Web Push on iOS/Android), native notifications on an interactive Windows session, Authenticode signing / SmartScreen.
- `cargo audit` of the desktop Rust dependencies (tool not installed; dependencies are the official Tauri plugins at exact versions in `Cargo.lock`).
- Load/abuse testing and a third-party penetration test (recommended before launch).

---

# Security and privacy audit — Phase 06

Date: 2026-12-05. Scope: the repository at the Phase 06 commit, running on the **local** Supabase
stack (CLI 3.5.0). No staging or production environment exists, so nothing here was verified on
hosted infrastructure. This audit is **not a penetration test** and is **not complete** for the
areas marked "not tested" below.

## 1. Method

1. Catalogue review in PostgreSQL (`pg_proc`, `pg_class`, `information_schema`, `storage.buckets`).
2. Direct API requests with real JWTs of each profile (PostgREST, RPC, Edge Functions), from the
   Playwright suites (`phase05.spec.ts`, `phase06.spec.ts`), plus pgTAP (406 assertions).
3. Code review of the Edge Functions and the new migration.
4. Bundle scan for privileged credentials (`npm run check:secrets`) and `npm audit`.

## 2. Results by area

| Area | Result | Evidence |
|---|---|---|
| Authentication, sessions | No sign-up route; admin-created accounts only; session validity checked by `current_session_is_valid()` (revoked sessions lose access). | Phase 02/03 suites (auth.spec, admin.spec) — passing |
| Suspension / deactivation | A suspended user with a still-valid JWT is refused by workflow functions and now by the dashboard; push subscriptions revoked. | phase05 "deactivated and blocked", phase06 "suspended accounts", pgTAP 05 |
| Roles and condominium isolation | Restricted coordinator/encarregado read nothing from other condominiums (occurrences, events, notifications). | phase05 "direct API bypass", phase06 "restricted coordinator…" |
| TODOS scope | Coordinators/encarregados with TODOS see every condominium; dashboard limited to ADM + coordinators with TODOS. | pgTAP 03/05, phase06 access test |
| Public QR endpoints | `public-form` resolve/submit return only the place (condominium, environment, level) and protocol; no staff, guidance, ids of people. Rate limit per token/IP hash (Phase 04). | phase04 public form, phase06 "resident guidance…" |
| Uploads / downloads, signed URLs | Buckets private; uploads via signed slots with real-content verification; downloads via 5-minute signed URLs issued only after an RLS-checked read. | phase05 "signed URLs" |
| Occurrence actions | Only via `SECURITY DEFINER` workflow functions with role, scope, assignee and order checks; direct `PATCH/POST/DELETE` refused. | phase05 "direct API bypass" |
| Append-only history | `occurrence_events` / attachments: no update/delete/truncate for any API role. | pgTAP 04 |
| Notifications, push subscriptions | Own rows only; `dispatch-push` refuses requests without the shared secret (JWT check off by design). | phase06 "suspended accounts, notifications…" |
| Dashboard | `SECURITY INVOKER`, role gate, anon cannot execute, input validated. | pgTAP 05, phase06 |
| Admin functions | Admin RPCs check `is_admin()`; `admin-users` Edge Function keeps the platform JWT check. | Phase 03 suites |
| DB functions (catalogue) | **No function in `public` is executable by `anon`.** Every `SECURITY DEFINER` function in `public`/`private` pins `search_path`. Every table in `public` has RLS. No `anon` table grants. `private` is not an exposed API schema. | catalogue queries (this phase) |
| Storage | `manifestation-attachments` and `occurrence-evidence` are private, 50 MB object cap (migration `20261212100000`). | catalogue query |
| Secrets | No service-role key or VAPID private key in the built bundle; `.env.local` and `supabase/.env` are gitignored; `npm audit --omit=dev`: 0 vulnerabilities. | `check:secrets`, `npm audit` |

## 3. Findings and fixes (this phase)

| # | Finding | Severity | Fix |
|---|---|---|---|
| F-1 | **Retired environment guidance was still readable/writable** through the table API by admins (`resident_guidance`). | Low (data hygiene; not public) | Column privileges revoked for `authenticated` (select/insert/update); explicit column grant for the other columns. Data kept. Tested (pgTAP + E2E). |
| F-2 | **Push retries were never re-attempted**: failed deliveries were rescheduled (`next_attempt_at`) but nothing woke the dispatcher later. | Medium (reliability) | `pg_cron` job `zap-push-retry` every minute calls `private.push_retry_wake()`, which posts to the dispatcher only if due deliveries exist. Tested (pgTAP). |
| F-3 | **Abandoned staff evidence uploads were never cleaned up** (resident uploads already were). | Low (storage growth; files private) | `occurrence_expired_uploads()` / `occurrence_forget_uploads()` (service role only); `occurrence-media` removes expired files before issuing a new slot. Only unused slots older than their lifetime are removed. Tested (pgTAP). |
| F-4 | Dashboard filter state could be lost on quick successive changes (UI bug found by the new E2E test). | Low (correctness of displayed filters) | Filter updates build on the latest requested URL. |

No high-severity finding was found in the areas tested.

## 4. Not tested / open items (do not treat as verified)

- **Hosted infrastructure**: TLS, CORS against the real domain, auth redirect allow-list, email
  delivery, Storage CDN behaviour, Edge Function cold starts, backups — no staging exists.
- **HTTP security headers / CSP**: not configured; they depend on the hosting choice (see
  [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) §5).
- **Real-device Web Push** (Android, iOS Home Screen, desktop browsers): not verified.
- **Server-side video duration**: not enforced on the server (browser only), see PRODUCTION_READINESS §3.
- **Load / abuse testing** of the public form beyond the existing rate-limit tests.
- **Third-party penetration test**: recommended before launch.
- CORS on Edge Functions is `*` (bearer-token APIs, no cookies). Acceptable, but can be narrowed to
  the production origin once the domain is chosen.
