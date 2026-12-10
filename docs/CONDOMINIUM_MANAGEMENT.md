# Zap Pro Connect — Condominium & Environment Management

> Status:
> - **Phase 03:** condominiums and environments (ADM only).
> - **Phase 04:** building structure (A2) and environment levels.
> - **Phase 08:** structure corrected (garages always below TÉRREO, independent leisure areas,
>   optimistic concurrency) and the **structural level → environment** hierarchy made strict
>   (every environment has exactly one parent level; no "Todo o condomínio").
>   (The Phase 08 "garages always below" rule was replaced by the editor correction below.)
> - **Editor reorganisation (`20261213100000`):** whole sections can be dragged above or below
>   the fixed TÉRREO (stored as `condominiums.structure_layout`); the structure is shown top to
>   bottom like the real building and numbers follow the actual position; environments are
>   managed inside the Estrutura tab (the separate Ambientes tab was removed, no record lost),
>   created from their parent level with an optional first QR Code (one transaction).
>
> Rules: BR-01..BR-06, BR-19, BR-57, BR-61, BR-67..BR-70, BR-87..BR-94.
> Migrations: `20261204120100_identity_and_tenancy.sql` (condominiums),
> `20261205100100_environments.sql`, `20261206100100_condominium_structure.sql`,
> `20261209100000_structure_hierarchy.sql` (Phase 08),
> `20261213100000_structure_layout_and_qr_batch.sql` (section layout, environment + QR, batch QR).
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
  - it is the default tab of the condominium page;
  - "Salvar estrutura" calls `admin_save_condominium_layout(condominium, levels, layout,
    expected_version)`, which rewrites levels and section order atomically;
  - levels keep their ids, so environments, QR Codes and history stay linked;
  - each saved level shows its environments nested under it (name, location, number of QR
    Codes), with **+ Ambiente** on the level and, per environment, ↑/↓ (order among siblings),
    **Editar** (name, location, reassignment to another parent) and **Desativar/Reativar**.
    Environment actions are locked while the structure has unsaved changes.
  - **+ Ambiente** opens "Novo ambiente — ⟨level⟩": the parent is fixed (no selector); name,
    optional location and "Gerar o QR Code deste ambiente agora?" (Não by default). One call,
    `admin_create_environment`, creates the environment and, if asked, its first permanent QR
    Code in the same transaction: both or neither. The new environment appears under its parent
    immediately (the panel reloads its data; no page refresh).

**Sections.** Four compact blocks, shown **top of the screen first, exactly like the building**:
what is above TÉRREO, then TÉRREO, then what is below it. The standard order (also for every
existing condominium) is:

```
ANDARES           …, 2º ANDAR, 1º ANDAR
TÉRREO            TÉRREO (fixed)
GARAGENS          GARAGEM -1, GARAGEM -2, …
ÁREAS DE LAZER    each with its own name and order
```

- **Whole sections move freely**, above or below TÉRREO, by the grip in the section header
  (mouse, pen or touch), its ↑/↓ buttons, or ↑/↓ on the focused header grip. TÉRREO itself never
  moves. The order is saved in `condominiums.structure_layout` and survives reloads.
- **Numbers follow the actual position** relative to TÉRREO (level 0): every floor or garage
  above it is 1, 2, … counted upward, every one below it is -1, -2, … counted downward,
  gap-free, for both categories. **The category never changes**: a garage section moved above
  TÉRREO is still garages, numbered GARAGEM 1, 2, …; moved back below it is GARAGEM -1, -2, ….
  Moving a section keeps its cards in the same top-to-bottom order and renumbers by position.
- **Numbering per category (1.4.0, BR-108)**: numbers are counted separately for floors and for
  garages on each side of TÉRREO (0). Floors above TÉRREO always start at **1º ANDAR**, even with a
  garage section above or below them (1.3 numbered them after the garages: 2º, 3º, …); floors
  below TÉRREO are **1º SUBSOLO, 2º SUBSOLO, …** (default environment "Subsolo N"). Garages keep
  GARAGEM n / -n and "Estacionamento GN". Leisure areas stay unnumbered. Cards, level names,
  default environment names, QR folders and labels follow; custom environment names are kept.
- **Drag feedback (1.4.0)**: whatever is being dragged — a floor, garage or leisure card, or the
  Andares, Garagens or Áreas de lazer section — is translucent (`--structure-drag-opacity`), the
  rest of the structure stays at full opacity and the green drop line is drawn above the dragged
  element; a section's drop line says "Soltar acima / abaixo do TÉRREO". TÉRREO has no grip.
- Nothing is reversed anywhere: the order on screen is the saved order (layout + positions),
  on first load, after a move, and after saving and reopening.
- Each header has its **Adicionar garagem / andar / área de lazer** button and a count:
  - garage / floor: the new level at the far end of its section, away from TÉRREO;
  - leisure area: added last, default name ÁREA DE LAZER (editable, ≤ 60 characters).
- **Cards move inside their own section**: drag the card grip, the ↑/↓ buttons, or ↑/↓ on the
  focused grip; numbers follow the new order (gap-free, no duplicates). A card dragged out of its
  section turns the section red, the drop is refused and the reason is shown (a level cannot
  change kind).
- Moves are announced to screen readers.

| Rule | Detail |
|---|---|
| TÉRREO (BR-67) | Exactly one, created with the condominium. Never moved, duplicated or removed. `position = 0`. |
| Floors and garages (BR-68, BR-87, BR-95) | `position` = signed place relative to TÉRREO (positive above, negative below), whatever the category; numbered by that position, gap-free on each side (`condominium_level_labels`). Each category is one contiguous block in the order of the layout (checked at commit by `check_condominium_structure`). A level never changes category. |
| Section layout (BR-95) | `condominiums.structure_layout`: top-to-bottom order of the four sections, a permutation of garage, ground, floor, leisure (check constraint); default floor, ground, garage, leisure. Written only by the structure RPCs (guard trigger), saved with the same `structure_version`. |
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
| Create | ADM | 2-step wizard → `admin_create_condominium(name, address, levels, layout)` | Name required (1–200), address optional (≤ 500). The 3-argument version is kept. |
| Edit | ADM | update `name`, `address` | The internal id (`uuid`) never changes. The structure is not touched. |
| Deactivate / reactivate | ADM | `is_active` + `archived_at` (consistency check) | Confirmation dialog. Nothing is deleted (no DELETE grant). |
| Detail | ADM | tabs **Estrutura** (default; levels and their environments), **Equipe**, **QR Codes** | The separate Ambientes tab was removed; every environment is managed under its parent level. |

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
| `level_id` | **Required** (Phase 08): the parent structural level, active and of the same condominium (composite FK and `environments_guard`). The Estrutura tab shows children under their parent; reordering moves a child among its siblings only. New environments are created from the parent level (`admin_create_environment`). |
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
