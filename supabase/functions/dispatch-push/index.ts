/**
 * dispatch-push — sends queued Web Push deliveries (Phase 05). See docs/NOTIFICATION_SYSTEM.md § 3.
 *
 *  - Woken by the database (pg_net, after a notification queued deliveries) or by any scheduler,
 *    with the header x-dispatch-secret. verify_jwt is off; the secret is compared with the one
 *    held in the database (private.push_settings), in constant time.
 *  - Claims due deliveries (push_claim_deliveries, service role), encrypts each payload for its
 *    subscription (RFC 8291) with VAPID (RFC 8292), sends it, and records every attempt
 *    (push_report_delivery): 2xx sent · 404/410 subscription expired and revoked ·
 *    other errors retried with backoff up to the configured attempts.
 *  - The payload is lock-screen safe (event kind + protocol + deep link only).
 *  - Endpoints are user-supplied, so they are only contacted when they are HTTPS URLs of a
 *    known browser push service (no request to arbitrary hosts, SSRF). Extra origins can be
 *    allowed for local tests only (PUSH_TEST_ENDPOINT_ORIGINS).
 *  - The VAPID private key and the service-role key stay in this function's environment.
 *  - No third-party imports.
 */

import { monitored } from '../_shared/monitor.ts';
import { buildPushRequest, type VapidKeys } from '../_shared/webpush.ts';
import { pushPayload } from '../_shared/pushMessages.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = serviceKey();
const VAPID: VapidKeys = {
  publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
  privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
  subject: Deno.env.get('VAPID_SUBJECT') ?? '',
};
const TIME_BUDGET_MS = 20_000;
// Browser push services (Chrome/Edge/Opera via FCM, Firefox, Safari/Apple, Windows/Edge legacy).
const PUSH_HOST = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^(.+\.)?push\.apple\.com$/,
  /^(.+\.)?notify\.windows\.com$/,
];
const TEST_ORIGINS = (Deno.env.get('PUSH_TEST_ENDPOINT_ORIGINS') ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

function endpointAllowed(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (TEST_ORIGINS.includes(url.origin)) return true;
    return url.protocol === 'https:' && url.port === '' && PUSH_HOST.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}
const SEND_TIMEOUT_MS = 10_000;

interface Delivery {
  delivery_id: number;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  notification_id: string;
  occurrence_id: string;
  type: string;
  protocol: string;
  locale: string;
  ttl_seconds: number;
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

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`rpc ${fn} failed with ${res.status}`);
  return (text ? JSON.parse(text) : null) as T;
}

function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

let cachedSecret: string | null = null;
async function expectedSecret(): Promise<string> {
  cachedSecret ??= await rpc<string>('push_dispatch_secret', {});
  return cachedSecret;
}

async function send(d: Delivery): Promise<void> {
  let ok = false;
  let status = 0;
  let error: string | null = null;
  try {
    if (!endpointAllowed(d.endpoint)) {
      // Never contacted; recorded as a permanent failure (4xx-like, not retried).
      await rpc('push_report_delivery', {
        p_delivery_id: d.delivery_id,
        p_ok: false,
        p_status: 400,
        p_error: 'endpoint not allowed',
      });
      return;
    }
    const request = await buildPushRequest(
      { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth_secret },
      pushPayload({
        type: d.type,
        locale: d.locale,
        protocol: d.protocol,
        occurrenceId: d.occurrence_id,
        notificationId: d.notification_id,
      }),
      VAPID,
      { ttl: d.ttl_seconds, topic: d.occurrence_id.replace(/-/g, '') },
    );
    const res = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    status = res.status;
    ok = res.ok;
    if (!ok) error = (await res.text()).slice(0, 300) || res.statusText;
    else await res.body?.cancel();
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : 'send failed';
  }
  await rpc('push_report_delivery', {
    p_delivery_id: d.delivery_id,
    p_ok: ok,
    p_status: status,
    p_error: error,
  });
}

Deno.serve(monitored('dispatch-push', async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  try {
    if (!SUPABASE_URL || !SERVICE_KEY) return reply(503, { error: 'temporarily_unavailable' });
    const given = req.headers.get('x-dispatch-secret') ?? '';
    if (!sameSecret(given, await expectedSecret())) return reply(401, { error: 'unauthorized' });
    await req.body?.cancel();
    if (!VAPID.publicKey || !VAPID.privateKey || !VAPID.subject) {
      // Not configured for this environment: deliveries stay queued (and visible) until it is.
      return reply(503, { error: 'push_not_configured' });
    }
    const started = Date.now();
    let sent = 0;
    while (Date.now() - started < TIME_BUDGET_MS) {
      const batch = await rpc<Delivery[]>('push_claim_deliveries', { p_limit: 50 });
      if (!batch?.length) break;
      await Promise.all(batch.map(send));
      sent += batch.length;
    }
    return reply(200, { processed: sent });
  } catch (e) {
    console.error('dispatch failed', e instanceof Error ? e.message : e);
    return reply(503, { error: 'temporarily_unavailable' });
  }
}));
