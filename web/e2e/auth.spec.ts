import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from './fixtures.mjs';
import {
  assertLocalEnv,
  login,
  loginAndWait,
  profileId,
  restAs,
  serviceClient,
  storedSession,
  user,
} from './helpers';

/**
 * Phase 02 validation scenarios (numbers follow the Phase 02 prompt, § 6).
 * Every authorization check is also verified directly against PostgREST with the user's JWT.
 */

test.describe('1. protected routes', () => {
  for (const path of ['/admin', '/app', '/admin/anything']) {
    test(`unauthenticated ${path} redirects to login`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL('/login');
      await expect(page.getByText('Entre para continuar.')).toBeVisible();
    });
  }
});

test('1b. after sign-in the user returns to the page originally requested', async ({ page }) => {
  await page.goto('/app');
  await expect(page).toHaveURL('/login');
  await login(page, 'admin');
  await expect(page).toHaveURL('/app'); // admins may open the operations area
  await expect(page.getByTestId('role-badge')).toBeVisible();
});

test('1c. a requested area the role cannot open is replaced by its home', async ({ page }) => {
  await page.goto('/admin');
  await login(page, 'supervisor');
  await expect(page).toHaveURL('/app');
});

test('2. valid credentials sign in (admin lands on the admin area)', async ({ page }) => {
  await loginAndWait(page, 'admin');
  await expect(page.getByRole('heading', { name: 'Olá, Ana' })).toBeVisible();
  await expect(page.getByTestId('role-badge')).toHaveText('Administrador (ADM)');
});

test('3. invalid credentials show an error and do not sign in', async ({ page }) => {
  await login(page, 'admin', 'Wrong-Password-1');
  await expect(page.getByRole('alert')).toHaveText('E-mail ou senha incorretos.');
  await expect(page).toHaveURL('/login');
  expect(await page.evaluate(() => localStorage.getItem('zpc.auth'))).toBeNull();
});

test('3b. client-side validation of the login form', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('Informe o e-mail.')).toBeVisible();
  await expect(page.getByText('Informe a senha.')).toBeVisible();
});

test('4. the session survives a page refresh', async ({ page }) => {
  await loginAndWait(page, 'supervisor');
  await page.reload();
  await expect(page).toHaveURL('/app');
  await expect(page.getByTestId('role-badge')).toHaveText('Encarregado');
});

test('5. logout ends the session and revokes its refresh token on the server', async ({ page }) => {
  await loginAndWait(page, 'supervisor');
  const before = await storedSession(page);
  await page.getByTestId('account-menu').click();
  await page.getByRole('menuitem', { name: 'Sair' }).click();
  await expect(page).toHaveURL('/login');
  await expect(page.getByText('Você saiu da sua conta.')).toBeVisible();
  await page.goto('/app');
  await expect(page).toHaveURL('/login');

  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: publishable!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: before.refresh_token }),
  });
  expect(res.status).toBe(400); // old refresh token can no longer mint sessions
});

test('5b. a session revoked on the server is detected on reload (session expiry handling)', async ({
  page,
}) => {
  await loginAndWait(page, 'supervisor');
  const s = await storedSession(page);
  const { error } = await serviceClient().auth.admin.signOut(s.access_token, 'global');
  expect(error).toBeNull();
  await page.reload();
  await expect(page).toHaveURL('/login');
  await expect(page.getByText('Sua sessão expirou. Entre novamente.')).toBeVisible();
});

test.describe('6. deactivated accounts', () => {
  test('a deactivated account cannot enter the application', async ({ page }) => {
    await login(page, 'deactivated');
    await expect(page).toHaveURL('/login');
    await expect(page.getByRole('alert')).toContainText('Sua conta foi desativada');
    expect(await page.evaluate(() => localStorage.getItem('zpc.auth'))).toBeNull();
  });

  test('deactivation while signed in revokes access (UI and database)', async ({ page }) => {
    const svc = serviceClient();
    const id = await profileId(user('supervisor').email);
    await loginAndWait(page, 'supervisor');
    const { access_token } = await storedSession(page);

    const before = await restAs(access_token, 'condominiums?select=name');
    expect((await before.json()).length).toBe(1);

    try {
      await svc
        .from('profiles')
        .update({ is_active: false, deactivated_at: new Date().toISOString() })
        .eq('id', id);

      // Database: the still-valid JWT no longer reads anything (BR-17).
      const after = await restAs(access_token, 'condominiums?select=name');
      expect(after.status).toBe(200);
      expect(await after.json()).toEqual([]);

      // UI: the next re-check (focus) signs the user out with an explanation.
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(page).toHaveURL('/login');
      await expect(page.getByRole('alert')).toContainText('Sua conta foi desativada');
    } finally {
      await svc.from('profiles').update({ is_active: true, deactivated_at: null }).eq('id', id);
    }
  });
});

