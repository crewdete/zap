# Zap Pro Connect — Business Rules

> Rule IDs are stable; reference them from code comments, migrations and tests.
> Markers: **[CONFIRMED]** stated by the project owner · **[RECOMMENDED]** proposal awaiting
> sign-off · **[OPEN]** undecided (see [PRODUCT_SPECIFICATION.md § 10](PRODUCT_SPECIFICATION.md#10-open-and-resolved-questions)).
>
> "Enforced by" states where the rule is (or will be) enforced. Only items marked
> **implemented** exist in the repository today. Last consolidated in Phase 01.1; BR-51/BR-52
> added and BR-17 updated in Phase 02.

## 1. Access and permissions

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-01 | Administrators can access all condominiums. | CONFIRMED | DB: `profiles.condominium_scope = 'all'` is forced for `admin` (check constraint), plus `private.can_access_condominium()`. **Implemented** (migration `20261204120100`). |
| BR-02 | Field supervisors can only access condominiums assigned to them. | CONFIRMED | DB: scope is forced to `'assigned'`; access via `user_condominiums`. **Implemented**. |
| BR-03 | Coordinators can access all condominiums by default. | CONFIRMED | DB: trigger `profiles_apply_defaults` sets scope `'all'` when omitted. **Implemented**. |
| BR-04 | A coordinator may instead be assigned specific condominiums. | CONFIRMED | DB: a coordinator may have scope `'assigned'` plus `user_condominiums` rows. **Implemented**. |
| BR-05 | A coordinator with "All condominiums" is a *general coordinator*. | CONFIRMED | Definition: `role = 'coordinator' and condominium_scope = 'all'`. **Implemented**. |
| BR-06 | General-coordinator access dynamically includes newly created condominiums. | CONFIRMED | Scope `'all'` is evaluated at query time, with no per-condominium rows. **Implemented and tested**. |
| BR-16 | Only administrators change roles, condominium scopes, assignments or activation state. | RECOMMENDED | DB: `profiles_guard_update` trigger plus RLS. **Implemented**. |
| BR-17 | Deactivated staff immediately lose access to all data, except reading their own profile row (so the UI can explain the situation). | RECOMMENDED | DB: helpers require `is_active`. **Implemented and tested** (pgTAP; E2E with a still-valid JWT). UI: the profile is re-checked on focus/visibility and every 60 s, signing the user out with an explanation (Phase 02). Banning the auth user and revoking refresh tokens via the `admin-users` Edge Function is deferred to staff management. |
| BR-18 | The platform must always keep at least one active administrator. | RECOMMENDED | DB: `profiles_protect_last_admin` trigger. **Implemented**. |
| BR-19 | Staff records and condominiums are deactivated/archived, never deleted. | RECOMMENDED | DB: no DELETE grant; `on delete restrict` from `auth.users`. **Implemented**. |
| BR-20 | Admins never receive condominium assignments (they already access everything). | RECOMMENDED | DB: `user_condominiums_validate` trigger. **Implemented**. |
| BR-21 | If a coordinator changes from "All condominiums" to specific ones, their previous assignment rows (if any) become effective again. While scope is `'all'`, assignment rows are ignored. | RECOMMENDED | DB semantics of `user_condominiums`. **Implemented**. |

## 2. Residents and manifestations

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-07 | Residents submit manifestations anonymously. Name, telephone number and apartment number are **not** required. | CONFIRMED | Planned: no resident identity columns; submissions only via Edge Function. |
| BR-08 | Each QR Code identifies a permanent condominium environment. | CONFIRMED | Planned: `qr_codes.environment_id` immutable; token never reused (see [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md)). |
| BR-34 | The condominium and environment are identified automatically from the QR Code. The resident never provides them, and the server derives them from the token only. | CONFIRMED | Planned: `submit-manifestation` Edge Function. |
| BR-35 | The form has exactly four principal categories: SOLICITAR REFORÇO NA LIMPEZA, SOLICITAR ATENÇÃO NA ZELADORIA, SUGERIR UMA MELHORIA, REGISTRAR UM ELOGIO. A submission selects one. | CONFIRMED | Planned: enum `manifestation_category` (fixed in the schema, not editable by templates). |
| BR-36 | Observation text is optional. | CONFIRMED | Planned: nullable column, server-side length limit. |
| BR-37 | A photo or video attachment is optional. | CONFIRMED | Planned: signed upload, MIME/size limits (limits are OPEN, Q-P11). |
| BR-38 | A protocol is generated for each submission and shown to the resident. | CONFIRMED | Planned: generated server-side, unique. Format and any status lookup are OPEN (Q-P3). |
| BR-39 | The resident form is mobile-first. | CONFIRMED | Design: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). |
| BR-22 | Residents never access internal data; the `anon` role has no table grants. | CONFIRMED (security requirement) | DB: all tables revoke `anon`. **Implemented** for Phase 01 tables; a convention for all future tables. |
| BR-23 | Public submissions are rate-limited and validated server-side against the QR Code's template version. | RECOMMENDED | Planned: `submit-manifestation` Edge Function. |
| BR-24 | A manifestation records the template version that was displayed to the resident. | RECOMMENDED | Planned: `manifestations.template_version_id`. |
| BR-25 | Submissions to an inactive/revoked QR Code, or to an archived condominium/environment, are rejected. | RECOMMENDED | Planned: Edge Function check. |

Whether every category (including REGISTRAR UM ELOGIO) creates an operational occurrence is
OPEN (Q-P14).

## 3. QR Code templates

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-09 | QR Code templates can be reused across multiple QR Codes. | CONFIRMED | Planned: `qr_codes.template_id` (many-to-one). |
| BR-10 | When a template changes, administrators choose whether the change applies to all existing linked QR Codes or only to newly created QR Codes. | CONFIRMED | Planned: immutable `qr_template_versions` plus a publish RPC with `apply_mode`. |
| BR-26 | Published template versions are immutable; changes always create a new version. | RECOMMENDED | Planned: trigger rejecting updates to published versions. |
| BR-40 | No production QR Code is generated, printed or distributed before the production domain is selected (deferred deployment decision D-01). | CONFIRMED | Process: [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md#deferred-deployment-decisions); the QR base URL is configuration, never hard-coded. |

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

### 4.2 Confirmed status model

**Field supervisor (encarregado) flow** [CONFIRMED]

| Order | Label | Code (proposed) | Notes |
|---|---|---|---|
| 1 | NOTIFICADO | `notified` | Initial. |
| 2 | ASSUMIDO | `assumed` | Independent of CIENTE (BR-41). |
| 3 | EXECUÇÃO | `in_execution` | Requires coordinator CIENTE or later (BR-12). Target state on reopen (BR-30). |
| 4 | CONCLUÍDO | `completed` | Final for this flow. |

**Coordinator (coordenador) flow** [CONFIRMED]

| Order | Label | Code (proposed) | Notes |
|---|---|---|---|
| 1 | NOTIFICADO | `notified` | Initial. |
| 2 | CIENTE | `acknowledged` | The acknowledgment required by BR-12. |
| 3 | MONITORAMENTO | `monitoring` | Counts as acknowledged. |
| 4 | CONCLUSÃO VALIDADA | `completion_validated` | Final for this flow. Counts as acknowledged. |

Labels are displayed exactly as above. The English codes are internal identifiers only.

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
| BR-29 | When both flows reach their final states, the occurrence is closed automatically (`closed_at` set, `closed` event written). | RECOMMENDED (implements BR-13) |
| BR-43 | On reopen: `cycle` is incremented, `closed_at` is cleared, the supervisor flow is set to EXECUÇÃO, and a `reopened` event with the coordinator's reason is written. Earlier events, attachments and status history are never modified or deleted. Because of BR-12, the coordinator flow cannot return to NOTIFICADO; its exact target state is OPEN (Q-P13). | CONFIRMED parts per BR-30; coordinator target OPEN |
| BR-44 | Recommended sequencing not stated by the owner: ASSUMIDO before EXECUÇÃO; CONCLUSÃO VALIDADA only after CONCLUÍDO. | RECOMMENDED / OPEN (Q-P16) |
| BR-31 | Who may change each flow. Coordinator flow: coordinators with access to the condominium. Supervisor flow: supervisors with access to the condominium. Whether admins may act on either flow, and whether coordinators may act on the supervisor flow, is OPEN (Q-P16). Whether ASSUMIDO makes the occurrence exclusive to one supervisor is OPEN (Q-P5). | CONFIRMED by role / OPEN details |
| BR-33 | `occurrence_events` and `audit_log` are append-only. | RECOMMENDED. `audit_log` is **implemented**; `occurrence_events` is planned. |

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
        s4 --> s3 : coordinator reopens (BR-30)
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
        note right of c4 : state after reopen is OPEN (Q-P13)
    }
```

Closure: `CONCLUÍDO ∧ CONCLUSÃO VALIDADA ⇒ closed`.

## 5. Notifications

| ID | Rule | Status |
|---|---|---|
| BR-45 | Internal notifications are always available, independently of browser push permission. | CONFIRMED |
| BR-46 | When permission is granted, push notifications are sent for new manifestations and relevant occurrence status changes. Exactly which changes go to which role is OPEN (Q-P7). | CONFIRMED / OPEN detail |
| BR-47 | Notifications (internal and push) respect roles and condominium access. | CONFIRMED |
| BR-48 | Clicking a notification opens the corresponding occurrence. | CONFIRMED |
| BR-49 | Denying permission never blocks use of the application; users may enable notifications later. | CONFIRMED |
| BR-50 | Standard browser/device notification behaviour only: no custom sounds, audio or vibration. No WhatsApp Business API. Ordinary sharing of occurrence links is allowed. | CONFIRMED |

Details: [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md).

## 6. Auditing

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-14a | Every INSERT/UPDATE/DELETE on audited tables is journaled in `audit_log`, with actor, actor role snapshot, before/after data and changed fields. | RECOMMENDED | DB trigger `private.audit_row_change`. **Implemented** for `profiles`, `condominiums` and `user_condominiums`. Every future operational table must attach it. |
| BR-14b | `audit_log` cannot be updated, deleted or truncated by any API role, including `service_role`. | RECOMMENDED | DB grants plus immutability triggers. **Implemented and tested**. |
| BR-14c | Only admins can read `audit_log`. Operational history visible to coordinators and supervisors comes from `occurrence_events`. | RECOMMENDED | RLS. **Implemented** for `audit_log`. |

## 7. Interface language

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-51 | The interface is available in Português (pt-BR), English and Español. pt-BR is the default for every first-time user; the browser language is not used. | CONFIRMED (Phase 02) | DB default `profiles.preferred_locale = 'pt-BR'` plus check constraint; frontend default. **Implemented and tested**. Details: [I18N.md](I18N.md). |
| BR-52 | The language preference belongs to each user: it persists across sessions and devices, and changing it never affects another user. Only the user can change their own language (administrators cannot). | CONFIRMED (persist per user, independent); RECOMMENDED (admins cannot change it) | Column grant plus RLS (own row) plus trigger `profiles_guard_locale`. **Implemented and tested** (pgTAP, E2E). |
