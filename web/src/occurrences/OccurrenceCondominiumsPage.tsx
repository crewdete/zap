import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { CondoCard, CondoCardGrid } from '../components/CondoCard';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { useLiveReload } from '../lib/realtime';
import { areaBase } from '../lib/occurrences';
import { useNotifications } from '../notifications/NotificationsProvider';

interface Summary {
  condominium_id: string;
  name: string;
  unread: number;
  open_occurrences: number;
}

/** Condominium cards with the user's unread notifications and open occurrences. */
export function OccurrenceCondominiumsPage() {
  const { t, formatNumber } = useI18n();
  const { profile } = useAuth();
  const { version } = useNotifications();
  const { state, reload } = useLoad(
    async () => unwrap(await getSupabase().rpc('occurrence_condominium_summary')) as Summary[],
    [version],
  );
  useLiveReload([{ table: 'occurrences' }], reload);
  if (!profile) return null;
  const base = areaBase(profile.role);

  return (
    <div className="page">
      <PageHeader title={t('occurrences.title')} subtitle={t('occurrences.subtitle')} />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} message="occurrences.loadError" />}
      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState icon="building" title={t('occurrences.condominiumsEmpty')} />
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <CondoCardGrid testId="occ-condominiums">
          {state.data.map((c) => (
            <CondoCard
              key={c.condominium_id}
              to={`${base}/occurrences/c/${c.condominium_id}`}
              title={c.name}
              ariaLabel={t('occurrences.openCard', { name: c.name })}
              unread={c.unread}
              testId="occ-condo-card"
              unreadTestId="occ-condo-unread"
              meta={
                <>
                  <span className={c.unread > 0 ? 'text-orange' : 'text-secondary'}>
                    {c.unread > 0
                      ? t('occurrences.unreadCount', { count: formatNumber(c.unread) })
                      : t('occurrences.unreadNone')}
                  </span>
                  <span className="text-secondary" data-testid="occ-condo-open">
                    {t('occurrences.openCount', { count: formatNumber(c.open_occurrences) })}
                  </span>
                </>
              }
            />
          ))}
        </CondoCardGrid>
      )}
    </div>
  );
}
