import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from './fixtures.mjs';
import {
  assertLocalEnv,
  loginAndWait,
  localSql,
  resetLoginLimits,
  restAs,
  serviceClient,
  storedSession,
  user,
} from './helpers';

/**
 * Username sign-in and administrator-only account management (docs/AUTHENTICATION.md,
 * migration 20261211100000, Edge Functions auth-login and admin-users). Runs against the
 * real local Auth / PostgREST / Edge runtime. Accounts created here carry a per-run suffix.
 */
test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36).slice(-5);
const MAILPIT = 'http://127.0.0.1:54324';

async function fn(name: string, body: unknown, token?: string) {
  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      apikey: publishable!,
      Authorization: `Bearer ${token ?? publishable!}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  type Body = {
    access_token?: string;
    password?: string;
    error?: { code?: string; retry_after?: number };
  };
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Body };
}

const signIn = (username: string, password: string) => fn('auth-login', { username, password });

async function signInToken(username: string, password: string): Promise<string> {
  const r = await signIn(username, password);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.access_token as string;
}

async function mailCount(): Promise<number> {
  const res = await fetch(`${MAILPIT}/api/v1/messages`);
  return ((await res.json()) as { total: number }).total;
}

/** Creates an account through the real administrator screen and returns the one-time credentials. */
async function createInUi(
  page: Page,
  opts: { name: string; username: string; role: RegExp; condominium?: string; todos?: boolean },
) {
  await page.goto('/admin/team/new');
  await page.locator('#staff-name').fill(opts.name);
  await page.locator('#staff-username').fill(opts.username);
  await page.getByRole('radio', { name: opts.role }).check();
  if (opts.condominium)
    await page.getByTestId('condominium-choices').getByText(opts.condominium).click();
  if (opts.todos) await page.getByRole('checkbox', { name: /^TODOS/ }).check();
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByTestId('credentials')).toBeVisible();
  await expect(page.getByTestId('credentials-username')).toHaveText(opts.username);
  const password = (await page.getByTestId('credentials-password').textContent())!.trim();
  expect(password).toMatch(/^\d{8}$/);
  return password;
}

async function signInUi(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.evaluate(() => localStorage.removeItem('zpc.auth'));
  await page.reload();
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

const created: Record<string, { username: string; password: string }> = {};

test.beforeAll(async () => {
  resetLoginLimits();
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
});

test('1-3, 7. ADM creates an ADM, a COORDENADOR and an ENCARREGADO; each signs in with the shown username and password', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await loginAndWait(page, 'admin');
  const specs = [
    { key: 'admin', name: `Nova Adm ${RUN}`, role: /^Administrador/ },
    { key: 'coordinator', name: `Novo Coord ${RUN}`, role: /^Coordenador/, todos: true },
    {
      key: 'supervisor',
      name: `Novo Enc ${RUN}`,
      role: /^Encarregado/,
      condominium: 'Condomínio Teste Aurora',
    },
  ];
  for (const s of specs) {
    const username = `e2e.${s.key}.${RUN}`;
    const password = await createInUi(page, { ...s, username });
    created[s.key] = { username, password };
    // Once confirmed, the password is gone from the screen and cannot be shown again.
    await page.getByRole('button', { name: 'Concluir' }).click();
    await expect(page.getByTestId('credentials')).toHaveCount(0);
    await expect(page.getByText(password)).toHaveCount(0);
  }

  const svc = serviceClient();
  for (const [key, c] of Object.entries(created)) {
    const { data } = await svc
      .from('profiles')
      .select('role, email, is_active')
      .eq('username', c.username)
      .single();
    expect(data).toEqual({ role: key, email: null, is_active: true });
    // The account is active at once and signs in with exactly what was shown.
    await signInUi(page, c.username, c.password);
    await expect(page).toHaveURL(key === 'admin' ? '/admin' : '/app');
    await expect(page.getByTestId('role-badge')).toBeVisible();
    await page.getByTestId('account-menu').click();
    await expect(page.getByRole('menu')).toContainText(c.username);
    await page.keyboard.press('Escape');
  }

  // The Auth user behind each account has a private, undeliverable address; the ADM screens
  // never show it.
  const emails = localSql(
    `select string_agg(u.email, ',') from auth.users u join public.profiles p on p.id = u.id where p.username like 'e2e.%.${RUN}'`,
  ).split(',');
  expect(emails).toHaveLength(3);
  for (const e of emails) expect(e).toMatch(/^u-[0-9a-f]{32}@accounts\.zappro\.invalid$/);
  await signInUi(page, user('admin').username, E2E_PASSWORD);
  await expect(page).toHaveURL('/admin');
  await page.goto('/admin/team');
  await expect(page.locator('main')).not.toContainText('accounts.zappro.invalid');
});

test('the new ADM can create an ADM too; a duplicate username is refused', async () => {
  const token = await signInToken(created.admin!.username, created.admin!.password);
  const r = await fn(
    'admin-users',
    {
      action: 'create_account',
      full_name: `Adm2 ${RUN}`,
      username: `e2e.adm2.${RUN}`,
      role: 'admin',
    },
    token,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.password).toMatch(/^\d{8}$/);
  const dup = await fn(
    'admin-users',
    {
      action: 'create_account',
      full_name: 'Dup',
      username: created.coordinator!.username,
      role: 'coordinator',
    },
    token,
  );
  expect(dup.status).toBe(409);
  expect(dup.body.error?.code).toBe('username_exists');
});

test('4-6. a COORDENADOR or an ENCARREGADO cannot create accounts, reset passwords or grant themselves ADM', async ({
  page,
}) => {
  for (const key of ['coordinator', 'supervisor'] as const) {
    const c = created[key]!;
    const token = await signInToken(c.username, c.password);
    for (const role of ['admin', 'coordinator', 'supervisor']) {
      const r = await fn(
        'admin-users',
        { action: 'create_account', full_name: 'X', username: `e2e.rogue.${key}.${RUN}`, role },
        token,
      );
      expect(r.status, `${key} creating ${role}`).toBe(403);
    }
    const reset = await fn(
      'admin-users',
      {
        action: 'reset_password',
        user_id: localSql(
          `select id from public.profiles where username = '${created.admin!.username}'`,
        ),
      },
      token,
    );
    expect(reset.status).toBe(403);
    const me = localSql(`select id from public.profiles where username = '${c.username}'`);
    const promote = await restAs(token, `profiles?id=eq.${me}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(promote.status).toBe(403);
    const rpc = await restAs(token, 'rpc/admin_set_staff_access', {
      method: 'POST',
      body: JSON.stringify({
        p_user_id: me,
        p_role: 'admin',
        p_scope: 'all',
        p_condominium_ids: [],
      }),
    });
    expect(rpc.status).toBe(403);
    const direct = await restAs(token, 'rpc/admin_create_account_profile', {
      method: 'POST',
      body: JSON.stringify({
        p_user_id: me,
        p_full_name: 'x',
        p_username: 'x.y.z',
        p_phone: null,
        p_role: 'admin',
        p_scope: 'all',
        p_condominium_ids: [],
      }),
    });
    expect(direct.status).toBe(403);
    expect(localSql(`select role from public.profiles where id = '${me}'`)).toBe(key);
  }
  // No account administration screen for a non-ADM.
  await signInUi(page, created.coordinator!.username, created.coordinator!.password);
  await expect(page).toHaveURL('/app');
  await page.goto('/admin/team/new');
  await expect(page.getByTestId('access-denied')).toBeVisible();
});

