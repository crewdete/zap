import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import {
  LOG_CATEGORIES,
  logEventKey,
  logPlace,
  logTransition,
  type LogCategory,
  type SystemLogRow,
} from '../lib/systemLogs';

const PAGE = 100;

/**
 * Logs (BR-111), administrators only: important events, newest first. The database refuses
 * every other role (admin_system_logs raises 42501) and nobody can edit or delete an entry.
 */
export function LogsPage() {
  const { t, formatDateTime } = useI18n();
  const [category, setCategory] = useState<LogCategory | ''>('');
  const [more, setMore] = useState<SystemLogRow[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [end, setEnd] = useState(false);
  const fetchPage = async (before: number | null) =>
    unwrap(
      await getSupabase().rpc('admin_system_logs', {
        p_before_id: before,
        p_limit: PAGE,
        p_category: category || null,
      }),
    ) as SystemLogRow[];
  const { state, reload } = useLoad(async () => {
    setMore([]);
    const rows = await fetchPage(null);
    setEnd(rows.length < PAGE);
    return rows;
  }, [category]);

  const rows = state.status === 'ready' ? [...state.data, ...more] : [];
  const loadMore = async () => {
    const last = rows[rows.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const next = await fetchPage(last.id);
      setMore((m) => [...m, ...next]);
      setEnd(next.length < PAGE);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="page" data-testid="logs-page">
      <PageHeader title={t('logs.title')} subtitle={t('logs.subtitle')} />
      <div className="toolbar">
        <select
          className="input"
          value={category}
          onChange={(e) => setCategory(e.target.value as LogCategory | '')}
          aria-label={t('logs.categoryFilter')}
          data-testid="logs-category"
        >
          <option value="">{t('logs.allCategories')}</option>
          {LOG_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`logs.categories.${c}`)}
            </option>
          ))}
        </select>
      </div>
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} message="logs.loadError" />}
      {state.status === 'ready' && rows.length === 0 && (
        <EmptyState icon="list" title={t('logs.empty')} />
      )}
      {rows.length > 0 && (
        <ol className="log-list" data-testid="logs-list">
          {rows.map((r) => {
            const place = logPlace(t, r);
            const transition = logTransition(r);
            return (
              <li
                key={r.id}
                className="log-entry"
                data-testid="log-entry"
                data-event={r.event}
                data-category={r.category}
              >
                <div className="log-entry__head">
                  <strong className="log-entry__title" data-testid="log-description">
                    {t(logEventKey(r.event))}
                    {r.subject_name && r.category !== 'occurrence' ? `: ${r.subject_name}` : ''}
                  </strong>
                  <span className="badge" data-testid="log-category">
                    {t(`logs.categories.${r.category}`)}
                  </span>
                  <time className="log-entry__time" dateTime={r.occurred_at} data-testid="log-time">
                    {formatDateTime(r.occurred_at)}
                  </time>
                </div>
                <dl className="log-entry__meta">
                  {r.protocol && (
                    <div>
                      <dt>{t('occurrences.protocol')}</dt>
                      <dd data-testid="log-protocol">{r.protocol}</dd>
                    </div>
                  )}
                  {r.occurrence_id && (
                    <div>
                      <dt>{t('logs.occurrenceId')}</dt>
                      <dd className="mono">{r.occurrence_id}</dd>
                    </div>
                  )}
                  {r.condominium_name && (
                    <div>
                      <dt>{t('feedback.condominium')}</dt>
                      <dd data-testid="log-condominium">{r.condominium_name}</dd>
                    </div>
                  )}
                  {place && (
                    <div>
                      <dt>{t('logs.location')}</dt>
                      <dd data-testid="log-place">{place}</dd>
                    </div>
                  )}
                  <div>
                    <dt>{t('logs.responsible')}</dt>
                    <dd data-testid="log-actor">
                      {r.actor_name ??
                        (r.category === 'manifestation' ? t('logs.resident') : t('logs.system'))}
                    </dd>
                  </div>
                  {r.event === 'occurrence_assigned' || r.event === 'occurrence_reassigned'
                    ? r.subject_name && (
                        <div>
                          <dt>{t('logs.assignee')}</dt>
                          <dd>{r.subject_name}</dd>
                        </div>
                      )
                    : null}
                  {transition && (
                    <div>
                      <dt>{t('logs.status')}</dt>
                      <dd data-testid="log-transition">{transition}</dd>
                    </div>
                  )}
                  {typeof r.details.note === 'string' && (
                    <div>
                      <dt>{t('logs.justification')}</dt>
                      <dd>{r.details.note}</dd>
                    </div>
                  )}
                  {typeof r.details.reason === 'string' && (
                    <div>
                      <dt>{t('logs.reason')}</dt>
                      <dd>{r.details.reason}</dd>
                    </div>
                  )}
                </dl>
              </li>
            );
          })}
        </ol>
      )}
      {state.status === 'ready' && !end && rows.length > 0 && (
        <button
          type="button"
          className="btn btn--secondary"
          disabled={loadingMore}
          onClick={() => void loadMore()}
          data-testid="logs-more"
        >
          {t('logs.loadMore')}
        </button>
      )}
    </div>
  );
}
