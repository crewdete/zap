# Zap Pro Connect — Development Roadmap

> The project is delivered through **six development prompts (phases)**. Only the Phase 01 prompt
> has been provided so far. The scope of Phases 02–06 below is a **[RECOMMENDED] proposal** derived
> from the confirmed requirements and the dependency order of the architecture. When each real
> prompt arrives it is authoritative; update this file to match it.
>
> Rules for every phase: inspect before modifying; no work from later phases; forward-only
> migrations with RLS + tests; update docs and [CHANGELOG.md](CHANGELOG.md) in the same change;
> never claim completion without evidence; stop and wait for explicit approval at the end.

## Dependency graph

```
01 Foundation ──► 02 App shell, auth, admin core ──► 03 QR Codes & public form ──► 04 Occurrence workflow ──► 05 Notifications ──► 06 Hardening & release
```

---

## Phase 01 — Repository audit, technical architecture & project foundation — **current**

**Scope**: audit; architecture; database design; security architecture; permanent docs;
foundational migrations only (identity, tenancy, access helpers, audit log); local Supabase config.
**Out of scope**: any UI, workflows, QR generation, notifications, uploads, deployment.
**Acceptance criteria**
- [x] Audit report produced.
- [x] All documents in `docs/` exist, are consistent, and separate confirmed / recommended / open.
- [x] Foundational migrations apply cleanly on a fresh database.
- [x] RLS behaviour of implemented tables verified for every role, including anon and deactivated users.
- [x] No secrets committed; no unrelated files modified.
- [ ] Owner approval of open decisions required before Phase 02 (ADR-002 frontend stack, Q-P1…Q-P12 as applicable).

## Phase 02 — Application shell, authentication & administrative core (proposed)

**Depends on**: 01 + approval of ADR-002.
**Scope**: scaffold frontend (React + Vite + TS, lint/format/test tooling, CI); typed Supabase client;
login / logout / password reset; role-based layouts and route guards; `admin-users` Edge Function
(create, edit, deactivate with session revocation, reset); first-admin bootstrap procedure;
admin management of condominiums, assignments, towers, floors, environments (migrations for
`towers`, `floors`, `environments`); pgTAP test suite in CI (port the Phase 01 behavioural tests).
**Acceptance criteria**
- Admin can create each type of staff user and assign condominiums; changes enforced by RLS (pgTAP).
- Deactivated users are signed out and cannot read data.
- Responsive layouts verified on mobile, tablet and desktop widths.
- Build, lint, typecheck, unit tests and DB tests pass in CI.

## Phase 03 — QR Code system & public resident form (proposed)

**Depends on**: 02 (environments).
**Scope**: `qr_templates`, `qr_template_versions`, `qr_codes`, `manifestations`,
`public_submission_attempts`; template editor and publish flow with apply mode (BR-10); QR Code
creation, deactivation, rendering and printing; public `/q/:token` route; `public-form` and
`submit-manifestation` Edge Functions with validation and anti-abuse controls.
Occurrence creation stub is **not** part of this phase unless the owner merges 03 and 04 —
proposed: manifestation insert also creates the occurrence once Phase 04 tables exist.
**Acceptance criteria**
- Publishing with `all_existing` vs `new_only` behaves as specified (DB tests).
- Unknown/inactive tokens return a generic response; ids never leak.
- Rate limits demonstrably reject floods; anon has no table access.
- Production domain decided before printing (Q-P10).

## Phase 04 — Operational occurrences & workflows (proposed)

**Depends on**: 03.
**Scope**: status lookups and transitions (after Q-P4 confirmation); `occurrences`,
`occurrence_events`, `attachments`; workflow RPCs (coordinator flow, supervisor flow, reopen,
comments); Storage buckets and policies; staff upload of photos/videos (and resident uploads if
approved); occurrence lists and detail views for coordinators and supervisors; admin views.
**Acceptance criteria**
- Supervisor execution impossible before coordinator acknowledgment (DB-level test).
- Closure only when both flows are final; reopen preserves all history (DB tests).
- Every action produces `occurrence_events` and `audit_log` rows.
- Media accessible only to staff with condominium access, via signed URLs.

## Phase 05 — Notifications: internal, Realtime & Web Push (proposed)

**Depends on**: 04.
**Scope**: `notifications`, `push_subscriptions`, `push_deliveries`; server-side fan-out;
Realtime inbox; Service Worker; subscription management; `dispatch-push` Edge Function with VAPID;
installable PWA manifest.
**Acceptance criteria**
- Recipients never include users without access to the condominium (DB tests).
- Push works on desktop Chrome/Firefox/Edge, Android Chrome and installed iOS PWA; expired
  subscriptions are pruned.
- Inbox updates live without reload.

## Phase 06 — Administration, audit views, hardening & release readiness (proposed)

**Depends on**: 05.
**Scope**: `app_settings` and admin configuration UI; audit-log and history viewers; operational
reports (scope to be defined); security review (RLS review of every table, dependency audit,
headers/CSP); performance (indexes, pagination); accessibility; data retention jobs (submission
attempts, media); backup/restore and deployment runbooks; staging/production setup with owner approval.
**Acceptance criteria**
- Security checklist complete with evidence; no high-severity findings open.
- E2E tests for critical journeys across the three sides.
- Documented, owner-approved deployment procedure (deployment itself only with explicit approval).
