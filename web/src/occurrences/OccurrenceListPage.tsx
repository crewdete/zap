import { Link, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { useLiveReload } from '../lib/realtime';
import { SORT_ORDERS, useViewOption, type SortOrder } from '../lib/viewState';
import { Segmented } from '../components/Segmented';
import { CardPlace, loadOccurrenceLocations, placeOf } from './OccurrenceLocation';
import {
  areaBase,
  isClosed,
  MANIFESTATION_COLUMNS,
  OCCURRENCE_COLUMNS,
  preview,
  type ManifestationRow,
  type OccurrenceRow,
} from '../lib/occurrences';
import { useNotifications } from '../notifications/NotificationsProvider';
import { CategoryTag, FlowBadges } from './OccurrenceUi';

type Filter = 'open' | 'closed' | 'all';
const FILTERS: readonly Filter[] = ['open', 'closed', 'all'];
type Row = OccurrenceRow & { manifestations: ManifestationRow | null };
const LIMIT = 200;

/**
 * Occurrences of one condominium with unread indicators. Filter (Em aberto / Encerradas /
 * Todas) and order (by original submission date) are display-only and kept while navigating.
 */
export function OccurrenceListPage() {
  const { condominiumId = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { profile } = useAuth();
  const { version } = useNotifications();
  const [filter, setFilter] = useViewOption<Filter>('situacao', 'zp.occ.filter', FILTERS, 'open');
  const [sort, setSort] = useViewOption<SortOrder>('ordem', 'zp.occ.sort', SORT_ORDERS, 'newest');

  const { state, reload } = useLoad(async () => {
    const supabase = getSupabase();
    let q = supabase
      .from('occurrences')
      .select(
        `${OCCURRENCE_COLUMNS}, manifestations!occurrences_manifestation_fkey(${MANIFESTATION_COLUMNS})`,
      )
      .eq('condominium_id', condominiumId)
      .order('opened_at', { ascending: sort === 'oldest' })
      .order('id', { ascending: true })
      .limit(LIMIT);
    if (filter === 'open') q = q.is('closed_at', null);
    if (filter === 'closed') q = q.not('closed_at', 'is', null);
    const [condo, rows, unread] = await Promise.all([
      supabase.from('condominiums').select('id, name').eq('id', condominiumId).maybeSingle(),
      q,
      supabase
        .from('notifications')
        .select('occurrence_id')
        .eq('condominium_id', condominiumId)
        .eq('recipient_id', profile?.id ?? '')
        .is('read_at', null),
    ]);
    const list = unwrap(rows) as unknown as Row[];
    return {
      condo: unwrap(condo) as { id: string; name: string } | null,
      rows: list,
      locations: await loadOccurrenceLocations(list.map((r) => r.id)),
      unread: new Set((unwrap(unread) as { occurrence_id: string }[]).map((n) => n.occurrence_id)),
    };
  }, [condominiumId, filter, sort, version, profile?.id]);

  useLiveReload([{ table: 'occurrences', filter: `condominium_id=eq.${condominiumId}` }], reload);
  if (!profile) return null;
  const base = areaBase(profile.role);

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return <LoadError onRetry={reload} message="occurrences.loadError" />;
  const { condo, rows, unread, locations } = state.data;
  if (!condo) return <EmptyState icon="building" title={t('occurrences.errors.notFound')} />;

  return (
    <div className="page">
      <PageHeader
        title={condo.name}
        subtitle={t('occurrences.listSubtitle')}
        back={{ to: `${base}/occurrences`, label: t('occurrences.backToCondominiums') }}
      />
      <div className="list-options">
        <Segmented
          label={t('occurrences.filterLabel')}
          value={filter}
          onChange={setFilter}
          testIdPrefix="occ-filter"
          options={[
            { value: 'open', label: t('occurrences.filterOpen') },
            { value: 'closed', label: t('occurrences.filterClosed') },
            { value: 'all', label: t('occurrences.filterAll') },
          ]}
        />
        <Segmented
          label={t('common.sortLabel')}
          value={sort}
          onChange={setSort}
          testIdPrefix="occ-sort"
          options={[
            { value: 'newest', label: t('common.sortNewest') },
            { value: 'oldest', label: t('common.sortOldest') },
          ]}
        />
      </div>
      {rows.length === 0 ? (
        <EmptyState icon="clipboard" title={t('occurrences.listEmpty')} />
      ) : (
        <ul className="occ-cards" data-testid="occ-list">
          {rows.map((o) => {
            const m = o.manifestations;
            const place = placeOf(t, locations.get(o.id), m);
            const isUnread = unread.has(o.id);
            return (
              <li key={o.id}>
                <Link
                  to={`${base}/occurrences/${o.id}`}
                  className={isUnread ? 'occ-card occ-card--unread' : 'occ-card'}
                  data-testid="occ-card"
                  data-protocol={o.protocol}
                >
                  <span className="occ-card__top">
                    <span className="occ-card__protocol">{o.protocol}</span>
                    {isUnread && (
                      <span className="badge badge--orange" data-testid="occ-unread">
                        <span className="dot dot--orange" aria-hidden="true" />
                        {t('occurrences.newBadge')}
                      </span>
                    )}
                    {o.cycle > 1 && (
                      <span className="badge badge--outline-red">
                        {t('occurrences.reopenedBadge', { n: o.cycle })}
                      </span>
                    )}
                    <span className="occ-card__date">
                      {formatDateTime(m?.submitted_at ?? o.opened_at)}
                    </span>
                  </span>
                  <CardPlace place={place} />
                  <CategoryTag code={o.category} />
                  <span
                    className={m?.observation ? 'occ-card__obs' : 'occ-card__obs text-tertiary'}
                  >
                    {m?.observation ? preview(m.observation) : t('occurrences.noObservation')}
                  </span>
                  <FlowBadges
                    supervisor={o.supervisor_status}
                    coordinator={o.coordinator_status}
                    closed={isClosed(o)}
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
