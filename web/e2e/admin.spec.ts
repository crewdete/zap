import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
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
 * Phase 03/04 validation: condominium / environment / staff / QR Code administration.
 * Runs against the real local Supabase stack (database, Auth, Edge Function, Mailpit).
 * Every permission is checked twice: through the UI and directly against PostgREST with the
 * user's own JWT. Records created here carry a per-run suffix and are clearly test data.
 */

const RUN = Date.now().toString(36).slice(-5).toUpperCase();

/** One isolated test condominium per test (TÉRREO is created with it). */
async function svcSetup(suffix: string) {
  const svc = serviceClient();
  const adminId = await profileId(user('admin').email);
  const { data: condo, error: e1 } = await svc
    .from('condominiums')
    .insert({
      name: `Condomínio Teste ${suffix} ${RUN}`,
      address: 'Rua de Teste, 900',
      created_by: adminId,
    })
    .select('id, name')
    .single();
  if (e1) throw e1;
  return { svc, adminId, condo: condo as { id: string; name: string } };
}

/**
 * Archive (never delete, BR-19) every condominium this run created, so the test data does not
 * accumulate as active condominiums and affect other suites (e.g. lists with a display limit).
 */
test.afterAll(async () => {
  const { error } = await serviceClient()
    .from('condominiums')
    .update({ is_active: false, archived_at: new Date().toISOString() })
    .like('name', `Condomínio Teste % ${RUN}`)
    .eq('is_active', true);
  if (error) throw error;
});

async function rpcAs(token: string, fn: string, args: Record<string, unknown>) {
  return restAs(token, `rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
}

async function adminToken(page: Page) {
  await loginAndWait(page, 'admin');
  return (await storedSession(page)).access_token;
}

function decodePng(buffer: Buffer): string | null {
  const png = PNG.sync.read(buffer);
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

// ---------------------------------------------------------------------------------- condominiums
test.describe('condominium management', () => {
  test('create, prevent duplicates, edit, deactivate and reactivate (history kept)', async ({
    page,
  }) => {
    const name = `Condomínio Teste Primavera ${RUN}`;
    await loginAndWait(page, 'admin');
    await page.getByRole('navigation').getByRole('link', { name: 'Condomínios' }).click();
    await expect(page).toHaveURL('/admin/condominiums');

    // Required field validation (step 1 of the creation wizard).
    const dialog = page.getByTestId('condominium-dialog');
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    await expect(dialog).toContainText('Preencha este campo.');

    await page.locator('#condominium-name').fill(name);
    await page.locator('#condominium-address').fill('Av. de Teste, 10');
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    // Step 2: the building structure starts with TÉRREO only.
    await expect(dialog.getByTestId('structure-card')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Cadastrar condomínio' }).click();
    await expect(page.getByText(`Condomínio ${name} cadastrado.`)).toBeVisible();
    await expect(page.getByTestId('condominium-table')).toContainText(name);

    // Duplicate (same name + address, different case/spacing) is refused by the database;
    // the wizard returns to step 1 with the message.
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await page.locator('#condominium-name').fill(`  ${name.toUpperCase()} `);
    await page.locator('#condominium-address').fill('av. de teste, 10');
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    await dialog.getByRole('button', { name: 'Cadastrar condomínio' }).click();
    await expect(dialog).toContainText('Já existe um condomínio com este nome e endereço.');
    await expect(page.locator('#condominium-name')).toBeVisible();
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Cancelar' }).click();

    // Edit keeps the same internal id.
    await page.getByRole('link', { name }).click();
    const id = page.url().split('/').pop()!;
    await page.getByRole('button', { name: 'Editar', exact: true }).click();
    await page.locator('#condominium-address').fill('Av. de Teste, 20');
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText('Av. de Teste, 20')).toBeVisible();
    expect(page.url()).toContain(id);

    // Deactivate with confirmation, then reactivate.
    await page.getByRole('button', { name: 'Desativar', exact: true }).first().click();
    await expect(page.getByTestId('confirm-dialog')).toContainText('Desativar condomínio?');
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Desativar' }).click();
    await expect(page.getByText('Condomínio desativado.')).toBeVisible();
    await expect(page.getByTestId('structure-add-child').first()).toBeDisabled();
    await page.getByRole('button', { name: 'Reativar' }).click();
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Reativar' }).click();
    await expect(page.getByText('Condomínio reativado.')).toBeVisible();

    // Nothing deleted; every step is in the append-only audit log, attributed to the admin.
    const svc = serviceClient();
    const adminId = await profileId(user('admin').email);
    const { data: audit } = await svc
      .from('audit_log')
      .select('action, actor_id, old_data, new_data, changed_fields')
      .eq('table_name', 'condominiums')
      .eq('record_id', id)
      .order('id');
    expect(audit!.map((a) => a.action)).toEqual(['insert', 'update', 'update', 'update']);
    expect(audit!.every((a) => a.actor_id === adminId)).toBe(true);
    expect(audit![1]!.old_data.address).toBe('Av. de Teste, 10');
    expect(audit![1]!.new_data.address).toBe('Av. de Teste, 20');
    expect(audit![2]!.changed_fields).toEqual(expect.arrayContaining(['is_active', 'archived_at']));
  });

  test('non-administrators cannot create or change condominiums (server-side)', async ({
    page,
  }) => {
    const { condo } = await svcSetup('Bloqueio');
    for (const key of ['generalCoordinator', 'supervisor']) {
      await loginAndWait(page, key);
      const { access_token } = await storedSession(page);
      const ins = await restAs(access_token, 'condominiums', {
        method: 'POST',
        body: JSON.stringify({ name: `Rogue ${RUN}` }),
      });
      expect(ins.status).toBe(403);
      const upd = await restAs(access_token, `condominiums?id=eq.${condo.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Hijacked' }),
      });
      expect(await upd.json()).toEqual([]); // RLS: no row is updatable
      await page.goto('/admin/condominiums');
      await expect(page.getByTestId('access-denied')).toBeVisible();
      await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    }
    const { data } = await serviceClient()
      .from('condominiums')
      .select('name')
      .eq('id', condo.id)
      .single();
    expect(data!.name).toBe(condo.name);
  });
});

