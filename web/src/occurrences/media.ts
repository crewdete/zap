import { getSupabase } from '../lib/supabase';
import { readConfig } from '../lib/env';

/**
 * Client of the occurrence-media Edge Function. Every call carries the user's JWT; the
 * function issues URLs only after the database returned the attachment to this user (RLS).
 */

export type MediaErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'attachment_invalid'
  | 'attachment_missing'
  | 'unauthorized'
  | 'temporarily_unavailable'
  | 'network';

export class MediaError extends Error {
  constructor(readonly code: MediaErrorCode) {
    super(code);
  }
}

function base(): { url: string; key: string } {
  const { supabaseUrl, supabaseKey } = readConfig();
  return { url: supabaseUrl.replace(/\/+$/, ''), key: supabaseKey };
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { url, key } = base();
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new MediaError('unauthorized');
  let res: Response;
  try {
    res = await fetch(`${url}/functions/v1/occurrence-media`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new MediaError('network');
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !json)
    throw new MediaError((json?.error ?? 'temporarily_unavailable') as MediaErrorCode);
  return json;
}

/** A short-lived absolute URL for one resident or staff attachment. */
export async function attachmentUrl(source: 'resident' | 'staff', attachmentId: string) {
  const r = await call<{
    url: string;
    expires_in: number;
    kind: 'photo' | 'video';
    mime_type: string;
  }>({
    action: 'url',
    source,
    attachment_id: attachmentId,
  });
  return { ...r, url: `${base().url}${r.url}` };
}

/** Reserve → upload (with progress) → server verification. Returns the verified upload id. */
export function uploadEvidence(
  occurrenceId: string,
  file: File,
  kind: 'photo' | 'video',
  mime: string,
  onProgress: (percent: number) => void,
): { done: Promise<string>; abort: () => void } {
  let xhr: XMLHttpRequest | null = null;
  let aborted = false;
  const done = (async () => {
    const slot = await call<{ upload_id: string; upload_url: string }>({
      action: 'upload',
      occurrence_id: occurrenceId,
      kind,
      mime,
      size: file.size,
      name: file.name,
    });
    if (aborted) throw new MediaError('network');
    const { url, key } = base();
    await new Promise<void>((resolve, reject) => {
      xhr = new XMLHttpRequest();
      xhr.open('PUT', `${url}${slot.upload_url}`);
      xhr.setRequestHeader('apikey', key);
      xhr.setRequestHeader('Content-Type', mime);
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () =>
        xhr && xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(new MediaError('invalid'));
      xhr.onerror = () => reject(new MediaError('network'));
      xhr.onabort = () => reject(new MediaError('network'));
      xhr.send(file);
    });
    await call({ action: 'verify', upload_id: slot.upload_id });
    return slot.upload_id;
  })();
  return {
    done,
    abort: () => {
      aborted = true;
      xhr?.abort();
    },
  };
}
