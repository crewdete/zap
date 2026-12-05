import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import { FullPageLoader, FullPageMessage } from '../components/FullPageState';
import { AccessDeniedPage } from '../pages/AccessDeniedPage';
import { useAuth } from './AuthProvider';
import { isDemoMode } from '../demo/config';
import { canAccessArea, homePathFor, safeRedirectPath, type Area } from './access';

function SessionError() {
  const { t } = useI18n();
  const { retry } = useAuth();
  return (
    <FullPageMessage
      title={t('errors.unexpectedTitle')}
      body={t('auth.errors.network')}
      action={
        <button type="button" className="btn btn--secondary" onClick={retry}>
          {t('common.retry')}
        </button>
      }
    />
  );
}

/** Protected routes: requires a validated session AND an active profile. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { t } = useI18n();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader label={t('common.loading')} />;
  if (status === 'error') return <SessionError />;
  if (status === 'signedOut') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}

/** Role check for an area. Renders "access denied" (the database denies the data anyway). */
export function RequireArea({ area, children }: { area: Area; children: ReactNode }) {
  const { profile } = useAuth();
  if (!profile || !canAccessArea(profile.role, area)) return <AccessDeniedPage />;
  return <>{children}</>;
}

/**
 * Signed-out-only routes (login, forgot password). Signed-in users continue to the protected
 * page they originally requested (same-origin paths only, and only areas their role can open),
 * otherwise to their home.
 */
export function PublicOnly({ children }: { children: ReactNode }) {
  const { status, profile } = useAuth();
  const location = useLocation();
  const { t } = useI18n();
  if (status === 'loading') return <FullPageLoader label={t('common.loading')} />;
  if (status === 'signedIn' && profile) {
    const requested = safeRedirectPath((location.state as { from?: unknown } | null)?.from);
    const allowed =
      requested && !(requested.startsWith('/admin') && !canAccessArea(profile.role, 'admin'));
    return <Navigate to={allowed ? requested : homePathFor(profile.role)} replace />;
  }
  return <>{children}</>;
}

export function RootRedirect() {
  const { status, profile } = useAuth();
  const { t } = useI18n();
  if (status === 'loading') return <FullPageLoader label={t('common.loading')} />;
  if (status === 'signedIn' && profile) return <Navigate to={homePathFor(profile.role)} replace />;
  return <Navigate to={isDemoMode() ? '/demo' : '/login'} replace />;
}
