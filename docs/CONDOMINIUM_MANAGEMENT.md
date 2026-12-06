# Zap Pro Connect — Condominium & Environment Management

> Status:
> - **Phase 03:** condominiums and environments (ADM only).
> - **Phase 04:** building structure (A2) and environment levels.
> - **Phase 08:** structure corrected (garages always below TÉRREO, independent leisure areas,
>   optimistic concurrency) and the **structural level → environment** hierarchy made strict
>   (every environment has exactly one parent level; no "Todo o condomínio").
>
> Rules: BR-01..BR-06, BR-19, BR-57, BR-61, BR-67..BR-70, BR-87..BR-94.
> Migrations: `20261204120100_identity_and_tenancy.sql` (condominiums),
> `20261205100100_environments.sql`, `20261206100100_condominium_structure.sql`,
> `20261209100000_structure_hierarchy.sql` (Phase 08).
> UI: `/admin/condominiums`, `/admin/condominiums/:id`.

## 1. Hierarchy

**Condominium → structural level (parent) → environment (child).** One level of nesting only.

- Every condominium has a **building structure** (§ 2): one TÉRREO, floors, garages and named
  leisure areas. Each of these is a **structural level**.
- Every environment belongs to **exactly one** active structural level of the same condominium
  (`environments.level_id NOT NULL`, BR-88). There are no parentless environments: the old
  "Todo o condomínio" option was removed in Phase 08.
- Children are **optional**: a level may have none. They are created **only by the ADM**, never
  automatically (BR-89). Creating a level never creates an environment.
- No grandchildren: an environment cannot have children (BR-90).
- The **same name** is allowed under different parents ("1º ANDAR → Hall" and
  "2º ANDAR → Hall"). Under the same parent, active names are unique ignoring case and
  surrounding spaces (`environments_parent_name_key`). Archived children never block a new one
  (BR-91).
- Everywhere a location is shown it reads **PARENT → CHILD** (`web/src/lib/location.ts`,
  BR-92): admin lists, QR Codes, public form, occurrence cards and detail, notifications,
  dashboard rows and filters.
- Towers are not modelled. An environment also has an optional free-text `location` (≤ 200),
  e.g. "Torre B".

A structural level is **not** an environment (BR-70). Levels describe the building.
Environments are the places where QR Codes are installed.

## 2. Building structure

**Where it is edited**
- **Step 2 of the "Novo condomínio" wizard**, right after the basic information. The
  condominium and its structure are created in one call (`admin_create_condominium`). If the
  name or address is a duplicate, the wizard returns to step 1 and keeps the structure.
- **The "Estrutura" tab** of a condominium:
  - the unsaved draft lives in the page, so switching tabs never discards it;
  - "Salvar estrutura" calls `admin_save_condominium_structure(condominium, levels,
    expected_version)`, which rewrites the whole order atomically;
  - levels keep their ids, so environments, QR Codes and history stay linked;
  - each saved level shows its children nested under it, with **+ Ambiente** (opens the
    environment dialog with that parent preselected) and **Editar** per child. Child actions are
    locked while the structure has unsaved changes.

**Sections (display order, top → bottom, as specified by the owner)**

```
GARAGENS (ABAIXO DO TÉRREO)   GARAGEM -3, GARAGEM -2, GARAGEM -1
TÉRREO (FIXO)                 TÉRREO
ANDARES (ACIMA DO TÉRREO)     1º ANDAR, 2º ANDAR, …
ÁREAS DE LAZER (INDEPENDENTES) each with its own name and order
```

- Buttons **Adicionar garagem / andar / área de lazer**:
  - garage: becomes the new deepest garage (existing numbers unchanged);
  - floor: becomes the new top floor;
  - leisure area: added last, default name ÁREA DE LAZER (editable, ≤ 60 characters).
- Reordering happens **inside a section only**: drag the grip (mouse, pen or touch), the ↑/↓
  buttons, or ↑/↓ on the focused grip. A drag that leaves its section turns the section red,
  the drop is refused and the reason is shown. Arrow buttons stop at the section bounds.
- Moves are announced to screen readers.

| Rule | Detail |
|---|---|
| TÉRREO (BR-67) | Exactly one, created with the condominium. Never moved, duplicated or removed. `position = 0`. |
| Garages (BR-87) | Always **below** TÉRREO, `position < 0`, numbered GARAGEM -1, -2, -3… downward, gap-free. A positive garage is impossible (check constraint). |
| Floors (BR-68) | Always above TÉRREO, `position > 0`, numbered 1º, 2º… upward, gap-free. |
| Leisure areas (BR-69) | Independent levels: `position` NULL, own `sort_order`, own name. Never numbered; reordering them never changes a floor or garage number. |
| Numbering | Derived from the position by the view `condominium_level_labels`, never stored. |
| Removal (BR-70) | Refused while the level has active environments (UI disabled, database `23503`). Removed levels are **archived**, never deleted. |
| Concurrency (BR-93) | `condominiums.structure_version` is incremented by each save. A save with a stale version is refused with `ZP409`; the editor keeps the draft on screen and offers "Recarregar versão atual". |

