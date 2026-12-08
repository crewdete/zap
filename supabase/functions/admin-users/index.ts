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
 *  - The service-role key is used only for the Auth admin API (create account, set password,
 *    ban/unban, rollback of a failed creation). It is provided by the platform and never leaves
 *    this function.
 *  - No e-mail is involved (docs/AUTHENTICATION.md): accounts sign in with a username and an
 *    8-digit password generated here. Each Auth user gets a private, random, undeliverable
 *    address (RFC 2606 ".invalid") that is never stored in profiles nor shown to anyone.
 *  - A generated password is returned ONCE in the response (Cache-Control: no-store) and is
 *    never stored or logged; Supabase Auth keeps only its bcrypt hash.
 *  - No third-party imports.
 *
 * Actions (POST JSON): create_account | reset_password | set_status | delete_account |
 *   delete_condominium | purge_storage
 *
 * Permanent deletion (BR-104, BR-105): the database part runs in ONE transaction in
 * admin_delete_staff / admin_delete_condominium (ADM check, typed confirmation, dependent rows,
 * Auth user). Files cannot be removed from SQL, so the transaction queues them; this function
 * then removes them through the Storage API and clears the queue. Anything left (network error)
 * is retried on every later call of this function. Backup archives are never touched.
 */

import { monitored } from '../_shared/monitor.ts';
import { withCors } from '../_shared/cors.ts';
import { generatePassword } from '../_shared/password.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = serviceKey();

