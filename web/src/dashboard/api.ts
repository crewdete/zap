import type { Profile } from '../auth/types';
import type { LevelKind } from '../lib/structure';
import type { CategoryCode } from '../lib/categories';
import { getSupabase } from '../lib/supabase';
import { unwrap } from '../lib/useLoad';

/**
 * Supervision dashboard (Phase 06, docs/DASHBOARD.md). Every number comes from the database
 * functions `dashboard_summary` / `dashboard_filter_options`, which aggregate on the server,
 * run with the caller's rights (RLS) and refuse anyone but ADM and coordinators with TODOS.
 */

/** Mirrors public.dashboard_can_view() to decide what to show; the server decides access. */
export function canViewDashboard(profile: Pick<Profile, 'role' | 'condominium_scope'>): boolean {
  return (
    profile.role === 'admin' ||
    (profile.role === 'coordinator' && profile.condominium_scope === 'all')
  );
}

export const STATUS_FILTERS = [
  'open',
  'closed',
  'awaiting_ack',
  'awaiting_field',
  'awaiting_validation',
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export interface DashboardFilters {
  from: string; // ISO timestamp, inclusive
  to: string; // ISO timestamp, exclusive
  condominium: string | null;
  environment: string | null;
  category: CategoryCode | null;
  supervisor: string | null;
  coordinator: string | null;
  status: StatusFilter | null;
}

export interface Duration {
  avg: number | null;
  median: number | null;
  n: number;
}

export interface DashboardSummary {
  period: { from: string; to: string; time_zone: string; bucket: 'day' | 'week' };
  generated_at: string;
  totals: {
    manifestations: number;
    open: number;
    closed: number;
    awaiting_ack: number;
    awaiting_field: number;
    awaiting_validation: number;
    reopened: number;
  };
  times: {
    to_assume: Duration;
    to_ack: Duration;
    to_completion: Duration;
    execution: Duration;
    awaiting_validation: Duration;
  };
  open_age: { lt_1d: number; d1_3: number; d3_7: number; gt_7d: number; oldest: number | null };
  waiting_validation: { count: number; avg: number | null; oldest: number | null };
  by_category: { category: CategoryCode; total: number; open: number; closed: number }[];
  by_environment: {
    /** NULL: the condominium-level row (Master QR Code submissions, BR-114). */
    environment_id: string | null;
    environment: string;
    condominium_level?: boolean;
    condominium: string;
    condominium_id: string;
    /** Current parent level of the environment (Phase 08). */
    level_kind: LevelKind | null;
    level_number: number | null;
    level_name: string | null;
    total: number;
    open: number;
    cleaning_reinforcement: number;
    caretaking_attention: number;
    improvement_suggestion: number;
    compliment: number;
    last_at: string;
  }[];
  by_supervisor: {
    id: string;
    name: string | null;
    assumed: number;
    in_progress: number;
    completed: number;
    reopened: number;
    avg_assume: number | null;
    n_assume: number;
    avg_execution: number | null;
    n_execution: number;
  }[];
  by_coordinator: {
    id: string;
    name: string | null;
    acknowledged: number;
    monitoring: number;
    validated: number;
    reopened: number;
    avg_ack: number | null;
    n_ack: number;
    avg_validation: number | null;
    n_validation: number;
  }[];
  volume: { bucket: string; received: number; closed: number }[];
}

export interface FilterOptions {
  condominiums: { id: string; name: string; active: boolean }[];
  environments: {
    id: string;
    name: string;
    condominium_id: string;
    active: boolean;
    level_kind: LevelKind | null;
    level_number: number | null;
    level_name: string | null;
  }[];
  supervisors: { id: string; name: string }[];
  coordinators: { id: string; name: string }[];
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

export async function fetchFilterOptions(): Promise<FilterOptions> {
  return unwrap(await getSupabase().rpc('dashboard_filter_options')) as FilterOptions;
}

export async function fetchSummary(f: DashboardFilters): Promise<DashboardSummary> {
  const result = await getSupabase().rpc('dashboard_summary', {
    p_from: f.from,
    p_to: f.to,
    p_condominium_id: f.condominium,
    p_environment_id: f.environment,
    p_category: f.category,
    p_supervisor_id: f.supervisor,
    p_coordinator_id: f.coordinator,
    p_status: f.status,
    p_time_zone: browserTimeZone(),
  });
  return unwrap(result) as DashboardSummary;
}

/** Period presets in days; the period always ends at the start of tomorrow (local time). */
export const PERIOD_PRESETS = [7, 30, 90, 365] as const;

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function presetRange(days: number, now = new Date()): { from: string; to: string } {
  const to = startOfDay(now);
  to.setDate(to.getDate() + 1);
  const from = new Date(to);
  from.setDate(from.getDate() - days);
  return { from: from.toISOString(), to: to.toISOString() };
}

/** yyyy-mm-dd (local) ⇄ ISO timestamps; the custom end date is inclusive in the UI. */
export function toDateInput(iso: string, inclusiveEnd = false): string {
  const d = new Date(iso);
  if (inclusiveEnd) d.setDate(d.getDate() - 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromDateInput(value: string, inclusiveEnd = false): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  if (inclusiveEnd) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

/** Seconds → parts for display ("2 h 15 min", "3 d 4 h"). */
export function durationParts(seconds: number): { d: number; h: number; m: number } {
  const total = Math.max(0, Math.round(seconds / 60));
  return { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60), m: total % 60 };
}
