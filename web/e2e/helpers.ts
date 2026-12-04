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
  await page.locator('#email').fill(u.email);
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
