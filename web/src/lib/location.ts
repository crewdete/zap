import { levelLabel, type LevelKind, type Translate } from './structure';

/**
 * One location format for the whole application (docs/CONDOMINIUM_MANAGEMENT.md § 4):
 * "PARENT LEVEL → ENVIRONMENT", e.g. "TÉRREO → HALL", "GARAGEM -1 → CIRCULAÇÃO",
 * "ÁREA DE LAZER — COBERTURA → PISCINA". A child is never shown without its parent, so two
 * HALLs on different levels are never confused.
 */

export const LOCATION_SEPARATOR = ' → ';

export interface LevelRef {
  kind: LevelKind;
  number: number | null;
  name: string | null;
}

export function locationLabel(t: Translate, level: LevelRef | null, environment: string): string {
  if (!level) return environment;
  return `${levelLabel(t, level.kind, level.number, level.name)}${LOCATION_SEPARATOR}${environment}`;
}

/** Row of the occurrence_locations view (original snapshot vs current structure). */
export interface OccurrenceLocation {
  occurrence_id: string;
  original_environment_name: string;
  original_level_kind: LevelKind | null;
  original_level_number: number | null;
  original_level_name: string | null;
  current_environment_name: string;
  current_environment_active: boolean;
  current_level_kind: LevelKind | null;
  current_level_number: number | null;
  current_level_name: string | null;
  location_changed: boolean;
  /** Submitted through the condominium's Master QR Code (BR-114): no environment; the names
   *  above carry the condominium's name. */
  condominium_level?: boolean;
}

export const OCCURRENCE_LOCATION_COLUMNS =
  'occurrence_id, original_environment_name, original_level_kind, original_level_number, ' +
  'original_level_name, current_environment_name, current_environment_active, current_level_kind, ' +
  'current_level_number, current_level_name, location_changed, condominium_level';

export interface ResolvedLocation {
  /** Where to go now. */
  current: string;
  /** Where the resident was when submitting (immutable). */
  original: string;
  changed: boolean;
  /** The environment was deactivated after the submission. */
  inactive: boolean;
}

export function resolveLocation(t: Translate, loc: OccurrenceLocation): ResolvedLocation {
  if (loc.condominium_level) {
    // The condominium itself (Master QR Code): its current name, never "level removed".
    return {
      current: loc.current_environment_name,
      original: loc.original_environment_name,
      changed: false,
      inactive: false,
    };
  }
  const original = locationLabel(
    t,
    loc.original_level_kind
      ? {
          kind: loc.original_level_kind,
          number: loc.original_level_number,
          name: loc.original_level_name,
        }
      : null,
    loc.original_environment_name,
  );
  const current = loc.current_level_kind
    ? locationLabel(
        t,
        {
          kind: loc.current_level_kind,
          number: loc.current_level_number,
          name: loc.current_level_name,
        },
        loc.current_environment_name,
      )
    : `${loc.current_environment_name} (${t('location.levelRemoved')})`;
  return {
    current,
    original,
    changed: loc.location_changed,
    inactive: !loc.current_environment_active,
  };
}