**Enforcement.** The editor (`web/src/lib/structure.ts`, unit-tested) gives instant feedback. The
database is authoritative:
- the RPCs lock the condominium and its levels, re-validate every rule and refuse a stale
  version;
- check constraints `condominium_levels_position_rule`, `_sort_rule`, `_side_rule` and the
  deferred `check_condominium_structure` trigger check the whole structure at commit;
- `structure_version` can only change inside the save function (guard trigger);
- `environments_guard` refuses a null, foreign or archived parent level.

Only ADM can change the structure or create/edit children. Staff read the levels and
environments of the condominiums in their scope.

## 3. Condominiums

| Operation | Who | How | Notes |
|---|---|---|---|
| List all (active and inactive) | ADM | `condominiums` (RLS: admins see every row) | Search by name or address; filter by status; counts of active environments and QR Codes. |
| Create | ADM | 2-step wizard → `admin_create_condominium(name, address, levels)` | Name required (1–200), address optional (≤ 500). |
| Edit | ADM | update `name`, `address` | The internal id (`uuid`) never changes. The structure is not touched. |
| Deactivate / reactivate | ADM | `is_active` + `archived_at` (consistency check) | Confirmation dialog. Nothing is deleted (no DELETE grant). |
| Detail | ADM | tabs **Estrutura**, **Ambientes** (default), **Equipe**, **QR Codes** | |

**Duplicates** (BR-61): unique index on `(lower(btrim(name)), lower(btrim(coalesce(address,''))))`.
Two condominiums may share a name only if their addresses differ. Case and surrounding spaces are
ignored.

**Deactivation keeps history.** Environments, structure, QR Codes, assignments and audit rows
stay. While inactive, a condominium:
- cannot receive new environments, QR Codes or assignments (database triggers);
- has its structure editor disabled in the UI;
- is no longer listed among the active condominiums on the staff home page;
- makes its public form answer "unavailable";
- can be reactivated at any time.

RLS still lets staff *read* an inactive condominium they have access to, so historical data stays
reachable.

## 4. Environments

| Field | Rule |
|---|---|
| `condominium_id` | Set on creation, **never changes** (trigger `environments_guard`). |
| `name` | 1–120 characters. Unique among the **active children of the same parent level**, ignoring case and surrounding spaces (Phase 08; previously unique per condominium). |
| `level_id` | **Required** (Phase 08): the parent structural level, active and of the same condominium (composite FK and `environments_guard`). The Environments tab groups children by parent; reordering moves a child among its siblings only. |
| `location` | Optional, ≤ 200 characters. |
| `resident_guidance` | Optional, ≤ 2000 characters. **Since Phase 05 not shown on the public form and no longer editable in the admin screen** (contextual tips removed). **Phase 06: permanently retired** (owner decision 2.3, BR-83): no display, no controls, no reuse; values kept; no API role can read or write the column. |
| `sort_order` | Manual order (up/down buttons, renumbered in steps of 10). Display order for staff. |
| `is_active` / `archived_at` | Deactivate or reactivate with confirmation. Existing QR Codes stay; no new QR Codes for an inactive environment, and its public form answers "unavailable". |

Templates are no longer linked to environments (retired in Phase 04). Historical link rows are
kept read-only.

**Read access:** coordinators and supervisors can read the environments of the condominiums in
their scope (RLS `can_access_condominium`). Only ADM can create or change them.

## 5. Staff assignments from the condominium page

The **Equipe** tab lists people assigned to the condominium and everyone with TODOS scope (ADM,
general coordinators and encarregados with TODOS). ADM can assign people with individual scope
and remove assignments. Removing a person's **last** assignment is refused by the database
(BR-56), and the UI explains why. See [STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md).

## 6. Audit

Every insert and update of `condominiums`, `condominium_levels`, `environments` and
`user_condominiums` is written to `audit_log` with actor, role snapshot, before/after data and
changed fields (BR-14a).

## 7. Tests

**pgTAP**
- `supabase/tests/database/02_management.test.sql`
- the Phase 04 structure tests in `supabase/tests/database/`

**E2E**
- `web/e2e/admin.spec.ts`: condominium management, environments with levels.
- `web/e2e/phase04.spec.ts`:
  - wizard with mouse drag, refused drops and persistence;
  - "Estrutura" tab with keyboard and arrows, draft kept across tabs, level in use, server rules;
  - touch drag on a phone viewport.

- `web/e2e/phase08.spec.ts` (Phase 08): sections in order, optional children created by the
  ADM, same name under two parents, duplicate refused, parentless insert refused (`23502`),
  reorder of floors / garages / leisure areas keeping children attached, ADM-only edits, and
  the single current occurrence location for every role (original snapshot preserved in the database).
- pgTAP `supabase/tests/database/06_phase08.test.sql` (67 tests).

**Unit:** `web/src/lib/structure.test.ts` (sections, numbering, payload, location labels).

**Screenshots:** `docs/screenshots/phase-08/`.
