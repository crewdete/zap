import type { ReactNode } from 'react';
import { LanguageSelector } from './LanguageSelector';
import { Logo } from './Logo';

/** Layout for the signed-out screens: compact header, one centred card. */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-layout">
      <header className="auth-layout__header">
        <Logo />
        <LanguageSelector />
      </header>
      <main className="auth-layout__main">
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title" className="auth-card__title">
            {title}
          </h1>
          {children}
        </section>
      </main>
    </div>
  );
}
