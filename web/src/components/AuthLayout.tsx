import type { ReactNode } from 'react';
import { LanguageSelector } from './LanguageSelector';
import { ThemeSelector } from './ThemeSelector';
import { DesktopDownload } from '../desktop/DesktopDownload';
import { Logo } from './Logo';
import { APP_RELEASE, APP_VERSION } from '../lib/version';

/** Layout for the signed-out screens: compact header, one centred card. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-layout">
      <header className="auth-layout__header">
        <Logo />
        <div className="auth-layout__controls">
          <LanguageSelector />
          <ThemeSelector />
        </div>
      </header>
      <main className="auth-layout__main">
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title" className="auth-card__title">
            {title}
          </h1>
          {children}
        </section>
      </main>
      <footer className="auth-layout__footer">
        <DesktopDownload />
        <span data-testid="app-version" title={APP_RELEASE}>
          v{APP_VERSION}
        </span>
      </footer>
    </div>
  );
}
