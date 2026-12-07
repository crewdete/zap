# Zap Pro Connect — Database Schema

> **Implemented** = exists in `supabase/migrations/` (Phases 01–05).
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
| 6 | `condominium_levels` (+ view `condominium_level_labels`) | Building structure: TÉRREO, floors, garages, leisure areas | **Implemented** (04) |
| 7 | `environments` | Concrete place identified by QR Codes (optional `level_id`) | **Implemented** (03; level in 04) |
| 8 | `qr_templates` | Reusable form template | **Retired** (04) — read-only history |
| 9 | `qr_template_versions` | Immutable template snapshots | **Retired** (04) — read-only history |
| 9a | `qr_template_environments` | Which templates may be used in which environment | **Retired** (04) — read-only history |
| 10 | `qr_codes` | Permanent QR Code instances | **Implemented** (03; template columns frozen in 04) |
| 11 | `manifestations` | Anonymous resident submissions | **Implemented** (04) |
| 11a | `manifestation_attachments` | Resident photos/videos (private bucket) | **Implemented** (04) |
| 12 | `private.public_submission_attempts` | Rate-limit ledger (service-role only) | **Implemented** (04) |
| 12a | `private.public_upload_slots`, `private.public_form_settings`, `private.public_form_secret` | Upload slots, configurable limits, hashing pepper | **Implemented** (04) |
| 13–15 | status lookups / transition table | **Replaced** (05) by enums `supervisor_status`, `coordinator_status` + transitions in the workflow functions |
| 16 | `occurrences` | Operational occurrence with two status flows (1 per manifestation) | **Implemented** (05) |
| 17 | `occurrence_events` | Append-only domain history (incl. across reopen cycles) | **Implemented** (05) |
| 18 | `occurrence_attachments` (+ `private.occurrence_upload_slots`, `private.occurrence_media_settings`) | Staff photo/video evidence (private bucket `occurrence-evidence`) | **Implemented** (05) |
| 19 | `notifications` | Internal per-user notifications | **Implemented** (05) |
| 20 | `push_subscriptions` | Web Push endpoints per user/device | **Implemented** (05) |
| 21 | `private.push_deliveries` (+ `private.push_settings`) | Outbox for push sending | **Implemented** (05) |
| 22 | `app_settings` | Administrative configuration (key/value) | Planned (06; earlier if needed) |

Enums (implemented): `app_role ('admin','coordinator','supervisor')`, `condominium_scope ('all','assigned')`,
`level_kind ('ground','floor','garage','leisure')` (Phase 04),
`supervisor_status ('notified','assumed','in_execution','completed')` and
`coordinator_status ('notified','acknowledged','monitoring','completion_validated')` (Phase 05).
Enum (**implemented** in Phase 03, values confirmed in Phase 01.1): `manifestation_category ('cleaning_reinforcement',
'caretaking_attention', 'improvement_suggestion', 'compliment')`, labelled respectively SOLICITAR REFORÇO NA
LIMPEZA, SOLICITAR ATENÇÃO NA ZELADORIA, SUGERIR UMA MELHORIA, REGISTRAR UM ELOGIO (BR-35). An enum is
appropriate here because the four categories are fixed by the owner and are not editable.
`public.manifestation_categories()` returns code, fixed label and order (readable by staff).

