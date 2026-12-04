# Zap Pro Connect — Database Schema

> **Implemented** = exists in `supabase/migrations/` (Phase 01).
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
| 5 | `towers` | Optional building/tower inside a condominium | Planned (02) |
| 6 | `floors` | Optional floor (inside a tower or the condominium) | Planned (02) |
| 7 | `environments` | Concrete place identified by QR Codes | Planned (02) |
| 8 | `qr_templates` | Reusable form template | Planned (03) |
| 9 | `qr_template_versions` | Immutable template snapshots | Planned (03) |
| 10 | `qr_codes` | Permanent QR Code instances | Planned (03) |
| 11 | `manifestations` | Anonymous resident submissions | Planned (03) |
| 12 | `public_submission_attempts` | Rate-limit / abuse ledger (service-role only) | Planned (03) |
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
Enum (planned, Phase 03, values confirmed in Phase 01.1): `manifestation_category ('cleaning_reinforcement',
'caretaking_attention', 'improvement_suggestion', 'compliment')`, labelled respectively SOLICITAR REFORÇO NA
LIMPEZA, SOLICITAR ATENÇÃO NA ZELADORIA, SUGERIR UMA MELHORIA, REGISTRAR UM ELOGIO (BR-35). An enum is
appropriate here because the four categories are fixed by the owner and are not editable by templates.

```mermaid
erDiagram
    auth_users ||--|| profiles : "id"
    profiles ||--o{ user_condominiums : assigned
    condominiums ||--o{ user_condominiums : ""
    condominiums ||--o{ towers : ""
    condominiums ||--o{ floors : ""
    towers |o--o{ floors : ""
    condominiums ||--o{ environments : ""
    towers |o--o{ environments : ""
    floors |o--o{ environments : ""
    qr_templates ||--o{ qr_template_versions : ""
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
| `created_at`, `updated_at` | timestamptz | `updated_at` via trigger. |
| `created_by` | uuid FK → `profiles(id)` `on delete set null` | |

**Constraints**: `profiles_scope_matches_role` — admin ⇒ `all`; supervisor ⇒ `assigned`;
coordinator ⇒ either. `profiles_deactivation_consistent` — `is_active = (deactivated_at is null)`.
`profiles_preferred_locale_check` — `preferred_locale in ('pt-BR', 'en', 'es')`.
**Indexes**: PK; unique `lower(email)`; partial `(role) where is_active`.
**Triggers**: `profiles_apply_defaults` (BR-03), `profiles_set_updated_at`,
`profiles_guard_update` (non-admins may change only `full_name`, `phone`, `preferred_locale`), `profiles_protect_last_admin` (BR-18),
`profiles_guard_locale` (only the user changes their own `preferred_locale`, admins included; BR-52), `profiles_audit`.
**Access**: SELECT own row or admin. UPDATE own row (active users; restricted columns) or admin.
No client INSERT/DELETE — created by the `admin-users` Edge Function with the service role.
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

## 5. `towers` — Planned (Phase 02)

`id` uuid PK · `condominium_id` FK not null · `name` text not null · `sort_order` int · `is_active` ·
timestamps. **Unique** `(condominium_id, lower(name))`; **unique** `(condominium_id, id)` (target of
composite FKs). Access: SELECT with condominium access; write admin.

## 6. `floors` — Planned (Phase 02)

`id` uuid PK · `condominium_id` not null · `tower_id` null · `name` text (e.g. "Térreo", "12º") ·
`level` int null (for ordering) · `is_active` · timestamps.
FK `(condominium_id, tower_id)` → `towers(condominium_id, id)` (MATCH SIMPLE: skipped when tower is null).
**Unique** `(condominium_id, coalesce(tower_id, nil-uuid), lower(name))`; **unique** `(condominium_id, id)`.
Access as `towers`.

## 7. `environments` — Planned (Phase 02)

**Purpose**: the permanent place a QR Code identifies (BR-08).
`id` uuid PK · `condominium_id` not null · `tower_id` null · `floor_id` null · `name` text not null ·
`description` text null · `is_active` · timestamps.
FKs `(condominium_id, tower_id)` → `towers`, `(condominium_id, floor_id)` → `floors` (composite, prevents
cross-condominium links). Check: if `floor_id` and `tower_id` are both set, the floor's tower must
match (trigger). **Unique** `(condominium_id, id)`; index `(condominium_id) where is_active`.
Access: SELECT with condominium access; write admin. Never deleted while referenced.

## 8. `qr_templates` — Planned (Phase 03)

`id` uuid PK · `name` text unique (case-insensitive) · `description` · `current_version_id` FK →
`qr_template_versions(id)` null (deferrable; set on first publish) · `is_active` · timestamps.
Templates are global (not per condominium) so they can be reused everywhere (BR-09).
Access: SELECT all active staff (OPEN: may be admin-only); write admin.

## 9. `qr_template_versions` — Planned (Phase 03)

`id` uuid PK · `template_id` FK not null · `version_number` int not null · `definition` jsonb not
null (presentation of the form, e.g. title and introductory text; the exact customizable scope is
OPEN, Q-P15. The four categories, optional observation and optional photo/video are fixed by
BR-35..BR-37 and cannot be removed by a template) · `status`
(`draft` | `published`) · `published_at` · `published_by` · `created_at`, `created_by`.
**Unique** `(template_id, version_number)`. Published rows immutable (trigger, BR-26).
`definition` validated by a JSON-schema check function on publish.
Access: SELECT staff; write via admin RPC `publish_template_version(template_id, apply_mode)`.

## 10. `qr_codes` — Planned (Phase 03)

**Purpose**: permanent physical QR Code. See [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md).
`id` uuid PK · `public_token` text **unique** not null (random ≥122-bit, URL-safe, generated in DB,
immutable) · `condominium_id` not null · `environment_id` not null · `template_id` not null ·
`template_version_id` not null · `label` text null · `is_active` · `deactivated_at` ·
`deactivation_reason` · timestamps, `created_by`.
FKs: `(condominium_id, environment_id)` → `environments(condominium_id, id)`;
`template_version_id` → `qr_template_versions` with check (trigger) that it belongs to `template_id`.
Immutability trigger on `public_token`, `environment_id`, `condominium_id`.
Indexes: unique `public_token`; `(condominium_id)`, `(environment_id)`, `(template_id)`.
Access: SELECT staff with condominium access (admin UI needs token to print); write admin. Never
readable by `anon` (public lookups go through `public-form` Edge Function).

## 11. `manifestations` — Planned (Phase 03)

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

## 12. `public_submission_attempts` — Planned (Phase 03)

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
