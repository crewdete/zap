import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { locationLabel, type LevelRef } from '../lib/location';
import { useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { Alert } from '../components/Alert';
import { Icon } from '../components/Icon';
import { isCategoryCode, MANIFESTATION_CATEGORIES } from '../lib/categories';
import { useLoad } from '../lib/useLoad';
import { CategoryTag } from '../occurrences/OccurrenceUi';
import {
  browserTimeZone,
  canViewDashboard,
  durationParts,
  fetchFilterOptions,
  fetchSummary,
  fromDateInput,
  PERIOD_PRESETS,
  presetRange,
  STATUS_FILTERS,
  toDateInput,
  type DashboardFilters,
  type DashboardSummary,
  type Duration,
  type FilterOptions,
  type StatusFilter,
} from './api';

/**
 * Supervision dashboard (Phase 06). ADM and coordinators with TODOS only (the server enforces
 * it). Filters live in the URL so a view can be reloaded or shared with another supervisor.
 * Every number is returned by the database; nothing is computed from sample data.
 */

const UUID = /^[0-9a-f-]{36}$/i;
const ENV_PREVIEW = 10;

function readFilters(params: URLSearchParams): {
  filters: DashboardFilters;
  preset: string;
  invalid: boolean;
} {
  const preset = params.get('p') ?? '30';
  let range = presetRange(30);
  let invalid = false;
  if (preset === 'custom') {
    const from = fromDateInput(params.get('from') ?? '');
    const to = fromDateInput(params.get('to') ?? '', true);
    if (from && to && from < to) range = { from, to };
    else invalid = true;
  } else if (PERIOD_PRESETS.includes(Number(preset) as (typeof PERIOD_PRESETS)[number])) {
    range = presetRange(Number(preset));
  }
  const id = (k: string) => {
    const v = params.get(k);
    return v && UUID.test(v) ? v : null;
  };
  const cat = params.get('cat');
  const st = params.get('st');
  return {
    preset: preset === 'custom' || PERIOD_PRESETS.map(String).includes(preset) ? preset : '30',
    invalid,
    filters: {
      ...range,
      condominium: id('c'),
      environment: id('e'),
      category: isCategoryCode(cat) ? cat : null,
      supervisor: id('s'),
      coordinator: id('co'),
      status: STATUS_FILTERS.includes(st as StatusFilter) ? (st as StatusFilter) : null,
    },
  };
}

export function DashboardPage() {
  const { t } = useI18n();
  const { profile } = useAuth();
  const allowed = profile ? canViewDashboard(profile) : false;
  const [params, setParams] = useSearchParams();
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const { filters, preset, invalid } = readFilters(params);
  const key = JSON.stringify(filters);

  const options = useLoad(() => (allowed ? fetchFilterOptions() : Promise.reject()), [allowed]);
  const summary = useLoad(
    () =>
      allowed && !invalid ? fetchSummary(JSON.parse(key) as DashboardFilters) : Promise.reject(),
    [allowed, key, invalid],
  );

  if (!profile || !allowed) {
    return (
      <div className="page">
        <PageHeader title={t('dashboard.title')} />
        <Alert kind="info">{t('dashboard.denied')}</Alert>
      </div>
    );
  }

  const set = (changes: Record<string, string | null>) => {
    // Build on the latest URL we asked for, not the render-time copy: quick successive
    // changes must never resurrect a filter that was just cleared.
    const next = new URLSearchParams(latest.current);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    latest.current = next;
    setParams(next, { replace: true });
  };

  return (
    <div className="page dashboard" data-testid="dashboard">
      <PageHeader title={t('dashboard.title')} subtitle={t('dashboard.subtitle')} />
      <Filters
        options={options.state.status === 'ready' ? options.state.data : null}
        filters={filters}
        preset={preset}
        params={params}
        invalid={invalid}
        set={set}
        clear={() => {
          latest.current = new URLSearchParams();
          setParams(latest.current, { replace: true });
        }}
      />
      {invalid ? null : summary.state.status === 'loading' ? (
        <LoadingBlock />
      ) : summary.state.status === 'error' ? (
        <LoadError onRetry={summary.reload} message="dashboard.loadError" />
      ) : (
        <Results data={summary.state.data} />
      )}
      <Definitions />
    </div>
  );
}

// ------------------------------------------------------------------------------- filters

function Filters({
  options,
  filters,
  preset,
  params,
  invalid,
  set,
  clear,
}: {
  options: FilterOptions | null;
  filters: DashboardFilters;
  preset: string;
  params: URLSearchParams;
  invalid: boolean;
  set: (changes: Record<string, string | null>) => void;
  clear: () => void;
}) {
  const { t } = useI18n();
  const environments = (options?.environments ?? []).filter(
    (e) => !filters.condominium || e.condominium_id === filters.condominium,
  );
  const active = ['c', 'e', 'cat', 's', 'co', 'st'].filter((k) => params.get(k)).length;
  const presetLabel: Record<string, MessageKey> = {
    '7': 'dashboard.filters.last7',
    '30': 'dashboard.filters.last30',
    '90': 'dashboard.filters.last90',
    '365': 'dashboard.filters.last365',
  };

  return (
    <section className="card dash-filters" aria-labelledby="dash-filters-title">
      <div className="dash-filters__head">
        <h2 id="dash-filters-title" className="card__title">
          {t('dashboard.filters.title')}
        </h2>
        {active > 0 && (
          <span className="text-sm text-secondary" data-testid="dash-active-filters">
            {t('dashboard.filters.active', { count: active })}
          </span>
        )}
      </div>
      <div className="dash-filters__grid">
        <Select
          id="dash-period"
          label={t('dashboard.filters.period')}
          value={preset}
          onChange={(v) =>
            v === 'custom'
              ? set({
                  p: 'custom',
                  from: toDateInput(filters.from),
                  to: toDateInput(filters.to, true),
                })
              : set({ p: v, from: null, to: null })
          }
          options={[
            ...PERIOD_PRESETS.map((d) => ({ value: String(d), label: t(presetLabel[String(d)]!) })),
            { value: 'custom', label: t('dashboard.filters.custom') },
          ]}
        />
        {preset === 'custom' && (
          <>
            <div className="field">
              <label className="field__label" htmlFor="dash-from">
                {t('dashboard.filters.from')}
              </label>
              <input
                id="dash-from"
                className="input"
                type="date"
                value={params.get('from') ?? ''}
                onChange={(e) => set({ from: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="dash-to">
                {t('dashboard.filters.to')}
              </label>
              <input
                id="dash-to"
                className="input"
                type="date"
                value={params.get('to') ?? ''}
                onChange={(e) => set({ to: e.target.value })}
              />
            </div>
          </>
        )}
        <Select
          id="dash-condominium"
          label={t('dashboard.filters.condominium')}
          value={filters.condominium ?? ''}
          onChange={(v) => set({ c: v, e: null })}
          options={(options?.condominiums ?? []).map((c) => ({
            value: c.id,
            label: c.active ? c.name : t('dashboard.filters.inactive', { name: c.name }),
          }))}
        />
        <Select
          id="dash-environment"
          label={t('dashboard.filters.environment')}
          value={filters.environment ?? ''}
          onChange={(v) => set({ e: v })}
          options={environments.map((e) => {
            const name = locationLabel(t, levelRef(e), e.name);
            return {
              value: e.id,
              label: e.active ? name : t('dashboard.filters.inactive', { name }),
            };
          })}
        />
        <Select
          id="dash-category"
          label={t('dashboard.filters.category')}
          value={filters.category ?? ''}
          onChange={(v) => set({ cat: v })}
          options={MANIFESTATION_CATEGORIES.map((c) => ({ value: c.code, label: c.label }))}
        />
        <Select
          id="dash-supervisor"
          label={t('dashboard.filters.supervisor')}
          value={filters.supervisor ?? ''}
          onChange={(v) => set({ s: v })}
          options={(options?.supervisors ?? []).map((s) => ({ value: s.id, label: s.name }))}
        />
        <Select
          id="dash-coordinator"
          label={t('dashboard.filters.coordinator')}
          value={filters.coordinator ?? ''}
          onChange={(v) => set({ co: v })}
          options={(options?.coordinators ?? []).map((s) => ({ value: s.id, label: s.name }))}
        />
        <Select
          id="dash-status"
          label={t('dashboard.filters.status')}
          value={filters.status ?? ''}
          onChange={(v) => set({ st: v })}
          options={STATUS_FILTERS.map((s) => ({ value: s, label: t(`dashboard.status.${s}`) }))}
        />
      </div>
      {invalid && (
        <p className="field__error" role="alert" data-testid="dash-invalid-period">
          {t('dashboard.filters.invalidPeriod')}
        </p>
      )}
      {(active > 0 || preset !== '30') && (
        <div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={clear}>
            {t('dashboard.filters.clear')}
          </button>
        </div>
      )}
    </section>
  );
}

function Select({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  const { t } = useI18n();
  const isPeriod = id === 'dash-period';
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid={id}
      >
        {!isPeriod && <option value="">{t('dashboard.filters.all')}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ------------------------------------------------------------------------------- results

function useDuration() {
  const { t } = useI18n();
  return (seconds: number | null | undefined) => {
    if (seconds === null || seconds === undefined) return t('dashboard.duration.none');
    const { d, h, m } = durationParts(seconds);
    if (d > 0) return t('dashboard.duration.days', { d, h });
    if (h > 0) return t('dashboard.duration.hours', { h, m });
    return t('dashboard.duration.minutes', { m });
  };
}

function Results({ data }: { data: DashboardSummary }) {
  const { t, formatDateTime, locale } = useI18n();
  const periodText = t('dashboard.periodLabel', {
    from: formatDay(locale, data.period.from),
    to: formatDay(locale, new Date(new Date(data.period.to).getTime() - 1).toISOString()),
  });
  return (
    <>
      <p className="dash-period text-sm text-secondary" data-testid="dash-period-line">
        <Icon name="history" className="icon icon--sm" />
        {periodText} · {t('dashboard.updatedAt', { date: formatDateTime(data.generated_at) })}
      </p>
      {data.totals.manifestations === 0 ? (
        <section className="card">
          <EmptyState
            icon="chart"
            title={t('dashboard.empty.title')}
            body={t('dashboard.empty.body')}
          />
        </section>
      ) : (
        <>
          <Totals data={data} />
          <Times data={data} />
          <Volume data={data} />
          <div className="dash-grid">
            <Categories data={data} />
            <OpenAge data={data} />
          </div>
          <Environments data={data} />
          <Performance data={data} />
        </>
      )}
    </>
  );
}

function formatDay(locale: string, iso: string): string {
  return new Date(iso).toLocaleDateString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function Totals({ data }: { data: DashboardSummary }) {
  const { t, formatNumber } = useI18n();
  // Exactly three summary indicators (Phase 06.1): received = open + closed. Intermediate
  // workflow states stay in the workflow, the status filter and the occurrence pages.
  const items = ['manifestations', 'open', 'closed'] as const;
  return (
    <section aria-labelledby="dash-totals-title">
      <h2 id="dash-totals-title" className="visually-hidden">
        {t('dashboard.totals.title')}
      </h2>
      <dl className="dash-tiles dash-tiles--summary" data-testid="dash-totals">
        {items.map((k) => (
          <div
            key={k}
            className={`dash-tile${k === 'manifestations' ? ' dash-tile--main' : ''}`}
            data-testid={`dash-total-${k}`}
          >
            <dt>{t(`dashboard.totals.${k}`)}</dt>
            <dd>{formatNumber(data.totals[k])}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Times({ data }: { data: DashboardSummary }) {
  const { t, formatNumber } = useI18n();
  const duration = useDuration();
  const items = [
    'to_assume',
    'to_ack',
    'to_completion',
    'execution',
    'awaiting_validation',
  ] as const;
  const tile = (k: (typeof items)[number], d: Duration) => (
    <div key={k} className="dash-tile dash-tile--time" data-testid={`dash-time-${k}`}>
      <dt>{t(`dashboard.times.${k}`)}</dt>
      <dd>
        {d.n === 0 ? (
          <span className="dash-tile__none">{t('dashboard.times.noData')}</span>
        ) : (
          <>
            <span className="dash-tile__value">{duration(d.avg)}</span>
            <span className="dash-tile__sub">
              {t('dashboard.times.median', { value: duration(d.median) })} ·{' '}
              {t('dashboard.times.sample', { count: formatNumber(d.n) })}
            </span>
          </>
        )}
      </dd>
    </div>
  );
  return (
    <section className="card" aria-labelledby="dash-times-title">
      <h2 id="dash-times-title" className="card__title">
        {t('dashboard.times.title')}
      </h2>
      <dl className="dash-tiles dash-tiles--times">{items.map((k) => tile(k, data.times[k]))}</dl>
    </section>
  );
}

/** Horizontal bar list: one magnitude series, value labels in text ink (no colour coding). */
function Bars({
  rows,
  testId,
}: {
  rows: { key: string; label: ReactNode; value: number; extra?: ReactNode }[];
  testId: string;
}) {
  const { formatNumber } = useI18n();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="dash-bars" data-testid={testId}>
      {rows.map((r) => (
        <li key={r.key} className="dash-bars__row" data-testid={`${testId}-row`} data-key={r.key}>
          <div className="dash-bars__label">
            <span>{r.label}</span>
            <span className="dash-bars__value">
              {formatNumber(r.value)}
              {r.extra && <span className="dash-bars__extra"> · {r.extra}</span>}
            </span>
          </div>
          <span className="dash-bars__track" aria-hidden="true">
            <span
              className="dash-bars__fill"
              style={{ width: r.value === 0 ? 0 : `max(4px, ${(r.value / max) * 100}%)` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Volume({ data }: { data: DashboardSummary }) {
  const { t, formatNumber, locale } = useI18n();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.volume.map((v) => v.received));
  const label = (bucket: string) => {
    const d = formatDay(locale, `${bucket}T12:00:00`);
    return data.period.bucket === 'week' ? t('dashboard.volume.weekOf', { date: d }) : d;
  };
  const shown = hover === null ? null : data.volume[hover];
  return (
    <section className="card" aria-labelledby="dash-volume-title" data-testid="dash-volume">
      <h2 id="dash-volume-title" className="card__title">
        {t('dashboard.volume.title')}
      </h2>
      <p className="text-sm text-secondary">
        {t(data.period.bucket === 'week' ? 'dashboard.volume.perWeek' : 'dashboard.volume.perDay')}
      </p>
      <p className="dash-volume__readout text-sm" aria-live="polite">
        {shown
          ? t('dashboard.volume.point', {
              date: label(shown.bucket),
              received: formatNumber(shown.received),
              closed: formatNumber(shown.closed),
            })
          : ' '}
      </p>
      <div className="dash-columns" role="img" aria-label={t('dashboard.volume.title')}>
        {data.volume.map((v, i) => (
          <span
            key={v.bucket}
            className={`dash-columns__col${hover === i ? ' is-active' : ''}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            title={t('dashboard.volume.point', {
              date: label(v.bucket),
              received: formatNumber(v.received),
              closed: formatNumber(v.closed),
            })}
          >
            <span
              className="dash-columns__bar"
              style={{ height: v.received === 0 ? 0 : `max(3px, ${(v.received / max) * 100}%)` }}
            />
          </span>
        ))}
      </div>
      <div className="dash-columns__axis text-xs text-tertiary" aria-hidden="true">
        <span>{label(data.volume[0]!.bucket)}</span>
        <span>{label(data.volume[data.volume.length - 1]!.bucket)}</span>
      </div>
      <details className="dash-details">
        <summary>{t('dashboard.volume.table')}</summary>
        <div className="table-wrap">
          <table className="table" data-testid="dash-volume-table">
            <thead>
              <tr>
                <th scope="col">{t('dashboard.volume.bucket')}</th>
                <th scope="col">{t('dashboard.volume.received')}</th>
                <th scope="col">{t('dashboard.volume.closed')}</th>
              </tr>
            </thead>
            <tbody>
              {data.volume.map((v) => (
                <tr key={v.bucket}>
                  <td className="table__cell--main">{label(v.bucket)}</td>
                  <td data-label={t('dashboard.volume.received')}>{formatNumber(v.received)}</td>
                  <td data-label={t('dashboard.volume.closed')}>{formatNumber(v.closed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function OpenAge({ data }: { data: DashboardSummary }) {
  const { t, formatNumber } = useI18n();
  const duration = useDuration();
  const a = data.open_age;
  const total = a.lt_1d + a.d1_3 + a.d3_7 + a.gt_7d;
  return (
    <section className="card" aria-labelledby="dash-age-title" data-testid="dash-age">
      <h2 id="dash-age-title" className="card__title">
        {t('dashboard.age.title')}
      </h2>
      <p className="hint-box">
        <Icon name="info" className="icon icon--sm" />
        {t('dashboard.age.note')}
      </p>
      {total === 0 ? (
        <p className="text-secondary">{t('dashboard.age.none')}</p>
      ) : (
        <>
          <Bars
            testId="dash-age-bars"
            rows={(['lt_1d', 'd1_3', 'd3_7', 'gt_7d'] as const).map((k) => ({
              key: k,
              label: t(`dashboard.age.${k}`),
              value: a[k],
            }))}
          />
          <p className="text-sm text-secondary">
            {t('dashboard.age.oldest', { value: duration(a.oldest) })}
          </p>
        </>
      )}
      {data.waiting_validation.count > 0 && (
        <p className="text-sm text-secondary" data-testid="dash-waiting-validation">
          {t('dashboard.age.waiting', {
            count: formatNumber(data.waiting_validation.count),
            value: duration(data.waiting_validation.oldest),
          })}
        </p>
      )}
    </section>
  );
}

function Categories({ data }: { data: DashboardSummary }) {
  const { t, formatNumber } = useI18n();
  const total = data.totals.manifestations;
  return (
    <section className="card" aria-labelledby="dash-cat-title" data-testid="dash-categories">
      <h2 id="dash-cat-title" className="card__title">
        {t('dashboard.categories.title')}
      </h2>
      <Bars
        testId="dash-category-bars"
        rows={data.by_category.map((c) => ({
          key: c.category,
          label: <CategoryTag code={c.category} />,
          value: c.total,
          extra: (
            <>
              {t('dashboard.categories.share', {
                pct: total ? Math.round((c.total / total) * 100) : 0,
              })}
              {/* Compliments and suggestions have no status: never open or closed (BR-109). */}
              {c.category !== 'compliment' && c.category !== 'improvement_suggestion' && (
                <> · {t('dashboard.categories.open', { count: formatNumber(c.open) })}</>
              )}
            </>
          ),
        }))}
      />
    </section>
  );
}

function Environments({ data }: { data: DashboardSummary }) {
  const { t, formatNumber, formatDateTime } = useI18n();
  const [all, setAll] = useState(false);
  const rows = all ? data.by_environment : data.by_environment.slice(0, ENV_PREVIEW);
  return (
    <section className="card" aria-labelledby="dash-env-title" data-testid="dash-environments">
      <h2 id="dash-env-title" className="card__title">
        {t('dashboard.environments.title')}
      </h2>
      <p className="text-sm text-secondary">{t('dashboard.environments.subtitle')}</p>
      <div className="table-wrap">
        <table className="table dash-table" data-testid="dash-env-table">
          <thead>
            <tr>
              <th scope="col">{t('dashboard.environments.environment')}</th>
              <th scope="col" className="num">
                {t('dashboard.environments.total')}
              </th>
              <th scope="col" className="num">
                {t('dashboard.environments.open')}
              </th>
              <th scope="col">{t('dashboard.environments.categories')}</th>
              <th scope="col">{t('dashboard.environments.last')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr
                key={`${e.condominium_id}|${e.environment_id ?? 'condominium'}`}
                data-testid="dash-env-row"
                data-condominium-level={e.condominium_level || undefined}
              >
                <td className="table__cell--main">
                  <span className="dash-table__name">
                    {e.condominium_level
                      ? t('dashboard.environments.condominiumLevel')
                      : locationLabel(t, levelRef(e), e.environment)}
                  </span>
                  {e.total >= 2 && (
                    <span className="badge badge--orange dash-table__badge">
                      {t('dashboard.environments.recurring')}
                    </span>
                  )}
                  <span className="dash-table__sub">{e.condominium}</span>
                </td>
                <td className="num" data-label={t('dashboard.environments.total')}>
                  {formatNumber(e.total)}
                </td>
                <td className="num" data-label={t('dashboard.environments.open')}>
                  {formatNumber(e.open)}
                </td>
                <td data-label={t('dashboard.environments.categories')}>
                  <span className="dash-cat-mix">
                    {MANIFESTATION_CATEGORIES.filter((c) => e[c.code] > 0).map((c) => (
                      <span key={c.code} className={`category-tag category-tag--${c.code}`}>
                        <span className="category-tag__dot" aria-hidden="true" />
                        <span className="visually-hidden">{c.label}: </span>
                        {formatNumber(e[c.code])}
                      </span>
                    ))}
                  </span>
                </td>
                <td className="text-sm" data-label={t('dashboard.environments.last')}>
                  {formatDateTime(e.last_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.by_environment.length > ENV_PREVIEW && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAll((v) => !v)}>
          {all
            ? t('dashboard.environments.showLess')
            : t('dashboard.environments.showAll', { count: data.by_environment.length })}
        </button>
      )}
    </section>
  );
}

function Performance({ data }: { data: DashboardSummary }) {
  const { t, formatNumber } = useI18n();
  const duration = useDuration();
  const withN = (v: number | null, n: number) =>
    n === 0
      ? t('dashboard.duration.none')
      : t('dashboard.performance.withN', { value: duration(v), n });
  const name = (n: string | null) => n ?? t('dashboard.performance.unknown');
  return (
    <section className="card" aria-labelledby="dash-perf-title" data-testid="dash-performance">
      <h2 id="dash-perf-title" className="card__title">
        {t('dashboard.performance.title')}
      </h2>
      <p className="hint-box">
        <Icon name="info" className="icon icon--sm" />
        {t('dashboard.performance.note')}
      </p>
      <h3 className="card__subtitle">{t('dashboard.performance.supervisors')}</h3>
      {data.by_supervisor.length === 0 ? (
        <p className="text-secondary">{t('dashboard.performance.empty')}</p>
      ) : (
        <div className="table-wrap">
          <table className="table dash-table" data-testid="dash-supervisor-table">
            <thead>
              <tr>
                <th scope="col">{t('dashboard.performance.name')}</th>
                <th scope="col" className="num">
                  {t('dashboard.performance.assumed')}
                </th>
                <th scope="col" className="num">
                  {t('dashboard.performance.inProgress')}
                </th>
                <th scope="col" className="num">
                  {t('dashboard.performance.completed')}
                </th>
                <th scope="col" className="num">
                  {t('dashboard.performance.reopened')}
                </th>
                <th scope="col">{t('dashboard.performance.avgAssume')}</th>
                <th scope="col">{t('dashboard.performance.avgExecution')}</th>
              </tr>
            </thead>
            <tbody>
              {data.by_supervisor.map((s) => (
                <tr key={s.id}>
                  <th scope="row" className="dash-table__row-head">
                    {name(s.name)}
                  </th>
                  <td className="num" data-label={t('dashboard.performance.assumed')}>
                    {formatNumber(s.assumed)}
                  </td>
                  <td className="num" data-label={t('dashboard.performance.inProgress')}>
                    {formatNumber(s.in_progress)}
                  </td>
                  <td className="num" data-label={t('dashboard.performance.completed')}>
                    {formatNumber(s.completed)}
                  </td>
                  <td className="num" data-label={t('dashboard.performance.reopened')}>
                    {formatNumber(s.reopened)}
                  </td>
                  <td data-label={t('dashboard.performance.avgAssume')}>
                    {withN(s.avg_assume, s.n_assume)}
                  </td>
                  <td data-label={t('dashboard.performance.avgExecution')}>
                    {withN(s.avg_execution, s.n_execution)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="card__subtitle">{t('dashboard.performance.coordinators')}</h3>
      {data.by_coordinator.length === 0 ? (
        <p className="text-secondary">{t('dashboard.performance.empty')}</p>
      ) : (
        <div className="table-wrap">
          <table className="table dash-table" data-testid="dash-coordinator-table">
            <thead>
              <tr>
                <th scope="col">{t('dashboard.performance.name')}</th>
                <th scope="col" className="num">
                  {t('dashboard.performance.acknowledged')}
                </th>
                <th scope="col" className="num">
                  {t('dashboard.performance.monitoring')}
                </th>
                <th scope="col" className="num">
                  {t('dashboard.performance.validated')}
                </th>
                <th scope="col" className="num">
                  {t('dashboard.performance.reopens')}
                </th>
                <th scope="col">{t('dashboard.performance.avgAck')}</th>
                <th scope="col">{t('dashboard.performance.avgValidation')}</th>
              </tr>
            </thead>
            <tbody>
              {data.by_coordinator.map((c) => (
                <tr key={c.id}>
                  <th scope="row" className="dash-table__row-head">
                    {name(c.name)}
                  </th>
                  <td className="num" data-label={t('dashboard.performance.acknowledged')}>
                    {formatNumber(c.acknowledged)}
                  </td>
                  <td className="num" data-label={t('dashboard.performance.monitoring')}>
                    {formatNumber(c.monitoring)}
                  </td>
                  <td className="num" data-label={t('dashboard.performance.validated')}>
                    {formatNumber(c.validated)}
                  </td>
                  <td className="num" data-label={t('dashboard.performance.reopens')}>
                    {formatNumber(c.reopened)}
                  </td>
                  <td data-label={t('dashboard.performance.avgAck')}>
                    {withN(c.avg_ack, c.n_ack)}
                  </td>
                  <td data-label={t('dashboard.performance.avgValidation')}>
                    {withN(c.avg_validation, c.n_validation)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Definitions() {
  const { t } = useI18n();
  const tz = useMemo(() => browserTimeZone(), []);
  const items = ['base', 'state', 'awaiting', 'times', 'people'] as const;
  return (
    <details className="card dash-definitions" data-testid="dash-definitions">
      <summary className="card__title">{t('dashboard.definitions.title')}</summary>
      <ul>
        {items.map((k) => (
          <li key={k}>{t(`dashboard.definitions.${k}`)}</li>
        ))}
        <li>{t('dashboard.definitions.timeZone', { tz })}</li>
      </ul>
    </details>
  );
}

/** Current parent level of an environment row/option (null if the level was removed). */
function levelRef(e: {
  level_kind: LevelRef['kind'] | null;
  level_number: number | null;
  level_name: string | null;
}): LevelRef | null {
  return e.level_kind ? { kind: e.level_kind, number: e.level_number, name: e.level_name } : null;
}
