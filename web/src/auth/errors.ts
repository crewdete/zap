import type { MessageKey } from '../i18n/translate';

interface AuthLikeError {
  code?: string | undefined;
  status?: number | undefined;
  name?: string | undefined;
  message?: string | undefined;
}

/** Maps Supabase Auth errors to translated, user-facing messages (never raw server text). */
export function authErrorMessage(error: AuthLikeError | null | undefined): MessageKey {
  if (!error) return 'auth.errors.generic';
  // Per-account lockout (Auth password-verification hook, migration 20261210100100).
  if (error.message?.includes('ZPC_ACCOUNT_LOCKED')) return 'auth.errors.accountLocked';
  switch (error.code) {
    case 'captcha_failed':
      return 'auth.errors.captchaFailed';
    case 'invalid_credentials':
      return 'auth.errors.invalidCredentials';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'auth.errors.rateLimited';
    case 'user_banned':
      return 'auth.errors.userBanned';
    case 'weak_password':
      return 'auth.errors.weakPassword';
    case 'same_password':
      return 'auth.errors.samePassword';
    default:
      break;
  }
  if (error.status === 429) return 'auth.errors.rateLimited';
  if (error.name === 'AuthRetryableFetchError' || error.status === 0) return 'auth.errors.network';
  return 'auth.errors.generic';
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): MessageKey | null {
  if (!email.trim()) return 'auth.errors.emailRequired';
  if (!EMAIL_PATTERN.test(email.trim())) return 'auth.errors.emailInvalid';
  return null;
}

/** Mirrors supabase/config.jsonc: min 10 chars, lower + upper + digits. The server enforces it too. */
export function validateNewPassword(password: string): MessageKey | null {
  if (password.length < 10) return 'auth.errors.passwordTooShort';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return 'auth.errors.passwordComposition';
  }
  return null;
}
