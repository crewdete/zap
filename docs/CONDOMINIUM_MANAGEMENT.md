# Zap Pro Connect — Condominium & Environment Management

> Status:
> - **Phase 03:** condominiums and environments (ADM only).
> - **Phase 04:** building structure (A2) and environment levels.
>
> Rules: BR-01..BR-06, BR-19, BR-57, BR-61, BR-67..BR-70.
> Migrations: `20261204120100_identity_and_tenancy.sql` (condominiums),
> `20261205100100_environments.sql`, `20261206100100_condominium_structure.sql`.
> UI: `/admin/condominiums`, `/admin/condominiums/:id`.

## 1. Hierarchy

**Condominium → (building level) → Environment.**

- Every condominium has a **building structure**: TÉRREO, floors, garages and leisure areas
  (§ 2).
- An environment may sit on **one** of those levels, or on none. None means
  **"Todo o condomínio"** (owner decision, Phase 04).
- Towers are not modelled. An environment also has an optional free-text `location` (≤ 200),
  e.g. "Torre B".
- Environment names are free text (1–120 characters).

A structure card (level) is **not** an environment (BR-70). Levels describe the building.
Environments are the places where QR Codes are installed.

## 2. Building structure

**Where it is edited**
- **Step 2 of the "Novo condomínio" wizard**, right after the basic information. Going back to
  edit the name or address keeps the structure. The condominium and its structure are created in
  one call (`admin_create_condominium`). If the name or address is a duplicate, the wizard
  returns to step 1 and keeps the structure.
- **The "Estrutura" tab** of a condominium:
  - the unsaved draft lives in the page, so switching tabs or editing name and address never
    discards it;
  - "Salvar estrutura" calls `admin_save_condominium_structure`, which rewrites the whole order
    atomically;
  - levels keep their ids, so environments stay linked.

**The editor**
- Thin, stacked cards, top → bottom like the building seen from the front.
- Buttons **Adicionar andar / Adicionar garagem / Adicionar área de lazer**. Each new card is
  placed where it is always valid:
  - floor: on top of the floors;
  - garage: at the bottom;
  - leisure area: at the top.
- Leisure areas are visually distinct (green, dashed border).
- Reordering:
  - drag the grip with mouse, pen or **touch** (Pointer Events, auto-scroll near the edges);
  - or use the ↑/↓ buttons;
  - or press ↑/↓ on the focused grip, which moves to the nearest allowed position.
- An **insertion line** shows the drop position. It turns red where the drop is not allowed, and
  the reason appears in a message under the list. Invalid drops are refused.
- Moves are announced to screen readers.

| Rule | Detail |
|---|---|
| TÉRREO (BR-67) | Exactly one, created with the condominium (trigger). It cannot be removed, duplicated or moved; it shows a lock. |
| Floors (BR-68) | Always above TÉRREO. Numbered 1º, 2º… upward by position. |
| Garages (BR-68) | Above or below TÉRREO, never above any floor. Numbered outward from TÉRREO: GARAGEM 1, 2… above and GARAGEM -1, -2… below. |
| Leisure areas (BR-69) | Own name (default ÁREA DE LAZER, ≤ 60 characters), no number, anywhere except TÉRREO's slot. They never take a floor or garage number. |
| Numbering | Always derived from the position, never stored. It updates automatically after any change. |
| Removal (BR-70) | Refused while the level has active environments: the button is disabled and the database refuses with `23503`. Removed levels are **archived**, never deleted. |

**Enforcement.** The editor (`web/src/lib/structure.ts`, unit-tested) gives instant feedback. The
database is authoritative:
- `admin_save_condominium_structure` and `admin_create_condominium` re-validate every rule;
- a deferred constraint trigger checks the whole structure at commit;
- the view `condominium_level_labels` computes the numbers.

Only ADM can change the structure. Staff can read the levels of the condominiums in their scope.
The editor is disabled for an inactive condominium. This is a UI rule only: the database does
not block an administrator's RPC call for an inactive condominium.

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
| `name` | 1–120 characters, unique per condominium ignoring case and surrounding spaces. |
| `level_id` | Optional: one **active** level of the same condominium (composite FK and trigger). Empty means "Todo o condomínio". Shown as a chip in the list, on the QR Code list and on the public form. |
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

**Unit:** `web/src/lib/structure.test.ts`.
