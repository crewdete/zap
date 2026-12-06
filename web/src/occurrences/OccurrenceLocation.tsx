import { useI18n } from '../i18n/I18nProvider';
import { getSupabase } from '../lib/supabase';
import { unwrap } from '../lib/useLoad';
import {
  OCCURRENCE_LOCATION_COLUMNS,
  locationLabel,
  resolveLocation,
  type OccurrenceLocation,
  type ResolvedLocation,
} from '../lib/location';
import type { ManifestationRow } from '../lib/occurrences';
import type { Translate } from '../lib/structure';

/**
 * Location of occurrences (docs/OCCURRENCE_WORKFLOW.md § 2a). The interface shows ONE location:
 * the current one (LEVEL → ENVIRONMENT, following the live structure). The original submission
 * snapshot is kept unchanged in the database and in the occurrence_locations view, but is not
 * displayed.
 */

export async function loadOccurrenceLocations(
  ids: readonly string[],
): Promise<Map<string, OccurrenceLocation>> {
  const map = new Map<string, OccurrenceLocation>();
  if (!ids.length) return map;
  const { data, error } = await getSupabase()
    .from('occurrence_locations')
    .select(OCCURRENCE_LOCATION_COLUMNS)
    .in('occurrence_id', ids as string[]);
  for (const row of unwrap({ data, error }) as unknown as OccurrenceLocation[]) {
    map.set(row.occurrence_id, row);
  }
  return map;
}

/** Resolved location, falling back to the snapshot alone if the view row is unavailable. */
export function placeOf(
  t: Translate,
  loc: OccurrenceLocation | undefined,
  m: ManifestationRow | null | undefined,
): ResolvedLocation {
  if (loc) return resolveLocation(t, loc);
  const original = locationLabel(
    t,
    m?.level_kind ? { kind: m.level_kind, number: m.level_number, name: m.level_name } : null,
    m?.environment_name ?? '',
  );
  return { current: original, original, changed: false, inactive: false };
}

/** Card line: the current location only (the original stays recorded in the database). */
export function CardPlace({ place }: { place: ResolvedLocation }) {
  return (
    <span className="occ-card__place" data-testid="occ-card-place">
      <span data-testid="occ-place-current">{place.current}</span>
    </span>
  );
}

/** Detail row: one LOCAL row with the current location. */
export function DetailPlaceRows({ place }: { place: ResolvedLocation }) {
  const { t } = useI18n();
  return (
    <div data-testid="occ-location-single">
      <dt>{t('location.single')}</dt>
      <dd>
        {place.current}
        {place.inactive && <span className="text-tertiary"> · {t('location.envInactive')}</span>}
      </dd>
    </div>
  );
}
