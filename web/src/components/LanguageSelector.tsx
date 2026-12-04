import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale } from '../i18n/locales';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from './Icon';
import { useDropdown } from './useDropdown';

const SHORT: Record<Locale, string> = { 'pt-BR': 'PT', en: 'EN', es: 'ES' };

/**
 * Signed out: changes the device-level language only.
 * Signed in: also saves profiles.preferred_locale for THIS user only.
 */
export function LanguageSelector() {
  const { locale, t } = useI18n();
  const { updateLocale } = useAuth();
  const { open, toggle, close, containerRef, triggerRef } = useDropdown();
  const [failed, setFailed] = useState(false);

  const choose = async (next: Locale) => {
    close(true);
    if (next === locale) return;
    const ok = await updateLocale(next);
    setFailed(!ok);
  };

  return (
    <div className="dropdown" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="btn btn--ghost lang-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('language.change')}: ${LOCALE_NAMES[locale]}`}
        onClick={toggle}
        data-testid="language-selector"
      >
        <Icon name="globe" />
        <span className="lang-trigger__code">{SHORT[locale]}</span>
        <Icon name="chevronDown" className="icon icon--sm" />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label={t('language.label')}>
          {SUPPORTED_LOCALES.map((code) => (
            <button
              key={code}
              type="button"
              role="menuitemradio"
              aria-checked={code === locale}
              lang={code}
              className="menu__item"
              onClick={() => void choose(code)}
            >
              <span className="lang-code">{SHORT[code]}</span>
              {LOCALE_NAMES[code]}
              {code === locale && (
                <span className="menu__check">
                  <Icon name="check" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {failed && (
        <p className="lang-error" role="alert">
          {t('language.saveError')}
        </p>
      )}
    </div>
  );
}
