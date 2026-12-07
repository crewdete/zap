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

/** System / Light / Dark radio items, for a menu (the account menu, or ThemeSelector below). */
export function ThemeMenuItems({ onChosen }: { onChosen?: () => void }) {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme>(readTheme);
  return (
    <div role="group" aria-label={t('theme.label')}>
      {THEMES.map((code) => (
        <button
          key={code}
          type="button"
          role="menuitemradio"
          aria-checked={code === theme}
          className="menu__item"
          onClick={() => {
            saveTheme(code);
            setTheme(code);
            onChosen?.();
          }}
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
  );
}

/**
 * Stand-alone theme button for the signed-out screens. Signed in, the choice is in the
 * account menu (it keeps the phone top bar within 390 px). A device preference
 * (localStorage); System is the default.
 */
export function ThemeSelector() {
  const { t } = useI18n();
  const { open, toggle, close, containerRef, triggerRef } = useDropdown();
  const theme = readTheme();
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
          <ThemeMenuItems onChosen={() => close(true)} />
        </div>
      )}
    </div>
  );
}