// ---------------------------------------------------------------------------------- environments
test.describe('environments', () => {
  test('custom names, mandatory parent level, same name under different parents, order, deactivation, isolation', async ({
    page,
  }) => {
    const { svc, condo } = await svcSetup('Ambientes');
    const token = await adminToken(page);
    // Building structure: GARAGEM -1, TÉRREO (created with the condominium), 1º ANDAR.
    const { data: ground } = await svc
      .from('condominium_levels')
      .select('id')
      .eq('condominium_id', condo.id)
      .eq('kind', 'ground')
      .single();
    const saved = await rpcAs(token, 'admin_save_condominium_structure', {
      p_condominium_id: condo.id,
      p_levels: [
        { id: null, kind: 'floor' },
        { id: ground!.id, kind: 'ground' },
        { id: null, kind: 'garage' },
      ],
      p_expected_version: 1,
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toBe(2); // the next structure version

    await page.goto(`/admin/condominiums/${condo.id}`);
    // Environments are managed in the Structure tab (the default tab), from their parent level.
    const panel = page.getByTestId('structure-panel');
    const level = (label: string) =>
      panel.locator(`[data-testid="structure-item"][data-label="${label}"]`);
    const children = (label: string) =>
      level(label)
        .getByTestId('structure-child')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-name')));
    const dialog = page.getByTestId('new-environment-dialog');
    const create = async (parent: string, name: string, location = '') => {
      await level(parent).getByTestId('structure-add-child').click();
      // The parent is fixed (title), never chosen: no parent selector, no "whole condominium".
      await expect(dialog.getByRole('heading')).toHaveText(`Novo ambiente — ${parent}`);
      await expect(dialog.locator('select')).toHaveCount(0);
      await dialog.locator('#environment-name').fill(name);
      await dialog.locator('#environment-location').fill(location);
      await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
    };
    await level('TÉRREO').getByTestId('structure-add-child').click();
    await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
    await expect(dialog).toContainText('Preencha este campo.');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();

    for (const [name, location, parent] of [
      ['Garagem G1', 'Subsolo 1', 'GARAGEM -1'],
      ['Salão de festas', 'Térreo', 'TÉRREO'],
      ['Academia', '', 'TÉRREO'],
      ['Salão de festas', '', '1º ANDAR'],
    ]) {
      await create(parent!, name!, location!);
      await expect(dialog).toHaveCount(0);
      // Shown under its parent at once, without reloading the page.
      await expect(
        level(parent!).locator(`[data-testid="structure-child"][data-name="${name}"]`),
      ).toHaveCount(1);
    }
    // Every level also has its default environment (created with the level, BR-98).
    await expect(panel.getByTestId('structure-child')).toHaveCount(7);
    expect(await children('GARAGEM -1')).toEqual(['Estacionamento G1', 'Garagem G1']);
    expect(await children('TÉRREO')).toEqual(['Hall', 'Salão de festas', 'Academia']);
    expect(await children('1º ANDAR')).toEqual(['Andar 1', 'Salão de festas']);
    await expect(
      level('GARAGEM -1').locator('[data-testid="structure-child"][data-name="Garagem G1"]'),
    ).toContainText('Subsolo 1');
    const { data: stored } = await svc
      .from('environments')
      .select('name, level_id')
      .eq('condominium_id', condo.id);
    expect(stored!.every((e) => e.level_id !== null)).toBe(true);
    expect(stored!.filter((e) => e.name === 'Salão de festas')).toHaveLength(2);

    // Duplicate name under the same parent is refused.
    await create('GARAGEM -1', 'garagem g1 ');
    await expect(dialog).toContainText('Já existe um ambiente ativo com este nome neste nível.');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();

    // Manual order among siblings: move "Academia" above "Salão de festas" on TÉRREO.
    await expect(
      page.getByRole('button', { name: 'Mover TÉRREO → Hall para cima' }),
    ).toBeDisabled();
    await page.getByRole('button', { name: 'Mover TÉRREO → Academia para cima' }).click();
    await expect.poll(() => children('TÉRREO')).toEqual(['Hall', 'Academia', 'Salão de festas']);
    const { data: ordered } = await svc
      .from('environments')
      .select('name')
      .eq('condominium_id', condo.id)
      .order('sort_order');
    // Display order, top to bottom: 1º ANDAR, TÉRREO, GARAGEM -1 (defaults left out here).
    const defaults = ['Hall', 'Andar 1', 'Estacionamento G1'];
    expect(ordered!.map((e) => e.name).filter((n) => !defaults.includes(n))).toEqual([
      'Salão de festas',
      'Academia',
      'Salão de festas',
      'Garagem G1',
    ]);

    // Deactivate one environment (kept, marked inactive), then the same name can be reused.
    const salaoTerreo = level('TÉRREO').locator(
      '[data-testid="structure-child"][data-name="Salão de festas"]',
    );
    await salaoTerreo.getByRole('button', { name: 'Desativar TÉRREO → Salão de festas' }).click();
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Desativar' }).click();
    await expect(salaoTerreo).toHaveAttribute('data-inactive', 'true');
    await expect(salaoTerreo).toContainText('desativado');

    // Isolation: a supervisor of another condominium sees none of these environments.
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'supervisor');
    const sup = (await storedSession(page)).access_token;
    const envs = await restAs(sup, `environments?condominium_id=eq.${condo.id}&select=id`);
    expect(await envs.json()).toEqual([]);
    const insert = await restAs(sup, 'environments', {
      method: 'POST',
      body: JSON.stringify({ condominium_id: condo.id, name: 'Rogue', level_id: ground!.id }),
    });
    expect(insert.status).toBe(403);
    // ...while a general coordinator sees them (scope 'all' includes new condominiums).
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'generalCoordinator');
    const gc = (await storedSession(page)).access_token;
    const gcEnvs = await restAs(gc, `environments?condominium_id=eq.${condo.id}&select=name`);
    expect((await gcEnvs.json()).length).toBe(7);
  });
});

