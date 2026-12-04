import { useI18n } from '../i18n/I18nProvider';
import { FullPageMessage } from '../components/FullPageState';

export function RouteErrorPage() {
  const { t } = useI18n();
  return (
    <FullPageMessage
      title={t('errors.unexpectedTitle')}
      body={t('errors.unexpectedBody')}
      action={
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => window.location.reload()}
        >
          {t('errors.reload')}
        </button>
      }
    />
  );
}