test.describe('7. field supervisor cannot use administrative functions', () => {
  test('admin route shows access denied', async ({ page }) => {
    await loginAndWait(page, 'supervisor');
    await page.goto('/admin');
    await expect(page.getByTestId('access-denied')).toBeVisible();
    await expect(page.getByRole('navigation').getByText('Administração')).toHaveCount(0);
  });

  test('server rejects administrative writes and privilege escalation', async ({ page }) => {
    await loginAndWait(page, 'supervisor');
    const { access_token } = await storedSession(page);
    const id = await profileId(user('supervisor').email);

    const insert = await restAs(access_token, 'condominiums', {
      method: 'POST',
      body: JSON.stringify({ name: 'Rogue' }),
    });
    expect(insert.status).toBe(403);

    const promote = await restAs(access_token, `profiles?id=eq.${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(promote.status).toBe(403);

    const scope = await restAs(access_token, `profiles?id=eq.${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ condominium_scope: 'all' }),
    });
    expect(scope.status).toBe(403);

    const assign = await restAs(access_token, 'user_condominiums', {
      method: 'POST',
      body: JSON.stringify({ user_id: id, condominium_id: '00000000-0000-0000-0000-000000000000' }),
    });
    expect(assign.status).toBe(403);

    const audit = await restAs(access_token, 'audit_log?select=id');
    expect(await audit.json()).toEqual([]);

    // Only the assigned condominium is visible.
    const condos = await restAs(access_token, 'condominiums?select=name');
    expect(((await condos.json()) as { name: string }[]).map((c) => c.name)).toEqual([
      'Condomínio Teste Aurora',
    ]);
  });

  test('a forged role in JWT user metadata grants nothing', async ({ page }) => {
    await loginAndWait(page, 'supervisor');
    const { access_token } = await storedSession(page);
    const { url, publishable } = assertLocalEnv();
    // Any user can write their own user_metadata through the Auth API.
    const res = await fetch(`${url}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ data: { role: 'admin', condominium_scope: 'all' } }),
    });
    expect(res.status).toBe(200);
    await page.reload();
    await page.goto('/admin');
    await expect(page.getByTestId('access-denied')).toBeVisible();
    const { access_token: fresh } = await storedSession(page);
    const insert = await restAs(fresh, 'condominiums', {
      method: 'POST',
      body: JSON.stringify({ name: 'Rogue' }),
    });
    expect(insert.status).toBe(403);
    await fetch(`${url}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${fresh}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ data: {} }),
    });
  });
});

test.describe('8. coordinators cannot use administrative functions', () => {
  for (const key of ['generalCoordinator', 'assignedCoordinator']) {
    test(`${key}: admin route denied and admin writes rejected`, async ({ page }) => {
      await loginAndWait(page, key);
      await page.goto('/admin');
      await expect(page.getByTestId('access-denied')).toBeVisible();
      const { access_token } = await storedSession(page);
      const insert = await restAs(access_token, 'condominiums', {
        method: 'POST',
        body: JSON.stringify({ name: 'Rogue' }),
      });
      expect(insert.status).toBe(403);
      const audit = await restAs(access_token, 'audit_log?select=id');
      expect(await audit.json()).toEqual([]);
    });
  }

  test('assigned coordinator sees only assigned condominiums', async ({ page }) => {
    await loginAndWait(page, 'assignedCoordinator');
    await expect(page.getByTestId('scope-label')).toHaveText('Condomínios atribuídos');
    await expect(page.getByTestId('condominium-list').getByRole('listitem')).toHaveText([
      'Condomínio Teste Jardins',
    ]);
  });
});

test('9. a general coordinator keeps global scope, including new condominiums', async ({
  page,
}) => {
  const svc = serviceClient();
  await loginAndWait(page, 'generalCoordinator');
  await expect(page.getByTestId('scope-label')).toHaveText(
    'Coordenador geral · Todos os condomínios',
  );
  const { count } = await svc
    .from('condominiums')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true);
  await expect(page.getByTestId('condominium-count')).toHaveText(`Total: ${count}`);

  const name = `Condomínio Teste Novo ${Date.now()}`;
  const { data: created } = await svc.from('condominiums').insert({ name }).select('id').single();
  try {
    await page.reload();
    await expect(page.getByTestId('condominium-count')).toHaveText(`Total: ${(count ?? 0) + 1}`);
    await expect(page.getByTestId('condominium-list')).toContainText(name);
  } finally {
    // Condominiums are archived, never deleted (BR-19).
    await svc
      .from('condominiums')
      .update({ is_active: false, archived_at: new Date().toISOString() })
      .eq('id', created!.id);
  }
});

/**
 * Waits until the app has CONFIRMED the sign-out (Phase 08 fix for a CI race): the session is
 * gone from storage, the router is on /login and the login form is rendered. Navigating to
 * /login before this could race the in-flight sign-out, which then cleared the next session.
 */
async function expectSignedOut(page: Page) {
  await expect.poll(() => page.evaluate(() => localStorage.getItem('zpc.auth'))).toBeNull();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator('#email')).toBeVisible();
}