// ----------------------------------------------------------------------------------------- staff
test.describe('staff administration', () => {
  test('account creation → the person signs in with the one-time credentials and the assigned scope', async ({
    page,
  }) => {
    const { condo } = await svcSetup('Conta');
    const username = `conta.${RUN.toLowerCase()}`;

    await loginAndWait(page, 'admin');
    await page.getByRole('navigation').getByRole('link', { name: 'Equipe' }).click();
    await page.getByRole('link', { name: 'Criar conta' }).click();
    await page.locator('#staff-name').fill(`Ivo Conta ${RUN}`);
    await page.locator('#staff-username').fill(username);
    // Supervisor without condominiums is refused before anything is created.
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(
      page.getByText(
        'Encarregados e coordenadores com atribuição precisam de pelo menos um condomínio.',
      ),
    ).toBeVisible();
    await page.getByTestId('condominium-choices').getByText(condo.name).click();
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(page.getByTestId('credentials-username')).toHaveText(username);
    const password = (await page.getByTestId('credentials-password').textContent())!.trim();
    expect(password).toMatch(/^\d{8}$/);
    await page.getByRole('button', { name: 'Concluir' }).click();
    await page.getByRole('link', { name: 'Abrir a conta' }).click();
    await expect(page.getByTestId('status-detail')).toContainText(
      'A conta pode entrar no sistema.',
    );

    // A duplicate username is refused (case-insensitive).
    await page.goto('/admin/team/new');
    await page.locator('#staff-name').fill('Duplicado');
    await page.locator('#staff-username').fill(username.toUpperCase());
    await page.getByTestId('condominium-choices').getByText(condo.name).click();
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(page.getByText('Este nome de usuário já está em uso.')).toBeVisible();

    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await page.goto('/login');
    await page.locator('#username').fill(username);
    await page.locator('#password').fill(password);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page).toHaveURL('/app');
    await expect(page.getByTestId('condominium-list')).toHaveText(condo.name);
  });

  test('role, scope and assignments: changes apply immediately and are enforced server-side', async ({
    page,
  }) => {
    const { svc, condo } = await svcSetup('Atribuicao');
    const coordId = await profileId(user('assignedCoordinator').email);
    const { data: jardins } = await svc
      .from('condominiums')
      .select('id')
      .eq('name', 'Condomínio Teste Jardins')
      .single();

    // The coordinator is signed in in another context before the change.
    const other = await page.context().browser()!.newContext({ baseURL: 'http://127.0.0.1:3000' });
    const coordPage = await other.newPage();
    await loginAndWait(coordPage, 'assignedCoordinator');
    const coordToken = (await storedSession(coordPage)).access_token;
    expect(
      await (await restAs(coordToken, `condominiums?id=eq.${condo.id}&select=id`)).json(),
    ).toEqual([]);

    await loginAndWait(page, 'admin');
    await page.goto(`/admin/team/${coordId}`);
    await page.getByTestId('condominium-choices').getByText(condo.name).click();
    await page.getByRole('button', { name: 'Salvar acesso' }).click();
    await expect(page.getByText('Acesso atualizado.')).toBeVisible();
    await expect(page.getByTestId('effective-permissions')).toContainText(condo.name);

    // Same, still valid JWT: now reads the new condominium (no token refresh needed).
    expect(
      (await (await restAs(coordToken, `condominiums?id=eq.${condo.id}&select=id`)).json()).length,
    ).toBe(1);

    // Removing every assignment of an assigned coordinator is refused (BR-56).
    await page.getByTestId('condominium-choices').getByText(condo.name).click();
    await page.getByTestId('condominium-choices').getByText('Condomínio Teste Jardins').click();
    await page.getByRole('button', { name: 'Salvar acesso' }).click();
    await expect(
      page.getByText(
        'Encarregados e coordenadores com atribuição precisam de pelo menos um condomínio.',
      ),
    ).toBeVisible();

    // Direct API bypass attempt is refused by the database as well.
    const adminTok = (await storedSession(page)).access_token;
    const bypass = await rpcAs(adminTok, 'admin_set_staff_access', {
      p_user_id: coordId,
      p_role: 'supervisor',
      p_scope: 'assigned',
      p_condominium_ids: [],
    });
    expect(bypass.status).toBe(400);

    // Restore the fixture assignment (Jardins only).
    const restore = await rpcAs(adminTok, 'admin_set_staff_access', {
      p_user_id: coordId,
      p_role: 'coordinator',
      p_scope: 'assigned',
      p_condominium_ids: [jardins!.id],
    });
    expect(restore.status).toBe(204);
    expect(
      await (await restAs(coordToken, `condominiums?id=eq.${condo.id}&select=id`)).json(),
    ).toEqual([]);
    await other.close();
  });

  test('administrators cannot change their own role, scope or status (UI and API)', async ({
    page,
  }) => {
    const adminId = await profileId(user('admin').email);
    await loginAndWait(page, 'admin');
    await page.goto(`/admin/team/${adminId}`);
    await expect(page.getByText('Esta é a sua conta.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Salvar acesso' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Suspender' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Desativar' })).toBeDisabled();

    const token = (await storedSession(page)).access_token;
    const demote = await rpcAs(token, 'admin_set_staff_access', {
      p_user_id: adminId,
      p_role: 'coordinator',
      p_scope: 'all',
      p_condominium_ids: [],
    });
    expect(demote.status).toBe(403);
    const status = await rpcAs(token, 'admin_set_staff_status', {
      p_user_id: adminId,
      p_status: 'deactivated',
      p_reason: null,
    });
    expect(status.status).toBe(403);
    const patch = await restAs(token, `profiles?id=eq.${adminId}`, {
      method: 'PATCH',
      body: JSON.stringify({ condominium_scope: 'assigned' }),
    });
    expect(patch.status).toBe(403);
  });

  test('non-administrators cannot call staff administration (function and RPCs)', async ({
    page,
  }) => {
    const supId = await profileId(user('supervisor').email);
    await loginAndWait(page, 'generalCoordinator');
    const token = (await storedSession(page)).access_token;
    const { url, publishable } = assertLocalEnv();
    const fn = await fetch(`${url}/functions/v1/admin-users`, {
      method: 'POST',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'set_status', user_id: supId, status: 'deactivated' }),
    });
    expect(fn.status).toBe(403);
    const rpc = await rpcAs(token, 'admin_set_staff_status', {
      p_user_id: supId,
      p_status: 'suspended',
      p_reason: 'x',
    });
    expect(rpc.status).toBe(403);
    const auth = await rpcAs(token, 'admin_staff_auth_status', {});
    // Auth details (invitation, last sign-in) are returned to administrators only.
    expect(auth.status).toBe(200);
    expect(await auth.json()).toEqual([]);
    const { data } = await serviceClient()
      .from('profiles')
      .select('is_active, suspended_at')
      .eq('id', supId)
      .single();
    expect(data).toEqual({ is_active: true, suspended_at: null });
  });

  test('suspension revokes an open session immediately; reactivation restores access', async ({
    page,
  }) => {
    const supId = await profileId(user('supervisor').email);
    const other = await page.context().browser()!.newContext({ baseURL: 'http://127.0.0.1:3000' });
    const supPage = await other.newPage();
    await loginAndWait(supPage, 'supervisor');
    const { access_token: supToken, refresh_token } = await storedSession(supPage);
    expect((await (await restAs(supToken, 'condominiums?select=id')).json()).length).toBe(1);

    try {
      await loginAndWait(page, 'admin');
      await page.goto(`/admin/team/${supId}`);
      await page.getByRole('button', { name: 'Suspender' }).click();
      // A reason is required.
      await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Suspender' }).click();
      await expect(page.getByTestId('confirm-dialog')).toContainText('Informe o motivo.');
      await page.locator('#status-reason').fill('Afastamento temporário (teste)');
      await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Suspender' }).click();
      await expect(page.getByText('Situação da conta atualizada.')).toBeVisible();
      await expect(page.getByTestId('status-detail')).toContainText(
        'Afastamento temporário (teste)',
      );

      // The access token has NOT expired, yet the database denies it at once (BR-54) ...
      const after = await restAs(supToken, 'condominiums?select=id');
      expect(after.status).toBe(200);
      expect(await after.json()).toEqual([]);
      // ... the refresh token is gone ...
      const { url, publishable } = assertLocalEnv();
      const refreshed = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: publishable!, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token }),
      });
      expect(refreshed.ok).toBe(false);
      // ... the open app leaves on its next check, and a new sign-in is refused.
      await supPage.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(supPage).toHaveURL('/login');
      await login(supPage, 'supervisor');
      await expect(supPage.getByRole('alert')).toHaveText('Usuário ou senha incorretos.');

      // Assignments are kept while suspended.
      const { count } = await serviceClient()
        .from('user_condominiums')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', supId);
      expect(count).toBe(1);

      await page.getByRole('button', { name: 'Reativar' }).click();
      await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Reativar' }).click();
      await expect(page.getByText('Situação da conta atualizada.')).toBeVisible();
      await loginAndWait(supPage, 'supervisor');
    } finally {
      await serviceClient()
        .from('profiles')
        .update({ suspended_at: null, suspension_reason: null })
        .eq('id', supId);
      await serviceClient().auth.admin.updateUserById(supId, { ban_duration: 'none' });
      await other.close();
    }
  });

  test('deactivation through the UI blocks sign-in and keeps the record', async ({ page }) => {
    const id = await profileId(user('recovery').email);
    try {
      await loginAndWait(page, 'admin');
      await page.goto(`/admin/team/${id}`);
      await page.getByRole('button', { name: 'Desativar' }).click();
      await page.locator('#status-reason').fill('Desligamento (teste)');
      await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Desativar' }).click();
      await expect(page.getByText('Situação da conta atualizada.')).toBeVisible();
      await expect(page.getByTestId('status-detail')).toContainText('Desativado em');
      await page.evaluate(() => localStorage.removeItem('zpc.auth'));
      await login(page, 'recovery', E2E_PASSWORD);
      // Blocked accounts get the same answer as a wrong password (no account enumeration).
      await expect(page.getByRole('alert')).toHaveText('Usuário ou senha incorretos.');
      const { data } = await serviceClient()
        .from('profiles')
        .select('full_name, is_active')
        .eq('id', id)
        .single();
      expect(data).toEqual({ full_name: user('recovery').fullName, is_active: false });
    } finally {
      await serviceClient()
        .from('profiles')
        .update({ is_active: true, deactivated_at: null })
        .eq('id', id);
      await serviceClient().auth.admin.updateUserById(id, { ban_duration: 'none' });
    }
  });
});

