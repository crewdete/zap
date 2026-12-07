import type { Locale } from '../i18n/locales';

/** Mirrors public.app_role. "General coordinator" is NOT a role: it is coordinator + scope 'all'. */
export type AppRole = 'admin' | 'coordinator' | 'supervisor';
export type CondominiumScope = 'all' | 'assigned';

/** The signed-in user's own row from public.profiles (RLS: own row only, or admin). */
export interface Profile {
  id: string;
  full_name: string;
  /** Sign-in name (docs/AUTHENTICATION.md). Accounts have no e-mail. */
  username: string;
  role: AppRole;
  condominium_scope: CondominiumScope;
  is_active: boolean;
  /** Temporary block (BR-53); the database already denies all data while set. */
  suspended_at: string | null;
  preferred_locale: Locale;
}

export const PROFILE_COLUMNS =
  'id, full_name, username, role, condominium_scope, is_active, suspended_at, preferred_locale';
