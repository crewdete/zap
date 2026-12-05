import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { isGeneralCoordinator } from '../auth/access';
import { useI18n } from '../i18n/I18nProvider';
import { getSupabase } from '../lib/supabase';
import { Alert } from '../components/Alert';
import { useScopeLabel } from '../app/AccountMenu';
import { Icon } from '../components/Icon';
import { canViewDashboard } from '../dashboard/api';

interface CondominiumRow {
  id: string;
  name: string;
}

const LIST_LIMIT = 12;

/**
 * Initial landing page. Shows only real data: the user's own profile and the
 * condominiums that PostgreSQL RLS lets this user read. No invented metrics.
 */
export function HomePage({ area }: { area: 'admin' | 'operations' }) {
  const { t, formatNumber } = useI18n();
  const { profile } = useAuth();
  const scopeLabel = useScopeLabel();
  const [condos, setCondos] = useState<{ rows: CondominiumRow[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void getSupabase()
      .from('condominiums')
      .select('id, name', { count: 'exact' })
      .eq('is_active', true)
      .order('name')
      .limit(LIST_LIMIT)
      .then(({ data, count, error }) => {
        if (!active) return;
        if (error) setFailed(true);
        else setCondos({ rows: data ?? [], total: count ?? data?.length ?? 0 });
      });
    return () => {
      active = false;
    };
  }, []);

  if (!profile) return null;
  const firstName = profile.full_name.trim().split(/\s+/)[0] ?? profile.full_name;
  const globalScope = profile.condominium_scope === 'all';

  return (
    <div className="page">
      <header className="page__header">
        <h1 className="page__title">{t('home.greeting', { name: firstName })}</h1>
        <p className="page__subtitle">
          {t(area === 'admin' ? 'home.adminIntro' : 'home.opsIntro')}
        </p>
      </header>

      <div className="grid">
        <section className="card" aria-labelledby="access-title">
          <h2 id="access-title" className="card__title">
            {t('home.accessTitle')}
          </h2>
          <dl className="details">
            <div>
              <dt>{t('home.roleLabel')}</dt>
              <dd>
                <span className="badge badge--orange" data-testid="role-badge">
                  {t(`roles.${profile.role}`)}
                </span>
              </dd>
            </div>
            <div>
              <dt>{t('home.scopeLabel')}</dt>
              <dd data-testid="scope-label">
                {scopeLabel}
                {isGeneralCoordinator(profile) && (
                  <span className="dot dot--green" aria-hidden="true" />
                )}
              </dd>
            </div>
          </dl>
        </section>

        <section className="card" aria-labelledby="condos-title">
          <div className="card__head">
            <h2 id="condos-title" className="card__title">
              {t('home.condominiumsTitle')}
            </h2>
            {condos && (
              <span className="text-secondary text-sm" data-testid="condominium-count">
                {t('home.condominiumsCount', { count: formatNumber(condos.total) })}
              </span>
            )}
          </div>
          {failed && <Alert kind="error">{t('home.condominiumsError')}</Alert>}
          {!condos && !failed && (
            <div className="spinner" role="status" aria-label={t('common.loading')} />
          )}
          {condos && condos.total === 0 && <p className="empty">{t('home.condominiumsEmpty')}</p>}
          {condos && condos.rows.length > 0 && (
            <ul className="simple-list" data-testid="condominium-list">
              {condos.rows.map((c) => (
                <li key={c.id}>
                  <span className="dot" aria-hidden="true" />
                  {c.name}
                </li>
              ))}
            </ul>
          )}
          {globalScope && <p className="card__note">{t('home.condominiumsAllNote')}</p>}
        </section>

        {canViewDashboard(profile) && (
          <section
            className="card card--quiet grid__wide"
            aria-labelledby="dash-card-title"
            data-testid="home-dashboard-card"
          >
            <h2 id="dash-card-title" className="card__title">
              {t('dashboard.homeCard.title')}
            </h2>
            <p className="text-secondary">{t('dashboard.homeCard.body')}</p>
            <Link
              className="btn btn--secondary"
              to={area === 'admin' ? '/admin/dashboard' : '/app/dashboard'}
            >
              <Icon name="chart" className="icon icon--sm" />
              {t('dashboard.homeCard.open')}
            </Link>
          </section>
        )}
      </div>
    </div>
  );
}