```mermaid
erDiagram
    auth_users ||--|| profiles : "id"
    profiles ||--o{ user_condominiums : assigned
    condominiums ||--o{ user_condominiums : ""
    condominiums ||--o{ environments : ""
    condominiums ||--o{ condominium_levels : "structure"
    condominium_levels ||--o{ environments : "parent level (required)"
    environments ||--o{ qr_codes : identifies
    qr_templates |o--o{ qr_codes : "historical only (retired)"
    qr_codes ||--o{ manifestations : ""
    manifestations ||--o{ manifestation_attachments : ""
    manifestations ||--|| occurrences : "creates"
    occurrences ||--o{ occurrence_events : history
    occurrences ||--o{ occurrence_attachments : "staff evidence"
    occurrence_events ||--o{ occurrence_attachments : ""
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
| `email` | text **null** | Legacy copy of an Auth e-mail; **null** for every account created since `20261211100000` (accounts have no e-mail). Unique on `lower(email)` when present. |
| `username` | text not null, unique | Sign-in name, `^[a-z0-9][a-z0-9._-]{2,31}$`, stored lower-case; changed only by an admin (`20261211100000`). |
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
**Indexes**: PK; unique `lower(email)`; unique `username`; partial `(role) where is_active`.
**Triggers**: `profiles_apply_defaults` (BR-03), `profiles_set_updated_at`,
`profiles_guard_update` (non-admins may change only `full_name`, `phone`, `preferred_locale`), `profiles_protect_last_admin` (BR-18),
`profiles_guard_locale` (only the user changes their own `preferred_locale`, admins included; BR-52), `profiles_audit`.
Phase 03: `profiles_guard_update` also refuses self-changes of role/scope/status/sessions (BR-55);
`profiles_revoke_sessions` deletes `auth.sessions`/refresh tokens on suspension, deactivation or
`sessions_revoked_at` (BR-54); deferred constraint trigger `profiles_require_assignments` (BR-56).
**Access**: SELECT own row or admin. UPDATE own row (active users; restricted columns) or admin.
No DELETE. INSERT is admin-only through `admin_create_account_profile`, called by the
`admin-users` Edge Function after it creates the Auth user (BR-60, username accounts).
`private.login_attempts` (service role only) is the sign-in ledger used by `auth-login`
(`zpc_login_begin` / `zpc_login_record`; rows older than one day are purged).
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
| `structure_layout` | level_kind[] not null default `{floor,ground,garage,leisure}` | `20261213100000`: top-to-bottom order of the structure sections (permutation, check `condominiums_structure_layout_rule`). Written only by `admin_save_condominium_layout` / `admin_create_condominium` (same guard trigger as `structure_version`). Level positions must follow it (checked at commit). |
| `structure_version` | bigint not null default 1 | Phase 08: optimistic-concurrency token of the building structure. Changes only inside the structure save (guard trigger checks GUC `zpc.structure_save`). |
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

## 5. `towers` — Not modelled

Towers are not modelled (Phase 03, BR-57). A tower can be written in `environments.location`.

## 6. `condominium_levels` — **Implemented** (`20261206100100`)

**Purpose**: the building structure (A2; BR-67..BR-70). See
[CONDOMINIUM_MANAGEMENT.md § 2](CONDOMINIUM_MANAGEMENT.md#2-building-structure).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid **PK** | Kept across reorders, so environments stay linked. |
| `condominium_id` | uuid not null FK → `condominiums` `on delete restrict` | Immutable (guard trigger). |
| `kind` | `level_kind` not null | Immutable. |
| `name` | text null | Leisure areas only (1–60 characters, check `(kind = 'leisure') = (name is not null)`). |
| `position` | integer null | Vertical stack only: 0 = TÉRREO, > 0 floors, < 0 garages (Phase 08: `condominium_levels_side_rule`, garages never positive). NULL for leisure areas and archived levels. Unique per condominium (deferrable). |
| `sort_order` | integer null | Phase 08: order of **leisure areas** (independent of the stack); NULL for every other kind (`condominium_levels_sort_rule`). Unique per condominium (`condominium_levels_sort_key`, deferrable). |
| `is_active`, `archived_at` | | Removed levels are archived, never deleted. |
| `created_at`, `updated_at`, `created_by` | | |

**Constraints and indexes**
- unique `(condominium_id) where kind = 'ground'` (exactly one TÉRREO);
- unique `(condominium_id, id)` (target of the environment composite FK).

**Triggers**
- `condominiums_create_ground`: inserts TÉRREO for every new condominium;
- the guard trigger (kind and condominium immutable; TÉRREO cannot be archived);
- a deferred structure validation at commit (`check_condominium_structure`: one TÉRREO at 0, floors 1..n and garages -1..-n gap-free, leisure areas off the stack, no active environment on an archived level);
- audit.

**Writes** only through `admin_create_condominium(name, address, levels)` and (Phase 08)
`admin_save_condominium_structure(condominium_id, levels, expected_version bigint) returns bigint`.
Both are admin-only and delegate to `private.write_condominium_structure`, which locks the
condominium and its levels, takes the vertical stack top → bottom (floors, TÉRREO, garages;
leisure entries anywhere, in their relative order), rewrites positions and leisure order
atomically, re-validates every rule and bumps `structure_version`. A stale or null version is
refused with SQLSTATE `ZP409`. A level with active environments cannot be archived (`23503`).

**View** `condominium_level_labels` (`security_invoker`): active levels with `number` computed
from the position:
- floors 1, 2… upward;
- garages -1, -2… downward (Phase 08: never positive);
- NULL for TÉRREO and leisure areas.
Phase 08 adds the `sort_order` column at the end of the view.

**Access**: SELECT with condominium access; no client writes.

## 7. `environments` — **Implemented** (`20261205100100`)

**Purpose**: the permanent place a QR Code identifies (BR-08, BR-57).

| Column | Type | Notes |
|---|---|---|
| `id` | uuid **PK** | |
| `condominium_id` | uuid not null FK → `condominiums` `on delete restrict` | Immutable (`environments_guard`). |
| `name` | text not null | 1–120 chars; free text. Phase 08: unique among **active** children of the same level on `lower(btrim(name))` (`environments_parent_name_key`); the per-condominium index was dropped. |
| `location` | text null | ≤ 200 chars, e.g. "Torre B, térreo". |
| `resident_guidance` | text null | **Retired (Phase 06, BR-83).** ≤ 2,000 chars; values kept, never shown; no `select`/`insert`/`update` privilege for `authenticated` (explicit column grant on the other columns). |
| `level_id` | uuid **not null** | Parent structural level (Phase 08: required; "Todo o condomínio" removed). Composite FK `(condominium_id, level_id)` → `condominium_levels`. `environments_guard` (SECURITY DEFINER) raises `23502` for null, `23503` for another condominium's level, `23514` for an archived level, on insert, level change and reactivation. |
| `sort_order` | integer not null default 0 | Manual order in the admin list. |
| `is_active`, `archived_at` | | Check `is_active = (archived_at is null)`. |
| `created_at`, `updated_at`, `created_by` | | |

**Constraints/indexes**: unique `(condominium_id, id)` (target of composite FKs); unique active name
per parent level; `(condominium_id, sort_order, name)`.
**Triggers**: `environments_guard` (condominium immutable; no new environment in an inactive
condominium), `environments_set_updated_at`, `environments_audit`.
**Access**: SELECT with condominium access; INSERT/UPDATE admin (column grants). No DELETE.

## 8. `qr_templates` — **Retired in Phase 04** (`20261205100200`; read-only since `20261206100000`)

> Phase 04 removed template management: `admin_create_template`, `admin_save_template_version`
> and `admin_set_qr_code_template` are revoked from `authenticated`; UPDATE on `qr_templates` and
> INSERT/DELETE on `qr_template_environments` are revoked and their policies dropped. Rows are
> kept as history (admin SELECT). Sections 8–9a describe the Phase 03 design.

`id` uuid PK · `name` text 1–120 (unique on `lower(btrim(name))`) · `description` ≤ 500 ·
`current_version_id` (composite FK `(id, current_version_id)` → `qr_template_versions(template_id, id)`,
deferrable) · `is_active`, `archived_at` · timestamps, `created_by`.
Templates are global (not per condominium) so they can be reused everywhere (BR-09).
**Access**: SELECT/UPDATE (name, description, archive) admin only. Created only through
`admin_create_template(name, description, definition)`, which also writes version 1.

## 9. `qr_template_versions` — **Retired in Phase 04** (history)

`id` uuid PK · `template_id` FK · `version_number` int > 0 (unique per template) · `definition`
jsonb (checked by `private.validate_template_definition`: `schema_version` 1 and only the fixed
text keys with maximum lengths — see [TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md)) ·
`apply_mode` (`initial` | `all_existing` | `new_only`) · `qr_codes_updated` int · `created_at`, `created_by`.
Unique `(template_id, id)`. **Insert-only**: `qr_template_versions_immutable` rejects UPDATE/DELETE
(BR-26). There is no draft state: a saved version is the current version.
**Access**: SELECT admin; written only by `admin_save_template_version(template_id, definition,
apply_mode)` — refuses identical content, and refuses a missing `apply_mode` when QR Codes use the
template (BR-10).

## 9a. `qr_template_environments` — **Retired in Phase 04** (history)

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
| `template_id`, `template_version_id` | **Historical only** (nullable since Phase 04). New QR Codes get NULL (guard trigger); existing values can no longer change. |
| `label` | ≤ 120 chars, optional (e.g. "Porta norte"). |
| `is_active`, `deactivated_at`, `deactivation_reason` (≤ 500) | Check `is_active = (deactivated_at is null)`. |
| `created_at`, `updated_at`, `created_by` | |

**FKs**: `(condominium_id, environment_id)` → `environments`; `(template_id, environment_id)` →
`qr_template_environments` (a QR Code may only use a template linked to its environment, BR-58);
`(template_id, template_version_id)` → `qr_template_versions`. All `on delete restrict`.
**Triggers**: `qr_codes_guard` (identity immutable; historical template reference frozen; new codes only in an active
condominium/environment, with no template),
`qr_codes_set_updated_at`, `qr_codes_audit`.
**Indexes**: unique `public_token`; `(condominium_id, created_at desc)`; `(environment_id)`; `(template_id)`.
**Access**: SELECT admin; INSERT (environment_id, label, created_by) and UPDATE (label, deactivation) admin only;
no DELETE; never readable by `anon` (the public form resolves tokens in the `public-form` Edge Function).

## 11. `manifestations` — **Implemented** (`20261206100200`)

**Purpose**: what the resident submitted, kept verbatim (anonymous, BR-07).

| Column | Notes |
|---|---|
| `id` uuid PK | |
| `protocol` text unique | `ZP-YYMM-XXXXXX` (check `^ZP-[0-9]{4}-[2-9A-HJ-NP-Z]{6}$`), random, generated by `private.new_protocol()` (BR-38). |
| `condominium_id`, `environment_id`, `qr_code_id`, `level_id` | Derived from the QR token by the server (BR-34). Composite FKs to `environments` and `condominium_levels`; FK to `qr_codes`. All `on delete restrict`. |
| `environment_name`, `level_kind`, `level_number`, `level_name` | Snapshot of what the resident saw (BR-24). |
| `category` | `manifestation_category` (BR-35). |
| `observation` | text null, 1–5000 characters (the configurable limit, default 2000, is applied by the submit function). |
| `submission_key` uuid unique | Random per form instance; makes retries idempotent. |
| `submitted_at` | timestamptz. |

There are **no** name, telephone, apartment, IP address, user agent or other identity columns
(BR-07).

- **Writes:** inserted only by `public_form_submit` (security definer, `service_role` only), called
  by the `public-form` Edge Function.
- **Immutable:** a trigger rejects UPDATE and DELETE.
- **Audited.**
- **Indexes:** `(condominium_id, submitted_at desc)`, `(condominium_id, category)`,
  `(qr_code_id, submitted_at desc)`.
- **Access:** SELECT staff with condominium access (RLS). No client writes. No protocol lookup.

## 11a. `manifestation_attachments` — **Implemented** (`20261206100200`)

| Column | Notes |
|---|---|
| `id` | uuid PK |
| `manifestation_id`, `condominium_id` | Composite FK → `manifestations (condominium_id, id)` |
| `kind` | `photo` or `video` |
| `mime_type` | |
| `size_bytes` | The real size, measured by the server |
| `storage_path` | Unique; in the private bucket `manifestation-attachments` |
| `created_at` | |

Immutable (trigger) and audited. SELECT staff with condominium access. File downloads are not
available yet: the bucket has no `storage.objects` policy; staff viewing comes in Phase 05.

## 12. Private technical tables — **Implemented** (`20261206100200`)

All tables live in schema `private`. Grants are revoked from `public`, `anon` and
`authenticated`. They are reached only through `public.public_form_*` functions, which only
`service_role` can execute.

| Table | Purpose |
|---|---|
| `public_form_settings` | One row of configurable limits:<br>• `max_photos` 5, `max_photo_bytes` 10 MB<br>• `max_videos` 1, `max_video_bytes` 50 MB (52428800), `max_video_seconds` 120<br>• `max_observation_chars` 2000<br>• `upload_slot_hours` 24<br>• rate limits: `resolve_per_ip_per_minute` 60, `upload_per_ip_per_10min` 30, `submit_per_ip_per_10min` 5, `submit_per_ip_per_day` 30, `submit_per_qr_per_10min` 30<br>Change with SQL until an admin screen exists. |
| `public_form_secret` | Random pepper for hashing client addresses (never leaves the database). |
| `public_upload_slots` | One signed-upload slot per file: QR Code, kind, MIME type, declared size, storage path, `used_at`. Unused slots older than `upload_slot_hours` are removed with their files by the Edge Function. |
| `public_submission_attempts` | Rate-limit ledger: `fingerprint` (HMAC-SHA256 of the address with the pepper), `action` (`resolve` / `upload` / `submit`), `created_at`. No QR Code or manifestation link. Purged after 2 days. |

All Phase 05 objects: migration `20261207100000_occurrences.sql` (additive; existing
manifestations were backfilled with one occurrence each). Tests: `supabase/tests/database/04_phase05.test.sql`.

## 13–15. Status lookups and transitions — **Replaced by enums** (Phase 05)

The planned lookup tables were not created. The two flows are fixed product rules (BR-11, owner
confirmed) and are not admin configuration, so they are PostgreSQL enums (`supervisor_status`,
`coordinator_status`); the allowed transitions live in the workflow functions (§ 16) and in CHECK
constraints. Display labels are fixed in the app (`web/src/lib/occurrences.ts`), identical in every
language ([BUSINESS_RULES.md § 4.2](BUSINESS_RULES.md#42-confirmed-status-model)).

## 16. `occurrences` — **Implemented** (`20261207100000`)

Created by trigger `manifestations_create_occurrence` (after insert on `manifestations`), together
with a `created` event and the notifications.

`id` uuid PK · `manifestation_id` **unique** (composite FK with `condominium_id`) · `condominium_id` ·
`environment_id` (composite FK) · `protocol` (copied from the manifestation, `ZP-YYMM-XXXXXX`) ·
`category` · `supervisor_status` default `notified` · `coordinator_status` default `notified` ·
`assigned_to` null → `profiles` (the encarregado who assumed; BR-73) · `cycle` ≥ 1 · `opened_at` ·
`closed_at` null · `last_event_at`.

Constraints:
- `occurrences_execution_needs_ack`: EXECUÇÃO/CONCLUÍDO ⇒ coordinator ≠ NOTIFICADO (BR-12/BR-27).
- `occurrences_assignee_consistent`: `assigned_to` set ⇔ supervisor ≠ NOTIFICADO.
- `occurrences_validation_after_completion`: CONCLUSÃO VALIDADA ⇒ CONCLUÍDO (BR-75).
- `occurrences_closed_consistent`: `closed_at` set ⇔ both final (BR-13).
- Guard trigger: identity columns immutable; DELETE refused. Audit trigger → `audit_log`.

Access: SELECT with `can_access_condominium`; **no INSERT/UPDATE/DELETE grant**. Changes only via
SECURITY DEFINER functions (errors: `42501` forbidden, `P0002` not found / out of scope,
`ZP409` wrong state, `23514` invalid input). Each locks the row, checks role, scope and state, writes
the event and notifications in the same transaction:

| Function | Who | Transition |
|---|---|---|
| `occurrence_assume(id)` | encarregado with access | NOTIFICADO → ASSUMIDO, sets `assigned_to` |
| `occurrence_start_execution(id, note)` | the assignee; requires CIENTE | ASSUMIDO → EXECUÇÃO |
| `occurrence_complete(id, note, uploads[])` | the assignee | EXECUÇÃO → CONCLUÍDO (+ completion evidence) |
| `occurrence_acknowledge(id, note)` | coordinator | NOTIFICADO → CIENTE |
| `occurrence_monitor(id, note)` | coordinator | CIENTE → MONITORAMENTO |
| `occurrence_validate(id, note)` | coordinator; requires CONCLUÍDO | MONITORAMENTO → CONCLUSÃO VALIDADA, closes |
| `occurrence_reopen(id, reason)` | coordinator; requires CONCLUÍDO; reason mandatory | → EXECUÇÃO / MONITORAMENTO, `cycle`+1, `closed_at` cleared |
| `occurrence_add_observation(id, note, uploads[])` | ADM, coordinators, the assignee (evidence: assignee in EXECUÇÃO) | no status change |

Also: `occurrence_condominium_summary()` (unread + open counts per accessible condominium),
`occurrence_media_limits()`.

## 17. `occurrence_events` — **Implemented** (`20261207100000`)

`id` bigint identity · `occurrence_id` + `condominium_id` (composite FK) · `cycle` · `event_type`
(`created`, `supervisor_status`, `coordinator_status`, `observation`, `closed`, `reopened`) · `flow` ·
`from_status` · `to_status` · `actor_id` (null = resident) · `actor_role` · `actor_name` (snapshot) ·
`note` ≤ 2000 chars · `created_at`.
**Append-only**: UPDATE, DELETE and TRUNCATE rejected by trigger (BR-33). SELECT with condominium
access; inserted only by the workflow functions.

## 18. `occurrence_attachments` — **Implemented** (`20261207100000`)

Staff evidence (resident files remain `manifestation_attachments`, § 11a).
`id` uuid · `occurrence_id`, `condominium_id`, `event_id` (composite FKs) · `stage`
(`execution` | `completion`) · `kind` (`photo` | `video`) · `mime_type` · `size_bytes` ·
`storage_path` unique (`<condominium>/<occurrence>/<slot>.<ext>`) · `uploaded_by` ·
`uploaded_by_name` · `created_at`. Immutable, audited, never deleted (BR-77).

- `private.occurrence_upload_slots`: one signed-upload slot per file (user, occurrence, kind, MIME,
  declared size); `verified_at`/`verified_bytes` set by `occurrence-media` after the content
  check; `used_at` when attached. Only verified slots of the same user and occurrence attach.
- `private.occurrence_media_settings`: limits (5 photos ≤ 10 MB, 1 video ≤ 50 MB / 120 s,
  slot lifetime 24 h), same values as residents.
- Bucket `occurrence-evidence`: private, no storage policies; files are read only through signed
  URLs issued by the `occurrence-media` Edge Function (5 min, `OCCURRENCE_MEDIA_URL_TTL`).
- `occurrence_create_upload(...)` (user), `occurrence_upload_slot` / `occurrence_verify_upload`
  (`service_role` only).

## 19. `notifications` — **Implemented** (`20261207100000`)

`id` uuid · `recipient_id` · `condominium_id` · `occurrence_id` · `event_id` · `type` (`created`,
`assumed`, `in_execution`, `completed`, `acknowledged`, `closed`, `reopened`) · `created_at` ·
`read_at` null. Unique `(event_id, recipient_id)` (deduplication). Title and body are not stored:
the app and the push payload derive them from `type` + protocol, in the reader's language.
Recipients: `private.occurrence_recipients` (owner matrix, BR-46), filtered by
`private.occurrence_notify` (never the actor, only active users with access).
Access: SELECT own rows *and* current condominium access; no direct writes;
`notifications_mark_read(ids[], occurrence_id)` sets `read_at`.

## 20. `push_subscriptions` — **Implemented** (`20261207100000`)

`id` · `user_id` · `endpoint` unique · `p256dh` · `auth_secret` · `user_agent` · `created_at` ·
`last_success_at` · `revoked_at`.
Access: users SELECT their own rows (without the key columns); writes only through
`push_subscribe(...)` (upsert; an endpoint moves to the calling user) and `push_unsubscribe(endpoint)`.
Trigger `profiles_revoke_push`: suspension or deactivation revokes all the user's subscriptions.

## 21. `private.push_deliveries` / `private.push_settings` — **Implemented** (`20261207100000`)

Outbox, one row per notification × active subscription: `status` (`queued`, `sending`, `sent`,
`failed`, `expired`, `skipped`) · `attempts` · `last_status` · `last_error` · `next_attempt_at` ·
`sent_at`. Statement trigger `push_deliveries_wake` calls the `dispatch-push` Edge Function via
`pg_net` with the database-held secret. `push_claim_deliveries` / `push_report_delivery` /
`push_dispatch_secret`: `service_role` only. 404/410 → `expired` + subscription revoked; other
failures retried with exponential backoff up to `max_attempts` (5).
`push_settings`: `dispatch_url` (null = push disabled; set per environment), `dispatch_secret`
(random), `max_attempts`, `ttl_seconds` (86400).

## 22. `app_settings` — Planned (Phase 06, or earlier if a phase needs a setting)

`key` text PK · `value` jsonb not null · `description` · `updated_at` · `updated_by`.
Example keys (OPEN): submission rate limits, max attachment size, notification defaults.
Access: SELECT staff (non-sensitive keys only) / admin; write admin. Audited.

## 23. Phase 06 additions — **Implemented** (`20261208100000`)

Additive only; nothing dropped or deleted.

- Indexes `occurrences_opened_idx (opened_at)` and `occurrence_events_type_idx (occurrence_id,
  event_type, created_at)` for the dashboard.
- Functions (all `SECURITY INVOKER`, `EXECUTE` for `authenticated` only):
  `dashboard_can_view()`, `dashboard_filter_options()`, `dashboard_summary(...)`; helper
  `private.dashboard_require()` (raises `42501`). See [DASHBOARD.md](DASHBOARD.md).
- `private.push_retry_wake()` + `pg_cron` job `zap-push-retry` (every minute; posts to the
  dispatcher only when deliveries are due). Extension `pg_cron` enabled.
- `occurrence_expired_uploads(p_limit)` / `occurrence_forget_uploads(p_ids)` — service role only.
- `environments.resident_guidance`: privileges revoked from `authenticated` (retired).

## 24. Phase 08 additions — **Implemented** (`20261209100000_structure_hierarchy.sql`)

Non-destructive: ids, foreign keys, QR tokens, audit rows and submission snapshots are kept.

- **Pre-checks** abort the migration (listing the records) if an active garage sits above
  TÉRREO, an environment has no level, or an active environment sits on an archived level.
  Nothing is guessed.
- `condominium_levels.sort_order`; leisure areas converted (`position` → NULL, `sort_order` by
  their former top → bottom order); floor and garage positions compacted to 1..n / -1..-n
  (numbers unchanged where there were no gaps). Every update is audited.
- Constraints `condominium_levels_position_rule`, `_sort_rule`, `_side_rule`, `_sort_key`;
  `check_condominium_structure` replaced; view `condominium_level_labels` gains `sort_order`.
- `condominiums.structure_version` + guard trigger; save RPC with `p_expected_version`
  (old 2-argument signature dropped); `private.write_condominium_structure`.
- `environments.level_id` NOT NULL; `environments_parent_name_key` replaces `environments_name_key`;
  new `environments_guard`.
- View **`occurrence_locations`** (`security_invoker`, SELECT for `authenticated`): per
  occurrence, the original location (manifestation snapshot: environment name, level kind,
  number and name) and the current one (live environment and level), plus
  `location_changed`. RLS of `occurrences` applies. The interface displays only the current
  location; the original columns are kept for audit and reports.
- `dashboard_filter_options` and `dashboard_summary` return `level_kind`, `level_number` and
  `level_name` per environment (labels "PARENT → CHILD").

## 25. Editor reorganisation — **Implemented** (`20261213100000_structure_layout_and_qr_batch.sql`)

Additive; no row deleted or updated, no token regenerated; existing condominiums get the
standard layout (floors, TÉRREO, garages, leisure), which their levels already match.
- `condominiums.structure_layout` (see § 2) and `private.parse_structure_layout(text[])`.
- `condominium_levels.position` is the signed place relative to TÉRREO whatever the category:
  `condominium_levels_side_rule` dropped; `private.check_condominium_structure` (replaced)
  requires each category to be one contiguous block in the layout's order;
  `private.write_condominium_structure` (replaced) no longer checks sides per category; the view
  `condominium_level_labels` (replaced) numbers floors and garages by position (1..n above,
  -1..-n below).
- `qr_codes_one_active_per_environment`: partial unique index `(environment_id) where
  is_active` — at most one active QR Code per environment (the migration stops and reports if
  any environment already had two).
- `private.condominiums_guard_structure_version` (replaced): also guards `structure_layout`.
- `public.admin_save_condominium_layout(condominium, levels, layout, expected_version) → bigint`
  (security definer, ADM only, `ZP409` on a stale version; same level payload as
  `admin_save_condominium_structure`, which is kept unchanged).
- `public.admin_create_condominium(name, address, levels, layout) → uuid` (overload; the
  3-argument version is kept).
- `public.admin_create_environment(level_id, name, location, with_qr, qr_label) → jsonb`
  `{environment_id, qr_code_id}` (security invoker; one transaction).
- `public.admin_generate_qr_codes(environment_ids uuid[], label) → table(environment_id, status,
  qr_code_id, error_code)` (security invoker; ≤ 300 ids; `created` / `existing` / `failed`).
- Tests: `supabase/tests/database/10_structure_layout.test.sql`.
