# Zap Pro Connect — Condominium & Environment Management

> Status: **implemented in Phase 03** (ADM only). Rules: BR-01..BR-06, BR-19, BR-57, BR-61.
> Migrations: `20261204120100_identity_and_tenancy.sql` (condominiums),
> `20261205100100_environments.sql`. UI: `/admin/condominiums`, `/admin/condominiums/:id`.

## 1. Hierarchy

**Condominium → Environment.** Owner decision (Phase 03): towers and floors are not modelled. An
environment has a free-text, optional `location` (≤ 200) for details such as "Torre B, 2º subsolo".
There is no fixed list of environment types: names are free text (1–120 characters).

## 2. Condominiums

| Operation | Who | How | Notes |
|---|---|---|---|
| List all (active and inactive) | ADM | `condominiums` (RLS: admins see every row) | Search by name/address; filter by status; counts of active environments and QR Codes. |
| Create | ADM | insert | Name required (1–200), address optional (≤ 500). |
| Edit | ADM | update `name`, `address` | The internal id (`uuid`) never changes. |
| Deactivate / reactivate | ADM | `is_active` + `archived_at` (consistency check) | Confirmation dialog. Nothing is deleted (no DELETE grant). |
| Detail | ADM | tabs **Ambientes**, **Equipe**, **QR Codes** | |

**Duplicates** (BR-61): unique index on `(lower(btrim(name)), lower(btrim(coalesce(address,''))))`.
Two condominiums may share a name only if their addresses differ. Case and surrounding spaces are
ignored.

**Deactivation keeps history:** environments, QR Codes, assignments and audit rows stay. While
inactive, a condominium cannot receive new environments, new QR Codes or new assignments (database
triggers), it is no longer listed among the active condominiums in the staff home page, and it can
be reactivated at any time. Note: RLS still lets assigned staff *read* an inactive condominium's row
(and its environments) — deliberately, so that historical data stays reachable in later phases.
Whether inactive condominiums should be hidden from staff entirely at the database level is an
open decision for Phase 04 (occurrences).

## 3. Environments

| Field | Rule |
|---|---|
| `condominium_id` | Set on creation, **never changes** (trigger `environments_guard`). |
| `name` | 1–120, unique per condominium ignoring case and surrounding spaces. |
| `location` | Optional, ≤ 200. |
| `resident_guidance` | Optional, ≤ 2000. Environment-specific guidance and examples shown to residents together with the template's guidance (Phase 04). Not versioned. |
| `sort_order` | Manual order (up/down buttons; renumbered in steps of 10). Display order for staff and residents. |
| `is_active` / `archived_at` | Deactivate / reactivate with confirmation. Existing QR Codes stay; no new QR Codes for an inactive environment. |

Linked templates are managed in the environment dialog (or from the template page). A link
cannot be removed while a QR Code of that environment uses the template; the UI explains this.

**Read access:** coordinators and supervisors can read the environments of the condominiums in
their scope (RLS `can_access_condominium`). Only ADM can create or change them.

## 4. Staff assignments from the condominium page

The **Equipe** tab lists people assigned to the condominium and everyone with global scope (ADM and
general coordinators). ADM can assign supervisors and assigned-scope coordinators and remove
assignments. Removing a person's **last** assignment is refused by the database (BR-56); the UI
shows the explanation. See [STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md).

## 5. Audit

Every insert/update of `condominiums`, `environments` and `user_condominiums` is written to
`audit_log` with actor, role snapshot, before/after data and changed fields (BR-14a).

## 6. Tests

pgTAP `supabase/tests/database/02_management.test.sql` (duplicates, deactivation, environment
rules, isolation, audit) and E2E `web/e2e/admin.spec.ts` (§ condominium management, environments).
