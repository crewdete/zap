# Zap Pro Connect — Development Roadmap

> The project is delivered through **six development prompts (phases)**, plus consolidation steps
> such as Phase 01.1. Only the Phase 01 and Phase 01.1 prompts have been provided so far. The
> scope of Phases 02–06 below is a **[RECOMMENDED] proposal** derived from the confirmed
> requirements and the dependency order of the approved architecture. When each real prompt
> arrives, it is authoritative and this file is updated to match it.

## Rules for every phase

1. Inspect before modifying. No work from later phases. Respect the approved architecture
   (ADR-002) and the confirmed design direction ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)).
2. Use forward-only migrations with RLS and tests. Update the docs and [CHANGELOG.md](CHANGELOG.md)
   in the same change.
3. Never claim completion without evidence. A visual feature is never declared working based only
   on reading its source code (see the [Visual review workflow](#visual-review-workflow)).
4. Stop at the end of each phase and wait for explicit approval before starting the next one.

## Visual review workflow

**[CONFIRMED requirement, Phase 01.1]** Applies from the first phase that produces a visible
interface (Phase 02) to every later phase that creates or substantially changes one.

1. **Run** the application locally (Vite dev server or production preview build), backed by a
   local Supabase stack whenever possible.
2. **Open** the real application in a browser (Playwright-driven Chromium; see
   [TECHNICAL_ARCHITECTURE.md § 11](TECHNICAL_ARCHITECTURE.md#11-visual-verification-tooling)).
3. **Capture real screenshots** of the implemented screens. No mockups, generated illustrations
   or design references.
4. Cover **desktop and mobile** for every responsive screen (desktop 1440 × 900, phone emulation),
   and tablet where the layout changes at that breakpoint.
5. **Label** each screenshot with its page, screen, state (e.g. empty, loading, error, filled,
   success) and viewport, and with the role logged in where relevant.
6. **Deliver** the screenshots with the phase's final report.
7. **Report** the following in that final report:
   - pages and states tested;
   - desktop/mobile verification;
   - known visual issues;
   - important differences between the intended design ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)) and
     the implementation;
   - anything that could not be tested and why (e.g. OS-level push banners, iOS Home Screen
     installation, native permission prompts, real devices).
8. If extra tooling beyond what is already available is needed, inspect the options first and
   request approval before adding substantial dependencies or external services.
9. Do not proceed to the next phase after presenting screenshots. Wait for approval.

## Deferred deployment decisions

| ID | Decision | Status | Must be decided | Blocks |
|---|---|---|---|---|
| **D-01** | **Definitive production domain** (also fixes the QR Code base URL and the Web Push origin) | **Deliberately deferred** by the owner (Phase 01.1). | During the final deployment phase (Phase 06), **before** production QR Codes are generated and distributed. | Production QR Code generation and printing; production Auth redirect URLs; production push subscriptions. |
| D-02 | Frontend hosting provider | Open | Phase 06 | Deployment. |
| D-03 | Hosted Supabase projects (staging / production), region, plan | Open | Before the first hosted deployment (Phase 06, or earlier with owner approval) | Hosted testing, deployment. |
| D-04 | Client-address source for the public form's rate limits on the hosted platform (`PUBLIC_FORM_CLIENT_IP`; default: last `X-Forwarded-For` entry) | Open (added in Phase 04) | Before production (with D-03) | Reliable per-sender rate limits in production. |

Until D-01 is decided, no production URL may be assumed anywhere (code, docs, generated QR
Codes, printed material). The QR base URL is configuration.

## Dependency graph

```
01 Foundation ─► 01.1 Approval & consolidation ─► 02 App shell & auth ─► 03 Condominiums, staff, templates & QR Codes
   ─► 04 Resident QR form ─► 05 Occurrences, workflows, notifications & push ─► 06 Admin, hardening, domain (D-01) & release
```

---

## Phase 01 — Repository audit, technical architecture & project foundation — **done**

**Scope**: audit; architecture; database design; security architecture; permanent docs;
foundational migrations only (identity, tenancy, access helpers, audit log); local Supabase config.
**Acceptance criteria**
- [x] Audit report produced.
- [x] All documents in `docs/` exist, are consistent, and separate confirmed / recommended / open items.
- [x] Foundational migrations apply cleanly on a fresh database.
- [x] RLS behaviour of the implemented tables verified for every role, including anon and deactivated users.
- [x] No secrets committed; no unrelated files modified.

## Phase 01.1 — Architecture approval, specification consolidation & visual direction — **done**

**Scope**: record the approved stack (ADR-002); document the visual identity
([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)); make screenshot-based review part of the workflow; record
push notifications as approved (not implemented); consolidate the confirmed resident form and
status flows; review Q-P1..Q-P12; defer the production domain (D-01). No code, no schema changes.
**Acceptance criteria**
- [x] ADR-002 records the approved stack.
- [x] Visual direction and design system documented.
- [x] Visual review workflow documented in this roadmap.
- [x] Push notifications documented as approved and not implemented, including the iOS/iPadOS limitation.
- [x] Confirmed form and status flows recorded in every relevant document.
- [x] Open questions reviewed; production domain recorded as deferred.
- [x] Owner approval to start Phase 02.

## Phase 02 — Authentication, access control, internationalization & administrative foundation — **done**

**Scope as defined by the owner's Phase 02 brief** (narrower than the earlier proposal below):
frontend scaffold; i18n (pt-BR / en / es, per-user preference); email/password sign-in, sign-out,
password recovery and reset; persistent sessions; protected routes; deactivation handling;
role-aware authenticated shell; access-denied, loading and error states; first-admin procedure
(documentation only); pgTAP and E2E tests; CI workflow; real screenshots.
**Explicitly not in this phase**: condominium management screens, staff creation/management
(including the `admin-users` Edge Function and auth-level ban/session revocation), towers /
floors / environments, QR Codes, public form, occurrences, push, uploads, deployment.
**Acceptance criteria**
- [x] Sign-in, sign-out, recovery, reset, session restore, expiry and deactivation work against a real (local) Supabase stack.
- [x] Permissions enforced server-side for every role; verified by pgTAP and by E2E calls to PostgREST with each user's JWT.
- [x] Three languages, per-user preference, no hardcoded interface text (lint-enforced).
- [x] No public registration; no privileged key in the frontend (runtime guard, bundle scan, E2E check).
- [x] Build, lint, typecheck, format, unit, database and E2E tests pass locally. CI workflow added (not yet run on GitHub at the time of writing).
- [x] Real screenshots in [`docs/screenshots/phase-02/`](screenshots/phase-02/).
- [x] Owner approval to start Phase 03.

**Deferred from the earlier proposal** (to be scheduled by the owner): `admin-users` Edge
Function (create, edit, deactivate with ban and refresh-token revocation, reset); admin management
of condominiums, assignments, towers, floors and environments; their migrations and screens.

### Earlier proposal for Phase 02 (kept for reference)

**Depends on**: 01.1.
**Scope**: scaffold the frontend (React + TypeScript + Vite, PWA manifest, design tokens per
DESIGN_SYSTEM.md, lint/format/test tooling, CI); typed Supabase client; login / logout / password
reset; role-based layouts and route guards; `admin-users` Edge Function (create, edit, deactivate
with session revocation, reset); first-admin bootstrap procedure; admin management of
condominiums, assignments, towers, floors and environments (migrations for `towers`, `floors`,
`environments`); pgTAP test suite in CI (porting the Phase 01 behavioural tests).
**Acceptance criteria**
- An admin can create each type of staff user and assign condominiums. The changes are enforced by RLS (pgTAP).
- Deactivated users are signed out and cannot read data.
- Build, lint, typecheck, unit tests and DB tests pass in CI.
- Any new dependency (routing, data fetching, styling, icons, Playwright) is justified in the report.
- **Visual review:** real screenshots (desktop + mobile) of the login screen, each role's shell
  and navigation, and the admin management screens in their empty, filled and error states.
  Conformance to DESIGN_SYSTEM.md is assessed and differences reported.

## Phase 03 — Condominium management, environments, staff, permissions & QR Code administration — **done** (corrected in Phase 04)

**Scope as defined by the owner's Phase 03 brief**: condominium CRUD with activation and
duplicate prevention; Condominium → Environment hierarchy (owner decision: no towers/floors) with
manual order, location and resident guidance; staff invitation, editing, roles, scope,
assignments, suspension, deactivation and session revocation through a server-side
`admin-users` Edge Function; effective, immediate revocation (fixing the Phase 02 one-hour
limitation); reusable QR form templates with the four fixed categories, environment links and
versioning with an explicit apply choice; permanent QR Codes per environment with PNG/SVG
download, sharing, re-download and a configurable base URL; audit of every change; tests; docs;
real screenshots.
**Explicitly not in this phase**: the public resident form behind `/q/<token>`, manifestations,
occurrences and status flows, notifications/push, dashboards, deployment, production domain or
production QR Codes.
**Acceptance criteria**
- [x] Every permission enforced in the database / Edge Function; self role/assignment changes refused; URL/API manipulation refused (pgTAP + E2E).
- [x] Suspension, deactivation and "end sessions" revoke access immediately, including tokens issued before the change (pgTAP + E2E).
- [x] Coordinator "Todos" scope automatically includes condominiums created later (pgTAP + E2E).
- [x] Template versioning with `all_existing` / `new_only` and a mandatory choice when QR Codes are linked (pgTAP + E2E).
- [x] QR Code identity is permanent; PNG decodes to the expected URL; base URL is configuration; every label is marked TESTE.
- [x] Append-only audit for every new table; no destructive migration.
- [x] Build, lint, typecheck, format, unit, database and E2E tests pass locally.
- [x] Real screenshots in [`docs/screenshots/phase-03/`](screenshots/phase-03/).
- [x] Owner approval to start Phase 04.

> Phase 04 corrected Phase 03: QR form templates were retired in favour of one fixed form (A1;
> history kept read-only), a building-structure editor was added (A2), and TODOS became available
> to encarregados as well (A3).

Details: [CONDOMINIUM_MANAGEMENT.md](CONDOMINIUM_MANAGEMENT.md),
[STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md), [TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md),
[QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md).

## Phase 04 — Phase 03 corrections & public resident QR form — **done**

**Depends on**: 03.

**Scope as defined by the owner's Phase 04 brief**

*Part A — Phase 03 corrections:*
- A1: one fixed resident form; template management removed, history kept.
- A2: building-structure editor in the condominium creation flow and on its own tab:
  - exactly one locked TÉRREO;
  - floors above TÉRREO;
  - garages ±N, never above a floor;
  - named leisure areas;
  - mouse and touch drag with an insertion indicator.
- A3: TODOS (persistent, includes future condominiums) for encarregados and coordinators,
  mutually exclusive with individual assignments.

*Part B — public form at `/q/<token>`:*
- anonymous, mobile-first, pt-BR / en / es;
- the four fixed categories (required), optional observation, optional photos and video;
- environment-aware guidance;
- protocol `ZP-YYMM-XXXXXX`;
- private attachments with content checks;
- rate limits and duplicate protection;
- safe errors;
- no QR expiration.

**Explicitly not in this phase:**
- protocol lookup;
- occurrences, workflows and dashboards;
- push notifications;
- deployment, production domain and production QR Codes.

The brief placed workflows, dashboards and push in Phases 05/06. The owner's Phase 05 brief
merged the earlier "04b" (occurrences) and "05" (notifications) proposals into Phase 05.

**Acceptance criteria**
- [x] Template management removed from the UI and API; nothing deleted; QR identifiers and
  history preserved (pgTAP + E2E).
- [x] Structure rules enforced in the editor and in the database. The structure persists across
  edits of other information and across tabs. A level in use cannot be removed (unit + pgTAP +
  E2E, including touch drag).
- [x] TODOS for both operational roles, including future condominiums; contradictory states
  refused by the database (pgTAP + E2E).
- [x] Unknown, malformed and inactive tokens get the same `unavailable` answer; no ids leak;
  browser-sent ids are ignored.
- [x] Each submission returns a unique protocol; retries are idempotent; no personal data is
  requested.
- [x] Attachments: type, extension, size and real content validated; private storage; the form
  stays usable when an upload fails.
- [x] Rate limits reject floods; a forged `X-Forwarded-For` does not bypass them; anon has no
  table, RPC or storage access.
- [x] Format, lint, typecheck, unit, build, bundle secret scan, pgTAP and E2E pass locally.
- [x] Real screenshots in [`docs/screenshots/phase-04/`](screenshots/phase-04/).
- [x] Owner approval to start Phase 05.

Details: [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md),
[CONDOMINIUM_MANAGEMENT.md](CONDOMINIUM_MANAGEMENT.md),
[STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md).

<details><summary>Earlier Phase 03 proposal (kept for reference)</summary>

**QR Code system & resident form (earlier proposal)**

**Depends on**: 02 (environments).
**Scope**: `qr_templates`, `qr_template_versions`, `qr_codes`, `manifestations` (four fixed
categories, optional observation, protocol), `public_submission_attempts`; template editor and
publish flow with apply mode (BR-10); QR Code creation, deactivation and rendering;
**development/staging QR Codes only** (D-01 deferred); the mobile-first public `/q/:token` route;
`public-form` and `submit-manifestation` Edge Functions with validation and anti-abuse controls;
optional photo/video upload via signed URL.
**Acceptance criteria**
- Publishing with `all_existing` vs `new_only` behaves as specified (DB tests).
- Unknown/inactive tokens return a generic response; ids never leak.
- Rate limits demonstrably reject floods; anon has no table access.
- Each submission returns a protocol. No personal data is requested.
- No production QR Code is generated. Generated codes use the configured non-production base URL and are marked as test codes.
- **Visual review:** real screenshots of the resident form on mobile (initial, category selected,
  observation filled, attachment chosen, validation error, submitting, success with protocol,
  unavailable QR Code) plus desktop; admin template and QR Code screens on desktop and mobile; QR print preview.

</details>

## Phase 05 — Occurrences, both workflows, evidence, notifications & Web Push — **current (awaiting owner approval)**

**Depends on**: 04. Merges the earlier "04b" and "05" proposals (owner's Phase 05 brief).

**Scope**
- One occurrence per resident manifestation, created by the database.
- Both status flows: encarregado NOTIFICADO → ASSUMIDO → EXECUÇÃO → CONCLUÍDO; coordinator
  NOTIFICADO → CIENTE → MONITORAMENTO → CONCLUSÃO VALIDADA.
- Append-only history, observations and interventions; staff photo/video evidence during EXECUÇÃO
  and at completion; resident attachments through short-lived signed URLs.
- Validation, closure ("OCORRÊNCIA ENCERRADA!") and reopen with a mandatory reason.
- Internal notifications (bell, unread counts per condominium), Realtime live updates with
  reconnection catch-up, Web Push (Service Worker, opt-in card, VAPID, `dispatch-push`), deep links.
- Public form: contextual tips removed.

**Owner decisions applied** (BR-71 – BR-80): reopen targets; same workflow for all four categories;
no transfer of an assumed occurrence; ADM read-only with observations; notification matrix;
no duplicate handling; staff media limits; strict order.

**Acceptance criteria**
- [x] EXECUÇÃO impossible before CIENTE; ASSUMIDO possible before CIENTE; strict order; validation
  only after CONCLUÍDO; reopen only after CONCLUÍDO with a reason (pgTAP + E2E).
- [x] Every action writes an append-only `occurrence_events` row and an `audit_log` row; history
  survives reopen (pgTAP + E2E).
- [x] Only the encarregado who assumed can continue; coordinators never change the encarregado
  flow; ADM changes no status (pgTAP + API E2E).
- [x] Evidence and resident media only via signed URLs (5 min) after a permission check; private
  buckets; real-content checks; staff limits = resident limits (pgTAP + E2E).
- [x] Notification recipients follow the approved matrix, never the actor, never users without
  access; deduplicated (pgTAP + E2E).
- [x] Web Push: encrypted (RFC 8291) and VAPID-signed (RFC 8292) delivery verified end to end
  against a local mock push service; 404/410 revoke the subscription; retries with backoff;
  SSRF allowlist; lock-screen-safe payload (protocol only).
- [x] Denied permission keeps the app usable; the opt-in card is shown once.
- [x] Live updates without reload (Realtime) and catch-up after reconnection.
- [x] Format, lint, typecheck, unit, build, bundle secret scan, audit, pgTAP and E2E pass locally.
- [x] Real screenshots in [`docs/screenshots/phase-05/`](screenshots/phase-05/).
- [ ] Push on real devices (desktop Chrome/Firefox/Edge, Android Chrome, iOS Home Screen app):
  not testable in this environment; to be verified on staging.
- [ ] Owner approval to start Phase 06.

Details: [BUSINESS_RULES.md](BUSINESS_RULES.md) § 4,
[NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md), [OCCURRENCE_WORKFLOW.md](OCCURRENCE_WORKFLOW.md).

## Phase 06 — Supervision dashboard, final UX refinement, security hardening & production readiness — **done, awaiting approval**

**Delivered**: supervision dashboard for ADM and coordinators with TODOS ([DASHBOARD.md](DASHBOARD.md));
occurrence detail hierarchy (large category with dot, observation as primary card); public form
with one orange information box and no category hints; environment guidance permanently retired;
security/privacy audit with fixes ([SECURITY_AUDIT.md](SECURITY_AUDIT.md)); push retry scheduler;
staff upload cleanup; dashboard lazy-loaded; production-readiness and deployment preparation
([PRODUCTION_READINESS.md](PRODUCTION_READINESS.md)); real screenshots in `screenshots/phase-06/`.
**Not done (needs owner approval)**: domain D-01, hosting D-02, Supabase project D-03, email D-04,
VAPID subject D-05, staging, real-device push verification, production QR Codes, deployment.
**Still deferred**: `app_settings` / admin configuration UI and the audit-log viewer (sidebar items
"Auditoria" and "Configurações" remain "Em breve"); overdue rule (owner decision).

## Phase 06.1 — Demonstration environment & interface review — **done, awaiting owner review**

**Delivered**: local demo environment with role selection and fictional data
([DEMO_ENVIRONMENT.md](DEMO_ENVIRONMENT.md)); dashboard reduced to three summary indicators;
responsive review on iPad/desktop/phone (no overflow found on the reviewed screens); demo and
guard tests; screenshots in `screenshots/phase-06.1/`.
**Not done (needs owner approval)**: a remote preview (needs staging/hosting accounts, or an
access-controlled tunnel); everything listed under Phase 06 "Not done".

## Phase 07 — Structure, hierarchy and functional audit — **done** (report only, no code)

## Phase 08 — Condominium structure correction & hierarchy — **done, awaiting owner review**

**Delivered**: corrected structure model (one fixed TÉRREO, garages only below it as
GARAGEM -1…-N, floors 1º…nº gap-free, several independent named leisure areas); sectioned editor
with drag, touch and keyboard reordering inside each section; server-side enforcement and
optimistic concurrency (`structure_version`, `ZP409`); strict level → environment hierarchy
(required parent, optional children created by the ADM, names unique per parent); safe data
migration `20261209100000` (ids, FKs, QR tokens, audit and snapshots preserved; refuses
ambiguous data); original vs current occurrence location in detail, cards, notifications and
dashboard; "PARENT → CHILD" labels in pt-BR/en/es; CI fixes (logout race in `auth.spec.ts`,
demo suite isolated on a reset CI database). Tests: pgTAP `06_phase08`, E2E `phase08.spec.ts`.
Screenshots: `screenshots/phase-08/`.
**Not done**: reprinting of existing QR labels after structure changes (manual, see
[QR_CODE_SYSTEM.md § 4](QR_CODE_SYSTEM.md)); deployment (still deferred).

**Next recommended phase**: owner review of Phase 08, then the deferred deployment decisions
(staging environment, domain, VAPID keys, e-mail provider) before any production QR Code.

### Earlier Phase 06 proposal (kept for reference)

#### Phase 06 — Administration, audit views, hardening, domain selection & release readiness (proposed)

**Depends on**: 05.
**Scope**: `app_settings` and admin configuration UI; audit-log and history viewers; operational
reports (scope to be defined); security review (RLS review of every table, dependency audit,
headers/CSP); performance (indexes, pagination); accessibility; data retention jobs (submission
attempts, media); **deployment decisions D-01 (production domain), D-02, D-03 and D-04**; staging and
production setup; production QR Code generation **only after D-01**; backup/restore and
deployment runbooks. Deployment only with explicit owner approval.
**Acceptance criteria**
- Security checklist complete with evidence; no high-severity findings open.
- E2E tests for critical journeys across the three sides.
- The production domain is recorded as decided before any production QR Code is generated.
- A documented, owner-approved deployment procedure.
- **Visual review:** real screenshots of the configuration, audit and report screens (desktop +
  mobile), and a final visual pass of all main screens against DESIGN_SYSTEM.md.
