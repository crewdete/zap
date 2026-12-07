/**
 * occurrence-media — attachment access and staff evidence uploads (Phase 05).
 * See docs/NOTIFICATION_SYSTEM.md and docs/DATABASE_SCHEMA.md § 18.
 *
 * Security model
 *  - Staff only. The caller's JWT is validated by Supabase Auth (GET /auth/v1/user) and every
 *    permission is decided by the DATABASE with that same JWT: RLS on the attachment tables,
 *    and the SECURITY DEFINER occurrence_create_upload function (assignee, EXECUÇÃO, type,
 *    size). This function adds no rule of its own beyond input shape.
 *  - Both buckets are private and have no storage policies. Files are reached only through
 *    short-lived signed URLs, issued here after the database returned the attachment row to
 *    this caller. A row of another condominium is invisible (404), so no URL is ever issued.
 *  - Uploaded evidence is accepted only after its real size and file signature are checked
 *    (the same magic-byte rules as resident uploads); anything else is deleted.
 *  - The service-role key is used only for storage signing and the two service-only
 *    functions; it never leaves this function. No third-party imports.
 *
 * API (POST JSON, Authorization: Bearer <user JWT>)
 *  { action: "url", source: "resident" | "staff", attachment_id } → { url, expires_in, kind, mime_type }
 *  { action: "upload", occurrence_id, kind, mime, size, name }     → { upload_id, upload_url }
 *  { action: "verify", upload_id }                                 → { upload_id, bytes }
 */

import { monitored } from '../_shared/monitor.ts';
import { withCors } from '../_shared/cors.ts';

import { fileExtension, signatureMatches } from '../_shared/fileSignature.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = serviceKey();
const EVIDENCE_BUCKET = 'occurrence-evidence';
const RESIDENT_BUCKET = 'manifestation-attachments';
const MAX_BODY_BYTES = 8 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Lifetime of a download URL in seconds (default 5 minutes, 30 s – 1 h).
const URL_TTL = Math.min(3600, Math.max(30, Number(Deno.env.get('OCCURRENCE_MEDIA_URL_TTL') ?? '300') || 300));

const CORS = {
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type Json = Record<string, unknown>;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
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

function storagePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** PostgREST call as the user (token) or as the service role. Database errors → stable codes. */
async function rest<T>(path: string, init: { token?: string; body?: Json; method?: string }): Promise<T> {
  const key = init.token ? ANON_KEY : SERVICE_KEY;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      apikey: key,
      Authorization: `Bearer ${init.token ?? SERVICE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (res.ok) return data as T;
  const code = (data as { code?: string } | null)?.code;
  if (code === '42501' || res.status === 401) throw new HttpError(403, 'forbidden');
  if (code === 'P0002') throw new HttpError(404, 'not_found');
  if (code === 'ZP409') throw new HttpError(409, 'conflict');
  if (code === '23514') throw new HttpError(422, 'invalid');
  console.error(`rest ${path.split('?')[0]} failed`, res.status, code);
  throw new HttpError(503, 'temporarily_unavailable');
}

async function storage(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('apikey', SERVICE_KEY);
  headers.set('Authorization', `Bearer ${SERVICE_KEY}`);
  return fetch(`${SUPABASE_URL}/storage/v1/${path}`, { ...init, headers });
}

async function currentUser(req: Request): Promise<{ token: string; id: string }> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || token === ANON_KEY) throw new HttpError(401, 'unauthorized');
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` },
  });
  const user = (await res.json().catch(() => null)) as { id?: string } | null;
  if (!res.ok || typeof user?.id !== 'string') throw new HttpError(401, 'unauthorized');
  return { token, id: user.id };
}

async function readBody(req: Request): Promise<Json> {
  const buffer = new Uint8Array(await req.arrayBuffer());
  if (buffer.length > MAX_BODY_BYTES) throw new HttpError(413, 'payload_too_large');
  try {
    const body = JSON.parse(new TextDecoder().decode(buffer)) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body as Json;
  } catch {
    throw new HttpError(400, 'malformed');
  }
}

function uuid(body: Json, key: string): string {
  const v = body[key];
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, 'malformed');
  return v.toLowerCase();
}

