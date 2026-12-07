import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { isGeneralCoordinator } from '../auth/access';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { useDropdown } from '../components/useDropdown';
import { ThemeMenuItems } from '../components/ThemeSelector';
import { DesktopMenuItems } from '../desktop/DesktopMenuItems';
import { isDesktopApp } from '../lib/publicUrl';
import { APP_RELEASE, APP_VERSION } from '../lib/version';

export function initials(name: string): string {
  // Words that start with a letter only: "Rafael Lima (teste)" → "RL".
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => /^\p{L}/u.test(p));
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')
  ).toUpperCase();
}

export function useScopeLabel() {
  const { t } = useI18n();
  const { profile } = useAuth();
  if (!profile) return '';
  if (isGeneralCoordinator(profile)) return `${t('scope.generalCoordinator')} · ${t('scope.all')}`;
  return t(profile.condominium_scope === 'all' ? 'scope.all' : 'scope.assigned');
}

export function AccountMenu() {
  const { t, formatDateTime } = useI18n();
  const { profile, session, signOut } = useAuth();
  const { open, toggle, containerRef, triggerRef } = useDropdown();
  const [signingOut, setSigningOut] = useState(false);
  const scopeLabel = useScopeLabel();
  if (!profile) return null;

  const lastSignIn = session?.user.last_sign_in_at;

  return (
    <div className="dropdown" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="btn btn--ghost account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('account.menu')}
        onClick={toggle}
        data-testid="account-menu"
      >
        <span className="avatar" aria-hidden="true">
          {initials(profile.full_name)}
        </span>
        <span className="account-trigger__name">{profile.full_name}</span>
        <Icon name="chevronDown" className="icon icon--sm" />
      </button>
      {open && (
        <div className="menu menu--account" role="menu" aria-label={t('account.menu')}>
          <div className="menu__header">
            <strong>{profile.full_name}</strong>
            <span className="text-secondary text-sm">{profile.username}</span>
          </div>
          <div className="menu__separator" />
          <dl className="menu__details">
            <div>
              <dt>{t('account.role')}</dt>
              <dd>{t(`roles.${profile.role}`)}</dd>
            </div>
            <div>
              <dt>{t('account.access')}</dt>
              <dd>{scopeLabel}</dd>
            </div>
          </dl>
          {lastSignIn && (
            <p className="menu__meta">
              {t('account.lastSignIn', { date: formatDateTime(lastSignIn) })}
            </p>
          )}
          <p className="menu__meta" data-testid="app-version" title={APP_RELEASE}>
            {t('account.version', { version: APP_VERSION })}
          </p>
          <div className="menu__separator" />
          <p className="menu__group-label">{t('theme.label')}</p>
          <ThemeMenuItems />
          {isDesktopApp() && (
            <>
              <div className="menu__separator" />
              <DesktopMenuItems />
            </>
          )}
          <div className="menu__separator" />
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut('signedOut');
            }}
          >
            <Icon name="logout" />
            {signingOut ? t('account.signingOut') : t('account.signOut')}
          </button>
        </div>
      )}
    </div>
  );
}
