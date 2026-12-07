import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { homePathFor } from '../auth/access';
import { useI18n } from '../i18n/I18nProvider';
import { Alert } from '../components/Alert';
import { Icon, type IconName } from '../components/Icon';
import { LanguageSelector } from '../components/LanguageSelector';
import { Logo } from '../components/Logo';
import { DEMO_ACCOUNTS, demoForms, demoPassword, type DemoAccount } from './accounts';
import { isDemoMode } from './config';
import './demo.css';

const ICONS: Record<DemoAccount['key'], IconName> = {
  admin: 'shield',
  supervisor: 'clipboard',
  coordinator: 'users',
};

/**
 * Demo entry point (/demo). Each button signs in with the normal password login of a
 * demo-only account in the local demo database; nothing bypasses authentication or RLS.
 */
export function DemoPage() {
  const { t } = useI18n();
  const { status, profile, signIn, signOut } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const forms = demoForms();

  if (!isDemoMode()) {
    return (
      <div className="demo">
        <main className="demo__main">
          <Alert kind="error">{t('demo.blockedHost')}</Alert>
        </main>
      </div>
    );
  }

  const enter = async (account: DemoAccount) => {
    setBusy(account.key);
    setFailed(false);
    if (status === 'signedIn') await signOut('signedOut', 'local');
    const error = await signIn(account.username, demoPassword());
    setBusy(null);
    if (error) {
      setFailed(true);
      return;
    }
    navigate(homePathFor(account.role), { replace: true });
  };

  const current = status === 'signedIn' && profile ? profile : null;

  return (
    <div className="demo" data-testid="demo-page">
      <header className="demo__header">
        <Logo />
        <LanguageSelector />
      </header>
      <main className="demo__main">
        <div className="demo__intro">
          <span className="demo__kicker">{t('demo.kicker')}</span>
          <h1 className="demo__title">{t('demo.title')}</h1>
          <p className="demo__subtitle">{t('demo.subtitle')}</p>
          <p className="hint-box demo__fictional">
            <Icon name="info" className="icon icon--sm" />
            {t('demo.fictional')}
          </p>
        </div>

        {current && (
          <div className="demo__current" data-testid="demo-current">
            <span>{t('demo.current', { name: current.full_name })}</span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => navigate(homePathFor(current.role))}
            >
              {t('demo.continue')}
            </button>
          </div>
        )}
        {failed && <Alert kind="error">{t('demo.signInFailed')}</Alert>}

        <section aria-labelledby="demo-roles-title">
          <h2 id="demo-roles-title" className="demo__h2">
            {t('demo.rolesTitle')}
          </h2>
          <ul className="demo__roles">
            {DEMO_ACCOUNTS.map((a) => (
              <li key={a.key} className="demo-role" data-testid={`demo-role-${a.key}`}>
                <span className="demo-role__icon" aria-hidden="true">
                  <Icon name={ICONS[a.key]} />
                </span>
                <h3 className="demo-role__title">{t(`demo.roles.${a.key}.title`)}</h3>
                <p className="demo-role__name">{a.name}</p>
                <p className="demo-role__body">{t(`demo.roles.${a.key}.body`)}</p>
                <button
                  type="button"
                  className="btn btn--primary demo-role__btn"
                  disabled={busy !== null}
                  onClick={() => void enter(a)}
                  data-testid={`demo-enter-${a.key}`}
                >
                  {busy === a.key
                    ? t('demo.entering')
                    : t('demo.enterAs', { role: t(`demo.roles.${a.key}.title`) })}
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="card demo__section" aria-labelledby="demo-forms-title">
          <h2 id="demo-forms-title" className="card__title">
            {t('demo.publicTitle')}
          </h2>
          <p className="text-secondary">{t('demo.publicBody')}</p>
          {forms.length === 0 ? (
            <p className="text-secondary">{t('demo.noForms')}</p>
          ) : (
            <ul className="demo__forms" data-testid="demo-forms">
              {forms.map((f) => (
                <li key={f.token}>
                  <a
                    className="demo__form-link"
                    href={`/q/${f.token}`}
                    target="_blank"
                    rel="noopener"
                  >
                    <Icon name="qr" className="icon icon--sm" />
                    <span>{f.label}</span>
                    <span className="demo__form-open">{t('demo.openForm')}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <details className="card demo__section" data-testid="demo-credentials">
          <summary className="card__title">{t('demo.credentialsTitle')}</summary>
          <p className="text-secondary">
            {t('demo.credentialsBody', { password: demoPassword() })}
          </p>
          <ul className="demo__credentials">
            {DEMO_ACCOUNTS.map((a) => (
              <li key={a.key}>
                <span className="demo__credential-role">{t(`demo.roles.${a.key}.title`)}</span>
                <code>{a.username}</code>
              </li>
            ))}
          </ul>
        </details>

        <p className="demo__reset text-sm text-secondary">
          <Icon name="history" className="icon icon--sm" />
          {t('demo.resetBody')}
        </p>
      </main>
    </div>
  );
}
