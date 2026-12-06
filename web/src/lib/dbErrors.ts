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
      return /level with active environments/i.test(msg)
        ? 'admin.structure.errorLevelInUse'
        : 'admin.errors.inUse';
    case '23502':
      return 'admin.environments.levelRequired';
    case 'ZP409':
      return 'admin.structure.errorConflict';
    case 'P0002':
      return 'admin.errors.notFound';
    case '23514':
      if (/last active administrator/i.test(msg)) return 'admin.errors.lastAdmin';
      if (/needs at least one assigned condominium/i.test(msg))
        return 'admin.errors.assignmentsRequired';
      if (/inactive condominium/i.test(msg)) return 'admin.errors.inactiveCondominium';
      if (/active environment/i.test(msg)) return 'admin.errors.inactiveEnvironment';
      if (/cannot also hold individual assignments/i.test(msg)) return 'admin.errors.scopeConflict';
      if (/exactly one TÉRREO/i.test(msg)) return 'admin.structure.errorGround';
      if (/floors must be above/i.test(msg)) return 'admin.structure.errorFloorBelow';
      if (/garage cannot be above|garages must be below/i.test(msg))
        return 'admin.structure.errorGarageAbove';
      if (/leisure areas are not part/i.test(msg)) return 'admin.structure.errorLeisureSection';
      if (/leisure area needs a name/i.test(msg)) return 'admin.structure.errorLeisureName';
      if (/level is archived/i.test(msg)) return 'admin.structure.errorLevelArchived';
      return 'admin.errors.invalid';
    default:
      return 'admin.errors.generic';
  }
}
