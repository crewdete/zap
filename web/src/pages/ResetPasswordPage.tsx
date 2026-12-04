import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { authErrorMessage, validateNewPassword } from '../auth/errors';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { getSupabase } from '../lib/supabase';
import { Alert } from '../components/Alert';
import { AuthLayout } from '../components/AuthLayout';
import { FullPageLoader } from '../components/FullPageState';
import { PasswordInput } from '../components/PasswordInput';

/**
 * One-time link formats:
 *   recovery (supabase/templates/recovery.html): /reset-password?token_hash=…&type=recovery
 *   invitation (supabase/templates/invite.html): /reset-password?token_hash=…&type=invite
 * The invited person chooses their own password here; nobody else ever sees it.
 * The one-time token is verified here, then removed from the address bar.
 */
type LinkType = 'recovery' | 'invite';
const verifications = new Map<string, Promise<boolean>>(); // one verifyOtp per token (StrictMode-safe)

function verifyLinkToken(type: LinkType, tokenHash: string): Promise<boolean> {
  let pending = verifications.get(tokenHash);
  if (!pending) {
    pending = getSupabase()
      .auth.verifyOtp({ type, token_hash: tokenHash })
      .then(({ error }) => !error);
    verifications.set(tokenHash, pending);
  }
  return pending;
}

type Phase = 'verifying' | 'form' | 'invalid';

export function ResetPasswordPage() {
  const { t } = useI18n();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  // Read once at mount: without a valid link type and token the link is invalid from the start.
  const [link] = useState<{ type: LinkType; tokenHash: string | null }>(() => {
    const params = new URLSearchParams(window.location.search);
    const type = params.get('type');
    return type === 'recovery' || type === 'invite'
      ? { type, tokenHash: params.get('token_hash') }
      : { type: 'recovery', tokenHash: null };
  });
  const { tokenHash } = link;
  const invite = link.type === 'invite';
  const [phase, setPhase] = useState<Phase>(tokenHash ? 'verifying' : 'invalid');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fieldError, setFieldError] = useState<MessageKey | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!tokenHash) return;
    let active = true;
    void verifyLinkToken(link.type, tokenHash).then((ok) => {
      if (!active) return;
      window.history.replaceState(null, '', '/reset-password'); // do not keep the token in the URL
      setPhase(ok ? 'form' : 'invalid');
    });
    return () => {
      active = false;
    };
  }, [tokenHash, link.type]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const v =
      validateNewPassword(password) ??
      (password !== confirm ? 'auth.errors.passwordMismatch' : null);
    setFieldError(v);
    if (v) return;
    setSubmitting(true);
    const { error: apiError } = await getSupabase().auth.updateUser({ password });
    if (apiError) {
      setSubmitting(false);
      setError(authErrorMessage(apiError));
      return;
    }
    // Revoke every session of this user (including the recovery session), then sign in again.
    await signOut(invite ? 'accountActivated' : 'passwordUpdated', 'global');
    navigate('/login', { replace: true });
  };

  if (phase === 'verifying')
    return <FullPageLoader label={t(invite ? 'auth.invite.verifying' : 'auth.reset.verifying')} />;

  if (phase === 'invalid') {
    return (
      <AuthLayout title={t(invite ? 'auth.invite.invalidTitle' : 'auth.reset.invalidTitle')}>
        <Alert kind="error">
          {t(invite ? 'auth.invite.invalidBody' : 'auth.reset.invalidBody')}
        </Alert>
        <div className="auth-card__footer">
          {!invite && (
            <Link className="btn btn--secondary btn--block" to="/forgot-password">
              {t('auth.reset.requestNew')}
            </Link>
          )}
          <Link to="/login">{t('common.backToLogin')}</Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t(invite ? 'auth.invite.title' : 'auth.reset.title')}>
      <p className="auth-card__subtitle">
        {t(invite ? 'auth.invite.description' : 'auth.reset.description')}
      </p>
      {error && <Alert kind="error">{t(error)}</Alert>}
      <form className="form" noValidate onSubmit={(e) => void onSubmit(e)}>
        <div className="field">
          <label className="field__label" htmlFor="new-password">
            {t('auth.reset.newPassword')}
          </label>
          <PasswordInput
            id="new-password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldError)}
            aria-describedby="password-requirements"
          />
          <span id="password-requirements" className="field__hint">
            {t('auth.reset.requirements')}
          </span>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="confirm-password">
            {t('auth.reset.confirmPassword')}
          </label>
          <PasswordInput
            id="confirm-password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={fieldError === 'auth.errors.passwordMismatch'}
          />
          {fieldError && <span className="field__error">{t(fieldError)}</span>}
        </div>
        <button type="submit" className="btn btn--primary btn--block" disabled={submitting}>
          {submitting
            ? t('auth.reset.submitting')
            : t(invite ? 'auth.invite.submit' : 'auth.reset.submit')}
        </button>
      </form>
    </AuthLayout>
  );
}