const CORS = {
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const BUCKETS = ['manifestation-attachments', 'occurrence-evidence'];
const BAN_FOREVER = '876000h'; // ~100 years; lifted explicitly on reactivation
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const ACCOUNT_DOMAIN = 'accounts.zappro.invalid';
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
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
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
  if (pg === '23505' && /username/i.test(message)) return new HttpError(409, 'username_exists', message);
  if (pg === '23505') return new HttpError(409, 'duplicate', message);
  if (pg === '23514' && /condominium/i.test(message)) return new HttpError(422, 'assignments_required', message);
  if (pg === '23514' && /last active administrator/i.test(message)) return new HttpError(422, 'last_admin', message);
  if (pg === '23514' && /confirmation/i.test(message)) return new HttpError(422, 'confirmation_mismatch', message);
  if (pg === '23514' && /own account/i.test(message)) return new HttpError(422, 'self_delete', message);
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

function username(body: Json): string {
  const v = str(body, 'username', 64)!.toLowerCase();
  if (!USERNAME.test(v)) throw new HttpError(422, 'invalid_username', 'username is invalid.');
  return v;
}

/** Private sign-in address: random, never shown, never deliverable (".invalid", RFC 2606). */
function internalAddress(): string {
  const r = crypto.getRandomValues(new Uint8Array(16));
  return `u-${Array.from(r, (b) => b.toString(16).padStart(2, '0')).join('')}@${ACCOUNT_DOMAIN}`;
}

function oneOf<T extends string>(body: Json, key: string, values: readonly T[], required = true): T | null {
  const v = body[key];
  if ((v === undefined || v === null) && !required) return null;
  if (typeof v !== 'string' || !values.includes(v as T)) {
    throw new HttpError(422, 'invalid', `${key} is invalid.`);
  }
  return v as T;
}

// ------------------------------------------------------------------- actions --

async function actionCreateAccount(body: Json, token: string) {
  const name = username(body);
  const fullName = str(body, 'full_name', 200)!;
  const phone = str(body, 'phone', 40, false);
  const role = oneOf(body, 'role', ROLES)!;
  const scope = oneOf(body, 'condominium_scope', SCOPES, false);
  const locale = oneOf(body, 'locale', LOCALES, false) ?? 'pt-BR';
  const ids = Array.isArray(body.condominium_ids) ? body.condominium_ids : [];
  if (!ids.every((i) => typeof i === 'string' && UUID.test(i))) {
    throw new HttpError(422, 'invalid', 'condominium_ids is invalid.');
  }

  // 0. Clear message for a taken username before anything is created (the unique index in
  //    the database remains the real guarantee).
  const taken = await call(`/rest/v1/profiles?username=eq.${encodeURIComponent(name)}&select=id`, {
    method: 'GET',
    token,
  });
  if (Array.isArray(taken.data) && taken.data.length > 0) {
    throw new HttpError(409, 'username_exists', 'This username is already in use.');
  }

  // 1. Auth account: active at once, with the generated password; no e-mail is ever sent.
  const password = generatePassword();
  let user: Json | null = null;
  for (let attempt = 0; attempt < 3 && !user; attempt++) {
    const created = await call('/auth/v1/admin/users', {
      method: 'POST',
      service: true,
      body: JSON.stringify({
        email: internalAddress(),
        password,
        email_confirm: true,
        user_metadata: { locale },
      }),
    });
    const data = created.data as Json | null;
    if (created.ok && typeof data?.id === 'string') user = data;
    else if (created.status !== 422) throw new HttpError(502, 'auth_error', 'Could not create the account.');
  }
  if (!user) throw new HttpError(502, 'auth_error', 'Could not create the account.');

  // 2. Profile + assignments in one transaction, as the administrator (RLS, audit).
  const profile = await call('/rest/v1/rpc/admin_create_account_profile', {
    method: 'POST',
    token,
    body: JSON.stringify({
      p_user_id: user.id,
      p_full_name: fullName,
      p_username: name,
      p_phone: phone,
      p_role: role,
      p_scope: scope,
      p_condominium_ids: ids,
    }),
  });
  if (!profile.ok) {
    // Roll back so no Auth account exists without a profile.
    await call(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE', service: true });
    throw dbError(profile);
  }

  // 3. The profile's language (users may only change their own; this trusted server step sets
  //    the initial value chosen by the administrator).
  if (locale !== 'pt-BR') {
    await call(`/rest/v1/profiles?id=eq.${user.id}`, {
      method: 'PATCH',
      service: true,
      body: JSON.stringify({ preferred_locale: locale }),
    });
  }

  // Shown once to the administrator; never stored or logged.
  return { user_id: user.id, username: name, password };
}

async function actionResetPassword(body: Json, token: string, callerId: string) {
  const id = uuid(body, 'user_id');
  if (id === callerId) {
    throw new HttpError(422, 'self', 'Another administrator must reset your password.');
  }
  // The target must be a staff account the administrator can see (RLS).
  const profile = await call(`/rest/v1/profiles?id=eq.${id}&select=id,username`, { method: 'GET', token });
  const row = Array.isArray(profile.data) ? profile.data[0] : null;
  if (!row) throw new HttpError(404, 'not_found', 'Staff member not found.');

  const password = generatePassword();
  const changed = await call(`/auth/v1/admin/users/${id}`, {
    method: 'PUT',
    service: true,
    body: JSON.stringify({ password }),
  });
  if (!changed.ok) throw new HttpError(502, 'auth_error', 'Could not set the password.');

  // End every existing session (the old password must not keep anyone signed in) and lift a
  // sign-in lockout, as the administrator (audited).
  const revoked = await call('/rest/v1/rpc/admin_revoke_staff_sessions', {
    method: 'POST',
    token,
    body: JSON.stringify({ p_user_id: id }),
  });
  await call('/rest/v1/rpc/admin_clear_login_lockout', {
    method: 'POST',
    token,
    body: JSON.stringify({ p_user_id: id }),
  });
  return { user_id: id, username: row.username, password, sessions_revoked: revoked.ok };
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

/** Removes queued Storage files (permanent deletions). Returns how many are still pending. */
async function purgeStorage(): Promise<{ removed: number; pending: number }> {
  let removed = 0;
  for (let round = 0; round < 20; round++) {
    const claim = await call('/rest/v1/rpc/storage_purge_claim', {
      method: 'POST',
      service: true,
      body: JSON.stringify({ p_limit: 500 }),
    });
    const rows = (Array.isArray(claim.data) ? claim.data : []) as { id: number; bucket_id: string; name: string }[];
    if (!claim.ok || rows.length === 0) break;
    const done: number[] = [];
    for (const bucket of new Set(rows.map((r) => r.bucket_id))) {
      const batch = rows.filter((r) => r.bucket_id === bucket);
      if (!BUCKETS.includes(bucket)) continue;
      const res = await call(`/storage/v1/object/${bucket}`, {
        method: 'DELETE',
        service: true,
        body: JSON.stringify({ prefixes: batch.map((r) => r.name) }),
      });
      // Deleting a missing object is a success (already gone).
      if (res.ok) done.push(...batch.map((r) => r.id));
    }
    if (done.length === 0) break;
    await call('/rest/v1/rpc/storage_purge_done', {
      method: 'POST',
      service: true,
      body: JSON.stringify({ p_ids: done }),
    });
    removed += done.length;
  }
  const left = await call('/rest/v1/rpc/storage_purge_claim', {
    method: 'POST',
    service: true,
    body: JSON.stringify({ p_limit: 1000 }),
  });
  return { removed, pending: Array.isArray(left.data) ? left.data.length : 0 };
}

async function actionDeleteAccount(body: Json, token: string) {
  const id = uuid(body, 'user_id');
  const confirm = str(body, 'confirm', 200)!;
  const res = await call('/rest/v1/rpc/admin_delete_staff', {
    method: 'POST',
    token,
    body: JSON.stringify({ p_user_id: id, p_confirm: confirm }),
  });
  if (!res.ok) throw dbError(res);
  return { user_id: id, deleted: true, storage: await purgeStorage() };
}

async function actionDeleteCondominium(body: Json, token: string) {
  const id = uuid(body, 'condominium_id');
  const confirm = str(body, 'confirm', 200)!;
  const res = await call('/rest/v1/rpc/admin_delete_condominium', {
    method: 'POST',
    token,
    body: JSON.stringify({ p_condominium_id: id, p_confirm: confirm }),
  });
  if (!res.ok) throw dbError(res);
  return { condominium_id: id, deleted: true, summary: res.data, storage: await purgeStorage() };
}

Deno.serve(monitored('admin-users', withCors(CORS, async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: { code: 'method_not_allowed' } });
  try {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
      throw new HttpError(500, 'misconfigured', 'Function environment is incomplete.');
    }
    const { token, userId } = await requireAdmin(req);
    const body = (await req.json().catch(() => null)) as Json | null;
    if (!body || typeof body !== 'object') throw new HttpError(400, 'invalid', 'JSON body required.');
    switch (body.action) {
      case 'create_account':
        return reply(200, await actionCreateAccount(body, token));
      case 'reset_password':
        return reply(200, await actionResetPassword(body, token, userId));
      case 'set_status':
        return reply(200, await actionSetStatus(body, token));
      case 'delete_account':
        return reply(200, await actionDeleteAccount(body, token));
      case 'delete_condominium':
        return reply(200, await actionDeleteCondominium(body, token));
      case 'purge_storage':
        return reply(200, { storage: await purgeStorage() });
      default:
        throw new HttpError(400, 'unknown_action', 'Unknown action.');
    }
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: { code: e.code, message: e.message } });
    console.error(e);
    return reply(500, { error: { code: 'internal', message: 'Unexpected error.' } });
  }
})));
