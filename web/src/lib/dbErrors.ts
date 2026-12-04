import type { MessageKey } from '../i18n/translate';

/** A PostgREST / Postgres error as returned by supabase-js. */
export interface DbError {
  code?: string;
  message?: string;
}

/**
 * Maps database errors to user-facing messages. The database is the authority: these
 * messages only explain a refusal that RLS, a grant, a constraint or a trigger already made.
 */
export function dbErrorKey(error: DbError | null | undefined): MessageKey {
  if (!error) return 'admin.errors.generic';
  const code = error.code ?? '';
  const msg = error.message ?? '';
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'auth.errors.network';
  switch (code) {
    case '23505':
      return 'admin.errors.duplicate';
    case '42501':
      return /own role/i.test(msg) ? 'admin.errors.selfChange' : 'admin.errors.forbidden';
    case '23503':
      return /template/i.test(msg) ? 'admin.errors.templateNotLinked' : 'admin.errors.inUse';
    case 'P0002':
      return 'admin.errors.notFound';
    case '23514':
      if (/last active administrator/i.test(msg)) return 'admin.errors.lastAdmin';
      if (/needs at least one assigned condominium/i.test(msg))
        return 'admin.errors.assignmentsRequired';
      if (/inactive condominium/i.test(msg)) return 'admin.errors.inactiveCondominium';
      if (/active environment/i.test(msg)) return 'admin.errors.inactiveEnvironment';
      if (/template is inactive|inactive template/i.test(msg))
        return 'admin.errors.inactiveTemplate';
      if (/did not change/i.test(msg)) return 'admin.errors.noChanges';
      if (/choose whether/i.test(msg)) return 'admin.errors.applyModeRequired';
      return 'admin.errors.invalid';
    default:
      return 'admin.errors.generic';
  }
}
