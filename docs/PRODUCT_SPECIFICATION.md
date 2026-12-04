# Zap Pro Connect — Product Specification

> Status: **living document**, created in Phase 01.
> This file records what is currently known about the product. It distinguishes:
>
> - **[CONFIRMED]** — stated by the project owner.
> - **[RECOMMENDED]** — technical/product recommendation made during Phase 01; needs owner sign-off.
> - **[OPEN]** — unresolved decision; tracked in [§ 8](#8-open-product-questions).
>
> The complete functional specification has not yet been added to the repository. When it is,
> it becomes the authoritative reference and this file must be reconciled with it.

Related documents: [BUSINESS_RULES.md](BUSINESS_RULES.md) · [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md) ·
[QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md) · [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md) ·
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) · [TECHNICAL_ARCHITECTURE.md](TECHNICAL_ARCHITECTURE.md)

---

## 1. Purpose

**[CONFIRMED]** Zap Pro Connect is a web-based operational management platform that connects
condominium residents directly to **Zap Pro**, a cleaning and property-maintenance company.
Residents report issues by scanning a QR Code placed in a specific environment of the
condominium; Zap Pro staff receive, acknowledge, execute and close the resulting operational
occurrence, with a full audit trail.

## 2. Platform sides

| Side | Who | Access | Status |
|---|---|---|---|
| **ADMIN** | Zap Pro administrators (ADM) | Authenticated; complete administrative control over every condominium, user, QR Code, template and configuration. | [CONFIRMED] |
| **USERS** | Field supervisors (*encarregados*) and coordinators (*coordenadores*) | Authenticated; operational work restricted by condominium permissions. | [CONFIRMED] |
| **CLIENT** | Condominium residents | **Anonymous**, through public QR Code forms. No account, no login. | [CONFIRMED] |

### 2.1 Glossary

| Term (EN, used in code) | Term (PT-BR) | Meaning |
|---|---|---|
| Administrator / `admin` | ADM / Administrador | Full control. |
| Coordinator / `coordinator` | Coordenador | Oversees operations; must acknowledge each occurrence before execution starts. |
| General coordinator | Coordenador geral | A coordinator whose permission is "All condominiums" (`condominium_scope = 'all'`). |
| Field supervisor / `supervisor` | Encarregado | Executes / manages execution of the work on site. |
| Resident | Morador / cliente | Anonymous person submitting a manifestation. |
| Condominium | Condomínio | Tenant boundary: every operational record belongs to exactly one. |
| Tower / Floor | Torre / Andar | Optional location hierarchy inside a condominium. |
| Environment | Ambiente | A concrete place (e.g. "Lobby", "Pool", "Garage B2") identified by a permanent QR Code. |
| QR Code template | Modelo de QR Code | Reusable definition of the public form shown when a QR Code is scanned. |
| Manifestation | Manifestação | What a resident submits through the public form. |
| Occurrence | Ocorrência | The internal operational record created from a manifestation, worked on by staff. |

## 3. CLIENT side (residents)

**[CONFIRMED]**
- Residents access a public form by scanning a QR Code.
- Each QR Code identifies a **permanent** condominium environment.
- Submissions are **anonymous**.
- Residents never receive access to internal application data.

**[RECOMMENDED]**
- The form shows only what the resident needs: the environment's display name, the condominium's
  display name (OPEN: confirm whether the condominium name may be shown) and the form fields
  defined by the QR Code's template version.
- After submitting, the resident sees a confirmation screen. No tracking of the occurrence by the
  resident (that would require identity or a tracking token — OPEN Q-P3).