// -------------------------------------------------------------------- fixed form and QR Codes
test.describe('fixed form and QR Codes', () => {
  test('one fixed form: categories are fixed and template management is retired', async ({
    page,
  }) => {
    const token = await adminToken(page);
    const cats = await rpcAs(token, 'manifestation_categories', {});
    expect((await cats.json()).map((c: { label: string }) => c.label)).toEqual([
      'SOLICITAR REFORÇO NA LIMPEZA',
      'SOLICITAR ATENÇÃO NA ZELADORIA',
      'SUGERIR UMA MELHORIA',
      'REGISTRAR UM ELOGIO',
    ]);
    // The template RPCs are no longer callable by anyone through the API (history kept).
    for (const [fn, args] of [
      ['admin_create_template', { p_name: `T ${RUN}`, p_description: null, p_definition: {} }],
      [
        'admin_save_template_version',
        { p_template_id: crypto.randomUUID(), p_definition: {}, p_apply_mode: 'new_only' },
      ],
      [
        'admin_set_qr_code_template',
        { p_qr_code_id: crypto.randomUUID(), p_template_id: crypto.randomUUID() },
      ],
    ] as const) {
      const res = await rpcAs(token, fn, args);
      expect([401, 403, 404]).toContain(res.status);
    }
    // No template screens or navigation remain.
    await expect(page.getByRole('navigation').getByText('Templates')).toHaveCount(0);
    await page.goto('/admin/templates');
    await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  });

  test('QR identity, level, fixed form link, download and share', async ({ page }) => {
    const { svc, condo } = await svcSetup('QR');
    await loginAndWait(page, 'admin');

    // Environment on the TÉRREO level, then a QR Code from the condominium page.
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page
      .locator('[data-testid="structure-item"][data-label="TÉRREO"]')
      .getByTestId('structure-add-child')
      .click();
    await page.locator('#environment-name').fill('Hall de entrada');
    // "Não": the QR Code is generated below from the QR Codes tab.
    await page.getByTestId('new-environment-dialog').getByRole('radio', { name: 'Não' }).check();
    await page
      .getByTestId('new-environment-dialog')
      .getByRole('button', { name: 'Criar ambiente' })
      .click();
    await expect(page.getByTestId('structure-child')).toHaveCount(2); // + the default "Hall"
    await page.getByRole('tab', { name: 'QR Codes' }).click();
    await page.getByRole('button', { name: 'Gerar QR Code' }).click();
    await page.locator('#qr-environment').selectOption({ label: 'TÉRREO → Hall de entrada' });
    await expect(page.locator('#qr-template')).toHaveCount(0);
    await page.locator('#qr-label').fill('Porta principal');
    await page.getByRole('button', { name: 'Gerar', exact: true }).click();
    await expect(page.getByText('QR Code gerado.')).toBeVisible();
    const qrId = page.url().split('/').pop()!;
    const token = (await page.getByTestId('qr-token').textContent())!.trim();
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const url = `http://127.0.0.1:3000/q/${token}`;
    await expect(page.getByTestId('qr-url')).toHaveText(url);
    await expect(page.getByTestId('qr-open-form')).toHaveAttribute('href', url);
    await expect(page.getByTestId('qr-label')).toContainText('TESTE');
    await expect(page.getByTestId('qr-version')).toHaveCount(0);
    // Development build (loopback QR base): the list and the detail keep the test warning.
    await expect(page.getByTestId('test-environment-note')).toBeVisible();
    await page.goto('/admin/qr-codes');
    await expect(page.getByTestId('test-environment-note')).toHaveText(
      'Ambiente de teste — não usar em condomínios reais',
    );
    await page.goto(`/admin/qr-codes/${qrId}`);
    await expect(page.getByTestId('qr-token')).toHaveText(token);

    // New QR Codes carry no template: every QR Code opens the same fixed form.
    const { data: row } = await svc
      .from('qr_codes')
      .select('template_id, template_version_id, condominium_id')
      .eq('id', qrId)
      .single();
    expect(row).toEqual({ template_id: null, template_version_id: null, condominium_id: condo.id });

    // PNG download decodes to exactly the public URL; SVG carries the same URL.
    const [png] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Baixar PNG' }).click(),
    ]);
    expect(png.suggestedFilename()).toBe(`qr-hall-de-entrada-${token.slice(0, 8)}.png`);
    expect(decodePng(await readFile((await png.path())!))).toBe(url);
    const [svg] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Baixar SVG' }).click(),
    ]);
    const svgText = await readFile((await svg.path())!, 'utf8');
    expect(svgText).toContain('<svg');
    expect(svgText).toContain(url);

    // Share: falls back to copying the URL where the native share sheet is unavailable.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
      Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
    });
    await page.getByRole('button', { name: 'Compartilhar' }).click();
    await expect(page.getByText('O endereço foi copiado.')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

    // Renaming the environment never changes the QR identity.
    const { data: env } = await svc
      .from('environments')
      .select('id')
      .eq('condominium_id', condo.id)
      .eq('name', 'Hall de entrada')
      .single();
    await svc.from('environments').update({ name: 'Hall social' }).eq('id', env!.id);
    await page.reload();
    await expect(page.getByTestId('qr-token')).toHaveText(token);
    await expect(page.getByTestId('qr-url')).toHaveText(url);
    const [again] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Baixar PNG' }).click(),
    ]);
    expect(decodePng(await readFile((await again.path())!))).toBe(url);

    // Identity is immutable even for an administrator calling the API directly, and a
    // template can no longer be attached.
    const adminJwt = (await storedSession(page)).access_token;
    const moveToken = await restAs(adminJwt, `qr_codes?id=eq.${qrId}`, {
      method: 'PATCH',
      body: JSON.stringify({ public_token: 'AAAAAAAAAAAAAAAAAAAAAA' }),
    });
    expect([400, 401, 403]).toContain(moveToken.status);
    const withTemplate = await restAs(adminJwt, 'qr_codes', {
      method: 'POST',
      body: JSON.stringify({ environment_id: env!.id, template_id: crypto.randomUUID() }),
    });
    expect([401, 403]).toContain(withTemplate.status);

    // Deactivation keeps the record and the token.
    await page.getByRole('button', { name: 'Desativar' }).click();
    await page.locator('#qr-reason').fill('Porta reformada (teste)');
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Desativar' }).click();
    await expect(page.getByText('QR Code desativado.')).toBeVisible();
    const { data: kept } = await svc
      .from('qr_codes')
      .select('public_token, is_active')
      .eq('id', qrId)
      .single();
    expect(kept).toEqual({ public_token: token, is_active: false });

    // QR Codes are not readable by staff or anonymous visitors.
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'generalCoordinator');
    const gc = (await storedSession(page)).access_token;
    expect(await (await restAs(gc, 'qr_codes?select=id')).json()).toEqual([]);
    const { url: api, publishable } = assertLocalEnv();
    const anon = await fetch(`${api}/rest/v1/qr_codes?select=public_token`, {
      headers: { apikey: publishable!, Authorization: `Bearer ${publishable}` },
    });
    expect(anon.ok ? await anon.json() : []).toEqual([]);

    // Audit: QR changes are recorded with before/after data.
    const adminId = await profileId(user('admin').email);
    const { data: audit } = await svc
      .from('audit_log')
      .select('table_name, action, actor_id')
      .eq('table_name', 'qr_codes')
      .eq('actor_id', adminId)
      .gte('occurred_at', new Date(Date.now() - 10 * 60_000).toISOString());
    expect(audit!.some((a) => a.action === 'insert')).toBe(true);
    expect(audit!.some((a) => a.action === 'update')).toBe(true);
  });
});
