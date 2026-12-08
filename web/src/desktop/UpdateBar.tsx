import { useCallback, useEffect, useState } from 'react';
import type { Update } from '@tauri-apps/plugin-updater';
import { useI18n } from '../i18n/I18nProvider';
import { snoozeUpdate, updateSnoozed } from './preferences';

/** How often the running app looks for a new signed release. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Windows app only: a thin bar at the bottom of the window when a newer signed release is
 * published (docs/DESKTOP.md § Updates). "Atualizar agora" downloads it, verifies its
 * signature with the public key built into the app, installs it and relaunches; "Depois"
 * hides the bar for 24 h (or until a newer version appears). Never forces a restart.
 */
export function UpdateBar() {
  const { t } = useI18n();
  const [update, setUpdate] = useState<Update | null>(null);
  const [state, setState] = useState<'idle' | 'installing' | 'failed'>('idle');

  const check = useCallback(async () => {
    const bridge = await import('./bridge');
    const found = await bridge.findUpdate();
    if (found && !updateSnoozed(found.version)) setUpdate(found);
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void check(), 5000);
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [check]);

  if (!update) return null;
  return (
    <div className="update-bar" role="status" data-testid="update-bar">
      <span className="update-bar__text">
        {state === 'failed' ? t('desktop.update.failed') : t('desktop.updateAvailable')}
        <span className="update-bar__version">{update.version}</span>
      </span>
      <span className="update-bar__actions">
        {state !== 'installing' && (
          <button
            type="button"
            className="update-bar__later"
            onClick={() => {
              snoozeUpdate(update.version);
              setUpdate(null);
            }}
          >
            {t('desktop.updateLater')}
          </button>
        )}
        <button
          type="button"
          className="update-bar__now"
          disabled={state === 'installing'}
          data-testid="update-now"
          onClick={() => {
            setState('installing');
            void import('./bridge')
              .then((b) => b.installUpdate(update))
              .catch(() => setState('failed'));
          }}
        >
          {state === 'installing' ? t('desktop.updateInstalling') : t('desktop.updateNow')}
        </button>
      </span>
    </div>
  );
}
