import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import './demo-shell.css';
import { Icon } from '../components/Icon';

/** Shown in demo builds instead of account-management screens (not part of the demo). */
export function DemoUnavailable({ back = '/admin/team' }: { back?: string }) {
  const { t } = useI18n();
  return (
    <div className="page" data-testid="demo-unavailable">
      <section className="card demo-unavailable">
        <Icon name="lock" className="icon demo-unavailable__icon" />
        <h1 className="card__title">{t('demo.unavailableTitle')}</h1>
        <p className="text-secondary">{t('demo.unavailableBody')}</p>
        <Link className="btn btn--secondary" to={back}>
          {t('demo.unavailableBack')}
        </Link>
      </section>
    </div>
  );
}
