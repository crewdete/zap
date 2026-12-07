import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { FunctionsHttpError, type Session } from '@supabase/supabase-js';
import { disablePushForThisDevice } from '../notifications/push';
import { getSupabase } from '../lib/supabase';
import { useI18n } from '../i18n/I18nProvider';
import type { Locale } from '../i18n/locales';
import type { MessageKey } from '../i18n/translate';
import { authErrorMessage, normalizeUsername } from './errors';
import { PROFILE_COLUMNS, type Profile } from './types';

/**
 * Session lifecycle (docs/AUTHENTICATION.md):
 *  - The session is restored from storage and VALIDATED with the Auth server (getUser).
 *  - Role, scope and active state are read from public.profiles (RLS), never from JWT metadata.
 *  - The profile is re-checked on an interval and when the tab regains focus, so a
 *    deactivated or suspended account is signed out (the database already denies its data,
 *    BR-17 / BR-53). Since Phase 03 the database also rejects tokens whose session was revoked
 *    (BR-54), so such a check usually ends as "session expired".
 *  - An unexpected SIGNED_OUT (refresh token expired or revoked) is reported as "session expired".
 */

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'error';
export type AuthNotice =
  'sessionExpired' | 'deactivated' | 'suspended' | 'noProfile' | 'signedOut' | 'loginRequired';

interface AuthValue {
  status: AuthStatus;
  session: Session | null;
  profile: Profile | null;
  notice: AuthNotice | null;
  clearNotice: () => void;
  signIn: (username: string, password: string, captchaToken?: string) => Promise<MessageKey | null>;
  signOut: (notice?: AuthNotice, scope?: 'local' | 'global') => Promise<void>;
  retry: () => void;
  /** Persists the language to the user's own profile (only their row; see migration 0004). */
  updateLocale: (locale: Locale) => Promise<boolean>;
}

const AuthContext = createContext<AuthValue | null>(null);

const REVALIDATE_INTERVAL_MS = 60_000;

type ProfileResult =
  | { kind: 'ok'; profile: Profile }
  | { kind: 'missing' }
  | { kind: 'inactive' }
  | { kind: 'suspended' }
  | { kind: 'invalidSession' }
  | { kind: 'error' };

async function fetchProfile(userId: string, validateUser: boolean): Promise<ProfileResult> {
  const supabase = getSupabase();
  if (validateUser) {
    // getSession() only reads local storage; getUser() asks the Auth server whether the
    // token is still valid (user deleted, session revoked, ...).
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return error && authErrorMessage(error) === 'auth.errors.network'
        ? { kind: 'error' }
        : { kind: 'invalidSession' };
    }
  }
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle<Profile>();
  if (error) return { kind: 'error' };
  if (!data) return { kind: 'missing' };
  if (!data.is_active) return { kind: 'inactive' };
  if (data.suspended_at) return { kind: 'suspended' };
  return { kind: 'ok', profile: data };
}

/**
 * Username sign-in (docs/AUTHENTICATION.md): the auth-login Edge Function checks the lockout,
 * resolves the account on the server and returns a normal Supabase Auth session, which is
 * installed here. From then on supabase-js manages it exactly like any other session.
 */
