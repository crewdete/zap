import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { useNotifications } from './NotificationsProvider';
import { dismissPrompt, promptDismissed } from './push';

/**
 * Non-blocking opt-in shown after login (once per user and device). The browser prompt opens
 * only from the button click (user gesture). "Agora não" or any answer hides it for good;
 * notifications can still be enabled later from the bell. Denying never blocks the app.
 */
export function PushPrompt() {
  const { t } = useI18n();
  const { profile } = useAuth();
  const { push, enable } = useNotifications();
  const [hidden, setHidden] = useState(() => (profile ? promptDismissed(profile.id) : true));
  const [busy, setBusy] = useState(false);
  if (!profile || hidden) return null;
  const relevant =
    (push.support === 'ok' && push.permission === 'default') || push.support === 'ios-install';
  if (!relevant) return null;

  const hide = () => {
    dismissPrompt(profile.id);
    setHidden(true);
  };

  return (
    <div
      className="push-prompt"
      role="region"
      aria-label={t('notifications.promptTitle')}
      data-testid="push-prompt"
    >
      <Icon name="bell" className="icon push-prompt__icon" />
      <div className="push-prompt__text">
        <p className="push-prompt__title">{t('notifications.promptTitle')}</p>
        <p className="text-sm text-secondary">
          {push.support === 'ios-install'
            ? t('notifications.pushIos')
            : t('notifications.promptBody')}
        </p>
      </div>
      <div className="push-prompt__actions">
        {push.support === 'ok' && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            data-testid="push-prompt-enable"
            onClick={() => {
              setBusy(true);
              void enable().finally(hide);
            }}
          >
            {busy ? t('notifications.pushEnabling') : t('notifications.pushEnable')}
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={hide}
          data-testid="push-prompt-later"
        >
          {t('notifications.promptLater')}
        </button>
      </div>
    </div>
  );
}
