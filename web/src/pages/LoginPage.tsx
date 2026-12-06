import { isDemoMode } from '../demo/config';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { validateEmail } from '../auth/errors';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { Alert } from '../components/Alert';
import { AuthLayout } from '../components/AuthLayout';
import { PasswordInput } from '../components/PasswordInput';
import { Captcha, captchaEnabled } from '../components/Captcha';

export function LoginPage() {
  const { t } = useI18n();
  const { signIn, notice, clearNotice } = useAuth();
  const location = useLocation();
  const cameFromProtectedRoute = Boolean((location.state as { from?: string } | null)?.from);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: MessageKey; password?: MessageKey }>({});
  const [submitting, setSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearNotice();
    setError(null);
    const emailError = validateEmail(email);
    const passwordError: MessageKey | undefined = password
      ? undefined
      : 'auth.errors.passwordRequired';
    setFieldErrors({ email: emailError ?? undefined, password: passwordError });
    if (emailError || passwordError) return;
    if (captchaEnabled() && !captchaToken) {
      setError('auth.errors.captchaRequired');
      return;
    }
    setSubmitting(true);
    const result = await signIn(email, password, captchaToken ?? undefined);
    setSubmitting(false);
    if (result) {
      setError(result);
      setCaptchaReset((n) => n + 1); // a captcha token is single-use
    }
    // On success the PublicOnly guard redirects once the profile has been validated.
  };

  const noticeKind =
    notice === 'signedOut' || notice === 'passwordUpdated' || notice === 'accountActivated'
      ? 'success'
      : 'info';

  return (
    <AuthLayout title={t('auth.login.title')}>
      <p className="auth-card__subtitle">{t('auth.login.subtitle')}</p>
      {notice && notice !== 'loginRequired' && (
        <Alert
          kind={
            notice === 'deactivated' || notice === 'suspended' || notice === 'noProfile'
              ? 'error'
              : noticeKind
          }
        >
          {t(`auth.reasons.${notice}`)}
        </Alert>
      )}
      {!notice && cameFromProtectedRoute && (
        <Alert kind="info">{t('auth.reasons.loginRequired')}</Alert>
      )}
      {error && <Alert kind="error">{t(error)}</Alert>}
      <form className="form" noValidate onSubmit={(e) => void onSubmit(e)}>
        <div className="field">
          <label className="field__label" htmlFor="email">
            {t('auth.login.email')}
          </label>
          <input
            id="email"
            className="input"
            type="email"
            autoComplete="username"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'email-error' : undefined}
          />
          {fieldErrors.email && (
            <span id="email-error" className="field__error">
              {t(fieldErrors.email)}
            </span>
          )}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="password">
            {t('auth.login.password')}
          </label>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'password-error' : undefined}
          />
          {fieldErrors.password && (
            <span id="password-error" className="field__error">
              {t(fieldErrors.password)}
            </span>
          )}
        </div>
        <Captcha onToken={setCaptchaToken} resetSignal={captchaReset} />
        <button type="submit" className="btn btn--primary btn--block" disabled={submitting}>
          {submitting ? t('auth.login.submitting') : t('auth.login.submit')}
        </button>
      </form>
      <div className="auth-card__footer">
        <Link to="/forgot-password">{t('auth.login.forgot')}</Link>
        {isDemoMode() && (
          <Link to="/demo" data-testid="login-demo-link">
            {t('demo.loginLink')}
          </Link>
        )}
        <p className="auth-card__note">{t('auth.login.noSignup')}</p>
      </div>
    </AuthLayout>
  );
}
