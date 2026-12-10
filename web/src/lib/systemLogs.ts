import type { MessageKey } from '../i18n/translate';
import { levelLabel, type LevelKind, type Translate } from './structure';
import { COORDINATOR_LABEL, SUPERVISOR_LABEL } from './occurrences';

/** ADM-only system logs (BR-111), from public.admin_system_logs. Read-only. */
export interface SystemLogRow {
  id: number;
  occurred_at: string;
  category: LogCategory;
  event: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  condominium_id: string | null;
  condominium_name: string | null;
  occurrence_id: string | null;
  protocol: string | null;
  environment_name: string | null;
  level_kind: LevelKind | null;
  level_number: number | null;
  level_name: string | null;
  subject_id: string | null;
  subject_name: string | null;
  details: Record<string, unknown>;
}

export const LOG_CATEGORIES = [
  'manifestation',
  'occurrence',
  'account',
  'condominium',
  'structure',
  'qr_code',
] as const;
export type LogCategory = (typeof LOG_CATEGORIES)[number];

export const LOG_EVENTS = [
  'occurrence_received',
  'compliment_received',
  'suggestion_received',
  'occurrence_assigned',
  'occurrence_reassigned',
  'occurrence_status_changed',
  'occurrence_concluded',
  'occurrence_force_concluded',
  'occurrence_reopened',
  'account_created',
  'account_activated',
  'account_deactivated',
  'account_suspended',
  'account_unsuspended',
  'account_role_changed',
  'account_access_changed',
  'account_renamed',
  'account_deleted',
  'condominium_created',
  'condominium_renamed',
  'condominium_activated',
  'condominium_deactivated',
  'condominium_deleted',
  'structure_changed',
  'environment_created',
  'environment_renamed',
  'environment_archived',
  'environment_reactivated',
  'qr_created',
  'qr_deactivated',
  'qr_reactivated',
  'qr_changed',
] as const;
export type LogEvent = (typeof LOG_EVENTS)[number];

export function logEventKey(event: string): MessageKey {
  return (LOG_EVENTS as readonly string[]).includes(event)
    ? (`logs.events.${event as LogEvent}` as MessageKey)
    : 'logs.events.other';
}

/** "LEVEL → ENVIRONMENT" as recorded when the event happened ('' when not applicable). */
export function logPlace(t: Translate, r: SystemLogRow): string {
  const level = r.level_kind ? levelLabel(t, r.level_kind, r.level_number, r.level_name) : null;
  return [level, r.environment_name].filter(Boolean).join(' → ');
}

/** "ASSUMIDO → EXECUÇÃO" with the official status labels ('' when not a status change). */
export function logTransition(r: Pick<SystemLogRow, 'details'>): string {
  const d = r.details;
  if (typeof d.to !== 'string') return '';
  const labels: Record<string, string> =
    d.flow === 'coordinator' ? COORDINATOR_LABEL : SUPERVISOR_LABEL;
  const label = (v: unknown) => (typeof v === 'string' ? (labels[v] ?? v) : '');
  return [label(d.from), label(d.to)].filter(Boolean).join(' → ');
}
