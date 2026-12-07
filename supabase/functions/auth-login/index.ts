/**
 * auth-login — staff sign-in with USERNAME + 8-digit password (docs/AUTHENTICATION.md).
 *
 * Accounts have no e-mail: each Auth user carries a private, random, undeliverable address
 * (u-<random>@accounts.zappro.invalid) that is never shown to anyone. This function maps the
 * username to that address on the server and asks Supabase Auth for a normal password session,
 * so sessions, refresh rotation, revocation and RLS are exactly Supabase's own.
 *
 * Protections (database ledger, migration 20261211100000):
 *  - per-username lockout: 5 failures in 15 min lock that username for 15 min;
 *  - per-client-IP limit: 30 failures in 15 min block that IP for 15 min;
 *  - unknown usernames are counted and locked exactly like real ones, the database spends a
 *    bcrypt-equivalent time on them, and every failure gets the same answer: responses never
 *    reveal whether an account exists;
 *  - the CAPTCHA token (Turnstile, when enabled on the project) is forwarded to Supabase Auth,
 *    which verifies it itself.
 * The service-role key is used only for the two ledger RPCs; it never leaves this function.
 * Public endpoint (verify_jwt = false): it is the sign-in itself.
 *
 * POST JSON { username, password, captcha_token? }
 *   200 { access_token, refresh_token }   → the app calls supabase.auth.setSession()
 *   401 { error: { code: "invalid_credentials" } }
 *   429 { error: { code: "locked", retry_after } } | { error: { code: "rate_limited" } }
 *   400 { error: { code: "captcha_failed" } }
 */

import { monitored } from '../_shared/monitor.ts';
import { withCors } from '../_shared/cors.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = serviceKey();
// Same client-address source as public-form (verify on the hosted gateway, docs/DEPLOYMENT.md).
const IP_SOURCE = Deno.env.get('PUBLIC_FORM_CLIENT_IP') ?? 'xff-right';

const CORS = {
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const PASSWORD = /^\d{8}$/;

type Json = Record<string, unknown>;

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

function reply(status: number, body: Json, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

const INVALID = () => reply(401, { error: { code: 'invalid_credentials' } });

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

/** The ledger stores a hash, not the address itself. */
async function ipHash(ip: string): Promise<string> {
  const data = new TextEncoder().encode(`zpc-login:${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function rpc(fn: string, args: Json): Promise<unknown> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn} failed (${res.status})`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

Deno.serve(
  monitored(
    'auth-login',
    withCors(CORS, async (req) => {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (req.method !== 'POST') return reply(405, { error: { code: 'method_not_allowed' } });
      if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
        return reply(500, { error: { code: 'misconfigured' } });
      }

      const body = (await req.json().catch(() => null)) as Json | null;
      const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      const captcha = typeof body?.captcha_token === 'string' ? body.captcha_token.slice(0, 4096) : '';
      // Malformed input can never match an account: same answer, nothing to record.
      if (!USERNAME.test(username) || !PASSWORD.test(password)) return INVALID();

      const hash = await ipHash(clientIp(req));
      const rows = (await rpc('zpc_login_begin', { p_username: username, p_ip_hash: hash })) as
        | { allowed: boolean; retry_after_seconds: number; auth_email: string | null }[]
        | null;
      const gate = rows?.[0];
      if (!gate) return reply(500, { error: { code: 'internal' } });
      if (!gate.allowed) {
        return reply(
          429,
          { error: { code: 'locked', retry_after: gate.retry_after_seconds } },
          { 'Retry-After': String(gate.retry_after_seconds) },
        );
      }
      if (!gate.auth_email) {
        await rpc('zpc_login_record', { p_username: username, p_ip_hash: hash, p_success: false });
        return INVALID();
      }

      const auth = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: gate.auth_email,
          password,
          ...(captcha ? { gotrue_meta_security: { captcha_token: captcha } } : {}),
        }),
      });
      const data = (await auth.json().catch(() => ({}))) as Json;

      if (auth.ok && typeof data.access_token === 'string' && typeof data.refresh_token === 'string') {
        await rpc('zpc_login_record', { p_username: username, p_ip_hash: hash, p_success: true });
        return reply(200, { access_token: data.access_token, refresh_token: data.refresh_token });
      }

      const code = String(data.error_code ?? data.code ?? '');
      const msg = String(data.msg ?? data.message ?? data.error_description ?? '');
      if (/captcha/i.test(code) || /captcha/i.test(msg)) {
        return reply(400, { error: { code: 'captcha_failed' } });
      }
      if (auth.status === 429) return reply(429, { error: { code: 'rate_limited' } });
      if (auth.status >= 500) return reply(502, { error: { code: 'auth_unavailable' } });
      // Wrong password, blocked account, Auth-side lockout: one answer for all.
      await rpc('zpc_login_record', { p_username: username, p_ip_hash: hash, p_success: false });
      return INVALID();
    }),
  ),
);
