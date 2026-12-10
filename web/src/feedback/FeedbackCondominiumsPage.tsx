import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmptyState, LoadError, LoadingBlock, PageHeader } from '../components/AdminUi';
import { CondoCard, CondoCardGrid } from '../components/CondoCard';
import { getSupabase } from '../lib/supabase';
import { unwrap, useLoad } from '../lib/useLoad';
import { areaBase } from '../lib/occurrences';
import { useNotifications } from '../notifications/NotificationsProvider';

interface Summary {
  condominium_id: string;
  name: string;
  unread: number;
  compliments: number;
  suggestions: number;
}

/**
 * Elogios e Sugestões, first level (BR-109): one card per accessible condominium, with the
 * user's unread compliments and suggestions. Opens that condominium's records.
 */
export function FeedbackCondominiumsPage() {
  const { t, formatNumber } = useI18n();
  const { profile } = useAuth();
  const { version } = useNotifications();
  const { state, reload } = useLoad(
    async () => unwrap(await getSupabase().rpc('feedback_condominium_summary')) as Summary[],
    [version],
  );
  if (!profile) return null;
  const base = areaBase(profile.role);

  return (
    <div className="page">
      <PageHeader title={t('feedback.title')} subtitle={t('feedback.subtitle')} />
      {state.status === 'loading' && <LoadingBlock />}
      {state.status === 'error' && <LoadError onRetry={reload} message="feedback.loadError" />}
      {state.status === 'ready' && state.data.length === 0 && (
        <EmptyState icon="building" title={t('occurrences.condominiumsEmpty')} />
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <CondoCardGrid testId="fb-condominiums">
          {state.data.map((c) => (
            <CondoCard
              key={c.condominium_id}
              to={`${base}/feedback/c/${c.condominium_id}`}
              title={c.name}
              ariaLabel={t('feedback.openCard', { name: c.name })}
              unread={c.unread}
              testId="fb-condo-card"
              unreadTestId="fb-condo-unread"
              data={{ 'data-condominium': c.name }}
              meta={
                <>
                  <span className={c.unread > 0 ? 'text-orange' : 'text-secondary'}>
                    {c.unread > 0
                      ? t('occurrences.unreadCount', { count: formatNumber(c.unread) })
                      : t('occurrences.unreadNone')}
                  </span>
                  <span className="text-secondary" data-testid="fb-condo-counts">
                    {t('feedback.counts', {
                      compliments: formatNumber(c.compliments),
                      suggestions: formatNumber(c.suggestions),
                    })}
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
