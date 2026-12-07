/**
 * admin-users — staff account operations that need Supabase Auth administrator rights.
 * See docs/STAFF_ADMINISTRATION.md.
 *
 * Security model
 *  - The caller's JWT is validated by Supabase Auth (GET /auth/v1/user: signature, expiry and
 *    a live session), then the caller's profile is read through RLS with that same JWT: only an
 *    active, non-suspended administrator may continue.
 *  - Every database change is made with the CALLER's JWT through SECURITY INVOKER RPCs, so RLS,
 *    column grants and guard triggers apply and the audit log names the administrator.
 *  - The service-role key is used only for the Auth admin API (invite, email change, ban/unban,
 *    rollback of a failed invite). It is provided by the platform and never leaves this function.
 *  - No third-party imports.
 *
 * Actions (POST JSON): invite | update_email | set_status | resend_access_email
 */

import { monitored } from '../_shared/monitor.ts';
import { withCors } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = serviceKey();

const CORS = {
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const BAN_FOREVER = '876000h'; // ~100 years; lifted explicitly on reactivation
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = ['admin', 'coordinator', 'supervisor'] as const;
const SCOPES = ['all', 'assigned'] as const;
const STATUSES = ['active', 'suspended', 'deactivated'] as const;
const LOCALES = ['pt-BR', 'en', 'es'] as const;

type Json = Record<string, unknown>;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
    return keys.default ?? Object.values(keys)[0] ?? '';
  } catch {
    return '';
  }
}

function reply(status: number, body: Json): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

async function call(path: string, init: RequestInit & { token?: string; service?: boolean }) {
  const key = init.service ? SERVICE_KEY : ANON_KEY;
  const headers = new Headers(init.headers);
  headers.set('apikey', key);
  headers.set('Authorization', `Bearer ${init.service ? SERVICE_KEY : init.token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${SUPABASE_URL}${path}`, { ...init, headers });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data: data as Json | Json[] | null };
}

/** Maps a PostgREST/Postgres error to a stable code the UI can translate. */
function dbError(result: { status: number; data: unknown }): HttpError {
  const d = (result.data ?? {}) as Json;
  const pg = String(d.code ?? '');
  const message = String(d.message ?? 'Database error');
  if (pg === '42501') return new HttpError(403, 'forbidden', message);
  if (pg === '23505') return new HttpError(409, 'duplicate', message);
  if (pg === '23514' && /condominium/i.test(message)) return new HttpError(422, 'assignments_required', message);
  if (pg === '23514' && /last active administrator/i.test(message)) return new HttpError(422, 'last_admin', message);
  if (pg === '23514') return new HttpError(422, 'invalid', message);
  if (pg === 'P0002') return new HttpError(404, 'not_found', message);
  return new HttpError(400, 'database_error', message);
}

async function requireAdmin(req: Request): Promise<{ token: string; userId: string }> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'unauthorized', 'Missing access token.');
  const user = await call('/auth/v1/user', { method: 'GET', token });
  const userId = (user.data as Json | null)?.id;
  if (!user.ok || typeof userId !== 'string') throw new HttpError(401, 'unauthorized', 'Invalid session.');
  const profile = await call(
    `/rest/v1/profiles?id=eq.${userId}&select=role,is_active,suspended_at`,
    { method: 'GET', token },
  );
  const row = Array.isArray(profile.data) ? profile.data[0] : null;
  if (!row || row.role !== 'admin' || row.is_active !== true || row.suspended_at !== null) {
    throw new HttpError(403, 'forbidden', 'Administrators only.');
  }
  return { token, userId };
}

function str(body: Json, key: string, max: number, required = true): string | null {
  const v = body[key];
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
    if (required) throw new HttpError(422, 'invalid', `${key} is required.`);
    return null;
  }
  if (typeof v !== 'string' || v.length > max) throw new HttpError(422, 'invalid', `${key} is invalid.`);
  return v.trim();
}

function uuid(body: Json, key: string): string {
  const v = body[key];
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(422, 'invalid', `${key} is invalid.`);
  return v;
}

function email(body: Json): string {
  const v = str(body, 'email', 320)!.toLowerCase();
  if (!EMAIL.test(v)) throw new HttpError(422, 'invalid_email', 'email is invalid.');
  return v;
}

