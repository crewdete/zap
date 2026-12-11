# Zap Pro Connect — Business Rules

> Rule IDs are stable; reference them from code comments, migrations and tests.
> Markers: **[CONFIRMED]** stated by the project owner · **[RECOMMENDED]** proposal awaiting
> sign-off · **[OPEN]** undecided (see [PRODUCT_SPECIFICATION.md § 10](PRODUCT_SPECIFICATION.md#10-open-and-resolved-questions)).
>
> "Enforced by" states where the rule is (or will be) enforced. Only items marked
> **implemented** exist in the repository today. Last consolidated in Phase 01.1; BR-51/BR-52
> added and BR-17 updated in Phase 02; BR-53..BR-61 added and QR/template rules implemented in
> Phase 03. **Phase 04:** templates retired (BR-09, BR-10, BR-26, BR-58 marked RETIRED, history
> kept); BR-02/BR-05 updated for TODOS; BR-62..BR-70 added; resident-form rules implemented.
> **Phase 05:** occurrence lifecycle and notifications implemented; owner decisions recorded as
> BR-71..BR-80; BR-31, BR-43, BR-44 and BR-46 resolved; BR-63 updated (contextual tips removed).
> **Phase 08:** structure corrected and hierarchy made strict: BR-87..BR-94 added; BR-57, BR-68,
> BR-69 and BR-70 updated (garages only below TÉRREO; every environment has a parent level).

## 1. Access and permissions

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-01 | Administrators can access all condominiums. | CONFIRMED | DB: `profiles.condominium_scope = 'all'` is forced for `admin` (check constraint), plus `private.can_access_condominium()`. **Implemented** (migration `20261204120100`). |
| BR-02 | Field supervisors (encarregados) access the condominiums assigned to them, **or all condominiums (TODOS)**, exactly like a coordinator. | CONFIRMED (updated by owner decision, Phase 04) | DB: `profiles_scope_matches_role` now only forces `'all'` for admins; access via `user_condominiums` or scope `'all'`. **Implemented and tested** (pgTAP, E2E). |
| BR-03 | Coordinators can access all condominiums by default. | CONFIRMED | DB: trigger `profiles_apply_defaults` sets scope `'all'` when omitted. **Implemented**. |
| BR-04 | A coordinator may instead be assigned specific condominiums. | CONFIRMED | DB: a coordinator may have scope `'assigned'` plus `user_condominiums` rows. **Implemented**. |
| BR-05 | A coordinator with "All condominiums" (TODOS) is a *general coordinator*. A supervisor with TODOS is shown as "Encarregado com TODOS". | CONFIRMED | Definition: `role = 'coordinator' and condominium_scope = 'all'`. **Implemented**. |
| BR-06 | TODOS access (general coordinator or encarregado with TODOS) dynamically includes newly created condominiums. | CONFIRMED | Scope `'all'` is evaluated at query time, with no per-condominium rows. **Implemented and tested**. |
| BR-16 | Only administrators change roles, condominium scopes, assignments or activation state. | RECOMMENDED | DB: `profiles_guard_update` trigger plus RLS; staff RPCs check `is_admin`. **Implemented and tested** (Phase 03 UI: [STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md)). |
| BR-17 | Deactivated staff immediately lose access to all data, except reading their own profile row (so the UI can explain the situation). | RECOMMENDED | DB: helpers require `is_active`. **Implemented and tested** (pgTAP; E2E with a still-valid JWT). UI: the profile is re-checked on focus/visibility and every 60 s, signing the user out with an explanation (Phase 02). **Phase 03:** revocation is now immediate at every layer — see BR-54. |
| BR-18 | The platform must always keep at least one active administrator. | RECOMMENDED | DB: `profiles_protect_last_admin` trigger; since Phase 03 a suspended admin does not count. **Implemented and tested**. |
| BR-19 | Staff records, condominiums, environments, building levels, templates, QR Codes and manifestations are deactivated/archived (or immutable), never deleted. | RECOMMENDED | DB: no DELETE grant on any of these tables (only template↔environment *link* rows can be removed, and only while no QR Code uses the link; removals are audited); `on delete restrict` foreign keys. **Implemented** (environments, templates, QR Codes in Phase 03; levels archived, manifestations immutable in Phase 04). |
| BR-20 | Admins never receive condominium assignments (they already access everything). | RECOMMENDED | DB: `user_condominiums_validate` trigger. **Implemented**. |
| BR-53 | Two blocking states: **suspended** (temporary, reason required, profile and assignments kept) and **deactivated** (person left the company). Both deny all data and sign-in immediately, keep history and are reversible by ADM. | CONFIRMED (Phase 03 owner decision) | DB columns `suspended_at`, `suspension_reason` + checks; `effective_user_id()`; `admin_set_staff_status`; Auth ban via `admin-users`. **Implemented and tested**. |
| BR-54 | Suspension, deactivation or "end sessions" revoke access **immediately**, including already-issued access tokens. | CONFIRMED (Phase 03 requirement) | DB: every RLS helper requires the JWT `session_id` to exist in `auth.sessions`; trigger `profiles_revoke_sessions` deletes sessions/refresh tokens; Auth ban blocks new sign-ins. **Implemented and tested** (pgTAP and E2E with a still-valid JWT). Limits: [STAFF_ADMINISTRATION.md § 3](STAFF_ADMINISTRATION.md#3-effective-revocation-br-54--fixes-the-phase-02-one-hour-limitation). |
| BR-55 | Nobody, administrators included, can change their own role, condominium scope, assignments' scope, account status or session revocation. | CONFIRMED (Phase 03 requirement) | DB trigger `profiles_guard_update` (42501); UI disables the controls. **Implemented and tested**. |
| BR-56 | An active supervisor, or an active coordinator with scope `assigned`, has at least one assigned condominium. | CONFIRMED (Phase 03 requirement) | DB: deferred constraint triggers on `profiles` and `user_condominiums`. **Implemented and tested**. |
| BR-60 | Staff accounts are created only by an ADM (who may also create another ADM): full name, **username** and role are entered, the server generates a random **8-digit** password, the account is active at once and the credentials are shown **once**. No public registration, no invitation, no e-mail. A lost password is replaced by an ADM ("Gerar nova senha"); passwords are never viewable or stored reversibly. | CONFIRMED (final production owner decision; replaces the Phase 03 invitation flow) | `admin-users` (`create_account`, `reset_password`), `admin_create_account_profile`, `auth-login`. **Implemented and tested** (`web/e2e/accounts.spec.ts`). |
| BR-62 | TODOS and individual assignments are mutually exclusive: a person with scope `'all'` holds no `user_condominiums` rows. Choosing TODOS removes individual assignments; the UI locks the individual choices while TODOS is checked. | CONFIRMED (Phase 04 requirement: no contradictory states) | DB: `private.check_staff_assignments` (deferred constraint triggers, `23514`); `admin_set_staff_access`. **Implemented and tested** (pgTAP, E2E). |
| BR-21 | If a coordinator changes from "All condominiums" to specific ones, their previous assignment rows (if any) become effective again. While scope is `'all'`, assignment rows are ignored. | **SUPERSEDED by BR-62 (Phase 04)** | Since Phase 04 TODOS removes the individual rows, so switching back requires choosing condominiums again. |

## 2. Residents and manifestations

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-07 | Residents submit manifestations anonymously. Name, telephone number and apartment number are **not** required. | CONFIRMED | No identity fields in the form; no identity columns; the rate-limit ledger stores only a keyed hash of the address, unlinked to submissions. **Implemented (Phase 04)**. |
| BR-08 | Each QR Code identifies a permanent condominium environment. | CONFIRMED | DB: token, condominium and environment immutable (`qr_codes_guard`); unique random token; no DELETE. **Implemented and tested** (Phase 03; see [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md)). |
| BR-34 | The condominium and environment are identified automatically from the QR Code. The resident never provides them, and the server derives them from the token only. | CONFIRMED | `public-form` Edge Function + `public_form_*` DB functions resolve everything from the token; ids sent by the browser are ignored. **Implemented and tested (Phase 04)**. |
| BR-35 | The form has exactly four principal categories: SOLICITAR REFORÇO NA LIMPEZA, SOLICITAR ATENÇÃO NA ZELADORIA, SUGERIR UMA MELHORIA, REGISTRAR UM ELOGIO. A submission selects one. They cannot be created, deleted, renamed or removed. | CONFIRMED | DB enum `manifestation_category` + `manifestation_categories()` (labels fixed, identical in every interface language); the fixed form shows them read-only. **Implemented (Phase 03)**; used by submissions since Phase 04. |
| BR-36 | Observation text is optional. | CONFIRMED | Nullable column; configurable server-side limit (default 2000). **Implemented (Phase 04)**. |
| BR-37 | Photo and video attachments are optional, and the form says so. | CONFIRMED | Signed upload to a private bucket; limits in BR-64. **Implemented (Phase 04)**. |
| BR-38 | A protocol is generated for each submission and shown to the resident. | CONFIRMED | Format `ZP-YYMM-XXXXXX` (random, unambiguous alphabet), unique, generated in the database (owner decision, Phase 04). No status lookup. **Implemented and tested**. |
| BR-39 | The resident form is mobile-first. | CONFIRMED | Design: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). |
| BR-22 | Residents never access internal data; the `anon` role has no table grants. | CONFIRMED (security requirement) | DB: all tables revoke `anon`. **Implemented** for Phase 01 tables; a convention for all future tables. |
| BR-23 | Public submissions are rate-limited and validated server-side. | RECOMMENDED | `public-form` Edge Function; see BR-66. **Implemented (Phase 04)**. |
| BR-24 | A manifestation records what the resident saw: environment name and level (kind, number, name) at submission time. | RECOMMENDED (replaces "template version", Phase 04) | Snapshot columns on `manifestations`. **Implemented**. |
| BR-25 | Submissions to an inactive QR Code, or to an inactive condominium/environment, are rejected. QR Codes never expire otherwise. | RECOMMENDED | `private.public_qr()`. **Implemented and tested (Phase 04)**. |
| BR-63 | Every QR Code opens the **same fixed form**; only the condominium, environment and level differ. No templates, no per-QR form selection. **Phase 05:** contextual tips (generic tips and the environment's guidance) are no longer shown. **Phase 06 (owner decision 2.2):** the hints under the categories are removed too; the form shows a single restrained orange information box encouraging anonymous reports (BR-82). | CONFIRMED (Phase 04, A1; tips removed by the Phase 05 brief; hints removed in Phase 06) | `web/src/public`, `public_form_resolve` (no `guidance` key since Phase 05). **Implemented and tested**. |
| BR-64 | Attachment limits (configurable, `private.public_form_settings`): up to 5 photos of ≤ 10 MB and 1 video of ≤ 50 MB and ≤ 120 s per submission. | CONFIRMED (owner: "Up to 5 photos - larger videos"; video lowered from 100 MB to 50 MB on 2026-12-07 to stay on the Supabase Free plan, whose upload limit is 50 MB) | Browser + Edge Function + DB + bucket limits; video duration checked in the browser only. **Implemented and tested**. |
| BR-65 | Attachments are stored privately and accepted only when their real content (file signature) matches the declared photo/video type. | RECOMMENDED (Phase 04 security requirement) | Private bucket without policies; `fileSignature.ts`. **Implemented and tested**. |
| BR-66 | Public submissions are protected against abuse: per-sender and per-QR rate limits, idempotent retries (same protocol), body size limit, safe error codes. | RECOMMENDED (Phase 04 security requirement) | `public_form_rate_check`, `submission_key`. **Implemented and tested**. |

Whether every category (including REGISTRAR UM ELOGIO) creates an operational occurrence is
OPEN (Q-P14).

## 3. Locations, QR Codes and the (retired) templates

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-09 | QR Code templates can be reused across multiple QR Codes. | **RETIRED (Phase 04, A1)** — history kept read-only | `qr_codes.template_id` (many-to-one); templates linked to many environments. **Implemented**. |
| BR-10 | When a template changes, administrators choose whether the change applies to all existing linked QR Codes or only to newly created QR Codes. | **RETIRED (Phase 04, A1)** | `admin_save_template_version(…, apply_mode)`; refused without a mode when QR Codes are linked; UI dialog with no default. **Implemented and tested** ([TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md)). |
| BR-26 | Template versions are immutable; content changes always create a new version. | **RETIRED (Phase 04, A1)** — versions remain immutable history | Insert-only `qr_template_versions` (trigger rejects update/delete). **Implemented and tested**. |
| BR-57 | Location hierarchy is Condominium → Environment. Environment names are free text, unique per condominium, manually ordered, with an optional free-text location. (Resident guidance is **permanently retired**, BR-83.) An environment never moves to another condominium. Towers are not modelled; since Phase 04 an environment sits on a building level, and since Phase 08 it **must** (BR-70, BR-88); names are unique per parent level (BR-91). | CONFIRMED (Phase 03 owner decision, extended in Phase 04) | `environments` table, unique index, `environments_guard`. **Implemented and tested** ([CONDOMINIUM_MANAGEMENT.md](CONDOMINIUM_MANAGEMENT.md)). |
| BR-58 | Template content is a fixed set of texts (title, intro, instructions, guidance and examples, observation label/help, attachment instructions, confirmation). Each template version holds the shared texts; each environment may add its own (non-versioned) guidance. Templates are linked to environments, and a QR Code may only use a template linked to its environment. | **RETIRED (Phase 04, A1)** — environment guidance remains (BR-63) | `private.validate_template_definition`; composite FK `qr_codes → qr_template_environments`. **Implemented and tested**. |
| BR-59 | An environment may have several active QR Codes. Renaming the environment, changing its level or the QR label never changes the QR Code's token, condominium or environment (historical template references are frozen). | RECOMMENDED (Phase 03) | `qr_codes_guard`. **Implemented and tested**. |
| BR-61 | Condominiums are unique by name + address (case and surrounding spaces ignored). | RECOMMENDED (Phase 03, "prevent duplicates") | Unique index `condominiums_name_address_key`. **Implemented and tested**. |
| BR-67 | Every condominium has exactly one TÉRREO, created with it; it cannot be deleted, duplicated or moved. | CONFIRMED (Phase 04, A2) | Trigger `condominiums_create_ground`, `condominium_levels_guard`, unique partial index. **Implemented and tested**. |
| BR-68 | Floors are always above TÉRREO and numbered 1º, 2º… upward by position, gap-free. **Superseded for garages by BR-87 (Phase 08)**: garages are never above TÉRREO. Numbers always follow the position. | CONFIRMED (Phase 04; garage part replaced in Phase 08) | `lib/structure.ts` (editor) and `admin_save_condominium_structure` / view `condominium_level_labels` (authoritative). **Implemented and tested**. |
| BR-69 | Leisure areas have their own name (default ÁREA DE LAZER, ≤ 60 chars) and no number. **Phase 08:** they are independent levels outside the vertical stack (`position` NULL, own `sort_order`); several may exist and reordering them never changes floor or garage numbers. | CONFIRMED (Phase 04; Phase 08 owner brief) | Check constraints `condominium_levels_position_rule` / `_sort_rule`, save RPC. **Implemented and tested**. |
| BR-70 | A structure card (level) is not an environment. Every environment sits on exactly one active level of its condominium (Phase 08, BR-88; "Todo o condomínio" removed). A level with active environments cannot be removed; removed levels are archived, never deleted. | CONFIRMED (Phase 04 owner decision) | `environments.level_id` (composite FK), `environments_guard`, save RPC (`23503`). **Implemented and tested**. |
| BR-40 | No production QR Code is generated, printed or distributed before the production domain is selected (deferred deployment decision D-01). | CONFIRMED | Process: [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md#deferred-deployment-decisions); base URL from `VITE_PUBLIC_FORM_BASE_URL` (fallback: app origin), never hard-coded; every label carries a "TESTE" banner. **Implemented (Phase 03)**. |

## 4. Occurrence lifecycle

### 4.1 Confirmed rules

| ID | Rule | Status |
|---|---|---|
| BR-11 | Each occurrence has two independent but related status flows: field supervisor and coordinator. | CONFIRMED |
| BR-12 | The coordinator must register **CIENTE** before the field supervisor can begin **EXECUÇÃO**. | CONFIRMED |
| BR-41 | The field supervisor's **ASSUMIDO** action is separate from coordinator acknowledgment: it does **not** require CIENTE. | CONFIRMED |
| BR-13 | An occurrence is closed only when the supervisor flow is **CONCLUÍDO** and the coordinator flow is **CONCLUSÃO VALIDADA**. | CONFIRMED |
| BR-32 | The **coordinator** may reopen an occurrence when the resolution is unsatisfactory. | CONFIRMED |
| BR-30 | Reopening preserves the complete previous history and returns the field supervisor's flow to **EXECUÇÃO**. | CONFIRMED |
| BR-15 | Reopened occurrences preserve their previous history. | CONFIRMED |
| BR-14 | All employee actions are auditable. | CONFIRMED |
| BR-42 | Every action is recorded with the responsible user and the timestamp. | CONFIRMED |
| BR-71 | Reopen returns the coordinator flow to **MONITORAMENTO** and the encarregado flow to **EXECUÇÃO**; a reason is mandatory. Reopen is possible once the encarregado flow is CONCLUÍDO (before or after validation). | CONFIRMED (Phase 05 owner decision) |
| BR-72 | All four categories (including SUGERIR UMA MELHORIA and REGISTRAR UM ELOGIO) follow the same workflow. | CONFIRMED (Phase 05 owner decision) |
| BR-73 | Only the encarregado who assumed the occurrence may continue it (EXECUÇÃO, evidence, CONCLUÍDO, observations). There is no transfer in this phase. | CONFIRMED (Phase 05 owner decision) |
| BR-74 | Coordinators never change the encarregado flow. ADM is read-only on both flows but may add observations. | CONFIRMED (Phase 05 owner decision) |
| BR-75 | Strict order in both flows: no step is skipped, nothing goes backwards except through reopen. CONCLUSÃO VALIDADA only after CONCLUÍDO. | CONFIRMED (Phase 05 owner decision) |
| BR-76 | Staff may add observations at any time (coordinators: "interventions"). The assignee adds photo/video evidence during EXECUÇÃO and when completing. | CONFIRMED (Phase 05 brief) |
| BR-77 | Staff evidence limits are the resident limits (BR-64) **per action**: up to 5 photos ≤ 10 MB and 1 video ≤ 50 MB / 120 s; real content checked (BR-65); files are kept (no deletion). | CONFIRMED (Phase 05 owner decision) |
| BR-78 | Resident attachments and staff evidence are opened only through short-lived signed URLs (5 minutes) issued after a server-side permission check; buckets stay private. | CONFIRMED (Phase 05 security requirement) |
| BR-79 | No duplicate or spam handling of manifestations in this phase (deferred). | CONFIRMED (Phase 05 owner decision) |

### 4.2 Confirmed status model

**Field supervisor (encarregado) flow** [CONFIRMED]

| Order | Label | Code (proposed) | Notes |
|---|---|---|---|
| 1 | NOTIFICADO | `notified` | Initial. |
| 2 | ASSUMIDO | `assumed` | Independent of CIENTE (BR-41). |
| 3 | EXECUÇÃO | `in_execution` | Requires coordinator CIENTE or later (BR-12). Target state on reopen (BR-30, BR-71). |
| 4 | CONCLUÍDO | `completed` | Final for this flow. |

**Coordinator (coordenador) flow** [CONFIRMED]

| Order | Label | Code (proposed) | Notes |
|---|---|---|---|
| 1 | NOTIFICADO | `notified` | Initial. |
| 2 | CIENTE | `acknowledged` | The acknowledgment required by BR-12. |
| 3 | MONITORAMENTO | `monitoring` | Counts as acknowledged. Target state on reopen (BR-71). |
| 4 | CONCLUSÃO VALIDADA | `completion_validated` | Final for this flow. Counts as acknowledged. |

Labels are displayed exactly as above, in every interface language. The English codes are internal
identifiers (PostgreSQL enums `supervisor_status`, `coordinator_status`). A closed occurrence is
shown as **OCORRÊNCIA ENCERRADA!**.

Derived occurrence state (computed from the two flows, not stored independently):

```
closed : supervisor = CONCLUÍDO  AND  coordinator = CONCLUSÃO VALIDADA   (BR-13)
open   : otherwise
```

### 4.3 Implementation rules

| ID | Rule | Status |
|---|---|---|
| BR-27 | The database rejects any state where the supervisor flow is EXECUÇÃO or CONCLUÍDO while the coordinator flow is NOTIFICADO. This is the database form of BR-12, so it is not only a UI check. | RECOMMENDED (direct consequence of BR-12) |
| BR-28 | Status changes happen only through server-side workflow functions (RPC). These validate the transition, the actor's role and condominium access, and write an `occurrence_events` row with actor and timestamp in the same transaction (BR-42). Clients have no direct UPDATE grant on status columns. | RECOMMENDED |
| BR-29 | When both flows reach their final states, the occurrence is closed automatically (`closed_at` set, `closed` event written). Because validation requires CONCLUÍDO (BR-75), closure happens in the validation transaction. | RECOMMENDED (implements BR-13). **Implemented and tested (Phase 05)** |
| BR-43 | On reopen: `cycle` is incremented, `closed_at` is cleared, the supervisor flow is set to EXECUÇÃO, the coordinator flow to MONITORAMENTO (BR-71), and a `reopened` event with the coordinator's reason is written. Earlier events, attachments and status history are never modified or deleted. | CONFIRMED (Q-P13 answered in Phase 05). **Implemented and tested** |
| BR-44 | ASSUMIDO before EXECUÇÃO; CONCLUSÃO VALIDADA only after CONCLUÍDO. | CONFIRMED (BR-75, Phase 05). **Implemented and tested** |
| BR-31 | Who may change each flow. Coordinator flow: coordinators with access to the condominium. Supervisor flow: supervisors with access to the condominium; after ASSUMIDO only the assignee (BR-73). Admins act on neither flow; coordinators never on the supervisor flow (BR-74). | CONFIRMED (Q-P5, Q-P16 answered in Phase 05). **Implemented and tested** |
| BR-33 | `occurrence_events` and `audit_log` are append-only. | RECOMMENDED. **Implemented and tested** (both reject update/delete/truncate). |

### 4.4 Workflow diagram

```mermaid
stateDiagram-v2
    direction LR
    state "Supervisor flow" as S {
        state "NOTIFICADO" as s1
        state "ASSUMIDO" as s2
        state "EXECUÇÃO" as s3
        state "CONCLUÍDO" as s4
        [*] --> s1
        s1 --> s2 : supervisor assumes (no CIENTE needed, BR-41)
        s2 --> s3 : only if coordinator has registered CIENTE (BR-12)
        s3 --> s4
        s4 --> s3 : coordinator reopens with a reason (BR-30, BR-71)
    }
    state "Coordinator flow" as C {
        state "NOTIFICADO" as c1
        state "CIENTE" as c2
        state "MONITORAMENTO" as c3
        state "CONCLUSÃO VALIDADA" as c4
        [*] --> c1
        c1 --> c2
        c2 --> c3
        c3 --> c4
        c4 --> c3 : reopen (BR-71)
        note right of c4 : only after CONCLUÍDO (BR-75)
    }
```

Closure: `CONCLUÍDO ∧ CONCLUSÃO VALIDADA ⇒ closed`.

## 5. Notifications

| ID | Rule | Status |
|---|---|---|
| BR-45 | Internal notifications are always available, independently of browser push permission. | CONFIRMED |
| BR-46 | Recipients (internal and push, owner matrix): new manifestation → ADM, coordinators and encarregados with access; ASSUMIDO, EXECUÇÃO, CONCLUÍDO → coordinators; CIENTE → the assignee, or all encarregados with access if nobody assumed; closed → assignee + coordinators; reopened → assignee + coordinators; MONITORAMENTO and observations → nobody. The actor is never notified of their own action. | CONFIRMED (Q-P7 answered in Phase 05). **Implemented and tested** |
| BR-80 | Push payloads are lock-screen safe: title + protocol only, never the condominium, environment, observation or names. One notification per event and user (deduplicated). | CONFIRMED (Phase 05 brief). **Implemented and tested** |
| BR-47 | Notifications (internal and push) respect roles and condominium access. | CONFIRMED |
| BR-48 | Clicking a notification opens the corresponding occurrence. | CONFIRMED |
| BR-49 | Denying permission never blocks use of the application; users may enable notifications later. | CONFIRMED |
| BR-50 | Standard browser/device notification behaviour only: no custom sounds, audio or vibration. No WhatsApp Business API. Ordinary sharing of occurrence links is allowed. | CONFIRMED |

Details: [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md).

## 6. Auditing

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-14a | Every INSERT/UPDATE/DELETE on audited tables is journaled in `audit_log`, with actor, actor role snapshot, before/after data and changed fields. | RECOMMENDED | DB trigger `private.audit_row_change`. **Implemented** for `profiles`, `condominiums`, `user_condominiums` and (Phase 03) `environments`, `qr_templates`, `qr_template_versions`, `qr_template_environments`, `qr_codes`. Every future operational table must attach it. |
| BR-14b | `audit_log` cannot be updated, deleted or truncated by any API role, including `service_role`. | RECOMMENDED | DB grants plus immutability triggers. **Implemented and tested**. |
| BR-14c | Only admins can read `audit_log`. Operational history visible to coordinators and supervisors comes from `occurrence_events`. | RECOMMENDED | RLS. **Implemented** for `audit_log`. |

## 7. Interface language

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-51 | The interface is available in Português (pt-BR), English and Español. pt-BR is the default for every first-time user; the browser language is not used. | CONFIRMED (Phase 02) | DB default `profiles.preferred_locale = 'pt-BR'` plus check constraint; frontend default. **Implemented and tested**. Details: [I18N.md](I18N.md). |
| BR-52 | The language preference belongs to each user: it persists across sessions and devices, and changing it never affects another user. Only the user can change their own language (administrators cannot). | CONFIRMED (persist per user, independent); RECOMMENDED (admins cannot change it) | Column grant plus RLS (own row) plus trigger `profiles_guard_locale`. **Implemented and tested** (pgTAP, E2E). |

## 8. Supervision, privacy and retirement (Phase 06)

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-81 | Staff names may be shown in the occurrence history and in the supervision dashboard (who assumed, acted, observed, completed, validated). No other profile data (e-mail, phone, scope) is exposed to other staff. | CONFIRMED (owner decision 2.1) | Names come from the history snapshot `occurrence_events.actor_name`; profiles stay readable only by their owner and admins. **Implemented and tested**. |
| BR-82 | The public form shows **one** orange information box encouraging anonymous reports: no name/phone/apartment is asked, describe what you saw (a photo helps), avoid personal data in the text. It does not claim that technical/network data is never processed (the rate limit uses a keyed hash of the sender address). No identification fields. | CONFIRMED (owner decision 2.2) | `web/src/public/PublicFormPage.tsx` (`pf-anonymous`), i18n pt-BR/en/es. **Implemented and tested**. |
| BR-83 | Environment guidance (`environments.resident_guidance`) is permanently retired: never displayed, no controls, not reusable. Existing values are kept (no destructive migration). | CONFIRMED (owner decision 2.3) | Column privileges revoked from `authenticated` (select/insert/update) in `20261208100000`; not returned by the public form. **Implemented and tested**. |
| BR-84 | The supervision dashboard is available only to ADM and coordinators with TODOS; restricted coordinators and encarregados are refused. Every number comes from server-side aggregation of real records; no overdue classification until a deadline rule is approved; no rankings or quality inference. | CONFIRMED (Phase 06 brief) | `dashboard_*` functions (SECURITY INVOKER + role gate). Definitions: [DASHBOARD.md](DASHBOARD.md). **Implemented and tested**. |
| BR-85 | Abandoned staff evidence uploads (unused slots older than their lifetime) are removed with their files, like resident uploads; failed uploads never create attachment records. | RECOMMENDED (same policy as BR-64, applied to staff) | `occurrence_expired_uploads`, `occurrence_forget_uploads`, `occurrence-media`. **Implemented and tested**. |
| BR-86 | Failed push deliveries scheduled for retry are retried automatically (every minute, only when due). | RECOMMENDED | `pg_cron` job `zap-push-retry`. **Implemented and tested**. |

## 9. Building structure and hierarchy (Phase 08)

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-87 | *Superseded by BR-95 (editor correction).* Phase 08: garages always below TÉRREO, floors always above. Now the default arrangement only; numbers follow the actual position. | CONFIRMED (Phase 08 brief) | `condominium_levels_side_rule`, `check_condominium_structure`, `private.write_condominium_structure`, `lib/structure.ts`. **Implemented and tested**. |
| BR-88 | Every environment has exactly one parent structural level (active, same condominium). No parentless environments. | CONFIRMED (Phase 08 brief) | `environments.level_id NOT NULL`, composite FK, `environments_guard` (`23502` / `23503` / `23514`). **Implemented and tested**. |
| BR-89 | Children are optional and created only by the ADM; creating a level or a condominium never creates an environment. | CONFIRMED (Phase 08 brief) | RLS (admin-only insert/update on `environments`); no trigger creates environments. **Implemented and tested**. |
| BR-90 | One level of nesting only: structural level → environment. Environments have no children. | CONFIRMED (Phase 08 brief) | Schema (no parent column on `environments`). **Implemented**. |
| BR-91 | The same environment name is allowed under different parents; duplicates under the same parent are refused (case and surrounding spaces ignored); archived children never block a new one. | CONFIRMED (Phase 08 brief) | Unique partial index `environments_parent_name_key (level_id, lower(btrim(name))) WHERE is_active`. **Implemented and tested**. |
| BR-92 | Locations are always shown as **PARENT → CHILD** (e.g. "2º ANDAR → Hall social"), in every interface language. | CONFIRMED (Phase 08 brief) | `web/src/lib/location.ts`, i18n pt-BR/en/es. **Implemented and tested**. |
| BR-93 | Structure saves use optimistic concurrency: a save based on a stale version is refused (`ZP409`) and nothing changes; reordering keeps level ids, so environments, QR Codes and history stay attached. | CONFIRMED (Phase 08 brief) | `condominiums.structure_version` + guard trigger, row locks in the save RPC. **Implemented and tested**. |
| BR-95 | The structure is shown top to bottom like the building: what is above TÉRREO, TÉRREO, what is below it (default: floors, TÉRREO, garages, leisure areas). The ADM may drag whole sections above or below TÉRREO, which never moves; the order is saved per condominium and shown identically after reopening. Numbers follow the actual position: positive above TÉRREO, negative below, sequential and gap-free on each side, for floors and garages alike (a garage moved above TÉRREO stays a garage with a positive number); leisure areas are unnumbered. A level never changes category or leaves its own section. | CONFIRMED (editor reorganisation brief + correction) | `condominiums.structure_layout`, `condominium_levels.position`, `check_condominium_structure`, `condominium_level_labels`, `admin_save_condominium_layout`, `web/src/lib/structure.ts`. **Implemented and tested**. |
| BR-96 | Environments are managed in the Estrutura tab under their parent level (no separate Ambientes tab). "+ Ambiente" fixes the parent; an optional first QR Code (default: no) is created in the same transaction as the environment — both or neither. | CONFIRMED (editor reorganisation brief) | `admin_create_environment` (security invoker: RLS, guards and audit apply). **Implemented and tested**. |
| BR-97 | **At most one active QR Code per environment**, enforced by the database (partial unique index `qr_codes_one_active_per_environment`) for single creation, creation with the environment, batch, re-activation and concurrent requests; a refused attempt shows "Este ambiente já possui um QR Code ativo" and leaves the existing code unchanged; inactive codes are kept as history. QR Codes can be generated in batch for selected environments; an environment that already has an active QR Code is skipped, never duplicated; each environment gets its own result. The QR Codes list is grouped (collapsible, with counts) by each code's real parent level. | CONFIRMED (editor reorganisation brief) | `admin_generate_qr_codes` (per-environment advisory lock and subtransaction), `web/src/admin/QrCodeList.tsx`. **Implemented and tested**. |
| BR-98 | **Every new structural level gets exactly one default environment** with exactly one active QR Code, in the same transaction: TÉRREO "Hall", floor "Andar N", garage "Estacionamento GN" (N = garage number), leisure "Área comum". Existing levels get none retroactively. | CONFIRMED (final release brief) | `private.levels_create_default_environment` trigger; pgTAP 11. **Implemented and tested**. |
| BR-99 | **Generated names follow the number; custom names are kept.** After every structure save the auto-named default of a floor or garage is renamed to its current number (same row, same parent, same QR Code). Any rename by a user clears `auto_name`; that name is never changed by the system again. | CONFIRMED (final release brief) | `private.sync_default_environment_names`, `environments_name_origin`; pgTAP 11. **Implemented and tested**. |
| BR-100 | **Removing a level archives its default environment** and deactivates its QR Code (history kept); any other active environment still blocks the removal. | DERIVED (BR-98 would otherwise make every level unremovable) | `write_condominium_structure`; pgTAP 11. **Implemented and tested**. |
| BR-101 | **One authoritative name per person**: `profiles.full_name`, referenced by the stable user id. Every stored display copy (history `actor_name`, evidence `uploaded_by_name`) is rewritten by trigger on rename, so team, history, assignment, dashboard (performance by coordination), notifications and reports, on the website and in the Windows app, show the current name. Existing stale copies were corrected by the migration. Nothing else in history changes. | CONFIRMED (consolidated 1.2.0 brief) | `profiles_sync_name`, `private.sync_person_name`; pgTAP 12, E2E. **Implemented and tested**. |
| BR-102 | **SUPERSEDED by BR-107 (1.3.0).** ~~**Compliments** (category `compliment`) have only NOTIFICADO → CIENTE on the encarregado side and on the coordination side; when both are CIENTE the compliment is closed. No ASSUMIDO / EXECUÇÃO / CONCLUÍDO / MONITORAMENTO / CONCLUSÃO VALIDADA and no artificial events; enforced by the database (`ZP409`). Who acknowledged and when is recorded. Other categories keep their workflow.~~ | REPLACED | Removed by migration `20261216100000`. |
| BR-103 | **"Forçar conclusão"**: ADM and coordinators (never encarregados) can close any open, non-compliment occurrence regardless of its status, after a confirmation and a mandatory justification. Final statuses CONCLUÍDO / CONCLUSÃO VALIDADA, removed from open indicators, history event `force_completed` with who, when and the justification. The ADM has no other status control (observation only); coordinators keep theirs. | CONFIRMED (consolidated 1.2.0 brief) | `occurrence_force_complete`; pgTAP 12, E2E. **Implemented and tested**. |
| BR-104 | **Permanent deletion of a team account** ("Excluir", separate from the recoverable deactivation): ADM only, never the ADM's own account nor the last active administrator, after a consequences dialog and the account's name (or username) typed exactly. Removes the Auth user, sessions, profile, preferences, assignments, notifications, push subscriptions and the account's unused upload slots. History rows keep the event and the role but lose the person (`actor_id` / `actor_name` null, shown as "Conta excluída"); occurrences it had assumed become unassigned; other users' records are untouched. One transaction; summary audited. | CONFIRMED (consolidated 1.2.0 brief) | `admin_delete_staff`, `admin-users` `delete_account`, `StaffDetailPage`; pgTAP 12, E2E `consolidated-1-2`. **Implemented and tested**. |
| BR-105 | **Permanent deletion of a condominium**: ADM only, consequences dialog + the condominium's name typed. Removes, in one transaction, its levels, environments, QR Codes (links stop working), submissions, occurrences, history, attachments, notifications and team assignments; its files in Storage are queued and removed through the Storage API right after. Team accounts and other condominiums are untouched. **Previous backups are never modified or deleted by this action** (they remain under the backup retention policy, docs/BACKUP.md). | CONFIRMED (consolidated 1.2.0 brief) | `admin_delete_condominium`, `private.storage_purge`, `admin-users` `delete_condominium` / `purge_storage`, `CondominiumDetailPage`; pgTAP 12, E2E. **Implemented and tested**. |
| BR-106 | Editing an environment changes only its name and optional location, never its parent level (no "Nível pai" field). QR Code folders open collapsed each time the section opens; manual expand/collapse is kept. | CONFIRMED (consolidated 1.2.0 brief) | `EnvironmentDialog`, `QrCodeList`; E2E `consolidated-1-2`, `editor-ux`. **Implemented and tested**. |
| BR-107 | **Compliments are their own read-only section ("Elogios")**, between Ocorrências and Painel de Supervisão, for ADM, coordinators and encarregados alike (read-only for all; each sees only their condominiums). A compliment is the manifestation itself: text, condominium, location, submission date and resident attachments. It never becomes an occurrence, so it has **no workflow at all** (no NOTIFICADO / CIENTE / ASSUMIDO / EXECUÇÃO / CONCLUÍDO / MONITORAMENTO / validation, no history, no assignee, no notification, no acknowledgment). It does not appear in Ocorrências (lists, filters, counters). Compliments created before 1.3.0 kept their manifestation and attachments; their former workflow wrapper (occurrence, events, notifications) was moved whole into the private archive `private.compliment_workflow_archive`. The database refuses any compliment occurrence (CHECK) and the encarregado CIENTE step is retired. The supervision dashboard counts compliments from the manifestations (total received, category, environment, volume); they are neither open nor closed. | CONFIRMED (final change brief, 1.3.0) | Migration `20261216100000_compliments_section.sql` (view `public.compliments`, `dashboard_summary`), `web/src/compliments/*`; pgTAP 13, E2E `compliments-1-3` (superseded by `consolidated-1-4`). Notifications: see BR-110. **Implemented and tested**. |
| BR-108 | **Floor numbering relative to TÉRREO (1.4.0)**: TÉRREO is the reference (0, shown as "TÉRREO"). Numbers are counted **per category and per side**: the floors above TÉRREO always start at 1º ANDAR, whatever garages or leisure areas sit above or below them; floors below TÉRREO are basements numbered by position from TÉRREO downwards (1º SUBSOLO, 2º SUBSOLO, …; default environment "Subsolo N"). Garages keep their own numbering and naming (GARAGEM n above, GARAGEM -n below; default environment "Estacionamento GN"). The numbers propagate to the structure cards, level names, default environment names, QR Code folders and labels; custom names are kept (BR-99). Refines BR-95; nothing else in the structure rules changes. | CONFIRMED (final consolidated brief, 1.4.0) | View `condominium_level_labels`, `private.default_environment_name`, `web/src/lib/structure.ts`; pgTAP 10/14, vitest, E2E `consolidated-1-4`, `editor-ux`. **Implemented and tested**. |
| BR-109 | **"Elogios e Sugestões" (1.4.0)** replaces "Elogios": compliments (`compliment`) and suggestions (`improvement_suggestion`) are read-only manifestations for ADM, coordinators and encarregados within their condominiums, never occurrences, with no workflow (DB CHECK `occurrences_not_feedback`). Existing suggestions kept their manifestation and attachments; their former workflow wrapper was moved to `private.compliment_workflow_archive` (nothing deleted or duplicated). Pages: condominium cards → list (filter Elogios / Sugestões / Todos; sort Mais novos / Mais antigos by submission date; both kept while navigating) → detail, each with a way back. The dashboard counts suggestions as received, never as open or closed. | CONFIRMED (final consolidated brief, 1.4.0) | Migration `20261217100000_consolidated_1_4.sql` (view `public.feedback`, `dashboard_summary`), `web/src/feedback/*`; pgTAP 14, E2E `consolidated-1-4`. **Implemented and tested**. |
| BR-110 | **Feedback notifications (1.4.0)**: each new compliment or suggestion notifies, once, every ADM, coordinator and encarregado with access to its condominium (notification type `feedback`, unique per manifestation and recipient): notification center, Web Push / Windows notification, unread counter in the navigation, orange highlight and numeric counter on unread cards. Read state is per user and updates in real time; opening the detail marks it read. This supersedes the "no notification" part of BR-107. | CONFIRMED (final consolidated brief, 1.4.0) | `private.feedback_notify`, `notifications_mark_read(p_manifestation_id)`, `dispatch-push`; pgTAP 14, E2E `consolidated-1-4`. **Implemented and tested**. |
| BR-111 | **System logs (ADM only, 1.4.0)**: important events (manifestation received, occurrence assigned / status changed / concluded / forcibly concluded / reopened / reassigned, accounts, condominiums, structure, environments and QR Codes) are recorded with description, category, occurrence id and protocol, condominium, location, responsible user and time. The table is append-only (update, delete and truncate refused by triggers, even for the service role), has no foreign keys so entries survive the deletion of what they describe, is written only by database triggers, and is readable only by administrators (RLS + `admin_system_logs` → `require_admin`). The existing `audit_log` is unchanged. Occurrence sorting (Mais novos / Mais antigos by original submission date) joins the existing Em aberto / Encerradas / Todas filters. | CONFIRMED (final consolidated brief, 1.4.0) | `public.system_logs`, `private.log_event`, `admin_system_logs`, `web/src/admin/LogsPage.tsx`; pgTAP 14, E2E `consolidated-1-4`. **Implemented and tested**. |
| BR-112 | **Ocorrências unread indicator (1.5.0)**: the Ocorrências sidebar item shows the orange vertical bar and a counter, like Elogios e Sugestões. The counter is the number of occurrences with at least one unread notification of the signed-in user (RLS: own notifications in accessible condominiums); real time through the notifications channel. Read rule: opening an occurrence marks all of its notifications read for that user only (`notifications_mark_read`); listing occurrences marks nothing. No workflow change. | CONFIRMED (1.5.0 brief) | `web/src/app/AppShell.tsx`, `web/src/notifications/NotificationsProvider.tsx`; E2E `release-1-5`. **Implemented and tested**. |
| BR-113 | **Environment defaults and QR permanence (1.5.0)**: the "Gerar o QR Code deste ambiente agora?" choice starts on "Sim" (environment and QR Code created together, never a second active QR Code); "Não" creates the environment only. In the structure editor, an auto-named default environment of a floor or garage shows the name its new position gives it before saving (custom names untouched; if an active sibling already has that name the current one is kept, exactly like the save). Existing QR Codes never change: id, public token, condominium, environment and public URL survive moves, renames, folder reorganization, migrations and releases (trigger `qr_codes_guard`; one active QR per environment, `qr_codes_one_active_per_environment`). | CONFIRMED (1.5.0 brief) | `web/src/admin/EnvironmentDialogs.tsx`, `web/src/admin/StructureEditor.tsx`, `defaultEnvironmentName` in `web/src/lib/structure.ts`; pgTAP 15, E2E `release-1-5`. **Implemented and tested**. |
| BR-114 | **Condominium Master QR Code (1.6.0)**: every condominium has exactly one Master QR Code (scope 'condominium', no environment), created atomically with the condominium and backfilled idempotently for existing ones; named after the condominium (current name); never part of the building structure; first folder in QR Codes › condominium; opened from "Abrir QR Code" next to "Editar". Its public form shows only the condominium's name and asks for no environment; the submission belongs to the condominium (environment NULL, no invented environment) and follows the normal workflow, permissions (condominium access) and notifications. Existing environment QR Codes are never changed; identity (token, condominium, environment, scope) is immutable. | CONFIRMED (1.6.0 brief) | Migration `20261218100000_condominium_master_qr.sql`; `web/src/admin/qrData.ts`, `QrCodeList.tsx`, `QrCodeDetailPage.tsx`, `CondominiumDetailPage.tsx`, `web/src/public/PublicFormPage.tsx`, `web/src/lib/location.ts`; pgTAP 16, E2E `release-1-6`. **Implemented and tested**. |
| BR-94 | An occurrence keeps its **original** location (immutable submission snapshot) and shows its **current** location (live structure). The interface shows only the current location (detail, cards, notifications, dashboard); the original snapshot is preserved in the database and in `occurrence_locations` but not displayed (owner UI decision after the Phase 08 review). | CONFIRMED (Phase 08 brief) | View `occurrence_locations` (security_invoker, same RLS as occurrences), `web/src/occurrences/OccurrenceLocation.tsx`. **Implemented and tested**. |
