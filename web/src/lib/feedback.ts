import type { LevelKind, Translate } from './structure';
import { resolveLocation, type ResolvedLocation } from './location';
import type { SortOrder } from './viewState';

/**
 * Elogios e Sugestões (BR-107, BR-109): residents' compliments and improvement suggestions,
 * shown in their own read-only section. They are manifestations without workflow: no status,
 * assignee, history or actions. Rows come from the public.feedback view (RLS of
 * manifestations: the caller's condominiums; `unread` is the caller's own read state).
 */
export type FeedbackKind = 'compliment' | 'suggestion';
export type FeedbackFilter = 'all' | FeedbackKind;
export const FEEDBACK_FILTERS: readonly FeedbackFilter[] = ['all', 'compliment', 'suggestion'];

export interface FeedbackRow {
  id: string;
  protocol: string;
  category: 'compliment' | 'improvement_suggestion';
  kind: FeedbackKind;
  condominium_id: string;
  condominium_name: string;
  /** NULL when sent through the condominium's Master QR Code (BR-114). */
  environment_id: string | null;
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
  condominium_level?: boolean;
  attachment_count: number;
  unread: boolean;
}

export const FEEDBACK_COLUMNS =
  'id, protocol, category, kind, condominium_id, condominium_name, environment_id, submitted_at, ' +
  'observation, original_environment_name, original_level_kind, original_level_number, ' +
  'original_level_name, current_environment_name, current_environment_active, current_level_kind, ' +
  'current_level_number, current_level_name, location_changed, condominium_level, attachment_count, unread';

/** Current location (LEVEL → ENVIRONMENT), the same format as occurrences. */
export function feedbackPlace(t: Translate, c: FeedbackRow): ResolvedLocation {
  return resolveLocation(t, { ...c, occurrence_id: c.id });
}

/**
 * Display-only view of the rows: kind filter and order by the original submission date and
 * time (ties by protocol, so the order is stable). Never changes the data.
 */
export function feedbackView<T extends Pick<FeedbackRow, 'kind' | 'submitted_at' | 'protocol'>>(
  rows: readonly T[],
  filter: FeedbackFilter,
  sort: SortOrder,
): T[] {
  const dir = sort === 'oldest' ? 1 : -1;
  return rows
    .filter((r) => filter === 'all' || r.kind === filter)
    .sort(
      (a, b) =>
        dir *
        (Date.parse(a.submitted_at) - Date.parse(b.submitted_at) ||
          a.protocol.localeCompare(b.protocol)),
    );
}