function oneOf<T extends string>(body: Json, key: string, values: readonly T[], required = true): T | null {
  const v = body[key];
  if ((v === undefined || v === null) && !required) return null;
  if (typeof v !== 'string' || !values.includes(v as T)) {
    throw new HttpError(422, 'invalid', `${key} is invalid.`);
  }
  return v as T;
}

function redirectTo(body: Json): string | null {
  const v = body.redirect_to;
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null; // Auth also validates it against the configured redirect allow-list
  }
}

async function authUser(id: string) {
  const res = await call(`/auth/v1/admin/users/${id}`, { method: 'GET', service: true });
  if (!res.ok) throw new HttpError(404, 'not_found', 'User not found.');
  return res.data as Json;
}

async function invite(addr: string, redirect: string | null) {
  const q = redirect ? `?redirect_to=${encodeURIComponent(redirect)}` : '';
  return call(`/auth/v1/invite${q}`, {
    method: 'POST',
    service: true,
    body: JSON.stringify({ email: addr }),
  });
}

// ------------------------------------------------------------------- actions --

async function actionInvite(body: Json, token: string) {
  const addr = email(body);
  const fullName = str(body, 'full_name', 200)!;
  const phone = str(body, 'phone', 40, false);
  const role = oneOf(body, 'role', ROLES)!;
  const scope = oneOf(body, 'condominium_scope', SCOPES, false);
  // Language of the e-mails and of the app for the new person (Phase 10); pt-BR by default.
  const locale = oneOf(body, 'locale', LOCALES, false) ?? 'pt-BR';
  const ids = Array.isArray(body.condominium_ids) ? body.condominium_ids : [];
  if (!ids.every((i) => typeof i === 'string' && UUID.test(i))) {
    throw new HttpError(422, 'invalid', 'condominium_ids is invalid.');
  }

  // 1. Create the Auth account silently (no password, unconfirmed, no email yet).
  const createdUser = await call('/auth/v1/admin/users', {
    method: 'POST',
    service: true,
    body: JSON.stringify({ email: addr, email_confirm: false, user_metadata: { locale } }),
  });
  const user = createdUser.data as Json | null;
  if (!createdUser.ok || typeof user?.id !== 'string') {
    const code = String(user?.error_code ?? user?.code ?? '');
    if (createdUser.status === 422 || code === 'email_exists') {
      throw new HttpError(409, 'email_exists', 'An account with this email already exists.');
    }
    throw new HttpError(502, 'auth_error', 'Could not create the account.');
  }

  // 2. Profile + assignments in one transaction, as the administrator (RLS, audit).
  const created = await call('/rest/v1/rpc/admin_create_staff_profile', {
    method: 'POST',
    token,
    body: JSON.stringify({
      p_user_id: user.id,
      p_full_name: fullName,
      p_email: addr,
      p_phone: phone,
      p_role: role,
      p_scope: scope,
      p_condominium_ids: ids,
    }),
  });
  if (!created.ok) {
    // Roll back the Auth account so no account exists without a profile; nothing was emailed.
    await call(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE', service: true });
    throw dbError(created);
  }

  // 2b. The profile's language (users may only change their own; this trusted server step
  //     sets the initial value chosen by the administrator). A trigger mirrors it into the
  //     Auth metadata the e-mail templates read (migration 20261210100200).
  if (locale !== 'pt-BR') {
    await call(`/rest/v1/profiles?id=eq.${user.id}`, {
      method: 'PATCH',
      service: true,
      body: JSON.stringify({ preferred_locale: locale }),
    });
  }

  // 3. Only now send the invitation email (the person chooses their own password).
  const invited = await invite(addr, redirectTo(body));
  if (!invited.ok) {
    // The account exists and is valid; the administrator can resend the invitation.
    return { user_id: user.id, invitation_sent: false };
  }
  return { user_id: user.id, invitation_sent: true };
}

async function actionUpdateEmail(body: Json, token: string) {
  const id = uuid(body, 'user_id');
  const addr = email(body);
  const before = await authUser(id);
  const changed = await call(`/auth/v1/admin/users/${id}`, {
    method: 'PUT',
    service: true,
    body: JSON.stringify({ email: addr, email_confirm: true }),
  });
  if (!changed.ok) {
    if (changed.status === 422) throw new HttpError(409, 'email_exists', 'Email already in use.');
    throw new HttpError(502, 'auth_error', 'Could not change the email.');
  }
  const profile = await call(`/rest/v1/profiles?id=eq.${id}`, {
    method: 'PATCH',
    token,
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ email: addr }),
  });
  if (!profile.ok || !Array.isArray(profile.data) || profile.data.length !== 1) {
    await call(`/auth/v1/admin/users/${id}`, {
      method: 'PUT',
      service: true,
      body: JSON.stringify({ email: before.email, email_confirm: true }),
    });
    throw profile.ok ? new HttpError(404, 'not_found', 'Staff member not found.') : dbError(profile);
  }
  return { user_id: id };
}

