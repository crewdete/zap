# Zap Pro Connect — Database Schema

> **Implemented** = exists in `supabase/migrations/` (Phases 01–03).
> **Planned (Phase N)** = designed here, *not* migrated yet. Planned designs may change when the
> open questions in [PRODUCT_SPECIFICATION.md § 10](PRODUCT_SPECIFICATION.md#10-open-and-resolved-questions)
> are answered; update this document in the same change as the migration.
>
> Conventions: [TECHNICAL_ARCHITECTURE.md § 8](TECHNICAL_ARCHITECTURE.md#8-cross-cutting-conventions).
> Access rules summarized here are detailed in [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md).

## 0. Overview

| # | Table | Purpose | Status |
|---|---|---|---|
| 1 | `profiles` | Staff profile, role, condominium scope, active flag | **Implemented** |
| 2 | `condominiums` | Tenant boundary | **Implemented** |
| 3 | `user_condominiums` | Explicit condominium assignments | **Implemented** |
| 4 | `audit_log` | Append-only technical change journal | **Implemented** |
| 5 | `towers` | — | **Not modelled** (owner decision, Phase 03, BR-57) |
| 6 | `floors` | — | **Not modelled** (owner decision, Phase 03, BR-57) |
| 7 | `environments` | Concrete place identified by QR Codes | **Implemented** (03) |
| 8 | `qr_templates` | Reusable form template | **Implemented** (03) |
| 9 | `qr_template_versions` | Immutable template snapshots | **Implemented** (03) |
| 9a | `qr_template_environments` | Which templates may be used in which environment | **Implemented** (03) |
| 10 | `qr_codes` | Permanent QR Code instances | **Implemented** (03) |
| 11 | `manifestations` | Anonymous resident submissions | Planned (04) |
| 12 | `public_submission_attempts` | Rate-limit / abuse ledger (service-role only) | Planned (04) |
| 13 | `coordinator_statuses` | Lookup: coordinator flow states | Planned (04) |
| 14 | `supervisor_statuses` | Lookup: supervisor (encarregado) flow states | Planned (04) |
| 15 | `occurrence_status_transitions` | Allowed transitions per flow and role | Planned (04) |
| 16 | `occurrences` | Operational occurrence with two status flows | Planned (04) |
| 17 | `occurrence_events` | Append-only domain history (incl. across reopen cycles) | Planned (04) |
| 18 | `attachments` | Metadata of photos/videos in Storage | Planned (04) |
| 19 | `notifications` | Internal per-user notifications | Planned (05) |
| 20 | `push_subscriptions` | Web Push endpoints per user/device | Planned (05) |
| 21 | `push_deliveries` | Outbox for push sending | Planned (05) |
| 22 | `app_settings` | Administrative configuration (key/value) | Planned (06; earlier if needed) |

Enums (implemented): `app_role ('admin','coordinator','supervisor')`, `condominium_scope ('all','assigned')`.
Enum (**implemented** in Phase 03, values confirmed in Phase 01.1): `manifestation_category ('cleaning_reinforcement',
'caretaking_attention', 'improvement_suggestion', 'compliment')`, labelled respectively SOLICITAR REFORÇO NA
LIMPEZA, SOLICITAR ATENÇÃO NA ZELADORIA, SUGERIR UMA MELHORIA, REGISTRAR UM ELOGIO (BR-35). An enum is
appropriate here because the four categories are fixed by the owner and are not editable by templates.
`public.manifestation_categories()` returns code, fixed label and order (readable by staff).

```mermaid
erDiagram
    auth_users ||--|| profiles : "id"
    profiles ||--o{ user_condominiums : assigned
    condominiums ||--o{ user_condominiums : ""
    condominiums ||--o{ environments : ""
    qr_templates ||--o{ qr_template_versions : ""
    qr_templates ||--o{ qr_template_environments : "linked to"
    environments ||--o{ qr_template_environments : ""
    qr_template_environments ||--o{ qr_codes : "template must be linked"
    environments ||--o{ qr_codes : identifies
    qr_template_versions ||--o{ qr_codes : "pinned version"
    qr_codes ||--o{ manifestations : ""
    manifestations ||--|| occurrences : creates
    occurrences ||--o{ occurrence_events : history
    occurrences ||--o{ attachments : ""
    occurrences ||--o{ notifications : ""
    profiles ||--o{ notifications : recipient
    profiles ||--o{ push_subscriptions : ""
    push_subscriptions ||--o{ push_deliveries : ""
    notifications ||--o{ push_deliveries : ""
```

---

## 1. `profiles` — **Implemented** (`20261204120100`)

**Purpose**: one row per staff user. Residents never have profiles.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid **PK**, FK → `auth.users(id)` `on delete restrict` | Auth user cannot be deleted while a profile exists (preserves attribution). |
| `full_name` | text not null | 1–200 chars (trimmed). |
| `email` | text not null | Copy of auth email for admin listing; unique on `lower(email)`; changed only server-side. |
| `phone` | text null | ≤ 40 chars. |
| `role` | `app_role` not null | |
| `condominium_scope` | `condominium_scope` not null | Defaulted by trigger: admin/coordinator → `all`, supervisor → `assigned`. |
| `is_active` | boolean not null default true | |
| `deactivated_at` | timestamptz null | |
| `preferred_locale` | text not null default `'pt-BR'` | Interface language: `pt-BR`, `en` or `es` (BR-51, BR-52). Added in `20261204190000`. |
| `suspended_at` | timestamptz null | Phase 03 (BR-53). Set ⇒ temporarily blocked; only while `is_active`. |
| `suspension_reason` | text null | Required (1–500 chars) exactly when `suspended_at` is set. |
| `sessions_revoked_at` | timestamptz null | Phase 03 (BR-54). Last forced sign-out; setting it deletes the user's Auth sessions. |
| `created_at`, `updated_at` | timestamptz | `updated_at` via trigger. |
| `created_by` | uuid FK → `profiles(id)` `on delete set null` | |

**Constraints**: `profiles_scope_matches_role` — admin ⇒ `all`; supervisor ⇒ `assigned`;
coordinator ⇒ either. `profiles_deactivation_consistent` — `is_active = (deactivated_at is null)`.
`profiles_preferred_locale_check` — `preferred_locale in ('pt-BR', 'en', 'es')`.
`profiles_suspension_reason_required`, `profiles_suspension_only_when_active` (Phase 03).
**Indexes**: PK; unique `lower(email)`; partial `(role) where is_active`.
**Triggers**: `profiles_apply_defaults` (BR-03), `profiles_set_updated_at`,
`profiles_guard_update` (non-admins may change only `full_name`, `phone`, `preferred_locale`), `profiles_protect_last_admin` (BR-18),
`profiles_guard_locale` (only the user changes their own `preferred_locale`, admins included; BR-52), `profiles_audit`.
Phase 03: `profiles_guard_update` also refuses self-changes of role/scope/status/sessions (BR-55);
`profiles_revoke_sessions` deletes `auth.sessions`/refresh tokens on suspension, deactivation or
`sessions_revoked_at` (BR-54); deferred constraint trigger `profiles_require_assignments` (BR-56).
**Access**: SELECT own row or admin. UPDATE own row (active users; restricted columns) or admin.
No DELETE. Since Phase 03, INSERT is admin-only through `admin_create_staff_profile`, called by
the `admin-users` Edge Function after it creates the Auth user by invitation (BR-60).
Column grant for `authenticated` excludes `id`, `email`, `created_*`; UPDATE on
`preferred_locale` is granted (Phase 02).

## 2. `condominiums` — **Implemented** (`20261204120100`)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid **PK** default `gen_random_uuid()` | |
| `name` | text not null | 1–200 chars. |
| `address` | text null | ≤ 500 chars. Structured address fields are OPEN. |
| `is_active` | boolean not null default true | |
| `archived_at` | timestamptz null | Check: `is_active = (archived_at is null)`. |
| `created_at`, `updated_at`, `created_by` | | |

**Indexes**: PK; partial `(name) where is_active`.
**Access**: SELECT where `private.can_access_condominium(id)`; INSERT/UPDATE admin only; no DELETE (archive).

## 3. `user_condominiums` — **Implemented** (`20261204120100`)

| Column | Type | Notes |
|---|---|---|
| `user_id` | uuid FK → `profiles` `on delete cascade` | **PK part** |
| `condominium_id` | uuid FK → `condominiums` `on delete cascade` | **PK part** |
| `created_at`, `created_by` | | |

**PK** `(user_id, condominium_id)`; index `(condominium_id)`.
Effective only when the user's scope is `assigned`; ignored (retained) when `all` (BR-21).
Trigger rejects assignments to admins (BR-20). Cascades never fire in practice because parents are
never deleted.
**Access**: SELECT own rows (active users) or admin; INSERT/DELETE admin; no UPDATE.

## 4. `audit_log` — **Implemented** (`20261204120200`)

| Column | Type | Notes |
|---|---|---|
| `id` | bigint identity **PK** | |
| `occurred_at` | timestamptz default now() | |
| `actor_id` | uuid null | `auth.uid()`; **no FK** by design. |
| `actor_app_role` | `app_role` null | Snapshot at time of change. |
| `request_role` | text not null | JWT role (`authenticated`, `service_role`) or DB session role. |
| `action` | text | `insert` / `update` / `delete`. |
| `table_name` | text not null | |
| `record_id` | text null | Value of the configured id column. |
| `condominium_id` | uuid null | For per-condominium filtering. |
| `old_data`, `new_data` | jsonb | Full row images. |
| `changed_fields` | text[] | For updates. No-op updates are not logged. |

**Indexes**: `(table_name, record_id, occurred_at desc)`, `(condominium_id, occurred_at desc)` partial,
`(actor_id, occurred_at desc)` partial, `(occurred_at desc)`.
**Integrity**: no INSERT/UPDATE/DELETE/TRUNCATE privilege for `anon`, `authenticated`, `service_role`;
BEFORE UPDATE/DELETE/TRUNCATE triggers raise for everyone; rows written only by
`private.audit_row_change()` (SECURITY DEFINER) attached as AFTER trigger:
`audit_row_change(<id column>, <condominium column>)`.
**Access**: SELECT admin only.
**Growth**: partition by month or archive when volume requires (OPEN; not needed initially).

---

## 5–6. `towers`, `floors` — Not modelled

The owner chose a two-level hierarchy, **Condominium → Environment** (Phase 03, BR-57). Where a
place is inside a tower or on a floor, that is written in `environments.location` (free text).
Adding towers/floors later would be an additive migration (nullable FKs on `environments`).

## 7. `environments` — **Implemented** (`20261205100100`)

**Purpose**: the permanent place a QR Code identifies (BR-08, BR-57).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid **PK** | |
| `condominium_id` | uuid not null FK → `condominiums` `on delete restrict` | Immutable (`environments_guard`). |
| `name` | text not null | 1–120 chars; free text; unique per condominium on `lower(btrim(name))`. |
| `location` | text null | ≤ 200 chars, e.g. "Torre B, térreo". |
| `resident_guidance` | text null | ≤ 2,000 chars; environment-specific guidance shown with the template texts (Phase 04 form). Not versioned. |
| `sort_order` | integer not null default 0 | Manual order in the admin list. |
| `is_active`, `archived_at` | | Check `is_active = (archived_at is null)`. |
| `created_at`, `updated_at`, `created_by` | | |

**Constraints/indexes**: unique `(condominium_id, id)` (target of composite FKs); unique name per
condominium; `(condominium_id, sort_order, name)`.
**Triggers**: `environments_guard` (condominium immutable; no new environment in an inactive
condominium), `environments_set_updated_at`, `environments_audit`.
**Access**: SELECT with condominium access; INSERT/UPDATE admin (column grants). No DELETE.

## 8. `qr_templates` — **Implemented** (`20261205100200`)

`id` uuid PK · `name` text 1–120 (unique on `lower(btrim(name))`) · `description` ≤ 500 ·
`current_version_id` (composite FK `(id, current_version_id)` → `qr_template_versions(template_id, id)`,
deferrable) · `is_active`, `archived_at` · timestamps, `created_by`.
Templates are global (not per condominium) so they can be reused everywhere (BR-09).
**Access**: SELECT/UPDATE (name, description, archive) admin only. Created only through
`admin_create_template(name, description, definition)`, which also writes version 1.

## 9. `qr_template_versions` — **Implemented** (`20261205100200`)

`id` uuid PK · `template_id` FK · `version_number` int > 0 (unique per template) · `definition`
jsonb (checked by `private.validate_template_definition`: `schema_version` 1 and only the fixed
text keys with maximum lengths — see [TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md)) ·
`apply_mode` (`initial` | `all_existing` | `new_only`) · `qr_codes_updated` int · `created_at`, `created_by`.
Unique `(template_id, id)`. **Insert-only**: `qr_template_versions_immutable` rejects UPDATE/DELETE
(BR-26). There is no draft state: a saved version is the current version.
**Access**: SELECT admin; written only by `admin_save_template_version(template_id, definition,
apply_mode)` — refuses identical content, and refuses a missing `apply_mode` when QR Codes use the
template (BR-10).

## 9a. `qr_template_environments` — **Implemented** (`20261205100200`)

`template_id` · `environment_id` · `condominium_id` (copied from the environment by trigger) ·
`created_at`, `created_by`. PK `(template_id, environment_id)`; composite FK
`(condominium_id, environment_id)` → `environments`. Validation trigger: the template must be active. **Access**: SELECT/INSERT/DELETE admin; DELETE fails (FK restrict) while a QR Code
uses the link. Audited.

## 10. `qr_codes` — **Implemented** (`20261205100200`)

**Purpose**: permanent physical QR Code. See [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md).

| Column | Notes |
|---|---|
| `id` uuid PK | Internal. |
| `public_token` text unique | 22 URL-safe characters (122 random bits, UUIDv4-based) from `private.new_qr_token()`; immutable; never reused. |
| `condominium_id`, `environment_id` | Copied from the environment by trigger; immutable (BR-08, BR-59). |
| `template_id`, `template_version_id` | Changeable by admin via `admin_set_qr_code_template` or the apply-to-all mode. |
| `label` | ≤ 120 chars, optional (e.g. "Porta norte"). |
| `is_active`, `deactivated_at`, `deactivation_reason` (≤ 500) | Check `is_active = (deactivated_at is null)`. |
| `created_at`, `updated_at`, `created_by` | |

**FKs**: `(condominium_id, environment_id)` → `environments`; `(template_id, environment_id)` →
`qr_template_environments` (a QR Code may only use a template linked to its environment, BR-58);
`(template_id, template_version_id)` → `qr_template_versions`. All `on delete restrict`.
**Triggers**: `qr_codes_guard` (identity immutable; new codes only in active
condominium/environment with active template; defaults to the template's current version),
`qr_codes_set_updated_at`, `qr_codes_audit`.
**Indexes**: unique `public_token`; `(condominium_id, created_at desc)`; `(environment_id)`; `(template_id)`.
**Access**: SELECT/INSERT/UPDATE (label, deactivation) admin only; no DELETE; never readable by
`anon` (the Phase 04 public form will resolve tokens in an Edge Function).

## 11. `manifestations` — Planned (Phase 04)

**Purpose**: what the resident submitted, kept verbatim (anonymous, BR-07).
`id` uuid PK · `protocol` text **unique** not null (generated server-side per submission, BR-38;
format OPEN, Q-P3; never derived from internal ids) · `condominium_id` · `environment_id` ·
`qr_code_id` (all three derived from the QR token, BR-34) · `template_version_id` (version shown to
the resident, BR-24) · `category` `manifestation_category` not null (BR-35) · `observation` text
null (optional, BR-36; server-side length limit, proposed 2,000 characters) · `submitted_at` timestamptz.
**No** name, telephone, apartment, IP address, user agent or other identity columns (BR-07).
Inserted only by a SECURITY DEFINER function called from `submit-manifestation`. Immutable after insert.
Composite FKs to `environments` and `qr_codes` on `condominium_id`.
Indexes: unique `protocol`; `(condominium_id, submitted_at desc)`; `(condominium_id, category)`; `(qr_code_id)`.
Access: SELECT staff with condominium access; no client writes. Any resident status lookup by
protocol (Q-P3) would go through an Edge Function, never through table access.
Optional photo/video (BR-37): stored as an `attachments` row with `source = 'resident'`.

## 12. `public_submission_attempts` — Planned (Phase 04)

**Purpose**: rate limiting and abuse detection without identifying residents.
`id` bigint identity PK · `qr_code_id` null · `fingerprint_hash` text (HMAC-SHA256 of IP with
`IP_HASH_SECRET`) · `outcome` (`accepted` | `rate_limited` | `invalid` | `captcha_failed`) ·
`created_at`.
Indexes: `(fingerprint_hash, created_at)`, `(qr_code_id, created_at)`.
Retention: purge after a short window (proposed 30 days, OPEN) via scheduled job.
Access: **service role only** (RLS enabled with no policies; no grants to `anon`/`authenticated`).
Admin aggregate views may be added later.

## 13–15. Status lookups and transitions — Planned (Phase 04)

`coordinator_statuses` / `supervisor_statuses`: `code` text PK · `label` text (pt-BR, displayed
exactly) · `sort_order` · `is_initial` bool · `is_final` bool · plus
`counts_as_acknowledgment` (coordinator) / `requires_coordinator_acknowledgment` (supervisor).
A partial unique index enforces exactly one `is_initial` per table. Seeded by migration with the
**confirmed** values ([BUSINESS_RULES.md § 4.2](BUSINESS_RULES.md#42-confirmed-status-model)):

| Table | code → label | Flags |
|---|---|---|
| `supervisor_statuses` | `notified` → NOTIFICADO · `assumed` → ASSUMIDO · `in_execution` → EXECUÇÃO · `completed` → CONCLUÍDO | initial: `notified`; final: `completed`; `requires_coordinator_acknowledgment`: `in_execution`, `completed` |
| `coordinator_statuses` | `notified` → NOTIFICADO · `acknowledged` → CIENTE · `monitoring` → MONITORAMENTO · `completion_validated` → CONCLUSÃO VALIDADA | initial: `notified`; final: `completion_validated`; `counts_as_acknowledgment`: `acknowledged`, `monitoring`, `completion_validated` |

`occurrence_status_transitions`: `flow` (`coordinator` | `supervisor`) · `from_code` · `to_code` ·
`allowed_roles app_role[]` · `is_reopen` bool; PK `(flow, from_code, to_code)`. Seeded with the
confirmed transitions, plus the reopen transition supervisor `completed → in_execution` (coordinator
only, BR-30/BR-32). Rows that depend on Q-P13/Q-P16 are added once those questions are answered.
Access: SELECT staff; changed by migration only (statuses are confirmed product rules, not admin configuration).

## 16. `occurrences` — Planned (Phase 04)

`id` uuid PK · `number` bigint identity (display "ZP-000123"; per-condominium numbering is OPEN) ·
`condominium_id` · `environment_id` · `qr_code_id` · `manifestation_id` **unique** (1:1 unless
merging is required, Q-P6; whether every category creates an occurrence is OPEN, Q-P14) · `category`
(copied from the manifestation for filtering) · `coordinator_status` FK → `coordinator_statuses` · `supervisor_status`
FK → `supervisor_statuses` · `cycle` int not null default 1 · `opened_at` · `closed_at` null ·
`assumed_by` uuid null FK → `profiles` (supervisor who registered ASSUMIDO; exclusivity OPEN, Q-P5) ·
`last_event_at` · timestamps.
Invariants (trigger, using lookup flags):
- BR-12/BR-27: supervisor status `in_execution`/`completed` ⇒ coordinator status counts as acknowledgment
  (CIENTE, MONITORAMENTO or CONCLUSÃO VALIDADA).
- BR-41: `assumed` has no coordinator precondition.
- BR-13/BR-29: `closed_at is not null` ⇔ supervisor `completed` and coordinator `completion_validated`.
- BR-30/BR-43: reopen sets supervisor to `in_execution`, clears `closed_at`, increments `cycle`.
Indexes: `(condominium_id, closed_at nulls first, opened_at desc)`; `(environment_id)`;
partial `(condominium_id) where closed_at is null`.
Access: SELECT staff with condominium access. **No direct UPDATE grant**: changes via RPCs
`set_coordinator_status(occurrence_id, to_code, note)`, `set_supervisor_status(...)`,
`reopen_occurrence(occurrence_id, reason)` (coordinator, BR-32) (SECURITY DEFINER; check role, scope, transition table,
expected current status for optimistic concurrency; write `occurrence_events`).

## 17. `occurrence_events` — Planned (Phase 04)

**Purpose**: append-only domain history visible to staff (BR-14, BR-15). Every action records the
responsible user and timestamp (BR-42).
`id` bigint identity PK · `occurrence_id` · `condominium_id` · `cycle` int · `event_type`
(`created`, `coordinator_status_changed`, `supervisor_status_changed`, `comment_added`,
`attachment_added`, `closed`, `reopened`, …) · `flow` null · `from_status` · `to_status` ·
`actor_id` uuid null (null = resident/system) · `actor_role` `app_role` null · `actor_name` text
snapshot · `note` text null · `created_at`.
Immutable (same trigger pattern as `audit_log`). Indexes: `(occurrence_id, id)`, `(condominium_id, created_at desc)`.
Access: SELECT staff with condominium access; inserted only by workflow functions.

## 18. `attachments` — Planned (Phase 04)

`id` uuid PK · `condominium_id` · `occurrence_id` · `manifestation_id` null · `occurrence_event_id` null ·
`source` (`resident` | `staff`) · `uploaded_by` uuid null · `bucket` · `object_path` unique ·
`media_kind` (`image` | `video`) · `mime_type` · `size_bytes` · `status` (`pending` | `ready` | `rejected`) ·
`created_at`. Object path starts with `condominium_id`. Resident attachments are optional: a photo or a video (BR-37). Count, size and duration limits
and retention are OPEN (Q-P11). Never hard-deleted.
Access: SELECT staff with condominium access (download via signed URL); INSERT through RPC/Edge
Function only.

## 19. `notifications` — Planned (Phase 05)

`id` uuid PK · `recipient_id` FK → `profiles` · `condominium_id` null · `occurrence_id` null ·
`type` text · `title`, `body` text · `data` jsonb · `read_at` null · `created_at`.
Indexes: `(recipient_id, created_at desc)`, partial `(recipient_id) where read_at is null`.
Access: SELECT/UPDATE(`read_at` only) own rows; inserted by server-side fan-out function.
Details: [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md).

## 20. `push_subscriptions` — Planned (Phase 05)

`id` uuid PK · `user_id` FK → `profiles` · `endpoint` text **unique** · `p256dh` text · `auth_secret` text ·
`user_agent` text · `created_at` · `last_success_at` · `revoked_at` null.
Access: user may INSERT/SELECT/DELETE own rows; `dispatch-push` reads with service role.

## 21. `push_deliveries` — Planned (Phase 05)

Outbox: `id` bigint identity PK · `notification_id` · `subscription_id` · `status`
(`queued` | `sent` | `failed` | `expired`) · `attempts` · `last_error` · `created_at` · `sent_at`.
Service role only.

## 22. `app_settings` — Planned (Phase 06, or earlier if a phase needs a setting)

`key` text PK · `value` jsonb not null · `description` · `updated_at` · `updated_by`.
Example keys (OPEN): submission rate limits, max attachment size, notification defaults.
Access: SELECT staff (non-sensitive keys only) / admin; write admin. Audited.
