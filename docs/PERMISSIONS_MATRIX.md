# Zap Pro Connect — Permissions Matrix

> All rules here are enforced in the database (RLS, grants, triggers, SECURITY DEFINER functions)
> or in Edge Functions that re-check the caller in the database. The frontend only hides what the
> user cannot do. Legend: ✅ allowed · 🔸 allowed within condominium scope · ❌ denied ·
> ❔ open decision (see [PRODUCT_SPECIFICATION.md § 10.2](PRODUCT_SPECIFICATION.md#102-still-open)). Status column: **I** implemented (Phase 01), **P** planned.

## 1. Actors

| Actor | Definition (database) |
|---|---|
| ADM | `profiles.role = 'admin'` (scope always `all`) |
| General coordinator | `role = 'coordinator' and condominium_scope = 'all'` |
| Assigned coordinator | `role = 'coordinator' and condominium_scope = 'assigned'` |
| Field supervisor (encarregado) | `role = 'supervisor'` (scope always `assigned`) |
| Resident | No account. Postgres role `anon` is **never** used to reach tables; only public Edge Functions. |
| Deactivated staff | `is_active = false` — denied everything except reading their own profile row. |

"Within condominium scope" (🔸) = `private.can_access_condominium(condominium_id)`:
scope `all` ⇒ every condominium, including ones created later; scope `assigned` ⇒ only rows in
`user_condominiums`.

## 2. Matrix

| Resource / action | ADM | General coord. | Assigned coord. | Supervisor | Resident | Status |
|---|---|---|---|---|---|---|
| **Profiles** — read own | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Profiles — read others | ✅ | ❔ (Q-P12) | ❔ | ❔ | ❌ | I (currently ❌ for non-admins) |
| Profiles — edit own name/phone | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Profiles — change own interface language (BR-52) | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Profiles — change another user's interface language | ❌ | ❌ | ❌ | ❌ | ❌ | I |
| Administration area of the app (`/admin`) | ✅ | ❌ (access denied) | ❌ | ❌ | ❌ | I (UX; data protected by RLS) |
| Profiles — change role / scope / active | ✅ (not the last active admin) | ❌ | ❌ | ❌ | ❌ | I |
| Profiles — change email | via `admin-users` only | ❌ | ❌ | ❌ | ❌ | I (no client grant) / P (function) |
| Staff users — create / deactivate / revoke sessions | ✅ via `admin-users` | ❌ | ❌ | ❌ | ❌ | P |
| **Condominiums** — read | ✅ all | ✅ all (dynamic) | 🔸 | 🔸 | ❌ | I |
| Condominiums — create / edit / archive | ✅ | ❌ | ❌ | ❌ | ❌ | I |
| **Condominium assignments** — read own | ✅ | ✅ | ✅ | ✅ | ❌ | I |
| Condominium assignments — read all / manage | ✅ | ❌ | ❌ | ❌ | ❌ | I |
| **Towers / floors / environments** — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| Towers / floors / environments — manage | ✅ | ❌ | ❌ | ❌ | ❌ | P |
| **QR templates & versions** — read | ✅ | ❔ | ❔ | ❔ | ❌ | P |
| QR templates — create / publish (choose apply mode) | ✅ | ❌ | ❌ | ❌ | ❌ | P |
| **QR Codes** — read / print | ✅ | 🔸 ❔ | 🔸 ❔ | ❌ ❔ | ❌ | P |
| QR Codes — create / deactivate | ✅ | ❌ | ❌ | ❌ | ❌ | P |
| **Public form** — load by token | — | — | — | — | ✅ (rate-limited, active QR only) | P |
| **Manifestation** — submit (one of 4 categories, optional observation; receives a protocol) | — | — | — | — | ✅ anonymous, via Edge Function | P |
| Manifestations — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| **Occurrences** — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| Occurrence — coordinator flow (CIENTE → MONITORAMENTO → CONCLUSÃO VALIDADA) | ❔ (Q-P16) | ✅ | 🔸 | ❌ | ❌ | P (BR-31) |
| Occurrence — supervisor ASSUMIDO (no CIENTE needed, BR-41) | ❔ (Q-P16) | ❔ (Q-P16) | ❔ (Q-P16) | 🔸 | ❌ | P |
| Occurrence — supervisor EXECUÇÃO → CONCLUÍDO (EXECUÇÃO only after CIENTE, BR-12) | ❔ (Q-P16) | ❔ (Q-P16) | ❔ (Q-P16) | 🔸 (exclusivity after ASSUMIDO: Q-P5) | ❌ | P |
| Occurrence — comment / attach media | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| Occurrence — reopen (supervisor flow returns to EXECUÇÃO, BR-30) | ❔ (Q-P16) | ✅ | 🔸 | ❌ | ❌ | P (BR-32, confirmed: coordinator) |
| Occurrence — delete | ❌ (never) | ❌ | ❌ | ❌ | ❌ | P |
| **Occurrence history** (`occurrence_events`) — read | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| **Attachments** — read (signed URL) | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| Attachments — upload with own submission (optional photo or video, BR-37) | — | — | — | — | ✅ via signed upload URL | P |
| **Notifications** — receive (only for accessible condominiums, BR-47) / read / mark read own | ✅ | ✅ | 🔸 | 🔸 | ❌ | P |
| **Push subscriptions** — enable / disable own (permission requested on access, BR-49) | ✅ | ✅ | ✅ | ✅ | ❌ (never asked) | P |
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

Verified in Phase 01 with behavioural SQL tests. Since Phase 02 they are permanent regression tests:
`supabase/tests/database/01_access_control.test.sql` (pgTAP, every role including anon and
deactivated users), plus end-to-end tests that call PostgREST directly with each user's JWT
(`web/e2e/auth.spec.ts`). See [AUTHENTICATION.md](AUTHENTICATION.md).
