# Zap Pro Connect — Business Rules

> Rule IDs are stable; reference them from code comments, migrations and tests.
> Markers: **[CONFIRMED]** stated by the project owner · **[RECOMMENDED]** Phase 01 proposal awaiting
> sign-off · **[OPEN]** undecided (see [PRODUCT_SPECIFICATION.md § 8](PRODUCT_SPECIFICATION.md#8-open-product-questions)).
>
> "Enforced by" states where the rule is (or will be) enforced. Only items marked
> **implemented** exist in the repository today.

## 1. Access and permissions

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-01 | Administrators can access all condominiums. | CONFIRMED | DB: `profiles.condominium_scope = 'all'` forced for `admin` (check constraint) + `private.can_access_condominium()` — **implemented** (migration `20261204120100`). |
| BR-02 | Field supervisors can only access condominiums assigned to them. | CONFIRMED | DB: scope forced to `'assigned'`; access via `user_condominiums` — **implemented**. |
| BR-03 | Coordinators can access all condominiums by default. | CONFIRMED | DB: trigger `profiles_apply_defaults` sets scope `'all'` when omitted — **implemented**. |
| BR-04 | A coordinator may instead be assigned specific condominiums. | CONFIRMED | DB: coordinator may have scope `'assigned'` + `user_condominiums` rows — **implemented**. |
| BR-05 | A coordinator with "All condominiums" is a *general coordinator*. | CONFIRMED | Definition: `role = 'coordinator' and condominium_scope = 'all'` — **implemented**. |
| BR-06 | General-coordinator access dynamically includes newly created condominiums. | CONFIRMED | Scope `'all'` is evaluated at query time, no per-condominium rows — **implemented and tested**. |
| BR-16 | Only administrators change roles, condominium scopes, assignments or activation state. | RECOMMENDED | DB: `profiles_guard_update` trigger + RLS — **implemented**. |
| BR-17 | Deactivated staff immediately lose access to all data (except reading their own profile row, so the UI can explain the situation). | RECOMMENDED | DB: helpers require `is_active` — **implemented**; Auth session revocation via Edge Function — planned (Phase 02). |
| BR-18 | The platform must always keep at least one active administrator. | RECOMMENDED | DB: `profiles_protect_last_admin` trigger — **implemented**. |
| BR-19 | Staff records and condominiums are deactivated/archived, never deleted. | RECOMMENDED | DB: no DELETE grant; `on delete restrict` from `auth.users` — **implemented**. |
| BR-20 | Admins never receive condominium assignments (they already access everything). | RECOMMENDED | DB: `user_condominiums_validate` trigger — **implemented**. |
| BR-21 | If a coordinator changes from "All condominiums" to specific ones, their previous assignment rows (if any) become effective again; while scope is `'all'` assignment rows are ignored. | RECOMMENDED | DB semantics of `user_condominiums` — **implemented**. |

## 2. Residents and manifestations

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-07 | Residents submit manifestations anonymously. | CONFIRMED | Planned: no resident identity columns; submissions only via Edge Function. |
| BR-08 | Each QR Code identifies a permanent condominium environment. | CONFIRMED | Planned: `qr_codes.environment_id` immutable; token never reused (see [QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md)). |
| BR-22 | Residents never access internal data; the `anon` role has no table grants. | CONFIRMED (security requirement) | DB: all tables revoke `anon` — **implemented** for Phase 01 tables; convention for all future tables. |
| BR-23 | Public submissions are rate-limited and validated server-side against the QR Code's template version. | RECOMMENDED | Planned: `submit-manifestation` Edge Function. |
| BR-24 | A manifestation records the template version that was displayed to the resident. | RECOMMENDED | Planned: `manifestations.template_version_id`. |
| BR-25 | Submissions to an inactive/revoked QR Code, or to an archived condominium/environment, are rejected. | RECOMMENDED | Planned: Edge Function check. |

## 3. QR Code templates

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-09 | QR Code templates can be reused across multiple QR Codes. | CONFIRMED | Planned: `qr_codes.template_id` (many-to-one). |
| BR-10 | When a template changes, administrators choose whether the change applies to all existing linked QR Codes or only to newly created QR Codes. | CONFIRMED | Planned: immutable `qr_template_versions` + publish RPC with `apply_mode`. |
| BR-26 | Published template versions are immutable; changes always create a new version. | RECOMMENDED | Planned: trigger rejecting updates to published versions. |

## 4. Occurrence lifecycle

### 4.1 Confirmed rules

| ID | Rule | Status |
|---|---|---|
| BR-11 | Each occurrence has two independent operational status flows: field supervisor and coordinator. | CONFIRMED |
| BR-12 | The coordinator's acknowledgment is mandatory before execution can begin. | CONFIRMED |
| BR-13 | An occurrence is only closed after both flows reach their final states. | CONFIRMED |
| BR-14 | All employee actions must be auditable. | CONFIRMED |
| BR-15 | Reopened occurrences must preserve their previous history. | CONFIRMED |

### 4.2 Proposed status model **[RECOMMENDED — pending confirmation, Q-P4]**

The exact status names have not been specified. The schema stores statuses in lookup tables
(`coordinator_statuses`, `supervisor_statuses`) so names and labels can be confirmed or changed
without rewriting the workflow engine. Proposed initial values:

**Coordinator flow**

| Code | PT-BR label (proposed) | Initial | Counts as acknowledgment | Final |
|---|---|---|---|---|
| `pending` | Pendente | ✔ | | |
| `acknowledged` | Ciente | | ✔ | |
| `concluded` | Concluído | | ✔ | ✔ |

**Field supervisor flow**

| Code | PT-BR label (proposed) | Initial | Requires coordinator acknowledgment | Final |
|---|---|---|---|---|
| `pending` | Pendente | ✔ | | |
| `in_progress` | Em execução | | ✔ | |
| `completed` | Executado | | ✔ | ✔ |

Derived occurrence state (not stored independently — computed from the two flows):

```
open    : not (coordinator final AND supervisor final)
closed  : coordinator final AND supervisor final   → closed_at set automatically
```

### 4.3 Workflow rules derived from BR-11..BR-15

| ID | Rule | Status |
|---|---|---|
| BR-27 | The supervisor flow cannot leave its initial state while the coordinator flow is still in its initial state (BR-12). Enforced in the database, not only in the UI. | RECOMMENDED |
| BR-28 | Status changes happen only through server-side workflow functions (RPC), which validate the transition, the actor's role and condominium access, and write an `occurrence_events` row in the same transaction. Clients have no direct UPDATE grant on status columns. | RECOMMENDED |
| BR-29 | When both flows reach a final state, the occurrence is closed automatically (`closed_at`, `closed` event). | RECOMMENDED |
| BR-30 | Reopening increments `occurrences.cycle`, resets both flows to their initial states and records a `reopened` event. Previous events, attachments and status history are never modified or deleted. | RECOMMENDED |
| BR-31 | Who may change each flow: coordinator flow → coordinators with access to the condominium, and admins; supervisor flow → supervisors with access to the condominium, and admins. Whether coordinators may also move the supervisor flow is OPEN. | RECOMMENDED / OPEN |
| BR-32 | Who may reopen: proposed coordinators and admins (OPEN, Q-P4). | OPEN |
| BR-33 | `occurrence_events` and `audit_log` are append-only. | RECOMMENDED — `audit_log` **implemented**; `occurrence_events` planned. |

### 4.4 Occurrence workflow (proposed)

```mermaid
stateDiagram-v2
    direction LR
    state "Coordinator flow" as C {
        [*] --> c_pending
        c_pending --> c_acknowledged : coordinator acknowledges
        c_acknowledged --> c_concluded : coordinator concludes
    }
    state "Supervisor flow" as S {
        [*] --> s_pending
        s_pending --> s_in_progress : only if coordinator ≠ pending (BR-12)
        s_in_progress --> s_completed
    }
```

Closure: `c_concluded ∧ s_completed ⇒ closed`. Reopen: both flows → initial state, `cycle + 1`.

## 5. Auditing

| ID | Rule | Status | Enforced by |
|---|---|---|---|
| BR-14a | Every INSERT/UPDATE/DELETE on audited tables is journaled in `audit_log` with actor, actor role snapshot, before/after data and changed fields. | RECOMMENDED | DB trigger `private.audit_row_change` — **implemented** for `profiles`, `condominiums`, `user_condominiums`. Every future operational table must attach it. |
| BR-14b | `audit_log` cannot be updated, deleted or truncated by any API role, including `service_role`. | RECOMMENDED | DB grants + immutability triggers — **implemented and tested**. |
| BR-14c | Only admins can read `audit_log`. Operational history visible to coordinators/supervisors comes from `occurrence_events`. | RECOMMENDED | RLS — **implemented** for `audit_log`. |