test('8. the ADM generates a new password: shown once, the old one stops working, open sessions end', async ({
  page,
}) => {
  const c = created.coordinator!;
  const oldToken = await signInToken(c.username, c.password);
  expect(
    ((await (await restAs(oldToken, 'condominiums?select=id')).json()) as unknown[]).length,
  ).toBeGreaterThan(0);

  await signInUi(page, user('admin').username, E2E_PASSWORD);
  await expect(page).toHaveURL('/admin');
  const id = localSql(`select id from public.profiles where username = '${c.username}'`);
  await page.goto(`/admin/team/${id}`);
  await page.getByTestId('new-password').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Gerar nova senha' }).click();
  await expect(page.getByTestId('credentials-username')).toHaveText(c.username);
  const fresh = (await page.getByTestId('credentials-password').textContent())!.trim();
  expect(fresh).toMatch(/^\d{8}$/);
  await page.getByRole('button', { name: 'Concluir' }).click();
  await expect(
    page.getByText('Nova senha gerada. As sessões anteriores foram encerradas.'),
  ).toBeVisible();
  await expect(page.getByText(fresh)).toHaveCount(0);

  // The session issued with the old password reads nothing any more.
  expect(await (await restAs(oldToken, 'condominiums?select=id')).json()).toEqual([]);
  if (fresh !== c.password) {
    const old = await signIn(c.username, c.password);
    expect(old.status).toBe(401);
  }
  await signInToken(c.username, fresh);
  created.coordinator = { username: c.username, password: fresh };

  // An administrator cannot reset their own password (another ADM must do it).
  const adminToken = (await storedSession(page)).access_token;
  const self = await fn(
    'admin-users',
    {
      action: 'reset_password',
      user_id: localSql(
        `select id from public.profiles where username = '${user('admin').username}'`,
      ),
    },
    adminToken,
  );
  expect(self.status).toBe(422);
  expect(self.body.error?.code).toBe('self');
});

