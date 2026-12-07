import { execFileSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, type Page } from '@playwright/test';
import { E2E_PASSWORD, userByKey } from './fixtures.mjs';

export function assertLocalEnv() {
  const url = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error(`E2E tests only run against a local Supabase stack, not ${url}`);
  }
  if (!secret) throw new Error('SUPABASE_SECRET_KEY is required (npx supabase status -o env).');
  const publishable = process.env.SUPABASE_PUBLISHABLE_KEY;
  return { url, secret, publishable };
}

let adminClient: SupabaseClient | null = null;
/** Server-side client for TEST SETUP ONLY (secret key, local stack). The app never uses it. */
export function serviceClient(): SupabaseClient {
  if (!adminClient) {
    const { url, secret } = assertLocalEnv();
    adminClient = createClient(url, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

export function user(key: string) {
  const u = userByKey[key];
  if (!u) throw new Error(`unknown fixture user ${key}`);
  return u;
}

export async function profileId(email: string): Promise<string> {
  const { data, error } = await serviceClient()
    .from('profiles')
    .select('id')
    .eq('email', email)
    .single();
  if (error) throw error;
  return data.id as string;
}

export async function login(page: Page, key: string, password = E2E_PASSWORD) {
  const u = user(key);
  await page.goto('/login');
  await page.locator('#username').fill(u.username);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: /^(Entrar|Sign in|Iniciar sesión)$/ }).click();
}

export async function loginAndWait(page: Page, key: string) {
  await login(page, key);
  const home = user(key).role === 'admin' ? '/admin' : '/app';
  await expect(page).toHaveURL(home);
  await expect(page.getByTestId('role-badge')).toBeVisible();
}

/** Reads the persisted supabase-js session from localStorage. */
export async function storedSession(
  page: Page,
): Promise<{ access_token: string; refresh_token: string; expires_at: number }> {
  const raw = await page.evaluate(() => localStorage.getItem('zpc.auth'));
  if (!raw) throw new Error('no stored session');
  return JSON.parse(raw);
}

/** Direct PostgREST call with a user's JWT: proves enforcement happens server-side. */
export async function restAs(accessToken: string, path: string, init: RequestInit = {}) {
  const { url } = assertLocalEnv();
  const apikey = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers ?? {}),
    },
  });
}

/**
 * Runs SQL on the LOCAL database (test setup only), e.g. to clear the public form's
 * rate-limit ledger between tests. Uses psql with DB_URL (default: the local stack).
 */
export function localSql(query: string): string {
  const dbUrl = process.env.DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  if (!['127.0.0.1', 'localhost'].includes(new URL(dbUrl).hostname)) {
    throw new Error('localSql only runs against the local database');
  }
  return execFileSync('psql', [dbUrl, '-qAtX', '-v', 'ON_ERROR_STOP=1', '-c', query], {
    encoding: 'utf8',
  }).trim();
}

/** Clears the sign-in lockout ledger (auth-login) so tests start from a clean state. */
export function resetLoginLimits() {
  localSql('delete from private.login_attempts');
}

/** Clears the public form's rate-limit ledger so tests start from a clean state. */
export function resetPublicFormLimits() {
  localSql('delete from private.public_submission_attempts');
}