test('10. language preference persists per user and does not affect other users', async ({
  page,
}) => {
  const svc = serviceClient();
  await loginAndWait(page, 'supervisor');
  await page.getByTestId('language-selector').click();
  await page.getByRole('menuitemradio', { name: /Español/ }).click();
  await expect(page.getByRole('heading', { name: 'Hola, Eduardo' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');

  const read = async (email: string) =>
    (await svc.from('profiles').select('preferred_locale').eq('email', email).single()).data
      ?.preferred_locale;
  await expect.poll(() => read(user('supervisor').email)).toBe('es');
  expect(await read(user('generalCoordinator').email)).toBe('pt-BR');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Hola, Eduardo' })).toBeVisible();

  // Another user on the same browser gets THEIR preference, not the previous user's.
  await page.getByTestId('account-menu').click();
  await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
  await expectSignedOut(page);
  await loginAndWait(page, 'generalCoordinator');
  await expect(page.getByRole('heading', { name: 'Olá, Carlos' })).toBeVisible();

  // ...and the first user still gets Spanish on the next sign-in.
  await page.getByTestId('account-menu').click();
  await page.getByRole('menuitem', { name: 'Sair' }).click();
  await expectSignedOut(page);
  await loginAndWait(page, 'supervisor');
  await expect(page.getByRole('heading', { name: 'Hola, Eduardo' })).toBeVisible();
  await svc
    .from('profiles')
    .update({ preferred_locale: 'pt-BR' })
    .eq('email', user('supervisor').email);
});

test('10b. the signed-out language selector offers the three languages', async ({ page }) => {
  await page.goto('/login');
  await page.getByTestId('language-selector').click();
  await expect(page.getByRole('menuitemradio')).toHaveText([
    'PTPortuguês',
    'ENEnglish',
    'ESEspañol',
  ]);
  await page.getByRole('menuitemradio', { name: /English/ }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('11. public registration is unavailable', async ({ page }) => {
  await page.goto('/signup');
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  await page.goto('/login');
  await expect(page.getByRole('link', { name: /cadastr|sign up|regist/i })).toHaveCount(0);

  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: publishable!, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `intruder${Date.now()}@zap.test`,
      password: 'Intruder-Passw0rd',
    }),
  });
  expect(res.status).toBe(422);
  expect(((await res.json()) as { error_code?: string }).error_code).toBe('signup_disabled');
});

test('12. no privileged credential reaches the browser', async ({ page }) => {
  const { secret } = assertLocalEnv();
  const bodies: string[] = [];
  page.on('response', async (r) => {
    if (r.request().resourceType() === 'script') bodies.push(await r.text().catch(() => ''));
  });
  await loginAndWait(page, 'admin');
  expect(bodies.length).toBeGreaterThan(0);
  for (const body of bodies) {
    expect(body).not.toContain(secret);
    // The guard in src/lib/env.ts mentions the bare prefix; an actual key has material after it.
    expect(body).not.toMatch(/sb_secret_[A-Za-z0-9_-]{8,}/);
  }
});

test('password recovery: email link → new password → sign in', async ({ page }) => {
  const u = user('recovery');
  const svc = serviceClient();
  const mailpit = 'http://127.0.0.1:54324';
  await fetch(`${mailpit}/api/v1/messages`, { method: 'DELETE' });

  await page.goto('/forgot-password');
  await page.locator('#email').fill(u.email);
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await expect(page.getByText('Verifique seu e-mail')).toBeVisible();

  let html = '';
  await expect
    .poll(async () => {
      const list = (await (
        await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${u.email}`)}`)
      ).json()) as { messages?: { ID: string }[] };
      const id = list.messages?.[0]?.ID;
      if (!id) return false;
      html = ((await (await fetch(`${mailpit}/api/v1/message/${id}`)).json()) as { HTML: string })
        .HTML;
      return true;
    })
    .toBe(true);
  const link = /href="([^"]*token_hash=[^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&');
  expect(link).toContain('/reset-password?token_hash=');

  await page.goto(link!);
  await expect(page.getByRole('heading', { name: 'Criar nova senha' })).toBeVisible();
  await expect(page).toHaveURL('/reset-password'); // token removed from the address bar

  await page.locator('#new-password').fill('weakpassword');
  await page.locator('#confirm-password').fill('weakpassword');
  await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(
    page.getByText('A senha deve conter letras maiúsculas, minúsculas e números.'),
  ).toBeVisible();

  const newPassword = 'Brand-New-Passw0rd';
  await page.locator('#new-password').fill(newPassword);
  await page.locator('#confirm-password').fill(newPassword);
  await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(page).toHaveURL('/login');
  await expect(page.getByText('Senha alterada com sucesso.')).toBeVisible();

  await login(page, 'recovery', E2E_PASSWORD);
  await expect(page.getByRole('alert')).toHaveText('E-mail ou senha incorretos.');
  await login(page, 'recovery', newPassword);
  await expect(page).toHaveURL('/app');

  // The link is single-use.
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.removeItem('zpc.auth'));
  await page.goto(link!);
  await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();

  const id = await profileId(u.email);
  await svc.auth.admin.updateUserById(id, { password: E2E_PASSWORD });
});

test('responsive: mobile drawer navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAndWait(page, 'admin');
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'Abrir menu' }).click();
  await expect(nav).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
});
