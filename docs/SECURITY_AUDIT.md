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
| Storage | `manifestation-attachments` and `occurrence-evidence` are private, 100 MB object cap. | catalogue query |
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
