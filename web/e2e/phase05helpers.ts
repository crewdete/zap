import { createServer, type IncomingMessage, type Server } from 'node:http';
import { expect, type Page } from '@playwright/test';
import { E2E_PASSWORD } from './fixtures.mjs';
import { assertLocalEnv, localSql, profileId, serviceClient, user } from './helpers';
import { createSubscriber, type TestSubscriber } from './webpushDecrypt';

/**
 * Phase 05 test setup (LOCAL stack only). Every run creates its own condominiums, staff and
 * QR Codes with a run suffix, so tests never depend on each other's data.
 */

export const RUN = Date.now().toString(36).slice(-5).toUpperCase();
export const PROTOCOL = /^ZP-\d{4}-[2-9A-HJ-NP-Z]{6}$/;

export interface Staff {
  id: string;
  /** Sign-in name. */
  username: string;
  /** Internal Auth identifier (reserved .test domain); used only for API-level sign-in in tests. */
  email: string;
  name: string;
}

/** Creates (or resets) an Auth user + profile with the given access, like the seed script. */
export async function createStaff(
  key: string,
  role: 'coordinator' | 'supervisor' | 'admin',
  scope: 'all' | 'assigned',
  condominiumIds: string[],
): Promise<Staff> {
  const svc = serviceClient();
  const username = `p5-${key}-${RUN}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);
  const email = `${username}@zap.test`;
  const name = `${key[0]!.toUpperCase()}${key.slice(1)} ${RUN}`;
  const { data, error } = await svc.auth.admin.createUser({
    email,
    password: E2E_PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  const id = data.user.id;
  const needsAssignments = scope === 'assigned';
  const { error: e1 } = await svc.from('profiles').insert({
    id,
    full_name: name,
    username,
    email,
    role,
    condominium_scope: scope,
    is_active: !needsAssignments,
    deactivated_at: needsAssignments ? new Date().toISOString() : null,
    preferred_locale: 'pt-BR',
  });
  if (e1) throw e1;
  for (const c of condominiumIds) {
    const { error: e2 } = await svc
      .from('user_condominiums')
      .insert({ user_id: id, condominium_id: c });
    if (e2) throw e2;
  }
  if (needsAssignments) {
    const { error: e3 } = await svc
      .from('profiles')
      .update({ is_active: true, deactivated_at: null })
      .eq('id', id);
    if (e3) throw e3;
  }
  return { id, username, email, name };
}

/** Condominium + environment on TÉRREO + active QR Code. */
export async function condominiumWithQr(suffix: string, environment = 'Hall de entrada') {
  const svc = serviceClient();
  const adminId = await profileId(user('admin').email);
  const { data: condo, error } = await svc
    .from('condominiums')
    .insert({
      name: `Condomínio Teste ${suffix} ${RUN}`,
      address: 'Rua P5, 1',
      created_by: adminId,
    })
    .select('id, name')
    .single();
  if (error) throw error;
  const { data: ground } = await svc
    .from('condominium_levels')
    .select('id')
    .eq('condominium_id', condo.id)
    .eq('kind', 'ground')
    .single();
  const { data: env, error: e1 } = await svc
    .from('environments')
    .insert({
      condominium_id: condo.id,
      name: environment,
      level_id: ground!.id,
      created_by: adminId,
    })
    .select('id')
    .single();
  if (e1) throw e1;
  const { data: qr, error: e2 } = await svc
    .from('qr_codes')
    .insert({ environment_id: env.id, label: 'TESTE', created_by: adminId })
    .select('id, public_token')
    .single();
  if (e2) throw e2;
  return {
    condo: condo as { id: string; name: string },
    envId: env.id as string,
    token: qr.public_token as string,
  };
}

function publicFormUrl() {
  return `${assertLocalEnv().url}/functions/v1/public-form`;
}

async function publicPost(body: unknown) {
  const res = await fetch(publicFormUrl(), {
    method: 'POST',
    headers: { apikey: assertLocalEnv().publishable!, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A resident submission through the real public-form function (optional real attachments). */
export async function submitManifestation(
  token: string,
  opts: {
    category?: string;
    observation?: string | null;
    files?: { kind: 'photo' | 'video'; mime: string; name: string; bytes: Buffer }[];
  } = {},
): Promise<{ protocol: string; occurrenceId: string; manifestationId: string }> {
  localSql('delete from private.public_submission_attempts');
  const ids: string[] = [];
  for (const f of opts.files ?? []) {
    const slot = await publicPost({
      action: 'upload',
      token,
      kind: f.kind,
      mime: f.mime,
      size: f.bytes.length,
      name: f.name,
    });
    expect(slot.status, JSON.stringify(slot.body)).toBe(200);
    const put = await fetch(`${assertLocalEnv().url}${slot.body.upload_url as string}`, {
      method: 'PUT',
      headers: {
        apikey: assertLocalEnv().publishable!,
        'Content-Type': f.mime,
        'x-upsert': 'false',
      },
      body: new Uint8Array(f.bytes),
    });
    expect(put.status).toBe(200);
    ids.push(slot.body.upload_id as string);
  }
  const res = await publicPost({
    action: 'submit',
    token,
    category: opts.category ?? 'caretaking_attention',
    observation:
      opts.observation === undefined
        ? 'Lâmpada queimada no hall (teste automatizado).'
        : opts.observation,
    submission_key: crypto.randomUUID(),
    attachments: ids,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const protocol = res.body.protocol as string;
  expect(protocol).toMatch(PROTOCOL);
  const { data: m } = await serviceClient()
    .from('manifestations')
    .select('id')
    .eq('protocol', protocol)
    .single();
  // Compliments have no occurrence (BR-107): occurrenceId is then ''.
  const { data } = await serviceClient()
    .from('occurrences')
    .select('id')
    .eq('protocol', protocol)
    .maybeSingle();
  return {
    protocol,
    occurrenceId: (data?.id as string | undefined) ?? '',
    manifestationId: m!.id as string,
  };
}

export async function loginAs(page: Page, staff: Staff, expectHome = true) {
  await page.goto('/login');
  await page.locator('#username').fill(staff.username);
  await page.locator('#password').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: /^(Entrar|Sign in|Iniciar sesión)$/ }).click();
  if (expectHome) await expect(page.getByTestId('role-badge')).toBeVisible();
}

/** Password sign-in through Auth (for direct API calls with the user's own JWT). */
export async function accessToken(email: string): Promise<string> {
  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: publishable!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: E2E_PASSWORD }),
  });
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error(`sign-in failed for ${email}`);
  return body.access_token;
}

export async function rpcAs(token: string, fn: string, args: Record<string, unknown>) {
  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: publishable!,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

export async function mediaAs(token: string | null, body: unknown) {
  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/functions/v1/occurrence-media`, {
    method: 'POST',
    headers: {
      apikey: publishable!,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => null)) as Record<string, unknown> | null,
  };
}

