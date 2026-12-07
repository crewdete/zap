# Zap Pro Connect — Product Specification

> Status: **living document**. Created in Phase 01, consolidated in Phase 01.1.
> Markers:
>
> - **[CONFIRMED]** — stated by the project owner.
> - **[RECOMMENDED]** — technical/product recommendation; needs owner sign-off before it is relied on.
> - **[OPEN]** — unresolved decision; tracked in [§ 10](#10-open-and-resolved-questions).
>
> The complete functional specification has not been added to the repository. When it is, it
> becomes the authoritative reference and this file must be reconciled with it.

Related documents: [BUSINESS_RULES.md](BUSINESS_RULES.md) · [PERMISSIONS_MATRIX.md](PERMISSIONS_MATRIX.md) ·
[QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md) · [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md) ·
[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) · [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) ·
[TECHNICAL_ARCHITECTURE.md](TECHNICAL_ARCHITECTURE.md) · [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md)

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
| **ADMIN** | Zap Pro administrators (ADM) | Authenticated; complete administrative control over every condominium, user, QR Code and configuration. | [CONFIRMED] |
| **USERS** | Field supervisors (*encarregados*) and coordinators (*coordenadores*) | Authenticated; operational work restricted by condominium permissions. | [CONFIRMED] |
| **CLIENT** | Condominium residents | **Anonymous**, through public QR Code forms. No account, no login. | [CONFIRMED] |

### 2.1 Glossary

| Term (EN, used in code) | Term (PT-BR) | Meaning |
|---|---|---|
| Administrator / `admin` | ADM / Administrador | Full control. |
| Coordinator / `coordinator` | Coordenador | Oversees operations; must register CIENTE before execution can begin. |
| General coordinator | Coordenador geral | A coordinator whose permission is "All condominiums" (`condominium_scope = 'all'`). |
| Field supervisor / `supervisor` | Encarregado | Assumes and executes the work on site. |
| Resident | Morador / cliente | Anonymous person submitting a manifestation. |
| Condominium | Condomínio | Tenant boundary: every operational record belongs to exactly one. |
| Building level | Nível (TÉRREO, andar, garagem, área de lazer) | A card of the condominium's building structure (Phase 04). An environment may sit on one level. A level is not an environment. |
| Tower | Torre | Not modelled; free-text environment location instead. |
| Environment | Ambiente | A concrete place (e.g. "Lobby", "Pool", "Garage B2") identified by a permanent QR Code. |
| Fixed form | Formulário fixo | The single public form every QR Code opens (Phase 04). QR Code templates existed in Phase 03 and are retired; their history is kept read-only. |
| Manifestation | Manifestação | What a resident submits through the public form. |
| Protocol | Protocolo | Identifier generated for each submission and shown to the resident. |
| Occurrence | Ocorrência | The internal operational record created from a manifestation, worked on by staff. |

## 3. CLIENT side — resident QR form

### 3.1 Confirmed requirements **[CONFIRMED]**

- Residents access a public form by scanning a QR Code. Each QR Code identifies a **permanent**
  condominium environment.
- The **condominium and environment are identified automatically** through the QR Code; the
  resident never selects or types them.
- The form contains **exactly four principal manifestation categories**:

  | # | Label (displayed exactly) | Code (proposed, used in the database) |
  |---|---|---|
  | 1 | SOLICITAR REFORÇO NA LIMPEZA | `cleaning_reinforcement` |
  | 2 | SOLICITAR ATENÇÃO NA ZELADORIA | `caretaking_attention` |
  | 3 | SUGERIR UMA MELHORIA | `improvement_suggestion` |
  | 4 | REGISTRAR UM ELOGIO | `compliment` |

- **Optional** observation text.
- **Optional** photo or video attachment.
- **Anonymous** submission: name, telephone number and apartment number are **not** required.
- A **protocol** is generated for each submission.
- The form is **mobile-first**.
- Residents never receive access to internal application data.
- **Every QR Code opens the same fixed form** (Phase 04, A1). It identifies the condominium,
  environment and building level, says it is a public form for suggestions, compliments and
  requests, and tells residents that the team cannot know who sent the message (owner decision:
  the note does not mention that the place of submission is known).

**Implemented in Phase 04** ([QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md)):
- `/q/<token>` public form: anonymous, mobile-first, available in pt-BR, en and es.
- Attachments: up to 5 photos (≤ 10 MB) and 1 video (≤ 50 MB, ≤ 120 s), configurable, stored
  privately, with content checks.
- Protocol `ZP-YYMM-XXXXXX` on a confirmation screen. There is **no protocol lookup**.
- Rate limits and duplicate protection.

Not yet implemented: what happens after a submission (occurrences, workflows, dashboards and
notifications: Phases 05/06).

### 3.2 Recommendations **[RECOMMENDED]**

- After submitting, the resident sees a confirmation screen showing the protocol.
- The protocol is generated server-side, is unique, and is not derived from internal ids. If it
  ever allows status lookup (Q-P3), it must also be unguessable.
- Anti-abuse protections are applied server-side (rate limiting, optional CAPTCHA, payload and
  attachment limits); see [TECHNICAL_ARCHITECTURE.md § 7](TECHNICAL_ARCHITECTURE.md#7-security-architecture).
- The form does not ask for any personal data. Because the observation text is free text, residents
  could still type personal data into it; this is treated as potentially personal data (LGPD).

## 4. USERS side — field supervisors and coordinators

**[CONFIRMED]**
- Field supervisors see the condominiums assigned to them, or all condominiums when given
  **TODOS** (owner decision, Phase 04), exactly like a general coordinator.
- Coordinators see all condominiums by default; a coordinator may instead be restricted to
  specific condominiums. A coordinator with "All condominiums" is a *general coordinator* and
  automatically gains access to condominiums created later.
- Every occurrence has **two independent but related status flows**:

  | Step | Field supervisor (encarregado) | Coordinator (coordenador) |
  |---|---|---|
  | 1 | NOTIFICADO | NOTIFICADO |
  | 2 | ASSUMIDO | CIENTE |
  | 3 | EXECUÇÃO | MONITORAMENTO |
  | 4 | CONCLUÍDO | CONCLUSÃO VALIDADA |

- The coordinator must register **CIENTE** before the field supervisor can begin **EXECUÇÃO**.
- The field supervisor's **ASSUMIDO** action is separate from the coordinator's acknowledgment.
- An occurrence is **closed only when** the field supervisor reaches **CONCLUÍDO** and the
  coordinator reaches **CONCLUSÃO VALIDADA**.
- The **coordinator may reopen** an occurrence when the resolution is unsatisfactory. Reopening
  preserves the complete previous history and returns the field supervisor's flow to **EXECUÇÃO**.
- **All actions are recorded with the responsible user and timestamp.**

Detailed rules: [BUSINESS_RULES.md § 4](BUSINESS_RULES.md#4-occurrence-lifecycle).

**Implemented in Phase 05** (operational guide: [OCCURRENCE_WORKFLOW.md](OCCURRENCE_WORKFLOW.md)):
- Every resident manifestation (all four categories) becomes an occurrence.
- "Ocorrências": one card per accessible condominium with unread and open counts → list with
  filters (open / closed / all, category) → detail with both flows, the resident's observation
  and attachments, staff evidence and the full history across reopen cycles.
- Encarregado: ASSUMIDO (no CIENTE needed); EXECUÇÃO only after CIENTE; evidence (photos/video)
  during EXECUÇÃO and at completion; CONCLUÍDO. Only the encarregado who assumed continues.
- Coordinator: CIENTE, MONITORAMENTO, interventions, evidence review, CONCLUSÃO VALIDADA
  ("OCORRÊNCIA ENCERRADA!") and reopen with a mandatory reason (→ EXECUÇÃO / MONITORAMENTO).
- ADM: sees everything, read-only on both flows, may add observations.
- Screens update live (Realtime) without reloading.

## 5. ADMIN side

**[CONFIRMED]** Complete administrative control, which includes at least:
- Users: create, edit, deactivate, and assign role and condominium permissions.
- Condominiums, their building structure (TÉRREO, floors, garages, leisure areas) and environments.
- QR Code instances. *(Phase 03 also had QR Code templates with versioning; Phase 04 replaced
  them with one fixed form. The template history is kept read-only.)*
- Administrative configuration.
- Access to all condominiums and to the audit history.

**Implemented in Phase 03** (details in [CONDOMINIUM_MANAGEMENT.md](CONDOMINIUM_MANAGEMENT.md),
[STAFF_ADMINISTRATION.md](STAFF_ADMINISTRATION.md), [TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md),
[QR_CODE_SYSTEM.md](QR_CODE_SYSTEM.md)):
- Condominiums: create, edit, activate/deactivate (history kept), duplicate prevention, detail page
  with environments, team and QR Codes.
- Hierarchy **Condominium → Environment** (owner decision; towers and floors are not modelled, a
  free-text location is used instead). Environment names are free; manual order. (Per-environment
  resident guidance existed until Phase 05 and is permanently retired in Phase 06, BR-83.)
- Staff: account creation by ADM (username + random 8-digit password shown once; no e-mail),
  edit, role, scope ("Todos"), assignments, suspension (temporary, with reason), deactivation,
  reactivation, end sessions, generate a new password. Immediate revocation. Nobody changes their own access.
- QR templates (retired in Phase 04): fixed set of texts, versioned, with an explicit "apply to
  all existing / only new QR Codes" choice.
- QR Codes: permanent tokens per environment, PNG/SVG label (marked TESTE), native sharing with
  fallbacks, deactivation with reason.

**Corrected or added in Phase 04:**
- Templates removed from the interface (one fixed form).
- Building-structure editor in the creation wizard and in a new "Estrutura" tab.
- Optional level per environment.
- TODOS for encarregados as well as coordinators, mutually exclusive with individual
  assignments.
- "Abrir formulário" link on each QR Code.

**Not yet implemented**: administrative configuration (`app_settings`), audit-log viewer (the
log itself is recorded), dashboards/analytics (Phase 06). Occurrence handling: Phase 05 (§ 4).

## 5a. Supervision dashboard **[CONFIRMED — implemented in Phase 06]**

- For ADM and coordinators with TODOS only (BR-84); restricted coordinators are refused.
- Indicators from real records only: totals (received, open, closed, awaiting CIENTE, awaiting
  the encarregado, awaiting validation, reopened), average/median times with sample size, age of
  open occurrences (no "overdue" until a deadline rule is approved), volume over time, the 4
  categories, environments (recurring = 2+), workload and times per encarregado and coordinator
  without rankings.
- Filters: period, condominium, environment, category, encarregado, coordinator, status —
  combinable, kept in the URL, usable on phones. Definitions: [DASHBOARD.md](DASHBOARD.md).

## 5b. Occurrence detail hierarchy **[CONFIRMED — Phase 06]**

1. Protocol and the category (large, with its colour dot — blue for ZELADORIA); 2. the resident's
observation as the primary card, marked "Envio original do morador", full text, no truncation;
3. status and actions; 4. attachments and evidence; 5. history (staff names, BR-81).

**Phase 08:** the location is shown once, as LEVEL → ENVIRONMENT, following the current
structure. The original submission location is kept in the database but not displayed (BR-94).

## 5c. Building structure and hierarchy **[CONFIRMED — Phase 08]**

- One fixed TÉRREO; garages always below (GARAGEM -1, -2, -3…); floors always above (1º, 2º…,
  gap-free); several independent, named leisure areas, reorderable without affecting numbers.
- Drag-and-drop (and keyboard) reordering within each section only; the server re-checks every
  rule and refuses stale saves.
- Structural level (parent) → environment (child), one level only. Children are optional and
  created by the ADM only. Details: [CONDOMINIUM_MANAGEMENT.md](CONDOMINIUM_MANAGEMENT.md).

## 6. Notifications **[CONFIRMED — implemented in Phase 05]**

- The internal notification system is always available, independently of browser push permission.
- Browser push notifications (Web Push API + Service Worker) are part of the product scope:
  - Notification permission is requested when an administrator or staff user accesses the application.
  - If permission is granted, push notifications are sent for **new manifestations** and **relevant
    occurrence status changes**.
  - Notifications respect user roles and condominium access permissions.
  - Clicking a notification opens the corresponding occurrence.
  - If permission is denied, the application keeps working normally; users may enable
    notifications later.
  - Standard device/browser notification behaviour only: **no** custom sounds, custom audio or
    custom vibration.
- **No** WhatsApp Business API integration. Ordinary sharing of occurrence links is allowed.
- Phase 05: notification centre (bell, unread counter, mark all as read), per-event recipients
  approved by the owner (BR-46), opt-in card after login, Web Push with a lock-screen-safe payload
  (protocol only). Production push requires per-environment VAPID/dispatch configuration and the
  production domain (D-01).
- **Platform limitation:** Web Push requires an eligible browser/platform. On iOS/iPadOS it works
  only when the web app has been installed to the Home Screen (iOS/iPadOS 16.4 or later).

Details: [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md).

## 7. Visual identity and design direction **[CONFIRMED — Phase 01.1]**

Zap Pro Connect has a **clean, modern, minimalist and professional** visual identity. This direction
is official and guides all frontend development. Operational rules (tokens, components, usage) are
in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

- **Colour:** the interface is predominantly neutral.
  - Off-white primary background.
  - Light and medium grays for surfaces, borders, secondary backgrounds and structure.
  - Dark gray or near-black for primary text.
  - Vibrant accents used selectively, especially **orange** and **green**. Other vibrant colours
    only when they communicate meaningful status or category distinctions.
  - Colour is used consistently for status indicators, notifications, important actions, category
    identification, small highlights and relevant dashboard indicators.
  - Vibrant colours are accents, never large dominant backgrounds. No gradients, visual noise,
    unnecessary decoration or heavily saturated large surfaces.
- **Typography:** Arial, or a close system sans-serif equivalent, for readability, consistency and
  fast loading. No decorative or futuristic fonts, exaggerated letter spacing or stylized headings.
- **Feel:** minimalist, organized, modern, professional, lightweight, easy to understand and
  efficient for everyday operational use.
- **Use:** clear hierarchy, consistent spacing, restrained borders and shadows, simple icons, clean
  cards and tables, well-organized navigation, consistent buttons, clear status labels and
  responsive layouts. It must not look like a generic admin template filled with unnecessary components.
- **Resident form vs. internal platform:** the layouts may differ but share the same identity. The
  resident form must be especially simple and easy to use on mobile devices.

## 8. Cross-cutting requirements

**[CONFIRMED]**
- Responsive web application (installable PWA) for desktop, tablet and mobile browsers.
- Approved stack: React + TypeScript + Vite; Supabase (PostgreSQL, Auth, Storage, Realtime, Edge
  Functions, RLS); Web Push API + Service Worker. See [TECHNICAL_ARCHITECTURE.md](TECHNICAL_ARCHITECTURE.md) (ADR-002).
- Role-based access control with condominium-level data isolation, enforced server-side.
- Audit logs and occurrence history.
- Any phase that produces or substantially changes a visual interface must be reviewed through
  **real screenshots** of the running application. See [DEVELOPMENT_ROADMAP.md § Visual review workflow](DEVELOPMENT_ROADMAP.md#visual-review-workflow).

**[RECOMMENDED]**
- Time zone for display: `America/Sao_Paulo`. All timestamps are stored as `timestamptz` (UTC).

## 9. Out of scope (as currently known)

- Resident accounts or resident login.
- Native mobile apps (the product is a responsive, installable web app).
- WhatsApp Business API integration **[CONFIRMED]**.
- Custom notification sounds, audio or vibration **[CONFIRMED]**.
- Billing, contracts, payroll or scheduling of Zap Pro staff (not mentioned in any requirement).

## 10. Open and resolved questions

Reviewed in Phase 01.1. A question is **resolved** only where the owner has stated the answer; a
partly answered question stays open with its remaining scope narrowed.

### 10.1 Resolved

| ID | Question | Resolution (source) |
|---|---|---|
| Q-P1 | Interface language(s). | Three languages: Português (pt-BR, default for first-time users), English and Español, selectable as "Português / English / Español"; preference persisted per user and independent between users; dates and numbers formatted per language; product name not translated (Phase 02). See [I18N.md](I18N.md), BR-51, BR-52. |
| Q-P2 | Form fields; attachments from residents? | Four fixed categories, optional observation text, optional photo or video, anonymous, no mandatory name/telephone/apartment, automatic condominium/environment identification, protocol per submission, mobile-first (§ 3.1; Phase 01.1). |
| Q-P4 | Status names and transitions; who may reopen. | Supervisor flow NOTIFICADO → ASSUMIDO → EXECUÇÃO → CONCLUÍDO; coordinator flow NOTIFICADO → CIENTE → MONITORAMENTO → CONCLUSÃO VALIDADA. CIENTE required before EXECUÇÃO; closure requires CONCLUÍDO + CONCLUSÃO VALIDADA; the coordinator reopens, returning the supervisor flow to EXECUÇÃO (§ 4; Phase 01.1). Residual details are Q-P13 and Q-P16. |
| Q-P15 | What may a QR Code template customize? | **Superseded in Phase 04:** templates retired, every QR Code opens one fixed form (BR-63); environment guidance remains. Phase 03 answer, kept for history: texts only: title, introduction, instructions, guidance and examples, observation label and help, attachment instructions, confirmation message. The four categories, the optional observation and the optional photo/video are fixed (Phase 03, [TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md)). Environment-specific guidance lives on the environment (owner decision, Phase 03). |
| Q-P17 | Location hierarchy depth. | Condominium → Environment, towers not modelled (Phase 03, BR-57). Since Phase 04 there is a building structure; **Phase 08:** garages only below TÉRREO (GARAGEM -N), independent named leisure areas, and every environment has exactly one parent level (BR-67..BR-70, BR-87..BR-94). |
| Q-P3 | Protocol format; status lookup. | Format `ZP-YYMM-XXXXXX`, random (owner decision, Phase 04). No protocol lookup (Phase 04 requirement). |
| Q-P9 | Show the condominium name on the public form? | Yes: condominium + environment (+ level) in the header (owner decision, Phase 04). |
| Q-P11 | Attachment limits. | Owner: "Up to 5 photos - larger videos." Applied: 5 photos ≤ 10 MB, 1 video ≤ 50 MB / ≤ 120 s (browser-checked duration), all configurable (Phase 04, BR-64; video lowered from 100 MB on 2026-12-07, Supabase Free plan). **Retention** remains open (Phase 06). |
| Q-P20 | May an encarregado have TODOS? | Yes, exactly like a coordinator, including future condominiums (owner decision, Phase 04, BR-02, BR-62). |
| Q-P18 | Suspension vs deactivation of staff. | Suspension = temporary block with reason, assignments kept; deactivation = left the company; both reversible and both revoke access immediately (owner decision, Phase 03, BR-53). |
| Q-P19 | How staff accounts are created. | Created by an ADM with a username; the system generates an 8-digit password shown once; no e-mail (final owner decision, BR-60; replaces the Phase 03 invitation). |
| Q-P10 | Production domain for QR Code URLs. | **Deliberately deferred** to the final deployment phase (Phase 06), before production QR Codes are generated and distributed. No production QR Code, printed material or permanent URL may be assumed before then (Phase 01.1). Tracked as deployment decision **D-01** in [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md#deferred-deployment-decisions). |
| Q-P5 | Is an assumed occurrence exclusive to that encarregado? | Yes: only the encarregado who assumed may continue; no transfer in this phase (owner decision, Phase 05, BR-73). |
| Q-P7 | Which status changes notify which role? | Owner matrix (Phase 05, BR-46): new → ADM, coordinators, encarregados with access; ASSUMIDO/EXECUÇÃO/CONCLUÍDO → coordinators; CIENTE → assignee (or all encarregados if none); closed and reopened → assignee + coordinators; MONITORAMENTO/observations → nobody; never the actor. |
| Q-P13 | Coordinator state on reopen; when may a coordinator reopen? | Coordinator flow → MONITORAMENTO, encarregado flow → EXECUÇÃO; reopen once the encarregado flow is CONCLUÍDO, reason mandatory (owner decision, Phase 05, BR-71). |
| Q-P14 | Do all four categories follow the workflow? | Yes, the same workflow for all four (owner decision, Phase 05, BR-72). |
| Q-P16 | Ordering constraints; may admins / coordinators act on other flows? | Strict order, validation only after CONCLUÍDO; ADM read-only on both flows (observations allowed); coordinators never change the encarregado flow (owner decision, Phase 05, BR-74, BR-75). |

### 10.2 Still open

| ID | Question | Impact |
|---|---|---|
| Q-P6 | Can several manifestations be merged into one occurrence (duplicates)? | **Deferred** (owner, Phase 05: no duplicate handling in this phase, BR-79). `occurrences` ↔ `manifestations` cardinality (currently designed 1:1). |
| Q-P8 | Can spam/invalid manifestations be discarded, and by whom? | **Deferred** (owner, Phase 05: no spam handling in this phase, BR-79). Would add a cancellation outcome outside the two confirmed flows. |
| Q-P11b | Retention period of attachments and manifestations. | Phase 05: staff evidence is kept with no deletion (owner decision, BR-77); a retention policy for all media is still open. Storage cost, LGPD (Phase 06). |
| Q-P12 | Should staff see the names of other staff members (e.g. who registered CIENTE)? Actions are recorded with the responsible user; this concerns who can *read* those names. | Phase 05 applied: staff with access to the condominium see the *names recorded on history events* (`actor_name` snapshot, assignee name) — needed to know who assumed and who acted; `profiles` stays unreadable for non-admins. Owner confirmation pending. `profiles` read policy; event name snapshots. |
