# Zap Pro Connect — Technical Architecture

> Status: Phase 01 baseline; architecture **formally approved by the project owner in Phase 01.1**
> (see ADR-002 and § 3). Markers: **[APPROVED]** approved by the owner · **[DECIDED]** in place in
> the repository · **[RECOMMENDED]** proposed, requires approval before the phase that implements
> it · **[OPEN]** unresolved.
>
> The approved architecture must not be replaced or substantially altered without the owner's
> authorization.
>
> Architecture Decision Records (ADRs) are kept in [§ 10](#10-architecture-decision-records).

## 1. Starting point (Phase 01 audit summary)

At the start of Phase 01 the repository contained a single file, `README.md` (`# zap`), and one
commit. There was no application code, package manifest, build system, Supabase configuration,
migration, test, linter, formatter or CI. Every technology choice below is therefore new; none
replaces an existing configuration. Full audit: [CHANGELOG.md](CHANGELOG.md#phase-01-audit-findings).

## 2. System overview

```
             ┌───────────────────────────── Browser (desktop / tablet / mobile) ──────────────────────────────┐
             │                                                                                                 │
 Resident ──►│  Public form  /q/<token>         (no session, no direct DB access)                              │
             │        │ fetch form / submit                                                                    │
 Staff ─────►│  Staff app (admin / coordinator / supervisor)  ◄── Service Worker (Web Push, app shell cache)   │
             └────────┼───────────────────────────────┼──────────────────────────────────▲─────────────────────┘
                      │ HTTPS                         │ supabase-js (user JWT)           │ Web Push (VAPID)
                      ▼                               ▼                                  │
             ┌─────────────────────── Supabase project ─────────────────────────────────┼─────────────────────┐
             │  Edge Functions (Deno)                Data API (PostgREST)  Realtime       │  Push service       │
             │   • public-form (GET)                  RLS on every table   (RLS-filtered)│  (browser vendor)   │
             │   • submit-manifestation (POST)                                           │                     │
             │   • admin-users                                                           │                     │
             │   • dispatch-push ───────────────────────────────────────────────────────┘                     │
             │                │ service role (server only)                                                     │
             │                ▼                                                                                 │
             │  Postgres: public (tables, RLS) · private (helpers, triggers) · audit_log (append-only)        │
             │  Auth (staff only, sign-up disabled) · Storage (private buckets, signed URLs)                   │
             └──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Key principles:

1. **The database is the security boundary.** Every permission is enforced by Postgres (RLS,
   grants, constraints, triggers, SECURITY DEFINER functions). The frontend only mirrors these
   rules for usability.
2. **Residents never talk to the database.** Public traffic goes exclusively through Edge
   Functions that expose a minimal, validated surface. The `anon` role has no table grants.
3. **Workflow mutations go through RPC functions**, not direct table updates, so each transition
   is validated and journaled atomically.
4. **Append-only history**: `audit_log` (technical) and `occurrence_events` (domain).
5. **Fail closed**: a user without an active profile matches no policy.

## 3. Technology stack

| Layer | Choice | Status | Notes |
|---|---|---|---|
| Frontend | **React + TypeScript + Vite** | **APPROVED** (ADR-002) | Scaffolded in Phase 02. |
| Application model | Responsive **Progressive Web App** (installable) | **APPROVED** | Required for Web Push on iOS/iPadOS. |
| Backend | **Supabase** (no custom API server) | **APPROVED** (ADR-001) | |
| Database | **PostgreSQL through Supabase** (local config `major_version: 17`) | **APPROVED** | The hosted project version must match; verify with `SHOW server_version`. |
| Access control | **PostgreSQL Row Level Security** | **APPROVED** | Implemented for Phase 01 tables. |
| Auth | **Supabase Auth**, email + password, public sign-up disabled | **APPROVED** | Local config hardened in Phase 01; the hosted project must match (§ 9). |
| File storage | **Supabase Storage**, private buckets | **APPROVED** | Phase 04. |
| Realtime | **Supabase Realtime** (Postgres Changes; later Broadcast on private channels if needed) | **APPROVED** | Phase 05. |
| Server-side operations | **Supabase Edge Functions** (Deno, TypeScript) and **secure database functions** (SECURITY DEFINER, `private` schema) | **APPROVED** | Phases 02–05. |
| Push notifications | **Web Push API + Service Worker** (VAPID) | **APPROVED** | Phase 05. See [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md). |
| Migrations | Supabase CLI, `supabase/migrations/*.sql` | DECIDED | Version-controlled, forward-only. |
| Routing / data | React Router; `@supabase/supabase-js` v2 | **ADOPTED** (Phase 02) | TanStack Query not added yet: the shell reads two small queries; reconsider when occurrence lists need caching (Phase 04). |
| Styling | CSS custom properties per [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). A utility framework (e.g. Tailwind CSS) only if justified in Phase 02. | RECOMMENDED | **No UI component library** (design direction, Phase 01.1). |
| Typography | Arial / system sans-serif stack; no web fonts | APPROVED (design direction) | |
| Service Worker | Hand-written SW for push and app-shell caching (or `vite-plugin-pwa` in injectManifest mode, if justified) | RECOMMENDED | Phase 05. |
| Package manager | npm (lockfile committed) | RECOMMENDED | Ships with Node 22 LTS; no extra tooling. |
| Node.js | 22 LTS | **ADOPTED** | `engines` in `web/package.json`. |
| Unit / component tests | Vitest | **ADOPTED** (Phase 02) | Testing Library not added: UI behaviour is covered end-to-end against the real backend. |
| Internationalization | Typed dictionaries, no library | **ADOPTED** (Phase 02) | [I18N.md](I18N.md). |
| E2E tests and **screenshots** | Playwright | RECOMMENDED | Chromium and Playwright are already available in the development environment, so screenshots need no new external service (§ 11). |
| DB tests | pgTAP via `supabase test db` | RECOMMENDED | RLS regression tests for every table. |
| Lint / format | ESLint (typescript-eslint) + Prettier; `supabase db lint` for SQL | RECOMMENDED | |
| CI | GitHub Actions: lint, typecheck, unit tests, migrations + pgTAP against `supabase start` | RECOMMENDED | |
| Hosting (frontend) and **production domain** | Any static host with HTTPS and SPA fallback | **OPEN, deferred** to the final deployment phase (decision D-01) | No deployment before then. See [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md#deferred-deployment-decisions). |

## 4. Application structure

```
/
├── docs/                       permanent documentation (this folder)
├── supabase/
│   ├── config.jsonc            local Supabase stack configuration (no secrets)
│   ├── migrations/             forward-only SQL migrations
│   ├── functions/              Edge Functions (Deno)             — from Phase 02
│   │   ├── _shared/            CORS, auth guard, validation, rate limiting
│   │   ├── admin-users/
│   │   ├── public-form/
│   │   ├── submit-manifestation/
│   │   └── dispatch-push/
│   ├── tests/                  pgTAP tests                        — from Phase 02
│   └── seed.sql                local-only development seed        — when needed
└── web/ (or repository root)   React + Vite app                   — from Phase 02 (ADR-002)
    ├── public/sw.js            Service Worker
    └── src/
        ├── app/                routing, providers, layout shells per role
        ├── features/           admin/, operations/, public-form/, notifications/
        ├── lib/supabase/       typed client (generated DB types), auth helpers
        └── components/         shared UI
```

**Decided in Phase 02: the frontend lives in `web/`** (keeps Node and Deno tooling separate).
As implemented: `web/src/{app,auth,components,i18n,lib,pages,styles}`, `web/e2e/` (Playwright),
`supabase/tests/database/` (pgTAP), `supabase/templates/` (auth email templates),
`.github/workflows/ci.yml`. `features/` folders appear with the first feature modules.

**Phase 02 dependencies** (exact versions in `web/package.json`; `npm audit`: 0 vulnerabilities):

| Package | Why |
|---|---|
| `react`, `react-dom` | Approved stack (ADR-002). |
| `react-router` | Routing, nested layouts for the shell, route guards, error boundaries. |
| `@supabase/supabase-js` | Official client for Auth and PostgREST. |
| `vite`, `@vitejs/plugin-react`, `typescript` | Approved build stack. TypeScript 6 is pinned because typescript-eslint does not support 7 yet. |
| `vitest` | Unit tests that share the Vite config. |
| `@playwright/test` | E2E tests and the required real screenshots (ADR-010). Pinned to the version of the pre-installed browser. |
| `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `globals`, `prettier` | Lint/format; ESLint also enforces "no hardcoded interface text". |
| `@types/*` | Types only. |

No UI library, CSS framework, icon package or i18n library was added (icons are inline SVG).

**Phase 03 dependencies** (`npm audit`: 0 vulnerabilities):

| Package | Why |
|---|---|
| `qrcode-generator` (runtime, MIT, no dependencies, ~20 kB) | Encodes the QR matrix. QR encoding (Reed–Solomon, masking, version selection) is not worth re-implementing; the label SVG/PNG around the matrix is our own code. |
| `jsqr`, `pngjs`, `@types/pngjs` (dev only) | Tests decode the generated PNG/SVG back to the URL (unit and E2E) to prove the QR Code is readable. Never shipped to the browser. |

Route areas: `/q/:token` (public, no auth, no Supabase session), `/login`, `/admin/*`, `/app/*`
(coordinators and supervisors). Route guards are a UX convenience only.

## 5. Supabase integration design

### 5.1 Database schemas

| Schema | Exposed via Data API | Contents |
|---|---|---|
| `public` | yes | Tables (all with RLS), enums, RPC workflow functions (later). |
| `private` | **no** | SECURITY DEFINER helpers used by RLS, trigger functions. `anon` has no USAGE. |
| `auth`, `storage`, `realtime` | managed by Supabase | Not modified by our migrations, except Storage/Realtime RLS policies in later phases. |

### 5.2 Authorization model

- Identity: `auth.users` (managed) ↔ `public.profiles` (1:1, same `id`).
- Role and scope are read **from the database** by `private.*` helpers on each request, not from
  JWT claims. Consequence: role changes and deactivations apply on the next request without
  waiting for token refresh. Cost: one indexed primary-key lookup per statement (helpers are
  `STABLE` and policies wrap them in `(select …)` so they are evaluated once per statement).
- Helpers (implemented): `current_app_role()`, `is_active_staff()`, `is_admin()`,
  `has_all_condominiums()`, `can_access_condominium(uuid)`, `accessible_condominium_ids()`.
- Every condominium-scoped table carries `condominium_id` and uses the policy pattern
  `using (private.can_access_condominium(condominium_id))` (or the set-based
  `condominium_id in (select private.accessible_condominium_ids())` for large tables).

### 5.3 Edge Functions

| Function | Caller | Purpose | Phase |
|---|---|---|---|
| `admin-users` | Admin (JWT verified + `is_admin` re-checked in DB through the caller's own JWT, so the session check of BR-54 applies) | **Implemented in Phase 03**: `invite` (Auth invitation + `admin_create_staff_profile`, rolled back if the profile fails), `update_email`, `set_status` (DB status first, then Auth ban/unban), `resend_access_email`. Explicit input validation; redirect URL restricted to the configured site. | 03 |
| `public-form` | Anonymous (`verify_jwt = false`; public key only) | **Implemented in Phase 04**. One function for the whole flow: `GET ?token` resolves the form payload (condominium, environment, level, guidance, fixed categories, limits; no ids); `upload` validates and issues a single-use signed URL to the private bucket; `submit` checks idempotency, rate limits and the real file signature of every attachment, then stores the manifestation through `public_form_submit`. Safe error codes only. The planned `submit-manifestation` function was merged into it. Occurrence creation is Phase 05. CAPTCHA not added (not requested; rate limits instead). | 04 |
| `dispatch-push` | Database (outbox) / scheduled | Send Web Push messages with VAPID, prune expired subscriptions. | 05 |

Edge Functions that use the service-role/secret key must:
re-verify the caller (JWT + DB role check) when the endpoint is not public; validate all input
with an explicit schema; never return internal identifiers that the caller does not need.

### 5.4 Realtime

Staff clients subscribe to changes they are allowed to see. Postgres Changes respects RLS for the
subscribed user (and therefore the deactivation check). If volume grows, migrate to Broadcast
from database triggers on private channels authorized by RLS on `realtime.messages`.
Residents never open Realtime connections.

### 5.5 Storage

Private bucket(s) only, object path `{condominium_id}/{occurrence_id}/{uuid}.{ext}`; read access
via RLS on `storage.objects` using `private.can_access_condominium()` on the first path segment and
short-lived signed URLs. Resident uploads (optional photo or video, confirmed: BR-37) use signed upload URLs issued by
`submit-manifestation` after validation. Bucket-level `file_size_limit` and `allowed_mime_types`
restrict content. EXIF/location metadata stripping is recommended for photographs.

## 6. Environment variables and secrets

| Name | Where | Secret? |
|---|---|---|
| Supabase URL | Frontend build env | No |
| Supabase publishable (anon) key | Frontend build env | No — safe only because RLS + no `anon` grants |
| Supabase secret / service-role key | Edge Functions only (`supabase secrets set`), automatically provided by the platform | **Yes — never in frontend code, never committed** |
| VAPID public key | Frontend build env | No |
| VAPID private key | Edge Function secret | **Yes** |
| CAPTCHA site key / secret (if adopted) | Frontend / Edge Function secret | site key no / secret **yes** |
| `IP_HASH_SECRET` (HMAC key for rate-limit fingerprints) | Edge Function secret | **Yes** |

`web/.env.example` documents the two public frontend variables (`VITE_SUPABASE_URL`,
`VITE_SUPABASE_PUBLISHABLE_KEY`) and, since Phase 03, the optional `VITE_PUBLIC_FORM_BASE_URL`
(base of the URL encoded in QR Codes; empty ⇒ the app's own origin; never a production domain
until D-01); real values go in the git-ignored `web/.env.local`. The frontend
refuses to start with a secret or service-role key (`web/src/lib/env.ts`), and CI scans the
production bundle (`npm run check:secrets`). E2E tooling reads the **local** secret key from the
environment only, and refuses non-localhost URLs.

## 7. Security architecture

### 7.1 Threat model summary

| Actor | Can | Must not |
|---|---|---|
| Anonymous internet user | Load public form for a known token; submit within limits. | Enumerate QR Codes/condominiums; read any internal data; flood submissions; upload arbitrary files. |
| Supervisor | Read/act on occurrences of assigned condominiums. | See other condominiums; change their own role/scope; forge history. |
| Coordinator (assigned / general) | Read/act within scope; acknowledge occurrences. | Escalate privileges; act outside scope. |
| Admin | Everything through the application. | Silently alter audit history. |
| Compromised frontend | Whatever the user's own permissions allow. | Anything more: all rules are server-side. |

### 7.2 Controls

| Concern | Control | Status |
|---|---|---|
| RLS everywhere | Every table in `public` has RLS enabled and explicit grants; `anon` gets nothing. Convention enforced by review and pgTAP tests. | Implemented for Phase 01 tables |
| Condominium isolation | `private.can_access_condominium()`; composite FKs `(condominium_id, id)` on child tables so a child can never point at a parent of another condominium. | Implemented (composite FKs on environments, template links and QR Codes since Phase 03; levels, manifestations and attachments since Phase 04) |
| Admin privileges | `private.is_admin()` from DB, not JWT; privileged profile columns guarded by trigger; last-admin protection. | Implemented |
| Coordinator / supervisor permissions | `condominium_scope` + `user_condominiums`; workflow RPCs check role per flow (BR-31). | Scope implemented; RPCs planned |
| Anonymous submissions | Only via the `public-form` Edge Function; DB functions executable by `service_role` only; strict payload validation and 16 KiB body limit. | Implemented (Phase 04) |
| Spam / abuse | Per-token and per-IP-fingerprint rate limits (HMAC-hashed IP, short retention), honeypot field, optional CAPTCHA (Cloudflare Turnstile recommended, OPEN), max attachment count/size, admin can deactivate a QR Code. | Implemented in Phase 04: per-sender (HMAC-hashed address, 2-day retention) and per-QR rate limits, idempotent retries, attachment count/size limits, QR deactivation. Honeypot and CAPTCHA not implemented. |
| QR identifier security | Random 122-bit token, not derived from IDs; QR tables admin-only, never readable by `anon`; uniform error for unknown/inactive tokens in the public endpoint. See [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md). | Implemented (Phase 03 token and access; Phase 04 public endpoint) |
| Secure file storage | Private bucket `manifestation-attachments` without storage policies, single-use signed upload URLs, MIME/size limits at bucket and server, file-signature checks. | Implemented for resident uploads (Phase 04); staff viewing via signed URLs in Phase 05 |
| Audit integrity | Append-only `audit_log` (no UPDATE/DELETE/TRUNCATE for any API role incl. `service_role`; triggers block even the owner unless triggers are disabled by a superuser). Writes only via SECURITY DEFINER trigger. | Implemented & tested |
| Session revocation | (1) inactive or suspended profile ⇒ all RLS helpers fail on the next request; (2) every helper also requires the JWT's `session_id` to exist in `auth.sessions`, and suspension/deactivation/"end sessions" delete the sessions — so a still-unexpired access token is useless (Phase 03, BR-54); (3) `admin-users` bans the Auth user (no new sign-in); (4) the app re-checks the profile on focus/visibility and every 60 s and signs the user out. | All implemented and tested (pgTAP + E2E) |
| Secrets | Service-role/secret key only in Edge Functions; `.env*` ignored by git. | Implemented (`.gitignore`) |
| SECURITY DEFINER hygiene | `set search_path = ''`, fully-qualified names, kept in non-exposed `private` schema, EXECUTE revoked from `public`. | Implemented |
| Personal data (LGPD) | Minimal resident data (anonymous); IP fingerprints hashed with short retention; staff PII visible only to self and admins. | Partially implemented (profiles policy) |

### 7.3 Known limitations

- Phase 06 audit results, findings and untested areas: [SECURITY_AUDIT.md](SECURITY_AUDIT.md).
- Video duration is enforced in the browser only (no `ffprobe` in the Edge Runtime); see
  [PRODUCTION_READINESS.md §3](PRODUCTION_READINESS.md).
- HTTP security headers / CSP depend on the hosting choice (D-02) and are not configured yet.

- A Postgres superuser (Supabase dashboard SQL editor runs as `postgres`) can disable triggers and
  therefore alter `audit_log`. Mitigation: restrict dashboard access; optionally export audit logs to
  external WORM storage (OPEN).
- Access JWTs remain cryptographically valid until expiry after deactivation. Since Phase 03 the
  database rejects them (session check), but any endpoint that trusted JWT claims alone would not
  — therefore no Edge Function may authorize solely from claims. Supabase Storage and Realtime
  (not used yet) must be checked for the same property when introduced.
- The session check relies on GoTrue keeping `auth.sessions` and putting `session_id` in the JWT
  (true for the pinned Supabase version). A GoTrue upgrade must re-run the revocation tests.

## 8. Cross-cutting conventions

- Table and column names in English, `snake_case`; IDs `uuid` (`gen_random_uuid()`), except
  high-volume append-only logs (`bigint identity`).
- All timestamps `timestamptz`; `created_at`, `updated_at` (trigger `private.set_updated_at`).
- Soft-delete via `is_active` / `archived_at`; no hard deletes of business records.
- Every new table: enable RLS, revoke all from `anon, authenticated`, grant minimal privileges,
  attach `private.audit_row_change` (except log tables), add pgTAP tests for each role.
- Migrations: forward-only, one concern per file, never edit an applied migration.
- Generated TypeScript types: `supabase gen types typescript --local > …/database.types.ts`.

## 9. External configuration required (not available in Phase 01)

- Hosted Supabase project(s) (staging and production recommended), with: public sign-up disabled,
  anonymous sign-ins disabled, password policy matching `supabase/config.jsonc`, SMTP provider for
  password-reset emails, site URL / redirect URLs for the real domain.
- Production domain: **deliberately deferred** to the final deployment phase (decision D-01). It must be selected before production QR Codes are generated and distributed.
- VAPID key pair; CAPTCHA provider account (if adopted).
- First administrator: documented dashboard procedure in [AUTHENTICATION.md § 6](AUTHENTICATION.md#6-first-administrator-provisioning).
- Password-recovery email template and redirect URLs mirrored from `supabase/config.jsonc` /
  `supabase/templates/recovery.html` ([AUTHENTICATION.md § 4](AUTHENTICATION.md#4-password-recovery)).

## 10. Architecture Decision Records

**ADR-001 — Supabase as the only backend.** [DECIDED by owner] No custom API server. Server logic
lives in Postgres (RLS, functions) and Edge Functions. Trade-off: business logic split between SQL
and Deno; mitigated by keeping workflow rules in SQL functions (single enforcement point) and Edge
Functions thin.

**ADR-002 — React + TypeScript + Vite SPA, delivered as a responsive PWA.**
**[APPROVED by the project owner on 2026-12-04, Phase 01.1]**, together with the full stack in § 3:
Supabase backend, PostgreSQL, Supabase Auth, Storage, Realtime, Edge Functions and secure database
functions, RLS, and Web Push API + Service Worker. Replacing or substantially altering any part of
this stack requires the owner's authorization.
Rationale (from Phase 01): the repository had no framework. Because Supabase provides the API and all authorization is in the
database, a server-rendering framework (e.g. Next.js) would add a server runtime, hosting
constraints and a second place for auth logic without a clear benefit; SEO is irrelevant for an
authenticated tool and a token-addressed public form. A static SPA deploys anywhere, works well as
an installable PWA (required for Web Push on iOS), and keeps the public form light. Trade-off:
first load of the public form must be kept small (route-level code splitting; the public route
must not load the staff bundle).

**ADR-003 — Authorization data read from tables, not JWT custom claims.** [DECIDED, implemented]
Immediate effect of role changes/deactivation outweighs the small per-statement lookup cost.
A custom access-token hook may be added later for UI convenience only, never for authorization.

**ADR-004 — `condominium_scope` enum instead of inserting rows for every condominium.**
[DECIDED, implemented] Makes "general coordinator" dynamic (BR-06) with no maintenance when
condominiums are created.

**ADR-005 — Single `role` per profile.** [DECIDED, implemented] Requirements describe each user as
exactly one of admin / coordinator / supervisor. If a user ever needs several roles, introduce a
`user_roles` table (migration path: copy `profiles.role`).

**ADR-006 — Public traffic only through Edge Functions.** [RECOMMENDED] Instead of granting
`anon` INSERT on tables with RLS, which cannot rate-limit, verify CAPTCHA or validate payloads.
*(Phase 04: implemented as the `public-form` function.)*

**ADR-007 — Status lookup tables + transition table.** [RECOMMENDED] The status names of both
flows are now **confirmed** (Phase 01.1, [BUSINESS_RULES.md § 4.2](BUSINESS_RULES.md#42-confirmed-status-model)).
Lookup tables are kept because the transition details are still partly open (Q-P13, Q-P16).
Transitions and allowed roles become data, while the invariants (BR-12, BR-13) stay enforced by
constraints/triggers on flags (`counts_as_acknowledgment`, `is_final`). The confirmed labels are
seeded by migration and are not editable through the UI.

**ADR-008 — Template versions are immutable snapshots; QR Codes pin a version.** [RECOMMENDED]
Implements BR-10 deterministically and keeps manifestations interpretable forever.

**ADR-009 — Design tokens as CSS custom properties; no UI component library.** [RECOMMENDED,
follows the confirmed design direction] Keeps the product's own minimalist identity, avoids the
look of a generic template and adds no dependency. Any styling or icon dependency must be
justified in the phase that introduces it.

**ADR-010 — Screenshot-based visual verification with Playwright.** [RECOMMENDED, implements the
owner's Phase 01.1 requirement] Visual features are verified in a real browser against the running
app, not by reading code. See § 11.

## 11. Visual verification tooling

Requirement **[CONFIRMED, Phase 01.1]**: every phase that creates or substantially changes a visual
interface runs the application, opens it in a real browser, and delivers real screenshots
(desktop and mobile) in its report. Full workflow: [DEVELOPMENT_ROADMAP.md § Visual review workflow](DEVELOPMENT_ROADMAP.md#visual-review-workflow).

Tooling **[RECOMMENDED]**:
- Chromium and Playwright are already installed in the Claude Code cloud environment, so they can
  drive the local dev server (`vite`) and a local Supabase stack, with no external screenshot service.
- In the project, Playwright (`@playwright/test`) also serves the planned E2E suite, so it is a
  single dependency with two uses. Adding it as a devDependency is proposed in Phase 02 and
  justified in that report.
- Viewports: desktop 1440 × 900; mobile via Playwright's built-in phone emulation (e.g. iPhone 13,
  Pixel 7); tablet (e.g. iPad) when a layout changes at that breakpoint.
- Limitations to report every time: real push notification display (OS-level UI), the iOS Home
  Screen install flow and the native permission prompts cannot be captured by headless browser
  automation. These are verified manually on devices or listed as not tested.
- Screenshots are delivered with the phase report. Whether they are also committed to the
  repository is decided in Phase 02 (default: not committed, to keep the repository small).

## 12. Phase 06 additions

- **Dashboard**: `web/src/dashboard/` (lazy-loaded route, separate bundle), server-side
  aggregation in `dashboard_summary` (SECURITY INVOKER — RLS remains the boundary). Details:
  [DASHBOARD.md](DASHBOARD.md).
- **Reliability**: `pg_cron` re-triggers push retries; `occurrence-media` cleans abandoned staff
  upload slots.
- **Deployment preparation** (domain, hosting, auth redirects, email links, push, CORS, Service
  Worker, checklist): [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md). Nothing deployed.

## 13. Phase 08 additions

- **Structure model** (`web/src/lib/structure.ts`): the editor keeps one list per section
  (`garages`, `floors`, `leisure`, plus the fixed `ground`), in display order; moves are
  confined to a section. The payload to the save RPC is the vertical stack top → bottom followed
  by the leisure areas. The database (`private.write_condominium_structure`, constraints and the
  deferred `check_condominium_structure` trigger) remains authoritative.
- **Optimistic concurrency**: `condominiums.structure_version` is read with the levels and sent
  as `p_expected_version`; the RPC locks the condominium and its levels and refuses a stale
  version with SQLSTATE `ZP409` (HTTP 400, `code: 'ZP409'`). The UI shows a conflict message and a
  reload button, keeping the draft visible.
- **Hierarchy**: the existing `condominium_levels` → `environments` relationship was extended
  (no separate hierarchy table): `level_id` NOT NULL and a per-parent unique name index.
- **Location labels** (`web/src/lib/location.ts`): one helper builds "PARENT → CHILD" for every
  surface. Occurrences read `occurrence_locations` (security_invoker view); the UI displays only the
  current location (the original snapshot stays in the database). `web/src/occurrences/OccurrenceLocation.tsx`
  renders cards and the detail row; notifications and the dashboard reuse the same helper.
