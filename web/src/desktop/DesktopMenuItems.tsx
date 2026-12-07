import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';

type Bridge = typeof import('./bridge');
type UpdateState = 'idle' | 'checking' | 'none' | 'installing' | 'failed';

/** Account-menu items shown only in the desktop app: start with Windows, check for updates. */
export function DesktopMenuItems() {
  const { t } = useI18n();
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [update, setUpdate] = useState<UpdateState>('idle');

  useEffect(() => {
    let active = true;
    void import('./bridge').then(async (b) => {
      if (!active) return;
      setBridge(b);
      setAutostart(await b.autostart.isEnabled());
    });
    return () => {
      active = false;
    };
  }, []);

  if (!bridge) return null;
  return (
    <div role="group" aria-label={t('desktop.label')}>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={autostart === true}
        className="menu__item"
        data-testid="desktop-autostart"
        disabled={autostart === null}
        onClick={() => {
          const next = !autostart;
          void bridge.autostart.set(next).then(
            () => setAutostart(next),
            () => setAutostart(autostart),
          );
        }}
      >
        <Icon name="monitor" />
        {t('desktop.autostart')}
        {autostart && (
          <span className="menu__check">
            <Icon name="check" />
          </span>
        )}
      </button>
      <button
        type="button"
        role="menuitem"
        className="menu__item"
        data-testid="desktop-update"
        disabled={update === 'checking' || update === 'installing'}
        onClick={() => {
          setUpdate('checking');
          void bridge.findUpdate().then(async (u) => {
            if (!u) return setUpdate('none');
            if (!window.confirm(t('desktop.updateConfirm', { version: u.version }))) {
              return setUpdate('idle');
            }
            setUpdate('installing');
            await bridge.installUpdate(u).catch(() => setUpdate('failed'));
          });
        }}
      >
        <Icon name="download" />
        {t(`desktop.update.${update}`)}
      </button>
    </div>
  );
}
