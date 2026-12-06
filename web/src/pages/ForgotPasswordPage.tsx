import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { authErrorMessage, validateEmail } from '../auth/errors';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { authRedirectUrl } from '../lib/publicUrl';
import { Alert } from '../components/Alert';
import { AuthLayout } from '../components/AuthLayout';
import { Captcha, captchaEnabled } from '../components/Captcha';

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<MessageKey | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const v = validateEmail(email);
    setFieldError(v);
    if (v) return;
    if (captchaEnabled() && !captchaToken) {
      setError('auth.errors.captchaRequired');
      return;
    }
    setSubmitting(true);
    const { error: apiError } = await getSupabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: authRedirectUrl('/reset-password'),
      ...(captchaToken ? { captchaToken } : {}),
    });
    setSubmitting(false);
    setCaptchaReset((n) => n + 1);
    // The Auth server answers the same way whether or not the account exists (no enumeration);
    // only rate-limit / network failures are shown.
    if (apiError) setError(authErrorMessage(apiError));
    else setSentTo(email.trim());
  };

  return (
    <AuthLayout title={t('auth.forgot.title')}>
      {sentTo ? (
        <>
          <Alert kind="success">
            <strong>{t('auth.forgot.successTitle')}</strong>
            <br />
            {t('auth.forgot.successBody', { email: sentTo })}
          </Alert>
          <div className="auth-card__footer">
            <Link to="/login">{t('common.backToLogin')}</Link>
          </div>
        </>
      ) : (
        <>
          <p className="auth-card__subtitle">{t('auth.forgot.description')}</p>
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
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldError)}
                aria-describedby={fieldError ? 'email-error' : undefined}
              />
              {fieldError && (
                <span id="email-error" className="field__error">
                  {t(fieldError)}
                </span>
              )}
            </div>
            <Captcha onToken={setCaptchaToken} resetSignal={captchaReset} />
            <button type="submit" className="btn btn--primary btn--block" disabled={submitting}>
              {submitting ? t('auth.forgot.submitting') : t('auth.forgot.submit')}
            </button>
          </form>
          <div className="auth-card__footer">
            <Link to="/login">{t('common.backToLogin')}</Link>
          </div>
        </>
      )}
    </AuthLayout>
  );
}
