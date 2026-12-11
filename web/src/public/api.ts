import { readConfig } from '../lib/env';
import type { CategoryCode } from '../lib/categories';
import type { LevelKind } from '../lib/structure';

/**
 * Client of the public-form Edge Function (supabase/functions/public-form). Plain fetch with
 * the PUBLIC key only: no session, no supabase-js, nothing privileged. The browser only ever
 * sends the QR token; condominium, environment and level are resolved by the server.
 */

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export interface FormLimits {
  max_photos: number;
  max_photo_bytes: number;
  max_videos: number;
  max_video_bytes: number;
  max_video_seconds: number;
  max_observation_chars: number;
}

export interface PublicForm {
  condominium: string;
  /** The environment's name; for a condominium Master QR Code, the condominium's name. */
  environment: string;
  /** 'condominium' for the condominium's Master QR Code (no environment, BR-114). Older
   *  servers do not send it: treat as 'environment'. */
  scope?: 'environment' | 'condominium';
  level: { kind: LevelKind; number: number | null; name: string | null } | null;
  categories: { code: CategoryCode; label: string }[];
  limits: FormLimits;
}

/** Stable error codes returned by the function (never database messages). */
export type ApiErrorCode =
  | 'unavailable'
  | 'invalid'
  | 'malformed'
  | 'rate_limited'
  | 'conflict'
  | 'attachment_invalid'
  | 'attachment_missing'
  | 'payload_too_large'
  | 'temporarily_unavailable'
  | 'network';

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly uploadId?: string,
  ) {
    super(code);
  }
}

function endpoint() {
  const { supabaseUrl, supabaseKey } = readConfig();
  return {
    base: supabaseUrl.replace(/\/+$/, ''),
    url: `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/public-form`,
    key: supabaseKey,
  };
}

async function call<T>(init: RequestInit & { query?: string }): Promise<T> {
  const { url, key } = endpoint();
  let res: Response;
  try {
    res = await fetch(init.query ? `${url}?${init.query}` : url, {
      ...init,
      headers: { apikey: key, 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
    });
  } catch {
    throw new ApiError('network');
  }
  const body = (await res.json().catch(() => null)) as
    (T & { error?: string; upload_id?: string }) | null;
  if (!res.ok || !body) {
    const code = (body?.error ?? 'temporarily_unavailable') as ApiErrorCode;
    throw new ApiError(code, body?.upload_id);
  }
  return body;
}

export async function resolveForm(token: string): Promise<PublicForm> {
  if (!TOKEN_PATTERN.test(token)) throw new ApiError('unavailable');
  const { form } = await call<{ form: PublicForm }>({
    method: 'GET',
    query: `token=${encodeURIComponent(token)}`,
  });
  return form;
}

export async function createUpload(
  token: string,
  file: { kind: 'photo' | 'video'; mime: string; size: number; name: string },
): Promise<{ upload_id: string; upload_url: string }> {
  return call({
    method: 'POST',
    body: JSON.stringify({ action: 'upload', token, ...file }),
  });
}

/** PUT to the single-use signed URL, reporting progress (0–100). */
export function putFile(
  uploadUrl: string,
  file: Blob,
  mime: string,
  onProgress: (percent: number) => void,
): { done: Promise<void>; abort: () => void } {
  const { base, key } = endpoint();
  const xhr = new XMLHttpRequest();
  const done = new Promise<void>((resolve, reject) => {
    xhr.open('PUT', `${base}${uploadUrl}`);
    xhr.setRequestHeader('apikey', key);
    xhr.setRequestHeader('Content-Type', mime);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError('invalid'));
    xhr.onerror = () => reject(new ApiError('network'));
    xhr.onabort = () => reject(new ApiError('network'));
    xhr.send(file);
  });
  return { done, abort: () => xhr.abort() };
}

export async function submitForm(payload: {
  token: string;
  category: CategoryCode;
  observation: string | null;
  submission_key: string;
  attachments: string[];
}): Promise<{ protocol: string; duplicate: boolean }> {
  return call({ method: 'POST', body: JSON.stringify({ action: 'submit', ...payload }) });
}

/** A random UUID v4, also outside secure contexts (e.g. a phone on a LAN address). */
export function randomKey(): string {
  if (typeof crypto.randomUUID === 'function' && window.isSecureContext) {
    return crypto.randomUUID();
  }
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