// ------------------------------------------------------------------- actions --
/** A short-lived download URL for one attachment the caller can read under RLS. */
async function signedUrl(user: { token: string }, body: Json): Promise<Response> {
  const id = uuid(body, 'attachment_id');
  const source = body.source;
  if (source !== 'resident' && source !== 'staff') throw new HttpError(400, 'malformed');
  const table = source === 'resident' ? 'manifestation_attachments' : 'occurrence_attachments';
  const rows = await rest<{ storage_path: string; kind: string; mime_type: string }[]>(
    `${table}?id=eq.${id}&select=storage_path,kind,mime_type`,
    { token: user.token },
  );
  const row = rows[0];
  if (!row) throw new HttpError(404, 'not_found'); // other condominium, or no such file
  const bucket = source === 'resident' ? RESIDENT_BUCKET : EVIDENCE_BUCKET;
  const res = await storage(`object/sign/${bucket}/${storagePath(row.storage_path)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: URL_TTL }),
  });
  const signed = (await res.json().catch(() => null)) as { signedURL?: string } | null;
  if (!res.ok || !signed?.signedURL) {
    if (res.status === 400 || res.status === 404) throw new HttpError(404, 'not_found');
    throw new HttpError(503, 'temporarily_unavailable');
  }
  return reply(200, {
    url: `/storage/v1${signed.signedURL}`,
    expires_in: URL_TTL,
    kind: row.kind,
    mime_type: row.mime_type,
  });
}

/** Reserves an evidence slot (the database decides) and returns a single-use upload URL. */
async function createUpload(user: { token: string }, body: Json): Promise<Response> {
  const occurrenceId = uuid(body, 'occurrence_id');
  const kind = body.kind;
  const mime = body.mime;
  const size = body.size;
  const name = body.name;
  if (
    (kind !== 'photo' && kind !== 'video') ||
    typeof mime !== 'string' ||
    mime.length > 100 ||
    typeof size !== 'number' ||
    !Number.isInteger(size) ||
    typeof name !== 'string' ||
    name.length > 300
  ) {
    throw new HttpError(400, 'malformed');
  }
  const slot = await rest<{ upload_id: string; path: string }>('rpc/occurrence_create_upload', {
    token: user.token,
    body: {
      p_occurrence_id: occurrenceId,
      p_kind: kind,
      p_mime: mime.toLowerCase(),
      p_ext: fileExtension(name),
      p_bytes: size,
    },
  });
  const res = await storage(`object/upload/sign/${EVIDENCE_BUCKET}/${storagePath(slot.path)}`, {
    method: 'POST',
  });
  const signed = (await res.json().catch(() => null)) as { url?: string } | null;
  if (!res.ok || !signed?.url) throw new HttpError(503, 'temporarily_unavailable');
  return reply(200, { upload_id: slot.upload_id, upload_url: `/storage/v1${signed.url}` });
}

/** Checks the stored object (real size + signature) and marks the slot verified. */
async function verifyUpload(user: { id: string }, body: Json): Promise<Response> {
  const id = uuid(body, 'upload_id');
  const slots = await rest<{ id: string; mime_type: string; storage_path: string }[]>(
    'rpc/occurrence_upload_slot',
    { body: { p_id: id, p_user: user.id } },
  );
  const slot = slots[0];
  if (!slot) throw new HttpError(404, 'not_found');
  const res = await storage(`object/authenticated/${EVIDENCE_BUCKET}/${storagePath(slot.storage_path)}`, {
    headers: { Range: 'bytes=0-63' },
  });
  if (res.status === 400 || res.status === 404) {
    await res.body?.cancel();
    throw new HttpError(422, 'attachment_missing');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(503, 'temporarily_unavailable');
  }
  const total = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1];
  const head = new Uint8Array(await res.arrayBuffer()).subarray(0, 64);
  const bytes = total ? Number(total) : Number(res.headers.get('content-length') ?? head.length);
  if (bytes <= 0 || !signatureMatches(slot.mime_type, head)) {
    const del = await storage(`object/${EVIDENCE_BUCKET}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [slot.storage_path] }),
    });
    await del.body?.cancel();
    throw new HttpError(422, 'attachment_invalid');
  }
  await rest('rpc/occurrence_verify_upload', { body: { p_id: id, p_user: user.id, p_bytes: bytes } });
  return reply(200, { upload_id: id, bytes });
}

/**
 * Removes a few staff uploads abandoned for longer than the slot lifetime (files, then rows);
 * runs after the response is decided so it never delays or fails a request.
 */
async function cleanupExpiredUploads() {
  try {
    const rows = await rest<{ id: string; storage_path: string }[]>('rpc/occurrence_expired_uploads', {
      body: { p_limit: 20 },
    });
    if (!rows?.length) return;
    const del = await fetch(`${SUPABASE_URL}/storage/v1/object/${EVIDENCE_BUCKET}`, {
      method: 'DELETE',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: rows.map((r) => r.storage_path) }),
    });
    await del.body?.cancel();
    if (!del.ok) return; // keep the rows so the files are retried later
    await rest('rpc/occurrence_forget_uploads', { body: { p_ids: rows.map((r) => r.id) } });
  } catch (e) {
    console.error('cleanup failed', e instanceof Error ? e.message : e);
  }
}

Deno.serve(monitored('occurrence-media', withCors(CORS, async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) throw new HttpError(503, 'temporarily_unavailable');
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
    const user = await currentUser(req);
    const body = await readBody(req);
    if (body.action === 'url') return await signedUrl(user, body);
    if (body.action === 'upload') {
      await cleanupExpiredUploads();
      return await createUpload(user, body);
    }
    if (body.action === 'verify') return await verifyUpload(user, body);
    throw new HttpError(400, 'malformed');
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.code });
    console.error('unexpected error', e instanceof Error ? e.message : e);
    return reply(503, { error: 'temporarily_unavailable' });
  }
})));
