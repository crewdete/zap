/**
 * public-form — the only server entry point of the fixed resident QR form (Phase 04).
 * See docs/QR_CODE_SYSTEM.md § 5–7.
 *
 * Security model
 *  - Anonymous by design: no account, no identity fields. Called without a user session
 *    (verify_jwt = false in supabase/config.jsonc); every request is validated here.
 *  - The browser sends only the QR token. Condominium, environment and level are always
 *    resolved in the database from that token (public_form_* functions, executable by the
 *    service role only). Nothing the browser says about places is trusted.
 *  - Attachments go to a PRIVATE bucket through single-use signed upload URLs. Before a
 *    submission is stored, the real size and file signature of every object are checked
 *    against the declared type; anything else is deleted and refused.
 *  - Rate limits per sender (keyed hash of the address, in the database) and per QR Code.
 *  - Responses carry only stable error codes, never database messages or stack traces.
 *  - The service-role key is provided by the platform and never leaves this function.
 *  - No third-party imports.
 *
 * API
 *  GET  ?token=<22 chars>                                   → { form }
 *  POST { action: "upload", token, kind, mime, size, name } → { upload_id, upload_url }
 *  POST { action: "submit", token, category, observation?, submission_key, attachments? }
 *                                                           → { protocol, duplicate }
 */

import { monitored } from '../_shared/monitor.ts';
import { withCors } from '../_shared/cors.ts';

import { fileExtension, signatureMatches } from '../_shared/fileSignature.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = serviceKey();
const BUCKET = 'manifestation-attachments';
const MAX_BODY_BYTES = 16 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORIES = [
  'cleaning_reinforcement',
  'caretaking_attention',
  'improvement_suggestion',
  'compliment',
] as const;
// How the sender's address is read (verify on the hosted project before production, D-04):
//   "xff-right" (default) = last X-Forwarded-For entry, appended by the trusted gateway;
//   "xff-left" = first entry; any other value = the name of a header set by the gateway.
const IP_SOURCE = Deno.env.get('PUBLIC_FORM_CLIENT_IP') ?? 'xff-right';

const CORS = {
  'Access-Control-Allow-Headers': 'apikey, content-type, x-client-info, authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

type Json = Record<string, unknown>;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Json = {},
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

function clientIp(req: Request): string {
  if (IP_SOURCE === 'xff-right' || IP_SOURCE === 'xff-left') {
    const parts = (req.headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    return (IP_SOURCE === 'xff-right' ? parts.at(-1) : parts[0]) ?? 'unknown';
  }
  return req.headers.get(IP_SOURCE)?.trim() || 'unknown';
}

function serviceHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, ...extra });
}

/** Calls a public_form_* database function. Custom SQLSTATEs map to safe HTTP errors. */
async function rpc<T>(fn: string, args: Json): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: serviceHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (res.ok) return data as T;
  const code = (data as { code?: string } | null)?.code;
  if (code === 'ZP404') throw new HttpError(404, 'unavailable');
  if (code === 'ZP422') throw new HttpError(422, 'invalid');
  if (code === 'ZP429') throw new HttpError(429, 'rate_limited');
  if (code === 'ZP409') throw new HttpError(409, 'conflict');
  console.error(`rpc ${fn} failed`, res.status, code);
  throw new HttpError(503, 'temporarily_unavailable');
}

async function rateCheck(req: Request, action: 'resolve' | 'upload' | 'submit') {
  const ok = await rpc<boolean>('public_form_rate_check', { p_ip: clientIp(req), p_action: action });
  if (!ok) throw new HttpError(429, 'rate_limited');
}

function storagePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** First bytes and total size of an uploaded object, or null when it does not exist. */
async function probeObject(path: string): Promise<{ head: Uint8Array; size: number } | null> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${storagePath(path)}`, {
    headers: serviceHeaders({ Range: 'bytes=0-63' }),
  });
  if (res.status === 400 || res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(503, 'temporarily_unavailable');
  }
  const total = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1];
  const head = new Uint8Array(await res.arrayBuffer()).subarray(0, 64);
  const size = total ? Number(total) : Number(res.headers.get('content-length') ?? head.length);
  return { head, size };
}

async function deleteObjects(paths: string[]) {
  if (paths.length === 0) return;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: serviceHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: paths }),
  });
  await res.body?.cancel();
}

/** Removes a few abandoned uploads (files and technical rows) per request; no scheduler needed. */
async function cleanupExpiredUploads() {
  try {
    const rows = await rpc<{ id: string; storage_path: string }[]>('public_form_expired_uploads', {
      p_limit: 20,
    });
    if (!rows?.length) return;
    await deleteObjects(rows.map((r) => r.storage_path));
    await rpc('public_form_forget_uploads', { p_ids: rows.map((r) => r.id) });
  } catch (e) {
    console.error('cleanup failed', e instanceof Error ? e.message : e);
  }
}

async function readBody(req: Request): Promise<Json> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, 'payload_too_large');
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

function str(body: Json, key: string, max: number, required = true): string | null {
  const v = body[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, 'malformed');
    return null;
  }
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, 'malformed');
  return v;
}

function token(value: unknown): string {
  if (typeof value !== 'string' || !TOKEN.test(value)) throw new HttpError(404, 'unavailable');
  return value;
}

// ------------------------------------------------------------------- actions --
async function resolve(req: Request, url: URL): Promise<Response> {
  const t = token(url.searchParams.get('token'));
  await rateCheck(req, 'resolve');
  const form = await rpc<Json | null>('public_form_resolve', { p_token: t });
  if (!form) throw new HttpError(404, 'unavailable');
  return reply(200, { form });
}

async function createUpload(req: Request, body: Json): Promise<Response> {
  const t = token(body.token);
  const kind = str(body, 'kind', 10);
  const mime = str(body, 'mime', 100)!.toLowerCase();
  const name = str(body, 'name', 255)!;
  const size = body.size;
  if ((kind !== 'photo' && kind !== 'video') || typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
    throw new HttpError(422, 'invalid');
  }
  await rateCheck(req, 'upload');
  await cleanupExpiredUploads();
  const slot = await rpc<{ upload_id: string; path: string }>('public_form_create_upload', {
    p_token: t,
    p_kind: kind,
    p_mime: mime,
    p_ext: fileExtension(name),
    p_bytes: size,
  });
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/upload/sign/${BUCKET}/${storagePath(slot.path)}`, {
    method: 'POST',
    headers: serviceHeaders({ 'Content-Type': 'application/json' }),
    body: '{}',
  });
  const signed = (await res.json().catch(() => null)) as { url?: string } | null;
  if (!res.ok || !signed?.url) {
    console.error('signed upload URL failed', res.status);
    throw new HttpError(503, 'temporarily_unavailable');
  }
  // Relative to the public Supabase URL the browser already knows: /storage/v1/object/upload/sign/…
  return reply(200, { upload_id: slot.upload_id, upload_url: `/storage/v1${signed.url}` });
}

async function submit(req: Request, body: Json): Promise<Response> {
  const t = token(body.token);
  const category = str(body, 'category', 40);
  if (!CATEGORIES.includes(category as (typeof CATEGORIES)[number])) throw new HttpError(422, 'invalid');
  const observation = str(body, 'observation', 5000, false);
  const key = str(body, 'submission_key', 36);
  if (!UUID.test(key!)) throw new HttpError(400, 'malformed');
  const ids = body.attachments ?? [];
  if (!Array.isArray(ids) || ids.length > 12 || !ids.every((i) => typeof i === 'string' && UUID.test(i))) {
    throw new HttpError(400, 'malformed');
  }
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'malformed');

  // A retried submission of the same form instance gets the same receipt (no new row).
  const earlier = await rpc<{ protocol: string; duplicate: boolean } | null>('public_form_find_submission', {
    p_token: t,
    p_submission_key: key,
  });
  if (earlier) return reply(200, { protocol: earlier.protocol, duplicate: true });

  await rateCheck(req, 'submit');

  // Verify every attachment: same QR Code, unused slot, real size and file signature.
  const attachments: { id: string; bytes: number }[] = [];
  if (ids.length > 0) {
    const slots = await rpc<{ id: string; kind: string; mime_type: string; storage_path: string }[]>(
      'public_form_upload_slots',
      { p_token: t, p_ids: ids },
    );
    for (const id of ids as string[]) {
      const slot = slots.find((s) => s.id === id);
      if (!slot) throw new HttpError(422, 'attachment_invalid', { upload_id: id });
      const object = await probeObject(slot.storage_path);
      if (!object) throw new HttpError(422, 'attachment_missing', { upload_id: id });
      if (object.size <= 0 || !signatureMatches(slot.mime_type, object.head)) {
        await deleteObjects([slot.storage_path]);
        throw new HttpError(422, 'attachment_invalid', { upload_id: id });
      }
      attachments.push({ id, bytes: object.size });
    }
  }

  try {
    const result = await rpc<{ protocol: string; duplicate: boolean }>('public_form_submit', {
      p_token: t,
      p_category: category,
      p_observation: observation,
      p_submission_key: key,
      p_attachments: attachments,
    });
    return reply(200, { protocol: result.protocol, duplicate: result.duplicate });
  } catch (e) {
    // A size over the limit is reported for the attachments, so the resident can remove them.
    if (e instanceof HttpError && e.code === 'invalid' && attachments.length > 0) {
      throw new HttpError(422, 'attachment_invalid', {});
    }
    throw e;
  }
}

Deno.serve(monitored('public-form', withCors(CORS, async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    if (!SUPABASE_URL || !SERVICE_KEY) throw new HttpError(503, 'temporarily_unavailable');
    const url = new URL(req.url);
    if (req.method === 'GET') return await resolve(req, url);
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
    const body = await readBody(req);
    if (body.action === 'upload') return await createUpload(req, body);
    if (body.action === 'submit') return await submit(req, body);
    throw new HttpError(400, 'malformed');
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.code, ...e.extra });
    console.error('unexpected error', e instanceof Error ? e.message : e);
    return reply(503, { error: 'temporarily_unavailable' });
  }
})));
