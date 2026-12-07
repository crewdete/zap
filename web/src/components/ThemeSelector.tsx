import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { THEMES, readTheme, saveTheme, type Theme } from '../theme/theme';
import { Icon } from './Icon';
import { useDropdown } from './useDropdown';

const ICON: Record<Theme, 'monitor' | 'sun' | 'moon'> = {
  system: 'monitor',
  light: 'sun',
  dark: 'moon',
};

/** System / Light / Dark. A device preference (localStorage); System is the default. */
export function ThemeSelector() {
  const { t } = useI18n();
  const { open, toggle, close, containerRef, triggerRef } = useDropdown();
  const [theme, setTheme] = useState<Theme>(readTheme);

  const choose = (next: Theme) => {
    close(true);
    saveTheme(next);
    setTheme(next);
  };

  return (
    <div className="dropdown" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn theme-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('theme.change')}: ${t(`theme.${theme}`)}`}
        onClick={toggle}
        data-testid="theme-selector"
      >
        <Icon name={ICON[theme]} />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label={t('theme.label')}>
          {THEMES.map((code) => (
            <button
              key={code}
              type="button"
              role="menuitemradio"
              aria-checked={code === theme}
              className="menu__item"
              onClick={() => choose(code)}
              data-testid={`theme-${code}`}
            >
              <Icon name={ICON[code]} />
              {t(`theme.${code}`)}
              {code === theme && (
                <span className="menu__check">
                  <Icon name="check" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