async function signInWithUsername(
  username: string,
  password: string,
  captchaToken?: string,
): Promise<MessageKey | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase.functions.invoke<{
    access_token: string;
    refresh_token: string;
  }>('auth-login', {
    body: { username, password, ...(captchaToken ? { captcha_token: captchaToken } : {}) },
  });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const res = error.context as Response;
      const json = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
      return authErrorMessage({ code: json.error?.code, status: res.status });
    }
    return 'auth.errors.network';
  }
  if (!data?.access_token || !data.refresh_token) return 'auth.errors.generic';
  const { error: sessionError } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  return sessionError ? authErrorMessage(sessionError) : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { locale, setLocale } = useI18n();
  const [initialized, setInitialized] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  // The loaded profile is tagged with its user id, so "loading" is derived (no state reset needed
  // when the user changes): entry.userId !== current user id  ⇒  profile still loading.
  const [entry, setEntry] = useState<{
    userId: string;
    profile: Profile | null;
    failed: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<AuthNotice | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  // Set before a sign-out we initiate, so the SIGNED_OUT event is not reported as expiry.
  const expectedSignOut = useRef(false);

  const userId = session?.user.id ?? null;

  const signOut = useCallback(
    async (reason: AuthNotice = 'signedOut', scope: 'local' | 'global' = 'local') => {
      expectedSignOut.current = true;
      setNotice(reason);
      // This device stops receiving the user's push notifications (best effort).
      await disablePushForThisDevice().catch(() => undefined);
      // 'local' revokes this session's refresh token on the server; 'global' revokes all sessions.
      await getSupabase().auth.signOut({ scope });
      setSession(null);
      setEntry(null);
    },
    [],
  );

  // Session events from supabase-js (also synchronised across browser tabs).
  useEffect(() => {
    const { data } = getSupabase().auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION') {
        setSession(nextSession);
        setInitialized(true);
        return;
      }
      if (event === 'SIGNED_OUT') {
        if (!expectedSignOut.current) setNotice('sessionExpired');
        expectedSignOut.current = false;
        setSession(null);
        setEntry(null);
        return;
      }
      // SIGNED_IN, TOKEN_REFRESHED, USER_UPDATED
      setSession(nextSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Load (and validate) the profile whenever the signed-in user changes.
  const appliedLocaleFor = useRef<string | null>(null);
  useEffect(() => {
    if (!userId) {
      appliedLocaleFor.current = null;
      return;
    }
    let cancelled = false;
    // Deferred: supabase-js must not be awaited inside its own auth callback chain.
    const timer = setTimeout(async () => {
      const result = await fetchProfile(userId, true);
      if (cancelled) return;
      switch (result.kind) {
        case 'ok':
          setEntry({ userId, profile: result.profile, failed: false });
          if (appliedLocaleFor.current !== userId) {
            appliedLocaleFor.current = userId;
            setLocale(result.profile.preferred_locale); // per-user preference wins after sign-in
          }
          break;
        case 'inactive':
          await signOut('deactivated');
          break;
        case 'suspended':
          await signOut('suspended');
          break;
        case 'missing':
          await signOut('noProfile');
          break;
        case 'invalidSession':
          await signOut('sessionExpired');
          break;
        case 'error':
          setEntry({ userId, profile: null, failed: true });
          break;
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [userId, retryToken, setLocale, signOut]);

  const profile = entry && entry.userId === userId ? entry.profile : null;
  const profileReady = profile !== null;

  // Periodic / on-focus re-check: deactivation or role changes take effect without reload.
  useEffect(() => {
    if (!userId || !profileReady) return;
    let running = false;
    const revalidate = async () => {
      if (running || document.visibilityState !== 'visible') return;
      running = true;
      const result = await fetchProfile(userId, false);
      running = false;
      if (result.kind === 'ok') setEntry({ userId, profile: result.profile, failed: false });
      else if (result.kind === 'inactive') await signOut('deactivated');
      else if (result.kind === 'suspended') await signOut('suspended');
      else if (result.kind === 'missing') await signOut('noProfile');
      // transient errors are ignored; the next check retries
    };
    const interval = setInterval(revalidate, REVALIDATE_INTERVAL_MS);
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('focus', revalidate);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('focus', revalidate);
    };
  }, [userId, profileReady, signOut]);

  const signIn = useCallback(async (username: string, password: string, captchaToken?: string) => {
    setNotice(null);
    return signInWithUsername(normalizeUsername(username), password, captchaToken);
  }, []);

  const updateLocale = useCallback(
    async (next: Locale) => {
      const previous = locale;
      setLocale(next);
      if (!userId) return true;
      const { error } = await getSupabase()
        .from('profiles')
        .update({ preferred_locale: next })
        .eq('id', userId);
      if (error) {
        setLocale(previous);
        return false;
      }
      setEntry((e) =>
        e?.profile ? { ...e, profile: { ...e.profile, preferred_locale: next } } : e,
      );
      return true;
    },
    [locale, setLocale, userId],
  );

  const status: AuthStatus = !initialized
    ? 'loading'
    : !session
      ? 'signedOut'
      : profile
        ? 'signedIn'
        : entry?.userId === userId && entry.failed
          ? 'error'
          : 'loading';

  const value = useMemo<AuthValue>(
    () => ({
      status,
      session,
      profile,
      notice,
      clearNotice: () => setNotice(null),
      signIn,
      signOut,
      retry: () => {
        setEntry(null);
        setRetryToken((n) => n + 1);
      },
      updateLocale,
    }),
    [status, session, profile, notice, signIn, signOut, updateLocale],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
