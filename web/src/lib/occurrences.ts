import type { AppRole } from '../auth/types';
import type { CategoryCode } from './categories';

/**
 * Occurrence workflow (docs/BUSINESS_RULES.md § 4). The DATABASE decides every action
 * (occurrence_* functions); `allowedActions` only chooses which buttons to show, with the
 * same rules, so a refused call is the exception rather than the norm.
 */

export type SupervisorStatus =
  'notified' | 'acknowledged' | 'assumed' | 'in_execution' | 'completed';
export type CoordinatorStatus = 'notified' | 'acknowledged' | 'monitoring' | 'completion_validated';

/** Official labels, displayed exactly in every language (BUSINESS_RULES § 4.2). */
export const SUPERVISOR_LABEL: Record<SupervisorStatus, string> = {
  notified: 'NOTIFICADO',
  acknowledged: 'CIENTE', // compliments only (BR-102)
  assumed: 'ASSUMIDO',
  in_execution: 'EXECUÇÃO',
  completed: 'CONCLUÍDO',
};
export const COORDINATOR_LABEL: Record<CoordinatorStatus, string> = {
  notified: 'NOTIFICADO',
  acknowledged: 'CIENTE',
  monitoring: 'MONITORAMENTO',
  completion_validated: 'CONCLUSÃO VALIDADA',
};
export const CLOSED_LABEL = 'OCORRÊNCIA ENCERRADA!';

/** DESIGN_SYSTEM § 4.1: waiting = orange, taken = neutral, ongoing = blue, final = green. */
export function statusTone(status: SupervisorStatus | CoordinatorStatus): string {
  switch (status) {
    case 'notified':
      return 'badge badge--orange';
    case 'assumed':
    case 'acknowledged':
      return 'badge';
    case 'in_execution':
    case 'monitoring':
      return 'badge badge--blue';
    default:
      return 'badge badge--green';
  }
}

export interface OccurrenceRow {
  id: string;
  condominium_id: string;
  environment_id: string;
  manifestation_id: string;
  protocol: string;
  category: CategoryCode;
  supervisor_status: SupervisorStatus;
  coordinator_status: CoordinatorStatus;
  assigned_to: string | null;
  cycle: number;
  opened_at: string;
  closed_at: string | null;
  last_event_at: string;
}

export const OCCURRENCE_COLUMNS =
  'id, condominium_id, environment_id, manifestation_id, protocol, category, supervisor_status, ' +
  'coordinator_status, assigned_to, cycle, opened_at, closed_at, last_event_at';

export interface ManifestationRow {
  id: string;
  environment_name: string;
  level_kind: 'ground' | 'floor' | 'garage' | 'leisure' | null;
  level_number: number | null;
  level_name: string | null;
  observation: string | null;
  submitted_at: string;
}

export const MANIFESTATION_COLUMNS =
  'id, environment_name, level_kind, level_number, level_name, observation, submitted_at';

export type EventType =
  | 'created'
  | 'supervisor_status'
  | 'coordinator_status'
  | 'observation'
  | 'closed'
  | 'reopened'
  | 'force_completed';

export interface OccurrenceEvent {
  id: number;
  occurrence_id: string;
  cycle: number;
  event_type: EventType;
  flow: 'supervisor' | 'coordinator' | null;
  from_status: string | null;
  to_status: string | null;
  actor_id: string | null;
  actor_role: AppRole | null;
  actor_name: string | null;
  note: string | null;
  created_at: string;
}

export const EVENT_COLUMNS =
  'id, occurrence_id, cycle, event_type, flow, from_status, to_status, actor_id, actor_role, actor_name, note, created_at';

export interface StaffAttachment {
  id: string;
  event_id: number;
  stage: 'execution' | 'completion';
  kind: 'photo' | 'video';
  mime_type: string;
  size_bytes: number;
  /** Null when the uploader's account was permanently deleted (BR-104). */
  uploaded_by_name: string | null;
  created_at: string;
}

export interface ResidentAttachment {
  id: string;
  kind: 'photo' | 'video';
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export function isClosed(o: Pick<OccurrenceRow, 'closed_at'>): boolean {
  return o.closed_at !== null;
}

export type OccurrenceAction =
  | 'assume'
  | 'start_execution'
  | 'complete'
  | 'add_evidence'
  | 'acknowledge'
  | 'monitor'
  | 'validate'
  | 'reopen'
  | 'observe'
  | 'force_complete';

/** A compliment is acknowledged on both flows and nothing more (BR-102). */
export function isCompliment(o: Pick<OccurrenceRow, 'category'>): boolean {
  return o.category === 'compliment';
}

/** Steps of each flow for this occurrence (compliments: NOTIFICADO → CIENTE only). */
export function supervisorSteps(o: Pick<OccurrenceRow, 'category'>): SupervisorStatus[] {
  return isCompliment(o)
    ? ['notified', 'acknowledged']
    : ['notified', 'assumed', 'in_execution', 'completed'];
}
export function coordinatorSteps(o: Pick<OccurrenceRow, 'category'>): CoordinatorStatus[] {
  return isCompliment(o)
    ? ['notified', 'acknowledged']
    : ['notified', 'acknowledged', 'monitoring', 'completion_validated'];
}

/** Buttons for this user and state (mirrors the occurrence_* functions; the database decides). */
export function allowedActions(
  o: Pick<
    OccurrenceRow,
    'supervisor_status' | 'coordinator_status' | 'assigned_to' | 'category' | 'closed_at'
  >,
  user: { id: string; role: AppRole },
): OccurrenceAction[] {
  const out: OccurrenceAction[] = [];
  if (isCompliment(o)) {
    // NOTIFICADO → CIENTE on each side; no execution, monitoring or forced completion.
    if (user.role === 'supervisor' && o.supervisor_status === 'notified') out.push('acknowledge');
    if (user.role === 'coordinator' && o.coordinator_status === 'notified') out.push('acknowledge');
    if (user.role !== 'supervisor') out.push('observe');
    return out;
  }
  if (user.role === 'supervisor') {
    const mine = o.assigned_to === user.id;
    if (o.supervisor_status === 'notified') out.push('assume');
    if (mine && o.supervisor_status === 'assumed') out.push('start_execution');
    if (mine && o.supervisor_status === 'in_execution') out.push('add_evidence', 'complete');
    if (mine) out.push('observe');
  } else if (user.role === 'coordinator') {
    if (o.coordinator_status === 'notified') out.push('acknowledge');
    if (o.coordinator_status === 'acknowledged') out.push('monitor');
    if (o.coordinator_status === 'monitoring' && o.supervisor_status === 'completed') {
      out.push('validate');
    }
    if (o.supervisor_status === 'completed') out.push('reopen');
    out.push('observe');
    if (o.closed_at === null) out.push('force_complete');
  } else {
    // ADM: no step-by-step status control; observations and forced completion (BR-103).
    out.push('observe');
    if (o.closed_at === null) out.push('force_complete');
  }
  return out;
}

/** "Start execution" is visible to the assignee but blocked until the coordinator's CIENTE. */
export function executionBlocked(o: Pick<OccurrenceRow, 'coordinator_status'>): boolean {
  return o.coordinator_status === 'notified';
}

/** Short preview of an observation for cards. */
export function preview(text: string | null, max = 120): string {
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Area prefix of the current user ("/admin" or "/app"). */
export function areaBase(role: AppRole): '/admin' | '/app' {
  return role === 'admin' ? '/admin' : '/app';
}