/** Points the database's push outbox at the local dispatch-push function (local only). */
export function enableLocalDispatch() {
  localSql(
    "update private.push_settings set dispatch_url = 'http://supabase_kong_zap-pro-connect:8000/functions/v1/dispatch-push'",
  );
}

export interface ReceivedPush {
  path: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

/**
 * A mock browser push service on the Docker host. The dispatch-push function (in Docker)
 * reaches it at the network gateway; supabase/.env must allow that origin for tests
 * (PUSH_TEST_ENDPOINT_ORIGINS). Replies 201 like FCM/Mozilla, or the status set per path.
 */
export const MOCK_PUSH_PORT = 8099;
/** Docker network gateway as seen from the edge-runtime container (override: PUSH_TEST_HOST). */
export const MOCK_PUSH_ORIGIN = `http://${process.env.PUSH_TEST_HOST ?? '172.18.0.1'}:${MOCK_PUSH_PORT}`;

export async function startMockPushService() {
  const received: ReceivedPush[] = [];
  const statusFor = new Map<string, number>();
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(statusFor.get(req.url ?? '') ?? 201);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(MOCK_PUSH_PORT, '0.0.0.0', resolve));
  return {
    received,
    statusFor,
    subscriber(path: string): TestSubscriber & { endpoint: string } {
      return { ...createSubscriber(), endpoint: `${MOCK_PUSH_ORIGIN}${path}` };
    },
    // Push senders keep connections alive; drop them so close() cannot hang.
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Pushes received for one endpoint path, waiting up to `ms`. */
export async function waitForPushes(
  received: ReceivedPush[],
  path: string,
  count: number,
  ms = 15_000,
): Promise<ReceivedPush[]> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const hits = received.filter((r) => r.path === path);
    if (hits.length >= count) return hits;
    await new Promise((r) => setTimeout(r, 250));
  }
  return received.filter((r) => r.path === path);
}
