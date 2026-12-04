import { Link } from 'react-router';
import { useI18n } from '../i18n/I18nProvider';
import { FullPageMessage } from '../components/FullPageState';

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <FullPageMessage
      title={t('errors.notFoundTitle')}
      body={t('errors.notFoundBody')}
      action={
        <Link className="btn btn--secondary" to="/">
          {t('common.goHome')}
        </Link>
      }
    />
  );
}

/** Unknown route inside the authenticated shell: keeps the navigation visible. */
export function NotFoundInShell() {
  const { t } = useI18n();
  return (
    <div className="page state-page">
      <h1 className="page__title">{t('errors.notFoundTitle')}</h1>
      <p className="text-secondary">{t('errors.notFoundBody')}</p>
      <Link className="btn btn--secondary" to="/">
        {t('common.goHome')}
      </Link>
    </div>
  );
}
