import type { LevelKind, Translate } from './structure';
import { resolveLocation, type ResolvedLocation } from './location';

/**
 * Compliments (BR-107): resident feedback shown in its own read-only section (Elogios).
 * They are manifestations without workflow: no status, assignee, history or actions.
 * Rows come from the public.compliments view (RLS of manifestations: the caller's condominiums).
 */
export interface ComplimentRow {
  id: string;
  protocol: string;
  condominium_id: string;
  condominium_name: string;
  environment_id: string;
  submitted_at: string;
  observation: string | null;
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
  attachment_count: number;
}

export const COMPLIMENT_COLUMNS =
  'id, protocol, condominium_id, condominium_name, environment_id, submitted_at, observation, ' +
  'original_environment_name, original_level_kind, original_level_number, original_level_name, ' +
  'current_environment_name, current_environment_active, current_level_kind, current_level_number, ' +
  'current_level_name, location_changed, attachment_count';

/** Current location (LEVEL → ENVIRONMENT), the same format as occurrences. */
export function complimentPlace(t: Translate, c: ComplimentRow): ResolvedLocation {
  return resolveLocation(t, { ...c, occurrence_id: c.id });
}

export interface ComplimentFolder {
  condominiumId: string;
  name: string;
  items: ComplimentRow[];
}

/** One folder per condominium with compliments, by name; newest compliment first inside. */
export function groupByCondominium(rows: readonly ComplimentRow[]): ComplimentFolder[] {
  const map = new Map<string, ComplimentFolder>();
  for (const r of rows) {
    let f = map.get(r.condominium_id);
    if (!f) {
      f = { condominiumId: r.condominium_id, name: r.condominium_name, items: [] };
      map.set(r.condominium_id, f);
    }
    f.items.push(r);
  }
  const folders = [...map.values()];
  for (const f of folders) f.items.sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
  return folders.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
