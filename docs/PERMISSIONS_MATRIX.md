# Zap Pro Connect — Permissions Matrix

> All rules here are enforced in the database (RLS, grants, triggers, SECURITY DEFINER functions)
> or in Edge Functions that re-check the caller in the database. The frontend only hides what the
> user cannot do. Legend: ✅ allowed · 🔸 allowed within condominium scope · ❌ denied ·
> ❔ open decision (see [PRODUCT_SPECIFICATION.md § 10.2](PRODUCT_SPECIFICATION.md#102-still-open)). Status column: **I** implemented (Phase 01–05), **P** planned.

## 1. Actors

| Actor | Definition (database) |
|---|---|
| ADM | `profiles.role = 'admin'` (scope always `all`) |
| General coordinator | `role = 'coordinator' and condominium_scope = 'all'` |
| Assigned coordinator | `role = 'coordinator' and condominium_scope = 'assigned'` |
| Field supervisor (encarregado) | `role = 'supervisor'`, scope `assigned` **or `all` (TODOS)** since Phase 04 (BR-02). An encarregado with TODOS has the 🔸 rights of the supervisor column on every condominium, including future ones. |
| Resident | No account. Postgres role `anon` is **never** used to reach tables; only public Edge Functions. |
| Suspended staff (Phase 03, BR-53) | `is_active = true and suspended_at is not null` — denied everything; existing sessions deleted, Auth sign-in banned. |
| Deactivated staff | `is_active = false` — denied everything; existing sessions deleted, Auth sign-in banned (Phase 03, BR-54). |
| Session no longer valid (Phase 03, BR-54) | JWT whose `session_id` is not in `auth.sessions` (signed out, revoked, suspended, deactivated) — every helper returns "no user", so RLS denies all rows even while the token has not expired. |

"Within condominium scope" (🔸) = `private.can_access_condominium(condominium_id)`:
scope `all` (TODOS) ⇒ every condominium, including ones created later; scope `assigned` ⇒ only rows in
`user_condominiums`. The two are mutually exclusive (BR-62).

## 2. Matrix

| Resource / action | ADM | General coord. | Assigned coord. | Supervisor | Resident | Status |
|---|---|---|---|---|---|---|
| **Profiles** — read own | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Profiles — read others | ✅ | ❔ (Q-P12) | ❔ | ❔ | ❌ | I (currently ❌ for non-admins) |
| Profiles — edit own name/phone | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Profiles — change own interface language (BR-52) | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Profiles — change another user's interface language | ❌ | ❌ | ❌ | ❌ | ❌ | I |
| Administration area of the app (`/admin`) | ✅ | ❌ (access denied) | ❌ | ❌ | ❌ | I (UX; data protected by RLS) |
| Profiles — change role / scope / assignments / status | ✅ others only (BR-55; not the last active admin, BR-18) | ❌ | ❌ | ❌ | ❌ | I |
| Profiles — change own role / scope / assignments / status | ❌ (BR-55, admins included) | ❌ | ❌ | ❌ | ❌ | I |
| Profiles — change username | ✅ (others) | ❌ | ❌ | ❌ | ❌ | I |
| Staff users — create account (ADM, COORDENADOR, ENCARREGADO) | ✅ via `admin-users` | ❌ | ❌ | ❌ | ❌ | I |
| Staff users — generate a new password | ✅ others only, via `admin-users` | ❌ | ❌ | ❌ | ❌ | I |
| Staff users — suspend / deactivate / reactivate / end sessions | ✅ others only | ❌ | ❌ | ❌ | ❌ | I |
| Staff users — read sign-in status | ✅ (`admin_staff_auth_status`) | ❌ (empty result) | ❌ | ❌ | ❌ | I |
| **Condominiums** — read | ✅ all | ✅ all (dynamic) | 🔸 | 🔸 | ❌ | I |
| Condominiums — create / edit / archive | ✅ | ❌ | ❌ | ❌ | ❌ | I |
| **Condominium assignments** — read own | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Condominium assignments — read all / manage | ✅ | ❌ | ❌ | ❌ | ❌ | I |
| **Environments** — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | I |
| Environments — create / edit / order / archive | ✅ (Phase 08: always under a parent level; children created only by ADM) | ❌ | ❌ | ❌ | ❌ | I |
| **Building structure** (levels, `condominium_level_labels`) — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | I (Phase 04) |
| Building structure — create / reorder / remove (archive) | ✅ (`admin_create_condominium`, `admin_save_condominium_structure` with `p_expected_version`) | ❌ | ❌ | ❌ | ❌ | I (Phase 04; Phase 08) |
| Occurrence location (`occurrence_locations`: current, plus the stored original snapshot) — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | I (Phase 08; same RLS as occurrences) |
| Towers | — | — | — | — | — | not modelled (BR-57) |
| **QR templates (retired, Phase 04)** — read history | ✅ | ❌ | ❌ | ❌ | ❌ | I (read-only history) |
| QR templates — create / new version / link environments / change a QR Code's template | ❌ (nobody: RPCs and writes revoked) | ❌ | ❌ | ❌ | ❌ | I (Phase 04) |
| **QR Codes** — read / download / share | ✅ | ❌ | ❌ | ❌ | ❌ | I (admin-only; staff access is an open question) |
| QR Codes — create / edit label / deactivate / reactivate | ✅ | ❌ | ❌ | ❌ | ❌ | I |
| QR Codes — delete, or change token / condominium / environment | ❌ (nobody) | ❌ | ❌ | ❌ | ❌ | I (BR-08, BR-59) |
| **Fixed categories** (`manifestation_categories()`) — read | ✅ | ✅ | ✅ | ✅ | ✅ through the public form only | I |
| Fixed categories — create / rename / remove | ❌ (nobody) | ❌ | ❌ | ❌ | ❌ | I (BR-35) |
| **Public form** — load by token | — | — | — | — | ✅ (`public-form` Edge Function; rate-limited; active QR, environment and condominium only) | I (Phase 04) |
| **Manifestation** — submit (one of 4 categories, optional observation and photos/video; receives a protocol) | — | — | — | — | ✅ anonymous, via the Edge Function only (no table, RPC or storage access) | I (Phase 04) |
| Manifestations & attachment rows — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | I (RLS, Phase 04; UI in Phase 05) |
| Manifestations — update / delete | ❌ (nobody: immutable, triggers) | ❌ | ❌ | ❌ | ❌ | I (Phase 04) |
| Resident attachment files — open | ✅ | ✅ | 🔸 | 🔸 | ❌ | I (Phase 05: signed URL, 5 min, via `occurrence-media` after an RLS check; no storage policies) |
| **Occurrences** — read (cards, list, detail) | ✅ | ✅ | 🔸 | 🔸 | ❌ | I (Phase 05) |
| Occurrence — coordinator flow (CIENTE → MONITORAMENTO → CONCLUSÃO VALIDADA) | ❌ read-only (BR-74) | ✅ | 🔸 | ❌ | ❌ | I (BR-31) |
| Occurrence — ASSUMIDO (no CIENTE needed, BR-41) | ❌ | ❌ (BR-74) | ❌ | 🔸 | ❌ | I |
| Occurrence — EXECUÇÃO (only after CIENTE, BR-12) → CONCLUÍDO | ❌ | ❌ | ❌ | 🔸 only the encarregado who assumed (BR-73) | ❌ | I |
| Occurrence — observation / intervention | ✅ (BR-74) | ✅ | 🔸 | 🔸 only the assignee | ❌ | I |
| Occurrence — staff evidence upload (EXECUÇÃO and completion) | ❌ | ❌ | ❌ | 🔸 only the assignee, only in EXECUÇÃO (BR-76, BR-77) | ❌ | I |
| Occurrence — reopen (reason required; after CONCLUÍDO; → EXECUÇÃO / MONITORAMENTO, BR-71) | ❌ | ✅ | 🔸 | ❌ | ❌ | I (BR-32) |
| Occurrence — transfer to another encarregado | ❌ (not in this phase, BR-73) | ❌ | ❌ | ❌ | ❌ | — |
| Occurrence / history / evidence — update or delete | ❌ (never; append-only) | ❌ | ❌ | ❌ | ❌ | I |
| **Occurrence history** (`occurrence_events`) — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | I |
| **Staff evidence files** — open (signed URL, 5 min) | ✅ | ✅ | 🔸 | 🔸 | ❌ | I |
| **Notifications** — receive (owner matrix BR-46; only accessible condominiums, BR-47) / read / mark read own | ✅ | ✅ | 🔸 | 🔸 | ❌ | I |
| **Push subscriptions** — enable / disable own (opt-in card after login, BR-49) | ✅ | ✅ | ✅ | ✅ | ❌ (never asked) | I |
| **Supervision dashboard** (`/admin/dashboard`, `/app/dashboard`; `dashboard_*` functions) | ✅ | ✅ | ❌ (refused, `42501`) | ❌ | ❌ | I (Phase 06, BR-84) |
| Environment guidance (`resident_guidance`, retired) — read / write | ❌ | ❌ | ❌ | ❌ | ❌ | I (Phase 06, BR-83) |
| Staff names in history / dashboard (BR-81) | ✅ | ✅ | 🔸 | 🔸 | ❌ | I (names only) |
| **Audit log** — read | ✅ | ❌ | ❌ | ❌ | ❌ | I |
| Audit log — modify / delete | ❌ (nobody, incl. `service_role`) | ❌ | ❌ | ❌ | ❌ | I |
| **Admin configuration** — read | ✅ | ❔ | ❔ | ❔ | ❌ | P |
| Admin configuration — write | ✅ | ❌ | ❌ | ❌ | ❌ | P |

## 3. Enforcement map (implemented)

| Mechanism | Where |
|---|---|
| `private.is_admin()`, `private.can_access_condominium()`, `private.accessible_condominium_ids()`, `private.is_active_staff()`, `private.has_all_condominiums()`, `private.current_app_role()` | `20261204120100_identity_and_tenancy.sql` |
| RLS policies on `profiles`, `condominiums`, `user_condominiums` | same |
| Column-level UPDATE grant on `profiles` + `profiles_guard_update` trigger | same |
| `profiles_protect_last_admin`, `user_condominiums_validate` | same |
| No `anon` grants; `private` schema not usable by `anon` | migrations 0001–0003 |
| `audit_log` admin-only SELECT; no write privileges for API roles; immutability triggers | `20261204120200_audit_log.sql` |
| `preferred_locale` column grant + `profiles_guard_locale` trigger | `20261204190000_profiles_preferred_locale.sql` |
| `private.current_session_is_valid()`, `private.effective_user_id()` (session + suspension check inside every helper above); `profiles_revoke_sessions`; BR-56 constraint triggers; self-change refusal in `profiles_guard_update`; RPCs `admin_create_staff_profile`, `admin_set_staff_access`, `admin_set_staff_status`, `admin_revoke_staff_sessions`, `admin_staff_auth_status` | `20261205100000_staff_status_and_session_revocation.sql` |
| `environments` RLS + column grants + `environments_guard`; unique condominium name+address | `20261205100100_environments.sql` |
| Admin-only RLS on `qr_templates`, `qr_template_versions`, `qr_template_environments`, `qr_codes`; insert-only versions; `qr_codes_guard`; composite FKs; RPCs `admin_create_template`, `admin_save_template_version`, `admin_set_qr_code_template` | `20261205100200_qr_templates_and_codes.sql` |
| Phase 04: TODOS for supervisors + `check_staff_assignments` (BR-62); template RPCs/writes revoked, `qr_codes_guard` freezes historical template references | `20261206100000_fixed_form_and_staff_scope.sql` |
| Phase 04: `condominium_levels` RLS (read in scope, no client writes), guard and deferred validation triggers, `admin_create_condominium`, `admin_save_condominium_structure`, `environments.level_id` checks | `20261206100100_condominium_structure.sql` |
| Phase 04: `manifestations` / `manifestation_attachments` RLS (read in scope), immutability triggers, private bucket, `public_form_*` functions executable by `service_role` only, rate-limit ledger | `20261206100200_public_form.sql` |
| Phase 08: structure constraints, `structure_version` guard, row-locked save with stale-version refusal (`ZP409`), required `environments.level_id`, `environments_guard`, `occurrence_locations` (security_invoker, `authenticated` only) | `20261209100000_structure_hierarchy.sql` |
| `public-form` Edge Function (no session; token-only resolution; signature checks; safe errors) | `supabase/functions/public-form/index.ts` |
| Phase 05: `occurrences`, `occurrence_events`, `occurrence_attachments`, `notifications`, `push_subscriptions` RLS (read in scope / own rows), no client writes, append-only triggers, `occurrence_*` workflow functions (role, scope, assignee and state checks), private bucket `occurrence-evidence`, service-only push functions | `20261207100000_occurrences.sql` |
| `occurrence-media` Edge Function (user JWT for every permission check; signed URLs only after RLS allows the row; content-signature verification) and `dispatch-push` (database-held secret; endpoint allowlist) | `supabase/functions/occurrence-media/`, `supabase/functions/dispatch-push/` |
| `admin-users` Edge Function (service role kept server-side; caller re-checked with `is_admin` through the caller's own JWT; Auth create user, set password, ban/unban) | `supabase/functions/admin-users/index.ts` |

Verified in Phase 01 with behavioural SQL tests. Since Phase 02 they are permanent regression tests:
`supabase/tests/database/01_access_control.test.sql` (pgTAP, every role including anon and
deactivated users), plus end-to-end tests that call PostgREST directly with each user's JWT
(`web/e2e/auth.spec.ts`). Phase 03 added `supabase/tests/database/02_management.test.sql` and
`web/e2e/admin.spec.ts` (revocation with a still-valid JWT, self-change refusal, isolation). Phase 04
added `supabase/tests/database/03_phase04.test.sql` and `web/e2e/phase04.spec.ts` (TODOS, structure
rules, anonymous submission, no public read, RLS on manifestations). Phase 05 added
`supabase/tests/database/04_phase05.test.sql` and `web/e2e/phase05.spec.ts` (both flows, API bypass
attempts, cross-condominium isolation, signed URLs, push). See [AUTHENTICATION.md](AUTHENTICATION.md).
