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
 * Original vs current location of occurrences (docs/OCCURRENCE_WORKFLOW.md § "Location").
 * The original is the immutable submission snapshot; the current one follows the structure.
 * Both are shown only when they differ, so field staff always see where to go now.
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

/** Card line: the current location; the original below it when it differs. */
export function CardPlace({ place }: { place: ResolvedLocation }) {
  const { t } = useI18n();
  return (
    <span className="occ-card__place" data-testid="occ-card-place" data-changed={place.changed}>
      <span data-testid="occ-place-current">{place.current}</span>
      {place.changed && (
        <span className="occ-card__place-original" data-testid="occ-place-original">
          <span className="badge badge--orange">{t('location.changedBadge')}</span>{' '}
          {t('location.originalShort', { place: place.original })}
        </span>
      )}
    </span>
  );
}

/** Detail rows: LOCAL when unchanged; LOCAL ATUAL + LOCAL ORIGINAL when it changed. */
export function DetailPlaceRows({ place }: { place: ResolvedLocation }) {
  const { t } = useI18n();
  if (!place.changed) {
    return (
      <div data-testid="occ-location-single">
        <dt>{t('location.single')}</dt>
        <dd>{place.current}</dd>
      </div>
    );
  }
  return (
    <>
      <div className="occ-location occ-location--current" data-testid="occ-location-current">
        <dt>{t('location.current')}</dt>
        <dd>
          <strong>{place.current}</strong>
          {place.inactive && <span className="text-tertiary"> · {t('location.envInactive')}</span>}
        </dd>
      </div>
      <div className="occ-location" data-testid="occ-location-original">
        <dt>{t('location.original')}</dt>
        <dd>{place.original}</dd>
      </div>
    </>
  );
}
