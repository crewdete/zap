import type { AppRole, Profile } from './types';

/**
 * Client-side route rules. These only decide what the UI shows; every permission
 * is enforced by PostgreSQL RLS / grants (docs/PERMISSIONS_MATRIX.md).
 */
export type Area = 'admin' | 'operations';

const AREA_ROLES: Record<Area, readonly AppRole[]> = {
  admin: ['admin'],
  operations: ['admin', 'coordinator', 'supervisor'],
};

export function canAccessArea(role: AppRole, area: Area): boolean {
  return AREA_ROLES[area].includes(role);
}

/** Landing route after sign-in. */
export function homePathFor(role: AppRole): string {
  return role === 'admin' ? '/admin' : '/app';
}

export function isGeneralCoordinator(
  profile: Pick<Profile, 'role' | 'condominium_scope'>,
): boolean {
  return profile.role === 'coordinator' && profile.condominium_scope === 'all';
}

/** Only same-origin, in-app paths are accepted as post-login redirects (no open redirect). */
export function safeRedirectPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  return value;
}
