import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { assertLocalEnv, serviceClient, user } from './helpers';
import { E2E_PASSWORD } from './fixtures.mjs';

/**
 * Phase 10 security regressions against the REAL local Auth / PostgREST / Edge runtime
 * (docs/SECURITY_AUDIT.md § Phase 10). Local verification only: production behaviour must be
 * re-checked on the production project (docs/PRODUCTION_READINESS.md).
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

const PASSWORD = 'Local-Test-Passw0rd';
const env = () => {
  const { url, secret, publishable } = assertLocalEnv();
  if (!publishable) throw new Error('SUPABASE_PUBLISHABLE_KEY is required');
  return { url, secret, publishable };
};

async function tempUser(prefix: string) {
  const email = `${prefix}-${Date.now().toString(36)}@zap.test`;
  const { data, error } = await serviceClient().auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  return { email, id: data.user.id };
}

async function token(body: Record<string, string>, grant: 'password' | 'refresh_token') {
  const { url, publishable } = env();
  const res = await fetch(`${url}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: publishable, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  return { status: res.status, json };
}

/** PostgREST read with a user JWT: condominiums visible to that session (0 when the session is gone). */
async function visibleCondominiums(jwt: string): Promise<number> {
  const { url, publishable } = env();
  const res = await fetch(`${url}/rest/v1/condominiums?select=id`, {
    headers: { apikey: publishable, authorization: `Bearer ${jwt}` },
  });
  return ((await res.json()) as unknown[]).length;
}

test('H-1: refresh rotation keeps the one-step tolerance, and an older reused token ends the whole session', async () => {
  // The seeded administrator (reads every condominium). Only a NEW session is used and ended.
  const email = user('admin').email;
  const signIn = await token({ email, password: E2E_PASSWORD }, 'password');
  expect(signIn.status).toBe(200);
  const t0 = signIn.json.refresh_token!;
  const jwt = signIn.json.access_token!;
  const t1 = (await token({ refresh_token: t0 }, 'refresh_token')).json.refresh_token!;
  const r2 = await token({ refresh_token: t1 }, 'refresh_token');
  expect(r2.status).toBe(200);
  const t2 = r2.json.refresh_token!;
  expect(new Set([t0, t1, t2]).size).toBe(3);
  expect(await visibleCondominiums(jwt)).toBeGreaterThan(0);

  await new Promise((r) => setTimeout(r, 11_500)); // past refresh_token_reuse_interval (10 s)

  // Upstream design: the parent of the active token returns the ACTIVE token (no new branch).
  const parent = await token({ refresh_token: t1 }, 'refresh_token');
  expect(parent.status).toBe(200);
  expect(parent.json.refresh_token).toBe(t2);

  // An older token = reuse detection → refused …
  const old = await token({ refresh_token: t0 }, 'refresh_token');
  expect(old.status).toBe(400);
  expect(old.json.error_code).toBe('refresh_token_already_used');
  // … and (migration 20261210100000) the whole session is gone: no token of the family can be
  // swapped any more, and its still-unexpired access token reads nothing.
  const current = await token({ refresh_token: t2 }, 'refresh_token');
  expect(current.status).toBe(400);
  expect(await visibleCondominiums(jwt)).toBe(0);
});

test('M-1: 10 failed passwords lock the account (even the right password), unknown e-mails unchanged', async () => {
  const u = await tempUser('p10-lock');
  try {
    for (let i = 0; i < 10; i++) {
      const r = await token({ email: u.email, password: `wrong-${i}` }, 'password');
      expect(r.status).toBe(400);
      expect(r.json.error_code).toBe('invalid_credentials');
      expect(r.json.msg ?? '').not.toContain('ZPC_ACCOUNT_LOCKED');
    }
    const unknown = await token(
      { email: `nobody-${Date.now().toString(36)}@zap.test`, password: 'x' },
      'password',
    );
    expect(unknown.json.error_code).toBe('invalid_credentials');
    expect(unknown.json.msg ?? '').not.toContain('ZPC_ACCOUNT_LOCKED');
    const locked = await token({ email: u.email, password: PASSWORD }, 'password');
    expect(locked.status).toBe(400);
    expect(locked.json.msg).toContain('ZPC_ACCOUNT_LOCKED');

    // The lock ends when the failures leave the 15-minute window (simulated by ageing them).
    execFileSync('docker', [
      'exec',
      'supabase_db_zap-pro-connect',
      'psql',
      '-U',
      'postgres',
      '-Atc',
      `update private.auth_password_attempts set attempted_at = now() - interval '16 minutes' where user_id = '${u.id}'`,
    ]);
    const after = await token({ email: u.email, password: PASSWORD }, 'password');
    expect(after.status).toBe(200);
    // A successful sign-in clears the failure history.
    const left = execFileSync('docker', [
      'exec',
      'supabase_db_zap-pro-connect',
      'psql',
      '-U',
      'postgres',
      '-Atc',
      `select count(*) from private.auth_password_attempts where user_id = '${u.id}'`,
    ])
      .toString()
      .trim();
    expect(left).toBe('0');
  } finally {
    await serviceClient().auth.admin.deleteUser(u.id);
  }
});

test('M-1: the lockout hook is not exposed to anonymous or signed-in API callers', async () => {
  const { url, publishable } = env();
  const res = await fetch(`${url}/rest/v1/rpc/zpc_password_verification_attempt`, {
    method: 'POST',
    headers: { apikey: publishable, 'content-type': 'application/json' },
    body: JSON.stringify({
      event: { user_id: '00000000-0000-0000-0000-000000000000', valid: true },
    }),
  });
  expect([401, 403, 404]).toContain(res.status);
});

test('L-2: Edge Functions echo only allowed origins (ALLOWED_ORIGINS), checked at the runtime itself', async () => {
  // The local Kong gateway adds its own "*" CORS header; hosted Supabase does not, so the
  // function's own answer is what production browsers see. Query the runtime directly.
  const net = execFileSync('docker', [
    'inspect',
    'supabase_edge_runtime_zap-pro-connect',
    '--format',
    '{{range $k, $v := .NetworkSettings.Networks}}{{$v.IPAddress}}{{end}}',
  ])
    .toString()
    .trim();
  const call = async (origin: string, method = 'GET') =>
    fetch(`http://${net}:8081/public-form?token=AAAAAAAAAAAAAAAAAAAAAA`, {
      method,
      headers: { Origin: origin },
    });
  const allowed = await call('http://127.0.0.1:3000');
  expect(allowed.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:3000');
  const evil = await call('https://evil.example');
  expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  expect(evil.headers.get('vary') ?? '').toContain('Origin');
  const preflight = await call('https://evil.example', 'OPTIONS');
  expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
});
