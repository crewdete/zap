import { FunctionsHttpError } from '@supabase/supabase-js';
import type { MessageKey } from '../i18n/translate';
import type { AppRole, CondominiumScope } from '../auth/types';
import { getSupabase } from './supabase';

/**
 * Client for the `admin-users` Edge Function (supabase/functions/admin-users). The browser
 * sends only the signed-in administrator's own session token; Auth administrator rights stay
 * inside the function (docs/STAFF_ADMINISTRATION.md).
 */

export type StaffStatus = 'active' | 'suspended' | 'deactivated';

export type AdminUsersRequest =
  | {
      action: 'create_account';
      username: string;
      full_name: string;
      phone?: string | null;
      role: AppRole;
      condominium_scope: CondominiumScope;
      condominium_ids: string[];
      locale?: 'pt-BR' | 'en' | 'es';
    }
  | { action: 'reset_password'; user_id: string }
  | { action: 'set_status'; user_id: string; status: StaffStatus; reason?: string | null }
  | { action: 'delete_account'; user_id: string; confirm: string }
  | { action: 'delete_condominium'; condominium_id: string; confirm: string };

const CODE_MESSAGES: Record<string, MessageKey> = {
  forbidden: 'admin.errors.forbidden',
  unauthorized: 'auth.reasons.sessionExpired',
  duplicate: 'admin.errors.duplicate',
  username_exists: 'admin.errors.usernameExists',
  invalid_username: 'auth.errors.usernameInvalid',
  self: 'admin.errors.selfPassword',
  assignments_required: 'admin.errors.assignmentsRequired',
  last_admin: 'admin.errors.lastAdmin',
  self_delete: 'admin.delete.selfError',
  confirmation_mismatch: 'admin.delete.mismatch',
  not_found: 'admin.errors.notFound',
  invalid: 'admin.errors.invalid',
};

export type AdminUsersResult<T> = { ok: true; data: T } | { ok: false; error: MessageKey };

export async function callAdminUsers<T = Record<string, unknown>>(
  body: AdminUsersRequest,
): Promise<AdminUsersResult<T>> {
  const { data, error } = await getSupabase().functions.invoke<T>('admin-users', { body });
  if (!error) return { ok: true, data: data as T };
  if (error instanceof FunctionsHttpError) {
    let code = '';
    let status = 0;
    try {
      const res = error.context as Response;
      status = res.status;
      const json = (await res.json()) as { error?: { code?: string; message?: string } };
      code = json.error?.code ?? '';
      if (code === 'forbidden' && /own role/i.test(json.error?.message ?? ''))
        return { ok: false, error: 'admin.errors.selfChange' };
    } catch {
      /* non-JSON body */
    }
    if (status === 429) return { ok: false, error: 'auth.errors.rateLimited' };
    return { ok: false, error: CODE_MESSAGES[code] ?? 'admin.errors.generic' };
  }
  return { ok: false, error: 'auth.errors.network' };
}