test('sign-in protection: generic errors, per-username lockout (unknown usernames too), no enumeration', async () => {
  resetLoginLimits();
  const c = created.supervisor!;
  const wrong = c.password === '00000000' ? '11111111' : '00000000';
  const unknownName = `nobody.${RUN}`;

  const a = await signIn(c.username, wrong);
  const b = await signIn(unknownName, wrong);
  expect(a).toEqual({ status: 401, body: { error: { code: 'invalid_credentials' } } });
  expect(b).toEqual(a); // existing and unknown usernames are indistinguishable
  expect((await signIn(c.username, 'abc')).status).toBe(401); // malformed: same answer

  for (let i = 0; i < 4; i++) {
    await signIn(c.username, wrong);
    await signIn(unknownName, wrong);
  }
  const locked = await signIn(c.username, c.password); // even the right password
  expect(locked.status).toBe(429);
  expect(locked.body.error?.code).toBe('locked');
  expect(locked.body.error?.retry_after).toBeGreaterThan(800);
  const lockedUnknown = await signIn(unknownName, wrong);
  expect(lockedUnknown.status).toBe(429);
  expect(lockedUnknown.body.error?.code).toBe('locked');
  // Other accounts are not affected.
  await signInToken(created.admin!.username, created.admin!.password);

  // The lock lifts after 15 minutes (simulated) or when an ADM generates a new password.
  localSql(
    `update private.login_attempts set created_at = now() - interval '16 minutes' where username = '${c.username}'`,
  );
  await signInToken(c.username, c.password);
  resetLoginLimits();
});

test('9. no e-mail anywhere: no e-mail field, no recovery routes, and Supabase Auth sends nothing', async ({
  page,
}) => {
  await page.goto('/login');
  await expect(page.locator('#username')).toBeVisible();
  await expect(page.locator('input[type=email]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /esquec|forgot|olvid/i })).toHaveCount(0);
  await expect(page.getByText(/Peça a um administrador/)).toBeVisible();
  for (const path of ['/forgot-password', '/reset-password']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  }

  // Direct Auth API requests that would normally send e-mail are answered without sending any
  // (Send Email hook) and look the same for any address.
  const { url, publishable } = assertLocalEnv();
  const internal = localSql(
    `select u.email from auth.users u join public.profiles p on p.id = u.id where p.username = '${created.supervisor!.username}'`,
  );
  for (const email of [internal, user('admin').email, `nobody.${RUN}@zap.test`]) {
    const r = await fetch(`${url}/auth/v1/recover`, {
      method: 'POST',
      headers: { apikey: publishable!, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    expect(r.status, email).toBe(200);
  }
  const token = await signInToken(created.supervisor!.username, created.supervisor!.password);
  await fetch(`${url}/auth/v1/user`, {
    method: 'PUT',
    headers: {
      apikey: publishable!,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: `changed.${RUN}@zap.test` }),
  });
  await fetch(`${url}/auth/v1/reauthenticate`, {
    headers: { apikey: publishable!, Authorization: `Bearer ${token}` },
  });
  await new Promise((r) => setTimeout(r, 1500));
  expect(await mailCount()).toBe(0);
});
