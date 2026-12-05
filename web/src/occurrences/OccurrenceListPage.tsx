import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { useLiveReload } from '../lib/realtime';
import { levelLabel } from '../lib/structure';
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
type Row = OccurrenceRow & { manifestations: ManifestationRow | null };
const LIMIT = 200;

/** Occurrences of one condominium, newest activity first, with unread indicators. */
export function OccurrenceListPage() {
  const { condominiumId = '' } = useParams();
  const { t, formatDateTime } = useI18n();
  const { profile } = useAuth();
  const { version } = useNotifications();
  const [filter, setFilter] = useState<Filter>('open');

  const { state, reload } = useLoad(async () => {
    const supabase = getSupabase();
    let q = supabase
      .from('occurrences')
      .select(
        `${OCCURRENCE_COLUMNS}, manifestations!occurrences_manifestation_fkey(${MANIFESTATION_COLUMNS})`,
      )
      .eq('condominium_id', condominiumId)
      .order('last_event_at', { ascending: false })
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
    return {
      condo: unwrap(condo) as { id: string; name: string } | null,
      rows: unwrap(rows) as unknown as Row[],
      unread: new Set((unwrap(unread) as { occurrence_id: string }[]).map((n) => n.occurrence_id)),
    };
  }, [condominiumId, filter, version, profile?.id]);

  useLiveReload([{ table: 'occurrences', filter: `condominium_id=eq.${condominiumId}` }], reload);
  if (!profile) return null;
  const base = areaBase(profile.role);

  if (state.status === 'loading') return <LoadingBlock />;
  if (state.status === 'error')
    return <LoadError onRetry={reload} message="occurrences.loadError" />;
  const { condo, rows, unread } = state.data;
  if (!condo) return <EmptyState icon="building" title={t('occurrences.errors.notFound')} />;

  return (
    <div className="page">
      <PageHeader
        title={condo.name}
        subtitle={t('occurrences.listSubtitle')}
        back={{ to: `${base}/occurrences`, label: t('occurrences.backToCondominiums') }}
      />
      <div className="segmented" role="group" aria-label={t('occurrences.filterLabel')}>
        {(['open', 'closed', 'all'] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? 'segmented__btn is-active' : 'segmented__btn'}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            data-testid={`occ-filter-${f}`}
          >
            {t(
              f === 'open'
                ? 'occurrences.filterOpen'
                : f === 'closed'
                  ? 'occurrences.filterClosed'
                  : 'occurrences.filterAll',
            )}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon="clipboard" title={t('occurrences.listEmpty')} />
      ) : (
        <ul className="occ-cards" data-testid="occ-list">
          {rows.map((o) => {
            const m = o.manifestations;
            const level = m?.level_kind
              ? levelLabel(t, m.level_kind, m.level_number, m.level_name)
              : null;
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
                  <span className="occ-card__place">
                    {[m?.environment_name, level].filter(Boolean).join(' · ')}
                  </span>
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
