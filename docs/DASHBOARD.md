# Supervision dashboard (Phase 06)

Status: **implemented, awaiting owner approval**. Screens: `/admin/dashboard` (ADM) and
`/app/dashboard` (coordinators with TODOS). Screenshots: [`screenshots/phase-06/`](screenshots/phase-06/).

## 1. Who can see it

| Profile | Access | How it is enforced |
|---|---|---|
| ADM | Yes | `public.dashboard_can_view()` / `private.dashboard_require()` inside every dashboard function |
| Coordinator with TODOS (`condominium_scope = 'all'`) | Yes | Same functions |
| Coordinator restricted to some condominiums | **No**: no menu item, no home card; the URL shows a refusal | Functions raise `42501`; UI mirrors it |
| Encarregado (any scope) | No | Same |
| Suspended / deactivated account (even with a valid JWT) | No | `current_app_role()` returns nothing for inactive profiles → `42501` |
| Anonymous | No | `EXECUTE` revoked from `public` and `anon` |

The functions are **`SECURITY INVOKER`**: they read the tables with the caller's own rights, so
row-level security stays the boundary even if the role check had a bug. They are read-only.

## 2. Data source and calculation

Everything is aggregated **on the server** by two functions (one round trip each; the filter
options are loaded once, the summary once per filter change):

- `public.dashboard_filter_options()` → condominiums, environments, encarregados and coordinators
  that appear in the history.
- `public.dashboard_summary(p_from, p_to, p_condominium_id, p_environment_id, p_category,
  p_supervisor_id, p_coordinator_id, p_status, p_time_zone)` → one JSON document.

Input is validated (`22023`): `from < to`, at most ~10 years, a known status, an IANA time zone.
No number is estimated, sampled or typed in by hand; empty periods show an empty state, and an
average without data shows "Sem registros no período" (never `0`).

### 2.1 Base set

Occurrences whose resident submission (`occurrences.opened_at`) falls in `[from, to)` and that
match every active filter. One submission = one occurrence (BR-56), so "manifestations received"
equals the number of occurrences in the base set.

### 2.2 Metric definitions

**Summary indicators (Phase 06.1): exactly three.** In every language (pt-BR / en / es):

| Indicator | Definition |
|---|---|
| MANIFESTAÇÕES RECEBIDAS / REPORTS RECEIVED / MANIFESTACIONES RECIBIDAS | Size of the base set: every submission in the period (one submission = one occurrence). |
| EM ABERTO / OPEN / ABIERTAS | Base-set occurrences **not** at final closure (`closed_at` is null), whatever stage they are in. |
| ENCERRADAS / CLOSED / CERRADAS | Base-set occurrences at final closure: field flow `CONCLUÍDO` **and** coordinator flow `CONCLUSÃO VALIDADA` (`closed_at` set). |

Received = Em aberto + Encerradas, always. A reopened occurrence clears `closed_at`, so it counts
as open again; it is one occurrence and is never counted twice (pgTAP and the demo E2E suite check
the identity before and after a reopen).

**Intermediate states are not summary indicators.** They stay available as the "Situação atual"
filter (`st`), in the tables and in the workflow screens:

| Filter value | Definition |
|---|---|
| Aguardando CIENTE da coordenação | Open, coordinator flow at `NOTIFICADO`. |
| Aguardando ação do encarregado | Open, field flow not `CONCLUÍDO`, and not blocked by a missing `CIENTE` (i.e. not "assumed and waiting for CIENTE"). |
| Aguardando validação da coordenação | Open, field flow `CONCLUÍDO`. |

Reopenings are shown in the performance tables ("Reabertas" / "Reaberturas" columns): occurrences
with at least one `reopened` event. The server still returns this count (`totals.reopened`), but
it is not a summary tile.

Other metrics:

| Metric | Definition |
|---|---|
| Até o encarregado assumir | `opened_at` → first `ASSUMIDO` event. |
| Até o CIENTE da coordenação | `opened_at` → first `CIENTE` event. |
| Do envio até CONCLUÍDO | `opened_at` → first `CONCLUÍDO` event. |
| Execução | Each `CONCLUÍDO` event, measured from the `EXECUÇÃO` (or `reopened`) event of the same cycle. |
| Aguardando validação | Each `CONCLUSÃO VALIDADA`, measured from the `CONCLUÍDO` of the same cycle. |
| Há quanto tempo estão em aberto | Age (now − `opened_at`) of open occurrences in four bands: < 1 day, 1–3, 3–7, > 7 days; plus the oldest. **No "overdue" classification**: no deadline rule has been approved. |
| Volume | Received (by `opened_at`) and closed (by `closed_at`) per day for periods ≤ 92 days, per week otherwise, in the browser's time zone. |
| Por categoria | Always the 4 fixed categories, including those with zero. |
| Por ambiente | Up to 200 environments with the most manifestations; "Recorrente" = 2 or more in the period. |
| Desempenho por encarregado | Person who assumed (`assigned_to`); counts of assumed / in progress / completed / reopened and their averages with the sample size *n*. |
| Desempenho por coordenação | Actors of coordinator-flow events; counts of CIENTE / monitoring / validations / reopens and averages with *n*. |

Every time is shown as average plus median and the sample size. Names come from the
history snapshots (owner decision 2.1: staff names may be shown; nothing else from the profile).

### 2.3 What the dashboard deliberately does not do

- No ranking, score or "best/worst" ordering of people; tables are ordered by volume only, and a
  note states that times depend on the kind of service, schedule and condominium.
- No quality inference from times.
- No overdue/late labels until the owner approves a deadline rule (then: new metric, docs, tests).

## 3. Filters

Period (7 / 30 / 90 / 365 days or custom dates), condominium, environment (limited to the chosen
condominium), category, encarregado, coordinator, current status. All combinable; they live in
the URL (`p, from, to, c, e, cat, s, co, st`) so a view can be reloaded or shared with another
authorised person. On phones the filters use a two-column grid with 44 px controls.

## 4. Performance

- Indexes added: `occurrences_opened_idx (opened_at)`, `occurrence_events_type_idx
  (occurrence_id, event_type, created_at)`.
- The page is a separate, lazily loaded bundle (~20 kB, ~4.6 kB gzip): encarregados never download it.

## 5. Tests

- pgTAP `supabase/tests/database/05_phase06.test.sql`: access by profile, suspended account,
  exact totals and times on fixed timestamps, every filter, breakdowns, volume buckets, empty
  period, invalid input, RLS on direct reads, `prosecdef = false`.
- Playwright `web/e2e/phase06.spec.ts`: UI and direct-API access for ADM / TODOS / restricted /
  encarregado / anonymous / suspended, real totals for a run-specific condominium, combined
  filters, URL persistence, empty state, invalid period, mobile layout without horizontal scroll.
