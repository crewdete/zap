import { useEffect, useId, useState } from 'react';
import { PageHeader } from '../components/AdminUi';
import { useI18n } from '../i18n/I18nProvider';
import { isDesktopApp } from '../lib/publicUrl';
import { readTheme, saveTheme } from '../theme/theme';
import { notificationsAllowed, setNotificationsAllowed } from '../desktop/preferences';

function prefersDark(): boolean {
  return (
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
  testId,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  testId: string;
}) {
  const id = useId();
  return (
    <div className="setting">
      <div className="setting__text">
        <label htmlFor={id} className="setting__label">
          {label}
        </label>
        <p id={`${id}-hint`} className="setting__hint">
          {hint}
        </p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-hint`}
        className="switch"
        disabled={disabled}
        data-testid={testId}
        onClick={() => onChange(!checked)}
      >
        <span className="switch__thumb" />
      </button>
    </div>
  );
}

/**
 * Settings (all roles). Device preferences: dark mode (website and app), and in the Windows
 * app only: open on Windows startup and "Permitir notificações" (taskbar highlight, no sound).
 */
export function SettingsPage() {
  const { t } = useI18n();
  const desktop = isDesktopApp();
  const [dark, setDark] = useState(() => {
    const theme = readTheme();
    return theme === 'dark' || (theme === 'system' && prefersDark());
  });
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [notify, setNotify] = useState(notificationsAllowed);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void import('../desktop/bridge').then(async (b) => {
      const on = await b.autostart.isEnabled();
      if (active) setAutostart(on);
    });
    return () => {
      active = false;
    };
  }, [desktop]);

  return (
    <div className="page page--narrow">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <section className="card settings-card" aria-labelledby="settings-general">
        <h2 id="settings-general" className="settings-card__title">
          {t('settings.general')}
        </h2>
        <Toggle
          label={t('settings.darkMode')}
          hint={t('settings.darkModeHint')}
          checked={dark}
          testId="setting-dark-mode"
          onChange={(on) => {
            saveTheme(on ? 'dark' : 'light');
            setDark(on);
          }}
        />
        {desktop && (
          <Toggle
            label={t('settings.autostart')}
            hint={t('settings.autostartHint')}
            checked={autostart === true}
            disabled={autostart === null}
            testId="setting-autostart"
            onChange={(on) => {
              setAutostart(on);
              void import('../desktop/bridge')
                .then((b) => b.autostart.set(on))
                .catch(() => setAutostart(!on));
            }}
          />
        )}
      </section>
      {desktop && (
        <section className="card settings-card" aria-labelledby="settings-windows">
          <h2 id="settings-windows" className="settings-card__title">
            {t('settings.windowsApp')}
          </h2>
          <Toggle
            label={t('settings.notifications')}
            hint={t('settings.notificationsHint')}
            checked={notify}
            testId="setting-notifications"
            onChange={(on) => {
              setNotificationsAllowed(on);
              setNotify(on);
              if (!on) void import('../desktop/bridge').then((b) => b.attention(false));
            }}
          />
        </section>
      )}
    </div>
  );
}
