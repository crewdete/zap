import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from './auth/AuthProvider';
import { I18nProvider, useI18n } from './i18n/I18nProvider';
import { FullPageMessage } from './components/FullPageState';
import { ConfigError, readConfig } from './lib/env';
import { router } from './app/router';
import { NotificationsProvider } from './notifications/NotificationsProvider';
import './styles/layout.css';
import './styles/admin.css';
import './styles/occurrences.css';
import './styles/dashboard.css';

function ConfigErrorScreen() {
  const { t } = useI18n();
  return <FullPageMessage title={t('errors.configTitle')} body={t('errors.configBody')} />;
}

function configIsValid(): boolean {
  try {
    readConfig();
    return true;
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      return false;
    }
    throw e;
  }
}

export function App() {
  return (
    <I18nProvider>
      {configIsValid() ? (
        <AuthProvider>
          <NotificationsProvider>
            <RouterProvider router={router} />
          </NotificationsProvider>
        </AuthProvider>
      ) : (
        <ConfigErrorScreen />
      )}
    </I18nProvider>
  );
}