async function actionSetStatus(body: Json, token: string) {
  const id = uuid(body, 'user_id');
  const status = oneOf(body, 'status', STATUSES)!;
  const reason = str(body, 'reason', 500, status === 'suspended');

  // 1. Database: status change; blocking deletes every Auth session in the same transaction,
  //    which immediately invalidates all tokens already issued (RLS session check).
  const updated = await call('/rest/v1/rpc/admin_set_staff_status', {
    method: 'POST',
    token,
    body: JSON.stringify({ p_user_id: id, p_status: status, p_reason: reason }),
  });
  if (!updated.ok) throw dbError(updated);

  // 2. Auth: refuse new sign-ins while blocked.
  const ban = await call(`/auth/v1/admin/users/${id}`, {
    method: 'PUT',
    service: true,
    body: JSON.stringify({ ban_duration: status === 'active' ? 'none' : BAN_FOREVER }),
  });
  // Access is already revoked by step 1 even if the ban could not be applied.
  return { user_id: id, status, sign_in_blocked: status !== 'active' && ban.ok, auth_updated: ban.ok };
}

async function actionResend(body: Json, token: string) {
  const id = uuid(body, 'user_id');
  const profile = await call(`/rest/v1/profiles?id=eq.${id}&select=email,is_active,suspended_at`, {
    method: 'GET',
    token,
  });
  const row = Array.isArray(profile.data) ? profile.data[0] : null;
  if (!row) throw new HttpError(404, 'not_found', 'Staff member not found.');
  if (row.is_active !== true || row.suspended_at !== null) {
    throw new HttpError(422, 'blocked_account', 'The account is suspended or deactivated.');
  }
  const user = await authUser(id);
  const redirect = redirectTo(body);
  if (!user.email_confirmed_at) {
    const res = await invite(String(user.email), redirect);
    if (!res.ok) throw new HttpError(res.status === 429 ? 429 : 502, 'auth_error', 'Could not send.');
    return { sent: 'invitation' };
  }
  const q = redirect ? `?redirect_to=${encodeURIComponent(redirect)}` : '';
  const res = await call(`/auth/v1/recover${q}`, {
    method: 'POST',
    service: true,
    body: JSON.stringify({ email: user.email }),
  });
  if (!res.ok) throw new HttpError(res.status === 429 ? 429 : 502, 'auth_error', 'Could not send.');
  return { sent: 'password_reset' };
}

Deno.serve(monitored('admin-users', withCors(CORS, async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: { code: 'method_not_allowed' } });
  try {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
      throw new HttpError(500, 'misconfigured', 'Function environment is incomplete.');
    }
    const { token } = await requireAdmin(req);
    const body = (await req.json().catch(() => null)) as Json | null;
    if (!body || typeof body !== 'object') throw new HttpError(400, 'invalid', 'JSON body required.');
    switch (body.action) {
      case 'invite':
        return reply(200, await actionInvite(body, token));
      case 'update_email':
        return reply(200, await actionUpdateEmail(body, token));
      case 'set_status':
        return reply(200, await actionSetStatus(body, token));
      case 'resend_access_email':
        return reply(200, await actionResend(body, token));
      default:
        throw new HttpError(400, 'unknown_action', 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: { code: e.code, message: e.message } });
    console.error(e);
    return reply(500, { error: { code: 'internal', message: 'Unexpected error.' } });
  }
})));
