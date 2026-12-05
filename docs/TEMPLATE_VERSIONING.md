# Zap Pro Connect — QR Form Templates & Versioning (RETIRED in Phase 04)

> **Historical document.** Phase 04 (correction A1) replaced templates with **one fixed resident
> form** for every QR Code ([QR_CODE_SYSTEM.md § 3](QR_CODE_SYSTEM.md)).
>
> What was removed: the template screens, navigation and per-QR template selection. The template
> RPCs and writes are revoked for every API role (`20261206100000_fixed_form_and_staff_scope.sql`).
>
> What was kept: nothing was deleted. The tables `qr_templates`, `qr_template_versions` and
> `qr_template_environments` remain as read-only history. QR Codes created in Phase 03 keep their
> frozen `template_id` / `template_version_id`; new QR Codes have none.
>
> The text below describes the Phase 03 behaviour and no longer applies.

> Status: **implemented in Phase 03** (administration). Rules: BR-09, BR-10, BR-26, BR-35, BR-58.
> Migration: `20261205100200_qr_templates_and_codes.sql`. UI: `/admin/templates`,
> `/admin/templates/:id`.

## 1. Model

- `qr_templates`: name (unique, case-insensitive, 1–120), description (≤ 500), `current_version_id`,
  active flag. Name/description edits do **not** create versions.
- `qr_template_versions`: `version_number` (1, 2, 3 …), `definition` (JSON, validated),
  `apply_mode` (`initial` | `all_existing` | `new_only`), `qr_codes_updated`, author, date.
  **Insert-only**: update and delete are rejected by trigger (`private.reject_mutation`).
- `qr_template_environments`: which environments may use the template.
- `qr_codes.template_version_id`: the exact version each QR Code shows (pinned).

Content fields and limits: [QR_CODE_SYSTEM.md § 3](QR_CODE_SYSTEM.md#3-reusable-templates-br-09-br-58--implemented).
The four categories, the optional observation and the optional photo/video are fixed and are
**not** template fields; unknown keys (e.g. `categories`) are rejected by the database.

## 2. Creating

`admin_create_template(name, description, definition)` creates the template and version 1
(`apply_mode = 'initial'`) atomically.

## 3. Changing content — the explicit decision (BR-10)

```
Edit fields ─► "Salvar nova versão"
   │
   ├─ no QR Code uses the template ─► v(n+1) saved (recorded as new_only)
   │
   └─ k QR Codes use it ─► dialog "Como aplicar a nova versão?" (no default)
          ├─ Aplicar a todos os QR Codes vinculados  ─► all k QR Codes → v(n+1)
          └─ Aplicar somente a novos QR Codes         ─► existing stay on their versions;
                                                          new QR Codes use v(n+1)
```

`admin_save_template_version(template, definition, apply_mode)` runs in one transaction: locks the
template, refuses unchanged content, **refuses a missing mode when QR Codes are linked** (so the
API cannot change anything silently either), inserts the version, moves `current_version_id`, and
for `all_existing` re-points every QR Code of the template. Each changed row is audited.

QR Codes left on an older version are marked **"Versão anterior"** in lists and on their page, with
"Atualizar para a vN" (`admin_set_qr_code_template`, same template → current version). "Trocar
template" re-points a QR Code to another active template linked to its environment (current
version). Neither changes the QR Code's token.

## 4. History

The editor lists every version with date, apply decision ("Versão inicial", "Aplicada a N QR
Code(s) existentes", "Somente para novos QR Codes") and its full content (expandable preview).
Nothing is ever overwritten.

## 5. Deactivation

An inactive template cannot be edited, linked to environments, or used for new QR Codes (or as a
replacement template). Existing QR Codes keep working with their pinned version. Reactivation is
allowed.

## 6. Tests

pgTAP `02_management.test.sql` (validation, immutability, both apply modes, missing-mode refusal,
links, inactive templates) and E2E `web/e2e/admin.spec.ts` (editor, decision dialog with no
default, both modes verified in the database, history, fixed categories, API refusal without a
decision).
