import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { homePathFor } from '../auth/access';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';

export function AccessDeniedPage() {
  const { t } = useI18n();
  const { profile } = useAuth();
  return (
    <div className="page state-page" data-testid="access-denied">
      <span className="state-page__icon">
        <Icon name="lock" />
      </span>
      <h1 className="page__title">{t('errors.accessDeniedTitle')}</h1>
      <p className="text-secondary">{t('errors.accessDeniedBody')}</p>
      <Link className="btn btn--secondary" to={profile ? homePathFor(profile.role) : '/'}>
        {t('common.goHome')}
      </Link>
    </div>
  );
}
