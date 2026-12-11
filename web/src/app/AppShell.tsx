import { lazy, Suspense, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Icon } from '../components/Icon';
import { LanguageSelector } from '../components/LanguageSelector';
import { Logo } from '../components/Logo';
import { AccountMenu } from './AccountMenu';
import { navigationFor } from './navigation';
import { NotificationBell } from '../notifications/NotificationBell';
import { useNotifications } from '../notifications/NotificationsProvider';
import { PushPrompt } from '../notifications/PushPrompt';
import { SidebarDesktopDownload } from '../desktop/DesktopDownload';
import { isDesktopApp } from '../lib/publicUrl';

const LazyUpdateBar = isDesktopApp()
  ? lazy(() => import('../desktop/UpdateBar').then((m) => ({ default: m.UpdateBar })))
  : null;

// Demo builds only: environment marker linking back to the role selection page. In a normal
// build __DEMO_BUILD__ is `false` and the component is not part of the bundle.
const LazyDemoBadge = __DEMO_BUILD__
  ? lazy(() => import('../demo/DemoBadge').then((m) => ({ default: m.DemoBadge })))
  : null;

/** Authenticated layout: top bar, role-aware sidebar (drawer below 1024px), content. */
export function AppShell() {
  const { t, formatNumber } = useI18n();
  const { feedbackUnread, occurrencesUnread } = useNotifications();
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
  const sections = navigationFor(profile);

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
          {LazyDemoBadge && (
            <Suspense fallback={null}>
              <LazyDemoBadge />
            </Suspense>
          )}
          <LanguageSelector />
          <NotificationBell />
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
              {section.items.map((item) => {
                // Unread indicator (Ocorrências; Elogios e Sugestões): vertical bar + counter.
                const unread =
                  item.badge === 'feedback'
                    ? feedbackUnread
                    : item.badge === 'occurrences'
                      ? occurrencesUnread
                      : 0;
                return (
                  <li key={item.label}>
                    {item.to ? (
                      <NavLink
                        to={item.to}
                        end={item.to === '/admin' || item.to === '/app'}
                        className={unread > 0 ? 'nav-item nav-item--unread' : 'nav-item'}
                        data-unread={unread > 0 ? 'true' : undefined}
                      >
                        <Icon name={item.icon} />
                        <span>{t(item.label)}</span>
                        {item.badge && unread > 0 && (
                          <span
                            className="counter nav-item__count"
                            data-testid={`nav-${item.badge}-unread`}
                            aria-label={t(
                              item.badge === 'feedback'
                                ? 'feedback.unreadCount'
                                : 'occurrences.navUnread',
                              { count: formatNumber(unread) },
                            )}
                          >
                            {unread > 99 ? '99+' : unread}
                          </span>
                        )}
                      </NavLink>
                    ) : (
                      <span className="nav-item nav-item--disabled" aria-disabled="true">
                        <Icon name={item.icon} />
                        <span>{t(item.label)}</span>
                        <span className="badge nav-item__badge">{t('common.comingSoon')}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <div className="nav-section nav-section--download">
          <SidebarDesktopDownload />
        </div>
      </nav>

      <main className="content" id="content">
        <PushPrompt />
        <Outlet />
      </main>
      {LazyUpdateBar && (
        <Suspense fallback={null}>
          <LazyUpdateBar />
        </Suspense>
      )}
    </div>
  );
}
