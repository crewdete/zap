import { useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { CondoCard, CondoCardGrid } from '../components/CondoCard';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/Segmented';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { areaBase, preview } from '../lib/occurrences';
import {
  FEEDBACK_COLUMNS,
  FEEDBACK_FILTERS,
  feedbackPlace,
  feedbackView,
  type FeedbackFilter,
  type FeedbackRow,
} from '../lib/feedback';
import { SORT_ORDERS, useViewOption, type SortOrder } from '../lib/viewState';
import { CardPlace } from '../occurrences/OccurrenceLocation';
import { useNotifications } from '../notifications/NotificationsProvider';

const LIMIT = 1000;

/**
 * Elogios e Sugestões, second level: the records of one condominium, read-only. Kind filter
 * and order (by original submission date and time) are display-only and kept while navigating.
 */
export function FeedbackListPage() {
  const { condominiumId = '' } = useParams();
  const { t, formatDateTime, formatNumber } = useI18n();
  const { profile } = useAuth();
  const { version } = useNotifications();
  const [filter, setFilter] = useViewOption<FeedbackFilter>(
    'tipo',
    'zp.feedback.filter',
    FEEDBACK_FILTERS,
    'all',
  );
  const [sort, setSort] = useViewOption<SortOrder>(
    'ordem',
    'zp.feedback.sort',
    SORT_ORDERS,
    'newest',
  );
  const { state, reload } = useLoad(async () => {
    const supabase = getSupabase();
    const [condo, rows] = await Promise.all([
      supabase.from('condominiums').select('id, name').eq('id', condominiumId).maybeSingle(),
      supabase
        .from('feedback')
        .select(FEEDBACK_COLUMNS)
        .eq('condominium_id', condominiumId)
        .order('submitted_at', { ascending: false })
        .limit(LIMIT),
    ]);
    return {
      condo: unwrap(condo) as { id: string; name: string } | null,
      rows: unwrap(rows) as unknown as FeedbackRow[],
    };
  }, [condominiumId, version]);
  if (!profile) return null;
  const base = areaBase(profile.role);
  const back = { to: `${base}/feedback`, label: t('feedback.backToCondominiums') };

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error') return <LoadError onRetry={reload} message="feedback.loadError" />;
  const { condo, rows } = state.data;
  if (!condo) {
    return (
      <div className="page">
        <PageHeader title={t('feedback.title')} back={back} />
        <EmptyState icon="building" title={t('occurrences.errors.notFound')} />
      </div>
    );
  }
  const shown = feedbackView(rows, filter, sort);

  return (
    <div className="page">
      <PageHeader title={condo.name} subtitle={t('feedback.listSubtitle')} back={back} />
      <div className="list-options">
        <Segmented
          label={t('feedback.filterLabel')}
          value={filter}
          onChange={setFilter}
          testIdPrefix="fb-filter"
          options={[
            { value: 'compliment', label: t('feedback.filterCompliments') },
            { value: 'suggestion', label: t('feedback.filterSuggestions') },
            { value: 'all', label: t('feedback.filterAll') },
          ]}
        />
        <Segmented
          label={t('common.sortLabel')}
          value={sort}
          onChange={setSort}
          testIdPrefix="fb-sort"
          options={[
            { value: 'newest', label: t('common.sortNewest') },
            { value: 'oldest', label: t('common.sortOldest') },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <EmptyState icon="heart" title={t('feedback.empty')} />
      ) : (
        <CondoCardGrid testId="fb-list">
          {shown.map((c) => (
            <CondoCard
              key={c.id}
              to={`${base}/feedback/${c.id}`}
              icon={c.kind === 'compliment' ? 'heart' : 'lightbulb'}
              title={t(
                c.kind === 'compliment' ? 'feedback.kindCompliment' : 'feedback.kindSuggestion',
              )}
              ariaLabel={t('feedback.openItem', {
                kind: t(
                  c.kind === 'compliment' ? 'feedback.kindCompliment' : 'feedback.kindSuggestion',
                ),
                protocol: c.protocol,
              })}
              unread={c.unread ? 1 : 0}
              testId="fb-card"
              unreadTestId="fb-card-unread"
              data={{
                'data-kind': c.kind,
                'data-protocol': c.protocol,
                'data-submitted': c.submitted_at,
              }}
              meta={
                <>
                  <span className="text-secondary">{c.protocol}</span>
                  {c.attachment_count > 0 && (
                    <span className="badge" data-testid="fb-card-attachments">
                      <Icon name="image" className="icon icon--sm" />
                      {formatNumber(c.attachment_count)}
                    </span>
                  )}
                </>
              }
            >
              <span className="text-sm text-secondary" data-testid="fb-card-date">
                {formatDateTime(c.submitted_at)}
              </span>
              <CardPlace place={feedbackPlace(t, c)} />
              <span
                className={c.observation ? 'occ-card__obs' : 'occ-card__obs text-tertiary'}
                data-testid="fb-card-text"
              >
                {c.observation ? preview(c.observation) : t('occurrences.noObservation')}
              </span>
            </CondoCard>
          ))}
        </CondoCardGrid>
      )}
    </div>
  );
}
