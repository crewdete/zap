import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { LanguageSelector } from '../components/LanguageSelector';
import { Logo } from '../components/Logo';
import { AccountMenu } from './AccountMenu';
import { navigationFor } from './navigation';

/** Authenticated layout: top bar, role-aware sidebar (drawer below 1024px), content. */
export function AppShell() {
  const { t } = useI18n();
  const { profile } = useAuth();
  const location = useLocation();
  // The drawer belongs to the path it was opened on, so navigating closes it (no effect needed).
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawerOpen = drawerPath === location.pathname;
  const setDrawerOpen = (open: boolean) => setDrawerPath(open ? location.pathname : null);

  // Close the drawer with Escape.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawerPath(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  if (!profile) return null;
  const sections = navigationFor(profile.role);

  return (
    <div className="shell" data-role={profile.role}>
      <header className="topbar">
        <div className="topbar__start">
          <button
            type="button"
            className="icon-btn topbar__menu"
            aria-label={drawerOpen ? t('nav.close') : t('nav.open')}
            aria-expanded={drawerOpen}
            aria-controls="sidebar"
            onClick={() => setDrawerOpen(!drawerOpen)}
          >
            <Icon name={drawerOpen ? 'close' : 'menu'} />
          </button>
          <Logo />
        </div>
        <div className="topbar__end">
          <LanguageSelector />
          {/* Visual only in Phase 02: notifications are implemented in Phase 05. */}
          <button
            type="button"
            className="icon-btn"
            aria-label={`${t('topbar.notifications')} — ${t('topbar.notificationsSoon')}`}
            title={t('topbar.notificationsSoon')}
            aria-disabled="true"
            data-testid="notification-bell"
          >
            <Icon name="bell" />
          </button>
          <AccountMenu />
        </div>
      </header>

      {drawerOpen && (
        <div className="backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      )}

      <nav
        id="sidebar"
        className={drawerOpen ? 'sidebar sidebar--open' : 'sidebar'}
        aria-label={t('nav.main')}
      >
        {sections.map((section) => (
          <div key={section.title} className="nav-section">
            <p className="nav-section__title">{t(section.title)}</p>
            <ul className="nav-list">
              {section.items.map((item) => (
                <li key={item.label}>
                  {item.to ? (
                    <NavLink to={item.to} end className="nav-item">
                      <Icon name={item.icon} />
                      <span>{t(item.label)}</span>
                    </NavLink>
                  ) : (
                    <span className="nav-item nav-item--disabled" aria-disabled="true">
                      <Icon name={item.icon} />
                      <span>{t(item.label)}</span>
                      <span className="badge nav-item__badge">{t('common.comingSoon')}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <main className="content" id="content">
        <Outlet />
      </main>
    </div>
  );
}
