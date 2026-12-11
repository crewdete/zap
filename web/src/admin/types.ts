import type { AppRole, CondominiumScope } from '../auth/types';

export interface CondominiumRow {
  id: string;
  name: string;
  address: string | null;
  is_active: boolean;
  archived_at: string | null;
  created_at: string;
}

export interface EnvironmentRow {
  id: string;
  condominium_id: string;
  name: string;
  location: string | null;
  /** Parent structural level (mandatory since Phase 08). */
  level_id: string;
  sort_order: number;
  is_active: boolean;
  archived_at: string | null;
  /** The level's automatic default environment (BR-98). */
  is_default?: boolean;
  /** The default still has its automatic name (never renamed by a user). */
  auto_name?: boolean;
}

export interface StaffRow {
  id: string;
  full_name: string;
  username: string;
  phone: string | null;
  role: AppRole;
  condominium_scope: CondominiumScope;
  is_active: boolean;
  deactivated_at: string | null;
  suspended_at: string | null;
  suspension_reason: string | null;
  sessions_revoked_at: string | null;
  created_at: string;
}

export const STAFF_COLUMNS =
  'id, full_name, username, phone, role, condominium_scope, is_active, deactivated_at, suspended_at, suspension_reason, sessions_revoked_at, created_at';

export interface StaffAuthStatus {
  user_id: string;
  last_sign_in_at: string | null;
  banned_until: string | null;
}

export interface QrCodeRow {
  id: string;
  public_token: string;
  condominium_id: string;
  /** NULL for the condominium's Master QR Code (scope 'condominium', BR-114). */
  environment_id: string | null;
  scope?: 'environment' | 'condominium';
  label: string | null;
  is_active: boolean;
  deactivated_at: string | null;
  deactivation_reason: string | null;
  created_at: string;
}

export type StaffState = 'active' | 'suspended' | 'deactivated';

export function staffState(s: Pick<StaffRow, 'is_active' | 'suspended_at'>): StaffState {
  if (!s.is_active) return 'deactivated';
  return s.suspended_at ? 'suspended' : 'active';
}

export function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
}

export function matches(text: string, query: string): boolean {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return norm(text).includes(norm(query.trim()));
}