- Anti-abuse protections are applied server-side (rate limiting, optional CAPTCHA, payload limits);
  see [TECHNICAL_ARCHITECTURE.md § 7](TECHNICAL_ARCHITECTURE.md#7-security-architecture).

## 4. USERS side (field supervisors and coordinators)

**[CONFIRMED]**
- Field supervisors see only condominiums assigned to them.
- Coordinators see all condominiums by default; a coordinator may instead be restricted to
  specific condominiums. A coordinator with "All condominiums" is a *general coordinator* and
  automatically gains access to condominiums created later.
- Every occurrence has **two independent operational status flows**: the field supervisor's and
  the coordinator's.
- The coordinator's acknowledgment is **mandatory before execution can begin**.
- An occurrence closes only after **both** flows reach their final states.
- All employee actions are auditable; reopening preserves previous history.

**[RECOMMENDED]** (to be detailed in the phase that implements them)
- An occurrence list per accessible condominium, filterable by status, environment and date.
- Occurrence detail with the resident's manifestation, attachments, both status flows and the full
  event history.
- Internal notifications and browser push notifications for relevant events.
- Staff can attach photographs/videos (e.g. evidence of execution).

## 5. ADMIN side

**[CONFIRMED]** Complete administrative control, which includes at least:
- Users (create, edit, deactivate; assign role and condominium permissions).
- Condominiums and their towers, floors and environments.
- QR Code templates, template versions and QR Code instances. When a template changes, the admin
  chooses whether the change applies to **all existing linked QR Codes** or **only to newly created
  QR Codes**.
- Administrative configuration.
- Access to all condominiums and to the audit history.

## 6. Cross-cutting requirements

**[CONFIRMED]**
- Responsive web application: desktop, tablet and mobile browsers.
- Backend: Supabase (Postgres, Auth, Storage for photographs and videos, Realtime, Edge Functions, RLS).
- Web Push API + Service Worker for browser notifications.
- Internal notification system.
- Role-based access control with condominium-level data isolation, enforced server-side.
- Audit logs and occurrence history.

**[RECOMMENDED]**
- User interface language: Brazilian Portuguese (pt-BR); code, schema and docs in English
  (OPEN Q-P1).
- Time zone for display: `America/Sao_Paulo`; all timestamps stored as `timestamptz` (UTC).

## 7. Out of scope (as currently known)

- Resident accounts or resident login.
- Native mobile apps (the product is a responsive web app; installable PWA is recommended for push on iOS).
- Billing, contracts, payroll or scheduling of Zap Pro staff (not mentioned in any requirement).

## 8. Open product questions

| ID | Question | Impact |
|---|---|---|
| Q-P1 | Confirm UI language (pt-BR only? multilingual?). | Frontend i18n setup. |
| Q-P2 | What fields does a resident form contain (category list, free text, photo/video upload, optional contact)? Are attachments allowed from residents? | Template definition format; Storage policies; anti-abuse. |
| Q-P3 | Should a resident be able to follow up on their manifestation (e.g. protocol number)? | Would require a per-submission tracking token. |
| Q-P4 | Exact status names and transitions for both flows (supervisor and coordinator), and who may reopen an occurrence. | Occurrence workflow; see proposal in [BUSINESS_RULES.md § 4](BUSINESS_RULES.md#4-occurrence-lifecycle). |
| Q-P5 | Is an occurrence assigned to a specific supervisor, or worked by any supervisor assigned to that condominium? | `occurrences` schema, notifications. |
| Q-P6 | Can several manifestations be merged into one occurrence (duplicates)? | `occurrences` ↔ `manifestations` cardinality. |
| Q-P7 | Who receives notifications for each event type (do admins receive operational notifications)? | Notification fan-out rules. |
| Q-P8 | Can spam/invalid manifestations be discarded, and by whom? | Occurrence lifecycle (`cancelled` state). |
| Q-P9 | May the public form show the condominium name, or only the environment name? | Public data exposure. |
| Q-P10 | Production domain for QR Code URLs (must be permanent before any QR Code is printed). | QR permanence. |
| Q-P11 | Maximum photo/video size and duration; retention period for media. | Storage limits and costs. |
| Q-P12 | Should staff see the names of other staff members (e.g. who acknowledged an occurrence)? | `profiles` read policy; event snapshots. |
