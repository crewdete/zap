# Changelog

All notable changes to this repository. Only changes that actually exist in the repository are
recorded here; planned work lives in [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## [1.6.0] — Condominium Master QR Code

### Added
- **Condominium Master QR Code**: every condominium has exactly one permanent QR Code that belongs
  to the condominium itself, in addition to its environment QR Codes. It is created in the same
  transaction as the condominium (a condominium is never left without it), named after the
  condominium (it always shows the condominium's current name), has its own id and token, and no
  environment (`qr_codes.scope = 'condominium'`, `environment_id` NULL). Existing condominiums
  received theirs through an idempotent backfill (BR-114).
- **"Abrir QR Code"** next to "Editar" in the condominium header opens the Master QR Code in the
  existing QR Code detail view (label, status, date, public URL, "Abrir formulário", downloads,
  share, deactivate / reactivate).
- **QR Codes › condominium**: the Master QR Code is the first folder, titled with the condominium's
  name and marked "QR Code do condomínio"; the environment folders follow, unchanged. It never
  appears in the building structure.
- **Public form through the Master QR Code**: shows only the condominium's name where the
  environment normally appears and asks for no environment, floor or block. The submission belongs
  to the condominium: manifestation and occurrence with no environment (NULL) and no invented
  environment name. Notifications, Encarregado permissions, workflow, Elogios e Sugestões, the
  dashboard (one "Geral do condomínio" row) and the system log handle it.

### Database (additive, migration `20261218100000_condominium_master_qr.sql`)
- `qr_codes.scope` ('environment' for every existing row, default); `environment_id` nullable only
  for scope 'condominium' (CHECK `qr_codes_scope_target`); direct FK to `condominiums`; at most one
  Master per condominium (unique index `qr_codes_one_master_per_condominium`). The one active QR
  Code per environment rule is unchanged. `qr_codes_guard` also forbids changing the scope; the
  scope is not writable through the API.
- Resolver (`private.public_qr`, `public_form_resolve`): environment tokens resolve exactly as
  before; Master tokens resolve to their condominium (active QR Code and condominium) and return
  `scope`.
- `manifestations.environment_id` / `environment_name` and `occurrences.environment_id` accept NULL
  for condominium-level submissions only (CHECK `manifestations_location_consistent`); the views
  `occurrence_locations`, `feedback`, `compliments` and `dashboard_summary` keep these rows under
  the condominium's name (new column `condominium_level`).

### QR Code permanence
- No existing QR Code is modified: id, token, condominium, environment, state and public URL are
  unchanged; Master QR Codes are additional. Verified before and after the migration in production
  and by pgTAP 16 and E2E `release-1-6`.

## [1.5.0] — Focused improvements

### Added
- **Ocorrências unread indicator in the sidebar**: the same orange vertical bar and counter as
  Elogios e Sugestões. The counter is the number of occurrences with at least one unread
  notification for the signed-in user (several updates of one occurrence count once), only in
  condominiums the user can access; it updates in real time. Opening an occurrence marks all of its
  notifications read for that user only. No status, assignment or workflow change (BR-112).

### Changed
- **New environment: "Sim" is pre-selected** for "Gerar o QR Code deste ambiente agora?". With
  "Sim" the environment and its permanent QR Code are created together (one active QR Code per
  environment, as before); "Não" creates the environment only (BR-113).
- **Structure editor preview**: when a floor or garage moves, the automatic name of its default
  environment ("Andar 3" → "Andar 2", "Subsolo N", "Estacionamento GN") is shown at once, before
  saving, and saving stores exactly that name. Custom names never change (BR-113).

### QR Code permanence
- No change to QR Codes: their id, public token, condominium, environment and public URL are never
  modified by structure changes, renames, folder reorganization, migrations or releases. New
  regression tests compare the stored identity, the public URL and the token resolution before and
  after each change (pgTAP 15, E2E `release-1-5`).

### Migration notes
- No database migration and no Edge Function change.

## [1.4.0] — Final consolidated update

### Added
- **Elogios e Sugestões** (renamed from Elogios): compliments and suggestions, read-only, by
  condominium card → list → detail; filter Elogios / Sugestões / Todos and sort Mais novos / Mais
  antigos, both kept while navigating (BR-109).
- **Feedback notifications** to ADM, coordinators and encarregados of the condominium: notification
  center, push / Windows notification, navigation unread counter, orange highlight and counter on
  unread cards; read state per user, in real time (BR-110).
- **Logs** (ADM only): append-only system log of important events with protocol, condominium,
  location, responsible user and time; refused to other roles in the interface and the API (BR-111).
- Occurrences: sort Mais novos / Mais antigos by the original submission date, next to the existing
  Em aberto / Encerradas / Todas filters.
- Windows app: "Abrir formulário" opens the public form in the default browser through a dedicated
  command that only accepts the app's own public form URLs (no general-purpose URL opener).

### Changed
- **Floor numbering**: floors above TÉRREO always start at 1º ANDAR, whatever garages sit around them;
  floors below TÉRREO are 1º, 2º … SUBSOLO; garages keep their own numbering. Cards, names, default
  environment names and QR Code folders follow; custom names are kept (BR-108).
- **Drag in the structure editor**: every draggable element (floor, garage and leisure cards; the
  Andares, Garagens and Áreas de lazer sections) is translucent while dragged, the structure behind
  stays at full opacity and the green drop line stays on top; a section's drop line says whether it
  lands above or below TÉRREO. TÉRREO stays fixed. Drag rules unchanged.
- **QR Codes in two levels**: condominium cards first, then that condominium's QR Codes (folders
  collapsed, expand/collapse all, search, status filter, batch generation) with a link back.
- One condominium card design shared by Ocorrências, QR Codes and Elogios e Sugestões.
- Suggestions are no longer occurrences: existing ones keep their manifestation and attachments; the
  former workflow records were archived privately, not discarded. The dashboard counts them as
  received, never open or closed.

### Migration notes
- One migration, `20261217100000_consolidated_1_4.sql` (additive; seconds): view
  `condominium_level_labels` renumbered per category, default environment names re-synced (custom
  names untouched), suggestion workflow wrappers archived into `private.compliment_workflow_archive`
  (manifestations and attachments untouched), `notifications.manifestation_id` + type `feedback`,
  view `public.feedback`, `feedback_condominium_summary`, `public.system_logs` (backfilled from
  existing accounts, condominiums, QR Codes, manifestations, occurrence history and permanent
  deletions; `details.backfilled = true`).
- Deploy `dispatch-push` **before** the migration (it knows the new `feedback` type).
- Compatibility: the 1.3 `compliments` view and the `/compliments` addresses keep working
  (redirects); QR Code tokens and URLs are unchanged.

## [1.3.0] — Dedicated compliments section (Elogios)

### Added
- **Elogios** in the sidebar, right after Ocorrências and before Painel de Supervisão, for ADM,
  coordinators and encarregados: one folder per condominium (open/close), compliment cards (date,
  condominium, location, resident text, attachments) and a read-only detail with the attachments
  (BR-107). Backed by the read-only view `public.compliments` (RLS: the caller's condominiums).

### Changed
- **Compliments have no workflow**: a new compliment is only the manifestation (no occurrence, no
  status, no history, no notification). Existing compliments keep their content, date and
  attachments and appear under Elogios; their former workflow records were archived privately
  (`private.compliment_workflow_archive`), not discarded. Compliments no longer appear in Ocorrências.
- The encarregado "CIENTE" step introduced in 1.2.0 for compliments is retired; CIENTE is a
  coordinator step again (BR-102 superseded).
- Supervision dashboard: compliment totals (received, category, environment, volume) are counted from
  the manifestations, independently of navigation; compliments are neither open nor closed, so
  Received = Open + Closed + Compliments.

## [1.2.0] — Permanent deletion, name sync, forced completion, compliments

### Added
- **Permanent deletion ("Excluir")** of team accounts and of condominiums, separate from the
  recoverable deactivation: ADM only, two-step dialog (consequences, then the exact name typed),
  checked again by the database. Own account and the last active ADM cannot be deleted. Dependent
  rows go in one transaction; Storage files are removed through the Storage API (queue with retry).
  History is kept and anonymised ("Conta excluída"). Previous backups are not touched (BR-104/105).
- **"Forçar conclusão"** for the ADM and coordinators, with confirmation and mandatory justification
  recorded in the history (BR-103).

### Changed
- **One name everywhere**: a rename updates every stored copy (history, evidence) by the stable user
  id; stale copies were corrected (BR-101).
- **Compliments**: only NOTIFICADO → CIENTE on both sides, enforced by the database (BR-102).
- ADM occurrence screen: no regular status controls, only observation and "Forçar conclusão".
- Environment edit form: only "Nome do ambiente" and "Localização"; the parent level is never changed (BR-106).
- QR Code folders start collapsed each time the section opens.
- Settings: cards with real padding (an undefined spacing token had made it 0), larger centred switches;
  settings gear icon redrawn symmetric around its centre.

### Migration notes
- `20261215100000_supervisor_acknowledged.sql`: adds enum value `acknowledged` (own migration, as
  enum values cannot be used in the transaction that adds them).
- `20261215100100_identity_workflows_deletion.sql`: replaces two check constraints (category-aware
  closure), adds triggers, functions and a private purge queue; the backfill rewrites only stale
  `actor_name` / `uploaded_by_name` copies. No other row is updated or deleted.

## [1.1.0] — Default environments, Settings, Windows updates, backup

### Added
- **Default environment + QR Code for every new level** (migration `20261214100000`): TÉRREO →
  "Hall", floor → "Andar N", garage → "Estacionamento GN", leisure area → "Área comum", each with
  exactly one active QR Code, created in the same transaction as the level. Generated names of
  floors and garages follow the level's number after a reorder; a name edited by the ADM is kept.
  Removing a level archives its default environment (QR Code deactivated, history kept). Levels
  that already existed get no retroactive environment; no existing name changes.
- **Settings page** (all roles): dark mode; in the Windows app also "Abrir ao iniciar o Windows"
  and "Permitir notificações" (taskbar highlight, no sound).
- **Website sidebar: "Baixar aplicativo Windows"**, a direct installer download (not shown in the app).
- **Windows automatic updates**: signed update packages (Tauri updater, minisign key), manifest at
  `releases/latest/download/latest.json`, discreet bar "Nova atualização disponível · Atualizar agora".
  Version 1.0.0 had no updater: users of 1.0.0 install 1.1.0 once by hand.
- **Backup**: `backup-export` Edge Function (token-protected, read-only), `scripts/backup-run.sh`,
  `scripts/backup-restore.mjs`, daily encrypted backup workflow (docs/BACKUP.md).

### Changed
- Windows app notifications are visual only: the taskbar button flashes instead of a Windows toast.
- "Iniciar com o Windows" moved from the account menu to Settings.

### Removed
- The "Auditoria" sidebar placeholder (it had no page). Occurrence history and the database
  audit log are unchanged.

### Migration notes
- `20261214100000_default_environments.sql`: additive (2 columns with defaults, 1 private table,
  functions, triggers, replaced `write_condominium_structure`); no row updated or deleted; instant.

## [1.0.0] — Condominium editor reorganisation

### Fixed (correction)
- **Structure shown upside down.** The editor listed GARAGENS above TÉRREO and floors below it
  (the default section order was garage, ground, floor). It now shows the building top to
  bottom: floors, TÉRREO, garages, then leisure areas; the saved order is rendered as is on
  first load, after moves and after saving and reopening (nothing is reversed).
- **Numbers follow the actual position**: positive above TÉRREO, negative below it, gap-free,
  for floors and garages alike; a garage section moved above TÉRREO stays garages and is
  numbered positively. Categories never change.
- **One active QR Code per environment**, enforced by the database for every path (single,
  with the environment, batch, re-activation, concurrent requests), with a clear message.

### Changed
- **Estrutura tab** (now the default tab): compact sections GARAGENS, TÉRREO, ANDARES and ÁREAS DE
  LAZER. Whole sections can be dragged (or moved with arrows) above or below TÉRREO, which stays
  fixed; the order is saved per condominium and survives reloads. Numbers follow the position
  relative to TÉRREO; reordering renumbers without gaps or duplicates.
- **Environments** are managed inside the Estrutura tab under their parent level: "+ Ambiente"
  opens "Novo ambiente — ⟨level⟩" (no parent selector; name, optional location, optional first
  QR Code, default no); edit, activate/deactivate and sibling order stay available. The separate
  **Ambientes** tab was removed; no record changed.
- **QR Codes list** grouped by each code's parent level, collapsible, with counts; search and
  status filters kept.

### Added
- **Batch QR generation** ("Gerar em lote") with "Selecionar todos" / "Limpar seleção",
  environments with an active code marked and skipped, a result per environment and a retry of
  failures only.
- Migration `20261213100000_structure_layout_and_qr_batch.sql` (additive): column
  `condominiums.structure_layout`, RPCs `admin_save_condominium_layout`,
  `admin_create_condominium` (4-argument overload), `admin_create_environment`,
  `admin_generate_qr_codes`. Existing RPCs and the deployed frontend keep working unchanged.
- Tests: pgTAP `10_structure_layout.test.sql`; unit tests for the layout logic and QR grouping;
  E2E `editor-ux.spec.ts`; existing structure/environment E2E adapted to the new tab layout.

### Deployment order
- Apply the migration **before** deploying this frontend (the new frontend reads
  `structure_layout` and calls the new RPCs); the migration alone does not change the current
  production frontend.

## [Unreleased] — QR Codes list: test warning only outside production

### Fixed
- The QR Codes list showed "Ambiente de teste — não usar em condomínios reais" in every build,
  production included. It now follows the same rule as the QR detail page and the label's TEST
  band: shown only when the build's QR base is not a permanent public URL (development, local
  demo, or QR generation blocked). `isProductionQrBase` / `qrBuildIsProduction` in
  `web/src/lib/publicUrl.ts`; tests: unit (`lib.test.ts`), E2E development build
  (`admin.spec.ts`) and production builds with and without a QR base (`e2e/prod`).

## [Production launch, follow-up] — Video limit 50 MB (package version unchanged, 1.0.0)

Owner decision: stay on the Supabase Free plan, whose global upload limit is 50 MB.

### Changed
- Maximum video size **50 MB** (52,428,800 bytes), was 100 MB, for resident videos (QR form) and
  staff evidence. Photo size and count, video count and duration, text length, upload-slot
  lifetime, rate limits and media types are unchanged.
- The "video too large" message names the limit and says what to do (record a shorter or
  lower-quality video), in pt-BR, en and es.
- Local stack: Storage `file_size_limit` 50 MiB (`supabase/config.jsonc`).

### Migration notes
- `20261212100000_video_limit_50mb.sql` (additive): defaults of `max_video_bytes` in
  `private.public_form_settings` and `private.occurrence_media_settings` set to 52428800; existing
  rows above 50 MB lowered to 52428800; buckets `manifestation-attachments` and
  `occurrence-evidence` `file_size_limit` lowered to 52428800. Nothing is dropped or deleted;
  stored files are untouched. The CHECK constraints (upper bound 100 MB) are kept, so a future
  plan upgrade only needs new values.

### Tests
- pgTAP `09_video_limit` (values, defaults, buckets, other limits unchanged); `04_phase05`: a staff
  video above 50 MB is refused and one of exactly 50 MB is accepted.
- E2E `phase04`: resolved limits, slot refusal above 50 MB, and the browser message for a video
  over 50 MB. Unit: `sizeProblem` at 50 MB.

## [Production launch] — 2026-12-07 — Username accounts, no e-mail (package version unchanged, 1.0.0)

### Migration notes
- `20261211100000_username_sign_in.sql` (additive): `profiles.username` (backfilled from existing
  e-mails' local part, unique), `profiles.email` becomes nullable, sign-in ledger
  `private.login_attempts`, RPCs `zpc_login_begin` / `zpc_login_record` (service role only),
  `admin_create_account_profile`, `admin_clear_login_lockout`, Send Email hook
  `zpc_send_email_discard`. No QR token changes. Existing rows kept.

### Changed
- Sign-in is **username + 8-digit password** through the new `auth-login` Edge Function, with
  per-username and per-address lockout and uniform answers (no enumeration).
- Accounts are created only by an ADM (also ADM → ADM): the server generates a random 8-digit
  password, the account is active at once and the credentials are shown once.
- Lost password: an ADM generates a new one ("Gerar nova senha"); sessions end.
- Edge Functions read the client address from `cf-connecting-ip` on hosted projects by default.

### Removed
- All e-mail: invitation, password recovery, e-mail change and re-authentication flows, their
  templates and generator, `/forgot-password` and `/reset-password`, e-mail fields. Supabase Auth
  hands any message to a hook that discards it.

### Deployed
- Supabase production project `wuoctfmpcxwanspeyxcb` (schema + six Edge Functions), Vercel
  production variables. See DEPLOYMENT.md § 3.

## [1.0.0 — Phase 10] — 2026-12-07 — Security, infrastructure, Windows app (not published)

Production **preparation** only: nothing was published, no production project was created, and no data was reset. All migrations are additive.

### Migration notes
- `20261210100000_refresh_token_reuse_hardening.sql`: a deferred trigger on Auth refresh tokens. No data change.
- `20261210100100_password_attempt_lockout.sql`: a new table plus an Auth hook function. The hook must be enabled in the hosted dashboard (DEPLOYMENT.md § 3).
- `20261210100200_auth_locale_metadata.sql`: mirrors each profile's language into Auth user metadata (backfill keeps other keys) and keeps it in sync.
- Upgrade from the previous release verified by `scripts/upgrade-test.sh` (identical data fingerprint).

### Added
- Security:
  - refresh-token reuse ends the session (H-1);
  - per-account sign-in lockout (M-1);
  - Edge CORS allowlist (L-2);
  - optional Turnstile CAPTCHA;
  - `vercel.json` with CSP/HSTS/frame/permissions headers, SPA fallback and caching.
- QR codes require a permanent absolute https base URL.
- Version 1.0.0, release id `<version>+<commit>`, `/version.json`.
- Branded "ZAP PRO | CONNECT" invite, recovery, e-mail-change and reauthentication e-mails in pt-BR/en/es, following the recipient's language. Confirmation of both addresses on e-mail change.
- Dark mode (System / Light / Dark), WCAG AA token check, i18n coverage check.
- Error monitoring:
  - Sentry-compatible, PII-scrubbed, web + Edge;
  - `health` Edge Function;
  - uptime workflow (inactive until configured).
- Windows desktop app (Tauri 2):
  - NSIS installer;
  - single instance, `zappro://` deep links, native notifications;
  - start with Windows (off by default);
  - signed updater;
  - Windows CI install/upgrade/uninstall test;
  - website download entry (Windows desktop only, once a hosted installer exists).
- Upgrade test and backup restore drill (CI); emulated-device responsive suite.
- Docs: DEPLOYMENT, EMAIL, MONITORING, DESKTOP, RELEASES, BACKUPS; SECURITY_AUDIT Phase 10.

### Fixed
- Sign-in header overflow on 320 px screens.

## [Phase 08 — UI simplification] — 2026-12-06 — Single occurrence location

Presentation only. No migration, data, audit, history or location-tracking change.

### Changed
- Occurrence detail, cards and notifications show **one** location: the current
  LEVEL → ENVIRONMENT. Removed from the interface: the "LOCAL ORIGINAL" label and value, the
  "LOCAL ATUAL" label, the "Local alterado" badge, "Original: …" lines and the orange
  "structure changed" banner (unused i18n keys removed in pt-BR/en/es).
- The original location snapshot remains stored and available in `occurrence_locations`; the
  E2E suite now also asserts that it is preserved.
- Screenshots 08–12b in `screenshots/phase-08/` recaptured (08 renamed
  `08-occurrence-detail-location`).

## [Phase 08] — 2026-12-06 — Condominium structure correction & hierarchy

No deployment, no production QR Codes, no change to authentication, RLS policies for anonymous
users, or account-management rules.

### Added
- Migration `20261209100000_structure_hierarchy.sql` (non-destructive; aborts with the list of
  records if data is ambiguous): `condominium_levels.sort_order`, structure constraints,
  `condominiums.structure_version` + guard, `private.write_condominium_structure`, view
  `occurrence_locations`, level fields in the dashboard functions.
- `web/src/lib/location.ts` ("PARENT → CHILD" labels, original/current resolution) and
  `web/src/occurrences/OccurrenceLocation.tsx` (card and detail location components).
- Children (environments) nested under each level in the structure editor, with "+ Ambiente".
- Tests: pgTAP `06_phase08.test.sql` (67), E2E `phase08.spec.ts` (9), new unit tests; real
  screenshots `screenshots/phase-08/` (`e2e/screenshots-phase08.spec.ts`, opt-in).

### Changed
- **Structure model**: garages only below TÉRREO (GARAGEM -1, -2…), floors above, gap-free;
  leisure areas are independent (no number, own order). Editor in four sections (garages,
  TÉRREO, floors, leisure areas); moves only inside a section; invalid drags refused.
- `admin_save_condominium_structure` now takes `p_expected_version` and returns the new version;
  a stale save is refused (`ZP409`) and the editor offers to reload.
- **Hierarchy**: `environments.level_id` is required ("Todo o condomínio" removed); names unique
  per parent level (same name allowed under different parents); the Environments tab groups by
  parent.
- Occurrence detail, cards, notifications and dashboard show LOCAL ATUAL / LOCAL ORIGINAL when
  the structure changed after the submission (simplified to a single location afterwards, see
  above); all locations read "PARENT → CHILD".
- CI: `auth.spec.ts` waits for the session to be cleared after logout (no fixed delay); the demo
  suite runs on a CI database reset to the demo data only; `phase08.spec.ts` added.
- Older E2E assertions updated to the new location format; Phase 04 screenshot spec marked
  superseded.

### Data migration (local developer database)
- Before the migration, with the owner's approval, a one-off local fix moved the 4 test garages
  that sat above TÉRREO to directly below it (same ids and environments) and attached the 2
  parentless "Academia" environments to TÉRREO.
- After the migration: level ids, environment → level links, QR token → environment links and
  submission snapshots are identical (md5 fingerprints compared); every level change is audited.

## [Phase 06.1] — 2026-12-05 — Demonstration environment & interface review

Local demonstration environment for the owner's review. No deployment, no remote preview, no
production QR Codes, no change to authentication, RLS, grants, permissions or business rules.

### Added
- **Demo mode** (demo builds only, `VITE_DEMO_MODE=true`; inactive unless the Supabase URL is
  local/private): `/demo` role selection (ADM / Encarregado / Coordenação) that signs in with
  dedicated fictional demo accounts through the normal password flow; DEMO badge in the top bar
  back to `/demo`; demo public QR forms list; demo credentials panel. All texts in pt-BR/en/es.
- **Account management disabled in demo mode** (invite, staff detail, condominium team
  assign/remove) with a "not available in the demonstration" panel/badge.
- `web/scripts/demo.mjs` (`npm run demo`, `demo:reset`, `demo:seed`, `demo:stop`, `--lan`): starts
  the local stack, seeds fictional data through the real RPCs / Edge Functions (4 condominiums
  with different structures, 7 demo staff, 70 submissions with photos/video, every workflow stage,
  reopenings, evidence, notifications, 60-day history), builds and serves the demo app. Refuses
  non-local URLs; never writes the service key to disk or into the build.
- Tests: `e2e/demo/demo.spec.ts` (14, demo build), `e2e/demo-guard.spec.ts` (normal build has no
  demo), unit tests for the shared host rule and demo accounts, `npm run check:demo` (production
  bundle has no demo code; in CI).
- Docs: [DEMO_ENVIRONMENT.md](DEMO_ENVIRONMENT.md); screenshots in `screenshots/phase-06.1/`.

### Changed
- **Dashboard summary: exactly three indicators** — MANIFESTAÇÕES RECEBIDAS, EM ABERTO,
  ENCERRADAS (received = open + closed; reopened counted once). The awaiting/reopened tiles were
  removed from the summary; those states remain as the "Situação atual" filter, in the tables and
  in the workflow ([DASHBOARD.md](DASHBOARD.md) §2.2). Definitions text updated in all languages.
- Demo badge and "unavailable" panel load lazily and only in demo builds.

## [Phase 06] — 2026-12-05 — Supervision dashboard, UX refinement, security hardening, production readiness

Awaiting owner approval of the production configuration. No deployment, no production domain, no
production QR Codes, no paid services or accounts created.

### Added
- **Migration** `20261208100000_dashboard_and_guidance_retirement.sql` (additive): dashboard
  functions `dashboard_can_view`, `dashboard_filter_options`, `dashboard_summary` (SECURITY
  INVOKER, ADM + coordinators with TODOS); two indexes; `pg_cron` job `zap-push-retry` with
  `private.push_retry_wake()`; `occurrence_expired_uploads` / `occurrence_forget_uploads`.
- **Web**: supervision dashboard (`/admin/dashboard`, `/app/dashboard`; filters in the URL;
  totals, times with median and *n*, open-age bands, volume with table view, 4 categories,
  environments, workload per encarregado/coordinator, definitions); menu item and home card for
  allowed profiles only; lazy-loaded bundle. All texts in pt-BR, en, es.
- **Docs**: DASHBOARD.md, SECURITY_AUDIT.md, PRODUCTION_READINESS.md.
- **Tests**: pgTAP `05_phase06.test.sql`; Playwright `phase06.spec.ts` (12 tests, added to CI) and
  `screenshots-phase06.spec.ts` (opt-in).

### Changed
- Occurrence detail: protocol + large category with its colour dot at the top; the resident's
  observation is the primary card ("Envio original do morador", full text, line breaks kept, long
  words wrap); then status/actions, attachments/evidence, history. Status steps in the narrow side
  column use two rows instead of overlapping.
- Public form: the category hints are removed; one orange information box replaces the green
  anonymity note (owner decision 2.2). `phase04.spec.ts` updated to the approved text.
- `occurrence-media` removes abandoned staff upload slots before issuing new ones.
- Avatar initials ignore words that do not start with a letter.
- The "Em desenvolvimento" home card is replaced by the dashboard card (shown only when allowed).

### Retired
- Environment guidance (`resident_guidance`): column privileges revoked from `authenticated`;
  removed from the admin types/queries; data kept (owner decision 2.3). Earlier pgTAP fixtures no
  longer write the column.

### Fixed
- Push deliveries rescheduled after a failure were never retried (F-2).
- Abandoned staff uploads were never cleaned (F-3).

## [Phase 05] — 2026-12-05 — Occurrences, both workflows, evidence, notifications & Web Push

Followed by Phase 06. No deployment, no production domain, no production
QR Codes, and no production push configuration.

### Added

**Migration** `20261207100000_occurrences.sql` (additive; existing manifestations backfilled with
one occurrence each; nothing dropped or deleted):
- enums `supervisor_status`, `coordinator_status`; `occurrences` (one per manifestation, created by
  trigger) with CHECK constraints for BR-12/13/75 and assignee consistency;
- append-only `occurrence_events`; immutable `occurrence_attachments`; private bucket
  `occurrence-evidence`; upload slots and media settings (resident limits per action);
- workflow functions `occurrence_assume`, `_start_execution`, `_complete`, `_acknowledge`,
  `_monitor`, `_validate`, `_reopen`, `_add_observation` (role, scope, assignee and state checks;
  errors 42501 / P0002 / ZP409 / 23514);
- `notifications` (owner recipient matrix, actor excluded, deduplicated), `push_subscriptions`,
  outbox `private.push_deliveries`, `push_settings`, pg_net wake-up trigger; `push_subscribe`,
  `push_unsubscribe`, `notifications_mark_read`, `occurrence_condominium_summary`;
- deactivation/suspension revokes push subscriptions; Realtime publication for occurrences,
  events and notifications.

**Edge Functions**: `occurrence-media` (signed URLs after RLS, 5 min; signed uploads; real-content
verification) and `dispatch-push` (RFC 8291/8292 with WebCrypto, endpoint allowlist, retries,
410 revocation). `supabase/.env.example`, `web/scripts/generate-vapid.mjs`.

**Web**: "Ocorrências" (condominium cards, list with filters, detail with both flows, actions,
evidence upload with progress, media viewer, history), notification bell with unread counter and
mark-all-read, opt-in card, Service Worker (`public/sw.js`, no caching), deep link
`/occurrences/:id`, live updates with reconnection catch-up; all texts in pt-BR, en and es.

**Tests**: `supabase/tests/database/04_phase05.test.sql` (146 assertions);
`web/e2e/phase05.spec.ts` (10 tests: UI workflow with two live sessions, notifications and deep
links, permission states, Service Worker display, encrypted push delivery to a mock push service,
signed URLs and buckets, API bypass, deactivated accounts, en/es and mobile);
`web/src/notifications/webpush.node.test.ts`; screenshots spec `e2e/screenshots-phase05.spec.ts`.

**Docs**: [OCCURRENCE_WORKFLOW.md](OCCURRENCE_WORKFLOW.md); 48 screenshots in
[`screenshots/phase-05/`](screenshots/phase-05/).

### Changed
- Public form: contextual tips removed (generic tips, level tips, environment guidance, observation
  placeholder); the category hints stay. `public_form_resolve` no longer returns `guidance`; the
  admin environment form no longer edits `resident_guidance` (column and data kept).
- Roadmap: the earlier "04b" and "05" proposals merged into Phase 05.
- Business rules: BR-71..BR-80 added; BR-29/31/33/43/44/46/63 updated. Permissions matrix,
  database schema, notification system, product specification, QR Code and condominium docs
  updated.
- CI: Realtime enabled, throwaway VAPID keys generated, Phase 05 E2E included.

## [Phase 04] — 2026-12-05 — Phase 03 corrections & public resident QR form

Awaiting owner approval. Phase 05 not started. No deployment, no production domain and no
production QR Codes.

### Added

**Migrations** (additive and non-destructive: no table, column or row dropped):
- `20261206100000_fixed_form_and_staff_scope.sql`:
  - templates retired: RPCs and writes revoked, `qr_codes.template_*` made nullable, then frozen,
    and set to NULL for new QR Codes;
  - TODOS scope for supervisors;
  - `check_staff_assignments` makes TODOS and individual assignments mutually exclusive.
- `20261206100100_condominium_structure.sql`:
  - `level_kind` enum, `condominium_levels` (TÉRREO created automatically), the
    `condominium_level_labels` view;
  - `admin_create_condominium` and `admin_save_condominium_structure`;
  - `environments.level_id`.
- `20261206100200_public_form.sql`:
  - `manifestations` and `manifestation_attachments` (immutable, audited, read with
    condominium access);
  - private bucket `manifestation-attachments`;
  - private settings, pepper, upload slots and rate-limit ledger;
  - `public_form_*` functions (`service_role` only);
  - protocol generator `ZP-YYMM-XXXXXX`.

**Edge Function** `public-form` (resolve / upload / submit), with `_shared/fileSignature.ts` for
content checks. `verify_jwt = false` in `supabase/config.jsonc`.

**Public form** (`web/src/public/`): the `/q/<token>` route is lazy-loaded without supabase-js.
- Header with place and anonymity note; environment-aware guidance.
- Four fixed categories, observation, photos and video with progress, retry and remove.
- Confirmation screen with protocol.
- pt-BR, en and es.

**Admin UI:**
- `StructureEditor` (mouse, touch and keyboard drag; insertion indicator; refused invalid drops).
- Two-step "Novo condomínio" wizard and an "Estrutura" tab.
- Level select and chip for environments.
- TODOS option for both operational roles.
- "Abrir formulário" link on QR Codes.

**Tests:**
- pgTAP `03_phase04.test.sql` (74 assertions);
- unit tests `structure.test.ts` and `public.test.ts`;
- E2E `phase04.spec.ts` (10 tests);
- screenshot spec `screenshots-phase04.spec.ts`;
- real media fixtures in `web/e2e/assets/` (generated with ffmpeg).

**Screenshots:** `docs/screenshots/phase-04/` (29 images).

### Changed

**Templates removed from the interface:**
- `TemplatesPage`, `TemplateEditorPage`, `templateDefinition.ts`, the navigation item and the
  per-QR template and version controls;
- template i18n keys.

The fixed categories now live in `web/src/lib/categories.ts`.

**`web/e2e/admin.spec.ts`:**
- the template tests were replaced by fixed-form and template-retirement tests;
- the environments test uses levels;
- the condominium test uses the wizard.

**pgTAP:** `02_management.test.sql` template-versioning assertions were replaced by
template-retirement assertions.

**`web/e2e/seed-local.mjs`:** profiles with individual assignments are written inactive, then
activated (required by BR-62).

**Structure editor fix found by the E2E tests:** the "invalid placement" message moved below the
list (sticky). Shown above the list, it shifted the cards under the pointer during a drag.

**CI:** Storage is no longer excluded; `phase04.spec.ts` runs.

**Docs:**
- `QR_CODE_SYSTEM.md` and `CONDOMINIUM_MANAGEMENT.md` rewritten;
- `BUSINESS_RULES.md`: BR-02/05/06/07/19/21/23/24/25/34..38/57/59 updated; BR-09/10/26/58
  retired; BR-62..BR-70 added;
- `PERMISSIONS_MATRIX.md`, `DATABASE_SCHEMA.md`, `PRODUCT_SPECIFICATION.md` (Q-P3, Q-P9, Q-P11,
  Q-P17 and Q-P20 resolved), `STAFF_ADMINISTRATION.md`, `TECHNICAL_ARCHITECTURE.md`,
  `DEVELOPMENT_ROADMAP.md` (Phase 04 scope; new deployment decision D-04);
- `TEMPLATE_VERSIONING.md` marked historical.

### Removed

`web/e2e/screenshots-phase03.spec.ts`: it captured the retired template screens. The Phase 03
images stay in `docs/screenshots/phase-03/` as history.

## [Phase 03] — 2026-12-04 — Condominium management, environments, staff, permissions & QR Code administration

Approved; corrected in Phase 04.

### Added

- **Migrations** (additive only; no data removed):
  - `20261205100000_staff_status_and_session_revocation.sql`: suspension columns; session-aware
    `effective_user_id()` used by every RLS helper (immediate revocation, BR-54);
    `profiles_revoke_sessions`; self-change refusal (BR-55); assignment requirement (BR-56);
    staff RPCs.
  - `20261205100100_environments.sql`: `environments`; unique condominium name + address (BR-61).
  - `20261205100200_qr_templates_and_codes.sql`: `manifestation_category` enum and
    `manifestation_categories()`; `qr_templates`, insert-only `qr_template_versions`,
    `qr_template_environments`, `qr_codes`; template validation; versioning RPCs; audit triggers.
- **Edge Function** `admin-users` (invite, e-mail change, suspend/deactivate/reactivate with
  Auth ban, resend access e-mail) and the trilingual invite e-mail `supabase/templates/invite.html`.
- **Admin UI** (`web/src/admin/`): condominiums list/detail (environments, team, QR Codes), team
  list, invite, staff detail (access, effective permissions, status, sessions), templates list and
  editor (fixed categories, preview, version history, apply decision), QR Codes list and detail
  (label preview, PNG/SVG download, share, copy link, change template/version, deactivate).
  Shared dialogs and admin components; `web/src/styles/admin.css`.
- **Invitation flow** on `/reset-password?type=invite`; "suspended" and "account activated" notices.
- **i18n**: `admin.*`, `auth.invite.*` and related keys in pt-BR, en and es.
- **Tests**: pgTAP `02_management.test.sql` (98 assertions) and Phase 03 additions to
  `01_access_control.test.sql`; unit tests `web/src/lib/lib.test.ts`; E2E `web/e2e/admin.spec.ts`
  (12 tests); screenshot spec `web/e2e/screenshots-phase03.spec.ts`.
- **Docs**: `CONDOMINIUM_MANAGEMENT.md`, `STAFF_ADMINISTRATION.md`, `TEMPLATE_VERSIONING.md`.
- **Screenshots**: `docs/screenshots/phase-03/` (20 images).

### Changed

- `docs/QR_CODE_SYSTEM.md` rewritten (implemented vs Phase 04).
- `docs/BUSINESS_RULES.md`: BR-08/09/10/16/17/18/19/26/35/40 statuses; new BR-53..BR-61.
- `docs/PERMISSIONS_MATRIX.md`, `docs/DATABASE_SCHEMA.md`, `docs/PRODUCT_SPECIFICATION.md`
  (Q-P15 resolved; Q-P17..Q-P19 recorded), `docs/TECHNICAL_ARCHITECTURE.md`,
  `docs/AUTHENTICATION.md`, `docs/DEVELOPMENT_ROADMAP.md` (Phase 02 done; Phase 03 as briefed;
  public form is Phase 04; occurrences renamed 04b pending the owner's confirmation).
- `.github/workflows/ci.yml`: Edge Runtime started (needed by `admin-users`); `admin.spec.ts` run.
- `web/.env.example`: optional `VITE_PUBLIC_FORM_BASE_URL`.
- Navigation: Condomínios, Equipe, Templates and QR Codes entries enabled for ADM.

### Dependencies

Runtime: `qrcode-generator` (QR matrix encoding). Development: `jsqr`, `pngjs`, `@types/pngjs`
(tests decode the generated codes). Justification in `docs/TECHNICAL_ARCHITECTURE.md` section 4.
`npm audit`: 0 vulnerabilities.

### Validation performed

All on a local Supabase stack (Postgres 17, GoTrue, PostgREST, Edge Runtime, Mailpit in Docker),
not a hosted project.
- Format, lint, typecheck, build pass; 33 unit tests pass; bundle secret scan clean.
- pgTAP: 143/143.
- E2E: 38/38 (26 Phase 02 + 12 Phase 03), two consecutive full runs.
- The CI workflow has not yet run on GitHub with these changes.

## [Phase 02] — 2026-12-04 — Authentication, access control, internationalization & administrative foundation

First application code. Approved by the owner.

### Added

- **Frontend** `web/`: React + TypeScript + Vite app.
  - Sign-in, sign-out, password recovery and reset; persistent, server-validated sessions.
  - Protected routes with return to the requested page; access-denied, not-found, loading and
    error states.
  - Detection of session expiry and of deactivation.
  - Role-aware authenticated shell: sidebar or mobile drawer, top bar, account menu, language
    selector, and a visual-only notification bell.
  - Home page with real RLS-scoped data: the user's role and scope, and the condominiums they
    can access.
- **Internationalization**: pt-BR (default), en and es, in typed dictionaries with compile-time
  key parity.
  - The language preference is stored per user in `profiles.preferred_locale`.
  - Dates and numbers are formatted with `Intl`.
  - Hardcoded interface text is rejected by lint. See `docs/I18N.md`.
- **Migration** `20261204190000_profiles_preferred_locale.sql`:
  - `preferred_locale` column, check constraint and column grant.
  - Trigger `profiles_guard_locale`, so only the user changes their own language (BR-51, BR-52).
- **pgTAP suite** `supabase/tests/database/01_access_control.test.sql` (44 assertions): RLS,
  grants and triggers for every role, including anon and deactivated users.
- **E2E suite** `web/e2e/auth.spec.ts` (26 tests), run against the local Supabase Auth, PostgREST,
  Postgres and mail catcher, with direct PostgREST checks using each user's JWT.
  - Local-only seed (`e2e/seed-local.mjs`, which refuses non-localhost URLs).
  - Opt-in screenshot capture (`npm run e2e:screenshots`).
- **Password-recovery email template** `supabase/templates/recovery.html` (trilingual, token-hash
  link); recovery template and redirect URLs added to `supabase/config.jsonc`.
- **Secret scan** `web/scripts/check-bundle-secrets.mjs` and **CI** `.github/workflows/ci.yml`
  (format, lint, typecheck, unit, build, bundle scan; pgTAP and E2E on a disposable local stack).
- **Docs**: `docs/AUTHENTICATION.md` (session lifecycle, recovery, hosted-project configuration,
  first-admin procedure, testing), `docs/I18N.md`.
- **Screenshots**: `docs/screenshots/phase-02/` (17 images).

### Changed

- `docs/BUSINESS_RULES.md`: BR-17 status updated; new section 7 with BR-51 and BR-52.
- `docs/DATABASE_SCHEMA.md`: `preferred_locale`, its constraint, trigger and grant.
- `docs/PERMISSIONS_MATRIX.md`: language and admin-area rows; tests referenced.
- `docs/PRODUCT_SPECIFICATION.md`: Q-P1 resolved (three languages).
- `docs/TECHNICAL_ARCHITECTURE.md`:
  - `web/` location decided; dependencies justified.
  - Environment variables and secrets; session revocation status; external configuration.
- `docs/DESIGN_SYSTEM.md`: implementation status; navigation drawer decision; component list.
- `docs/DEVELOPMENT_ROADMAP.md`: Phase 01.1 done; Phase 02 scope as briefed by the owner; items
  deferred from the earlier proposal listed.

### Dependencies

Runtime: `react`, `react-dom`, `react-router`, `@supabase/supabase-js`. Development: Vite,
TypeScript, Vitest, Playwright, ESLint, Prettier and types. Justification in
`docs/TECHNICAL_ARCHITECTURE.md` section 4. `npm audit`: 0 vulnerabilities.

### Validation performed

All validation ran on a local Supabase stack (Postgres 17, GoTrue, PostgREST, Mailpit in Docker),
not against a hosted project.
- Format, lint, typecheck and build pass; 23 unit tests pass.
- pgTAP: 44/44.
- E2E: 26/26.
- Bundle secret scan: clean.
- The CI workflow has not yet run on GitHub.

## [Phase 01.1] — 2026-12-04 — Architecture approval, specification consolidation & visual direction

Documentation only. No application code, no dependencies, no migration or schema changes.

### Approved (by the project owner)

- Technology stack: React + TypeScript + Vite; responsive PWA; Supabase (PostgreSQL, Auth,
  Storage, Realtime, Edge Functions, secure database functions); RLS; Web Push API + Service Worker.
  Recorded in ADR-002 and in the stack table of `TECHNICAL_ARCHITECTURE.md`.
- Visual identity and design direction (neutral palette with orange/green accents, Arial/system
  sans-serif, minimalist professional interface).
- Push notifications in scope (not implemented). No custom sounds/vibration, no WhatsApp integration.
- Screenshot-based visual review for every phase that produces or substantially changes an interface.

### Added

- `docs/DESIGN_SYSTEM.md` — design principles, colour tokens with computed contrast ratios, typography,
  status/category colour mapping, layout and component guidance (values marked as recommended).

### Changed

- `docs/PRODUCT_SPECIFICATION.md` — confirmed resident form (four categories, optional observation
  and photo/video, anonymous, automatic condominium/environment, protocol, mobile-first); confirmed
  status flows and reopen rule; approved notification behaviour and the iOS/iPadOS limitation;
  visual identity section; review of Q-P1..Q-P12 (Q-P2, Q-P4 resolved; Q-P10 deferred as D-01;
  others kept open and narrowed) and new open questions Q-P13..Q-P16.
- `docs/BUSINESS_RULES.md` — replaced the Phase 01 *proposed* status model with the confirmed flows;
  new rules BR-34..BR-50; existing IDs kept stable.
- `docs/TECHNICAL_ARCHITECTURE.md` — approvals recorded; ADR-002 approved; ADR-007 updated; new
  ADR-009 (design tokens, no UI component library) and ADR-010 (Playwright screenshots); new § 11
  visual verification tooling; production domain marked as deferred.
- `docs/DATABASE_SCHEMA.md` — planned `manifestation_category` enum, `manifestations.protocol` and
  `observation`, seeded confirmed status values, `occurrences.assumed_by`, reopen invariants.
  (Design only; no migration written.)
- `docs/PERMISSIONS_MATRIX.md` — occurrence rows aligned with the confirmed flows; coordinator
  reopen; resident attachment upload; notification rows.
- `docs/NOTIFICATION_SYSTEM.md` — approved behaviour, permission request flow, notification click,
  platform limitations, exclusions.
- `docs/QR_CODE_SYSTEM.md` — fixed vs template-controlled form content; deferred production domain
  (D-01) and the rule that no production QR Code is generated before it is decided.
- `docs/DEVELOPMENT_ROADMAP.md` — Phase 01.1 entry, visual review workflow, deferred deployment
  decisions register (D-01..D-03), screenshot acceptance criteria for Phases 02–06.

## [Phase 01] — 2026-12-04 — Repository audit, technical architecture & project foundation

### Phase 01 audit findings

State of the repository before any change (branch `main`, commit `c4b3c4a` "Initial commit"):

| Area | Finding |
|---|---|
| Files | Only `README.md`, content `# zap` (no trailing newline). |
| Framework / language / build | None. No `package.json`, lockfile, build tool or source code. |
| Dependencies | None. |
| Supabase | No `supabase/` directory, config, migrations, Edge Functions, seed or auth configuration. |
| Database schema / auth | None. |
| Tests / lint / format / type checking | None. |
| CI | None (no `.github/`). |
| Security | No secrets present. No `.gitignore` (risk: a future `.env` could be committed — addressed). |
| Documentation | None besides the one-line README; the complete functional specification is **not** in the repository yet. |

Conclusion: greenfield project. No existing configuration was replaced; every addition below is new.

Tooling available in the development container: Node 22, npm 10, PostgreSQL 16 (server and
client), Supabase CLI 3.5.0 via `npx`. Docker CLI present but no running daemon, so the full local
Supabase stack (`supabase start`) could not be run.

### Added

- `docs/` — permanent project documentation:
  `PRODUCT_SPECIFICATION.md`, `TECHNICAL_ARCHITECTURE.md`, `DATABASE_SCHEMA.md`,
  `PERMISSIONS_MATRIX.md`, `BUSINESS_RULES.md`, `NOTIFICATION_SYSTEM.md`, `QR_CODE_SYSTEM.md`,
  `DEVELOPMENT_ROADMAP.md`, `CHANGELOG.md`.
- `supabase/config.jsonc` and `supabase/.gitignore` — generated by `supabase init` (CLI 3.5.0),
  then adjusted for local development only:
  - `project_id` → `zap-pro-connect`
  - `auth.enable_signup` → `false` (staff accounts are created only by administrators)
  - `auth.minimum_password_length` → `10`; `auth.password_requirements` → `lower_upper_letters_digits`
  - `auth.email.secure_password_change` → `true`
  These settings do **not** configure any hosted project; the hosted project must be configured to match.
- `supabase/migrations/20261204120000_foundation.sql` — `private` schema (not exposed, no `anon`
  usage), enums `app_role` and `condominium_scope`, `private.set_updated_at()`.
- `supabase/migrations/20261204120100_identity_and_tenancy.sql` — tables `profiles`,
  `condominiums`, `user_condominiums`; access helpers (`private.is_admin`,
  `private.can_access_condominium`, `private.accessible_condominium_ids`, …); RLS policies;
  explicit grants (nothing for `anon`); triggers for role-based scope defaults (BR-03),
  privileged-column guard (BR-16), last-admin protection (BR-18), admin-assignment rejection (BR-20).
- `supabase/migrations/20261204120200_audit_log.sql` — append-only `audit_log`, generic
  `private.audit_row_change()` trigger attached to the three tables above, immutability triggers.
- `.gitignore` — ignores `.env` / `.env.*` (except `.env.example`) and `.DS_Store`.

### Changed

- `README.md` — kept the existing `# zap` heading; added a one-paragraph description and links to
  `docs/` and `supabase/`.

### Dependencies

- None added. The Supabase CLI was executed through `npx` only; it is not a project dependency.

### Validation performed

- Migrations applied in order, each in a single transaction, to a fresh PostgreSQL 16 database
  containing a minimal stub of Supabase's `auth` schema (`auth.users`, `auth.uid()`) and API roles
  (`anon`, `authenticated`, `service_role`) with Supabase-like permissive default privileges.
  Result: all three applied without errors.
- Behavioural tests (impersonating each role via `SET ROLE` + JWT claims, as PostgREST does) — all passed:
  - T1 role defaults: coordinator → `all`, supervisor → `assigned`; supervisor cannot get `all`.
  - T2 isolation: admin and general coordinator see all condominiums **including one created
    afterwards**; assigned coordinator and supervisor see only assigned ones; deactivated user
    sees no condominium and only their own profile.
  - T3 `anon` is denied on all tables and on the `private` schema.
  - T4 supervisor cannot self-promote, change email, update others, create condominiums,
    self-assign, delete, or read the audit log; can rename self.
  - T5 admin cannot assign condominiums to an admin or deactivate the last admin; scope changes
    take effect immediately.
  - T6 `audit_log` rejects forged inserts and deletes from `service_role`, and DELETE/TRUNCATE
    from the table owner; entries record actor, role snapshot and changed fields.
- Not performed: build, lint, typecheck and unit tests (no application code exists);
  `supabase start` / `supabase db lint` against the real Supabase Postgres 17 image (no Docker
  daemon). These tests were run from a scratch harness and are not committed; Phase 02 should port
  them to pgTAP under `supabase/tests/`.
