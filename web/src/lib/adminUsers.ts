import { FunctionsHttpError } from '@supabase/supabase-js';
import { authRedirectUrl } from './publicUrl';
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
      action: 'invite';
      email: string;
      full_name: string;
      phone?: string | null;
      role: AppRole;
      condominium_scope: CondominiumScope;
      condominium_ids: string[];
      redirect_to: string;
      locale?: 'pt-BR' | 'en' | 'es';
    }
  | { action: 'update_email'; user_id: string; email: string }
  | { action: 'set_status'; user_id: string; status: StaffStatus; reason?: string | null }
  | { action: 'resend_access_email'; user_id: string; redirect_to: string };

const CODE_MESSAGES: Record<string, MessageKey> = {
  forbidden: 'admin.errors.forbidden',
  unauthorized: 'auth.reasons.sessionExpired',
  duplicate: 'admin.errors.duplicate',
  email_exists: 'admin.errors.emailExists',
  invalid_email: 'auth.errors.emailInvalid',
  assignments_required: 'admin.errors.assignmentsRequired',
  last_admin: 'admin.errors.lastAdmin',
  not_found: 'admin.errors.notFound',
  blocked_account: 'admin.errors.blockedAccount',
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

/**
 * Where the invitation / access link lands: the public website's password page (never the
 * desktop app's internal origin — see lib/publicUrl.ts).
 */
export function accessRedirectUrl(): string {
  return authRedirectUrl('/reset-password');
}
