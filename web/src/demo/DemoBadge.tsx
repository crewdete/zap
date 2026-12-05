import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import './demo-shell.css';
import { isDemoMode } from './config';

/** Top-bar marker in demo builds: identifies the environment and returns to role selection. */
export function DemoBadge() {
  const { t } = useI18n();
  if (!isDemoMode()) return null;
  return (
    <Link
      to="/demo"
      className="demo-badge"
      data-testid="demo-badge"
      aria-label={t('demo.badgeLabel')}
    >
      <span className="demo-badge__tag">{t('demo.badge')}</span>
      <span className="demo-badge__text">{t('demo.switch')}</span>
    </Link>
  );
}
