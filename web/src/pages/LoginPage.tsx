import { isDemoMode } from '../demo/config';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { PASSWORD_PATTERN, validateUsername } from '../auth/errors';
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

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ username?: MessageKey; password?: MessageKey }>(
    {},
  );
  const [submitting, setSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearNotice();
    setError(null);
    const usernameError = validateUsername(username);
    const passwordError: MessageKey | undefined = !password
      ? 'auth.errors.passwordRequired'
      : PASSWORD_PATTERN.test(password)
        ? undefined
        : 'auth.errors.passwordDigits';
    setFieldErrors({ username: usernameError ?? undefined, password: passwordError });
    if (usernameError || passwordError) return;
    if (captchaEnabled() && !captchaToken) {
      setError('auth.errors.captchaRequired');
      return;
    }
    setSubmitting(true);
    const result = await signIn(username, password, captchaToken ?? undefined);
    setSubmitting(false);
    if (result) {
      setError(result);
      setCaptchaReset((n) => n + 1); // a captcha token is single-use
    }
    // On success the PublicOnly guard redirects once the profile has been validated.
  };

  const noticeKind = notice === 'signedOut' ? 'success' : 'info';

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
          <label className="field__label" htmlFor="username">
            {t('auth.login.username')}
          </label>
          <input
            id="username"
            className="input"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={32}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-invalid={Boolean(fieldErrors.username)}
            aria-describedby={fieldErrors.username ? 'username-error' : undefined}
          />
          {fieldErrors.username && (
            <span id="username-error" className="field__error">
              {t(fieldErrors.username)}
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
            inputMode="numeric"
            maxLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value.trim())}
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
        <p className="auth-card__note">{t('auth.login.forgotHint')}</p>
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
