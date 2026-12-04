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
 * Phase 03 validation: condominium / environment / staff / template / QR Code administration.
 * Runs against the real local Supabase stack (database, Auth, Edge Function, Mailpit).
 * Every permission is checked twice: through the UI and directly against PostgREST with the
 * user's own JWT. Records created here carry a per-run suffix and are clearly test data.
 */

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const MAILPIT = 'http://127.0.0.1:54324';

/** One isolated test condominium (+ environment + template + QR) per describe block. */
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

async function latestMailTo(email: string): Promise<string> {
  let html = '';
  await expect
    .poll(
      async () => {
        const list = (await (
          await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
        ).json()) as { messages?: { ID: string }[] };
        const id = list.messages?.[0]?.ID;
        if (!id) return false;
        html = ((await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { HTML: string })
          .HTML;
        return true;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return html;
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

    // Required field validation.
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByTestId('condominium-dialog')).toContainText('Preencha este campo.');

    await page.locator('#condominium-name').fill(name);
    await page.locator('#condominium-address').fill('Av. de Teste, 10');
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText(`Condomínio ${name} cadastrado.`)).toBeVisible();
    await expect(page.getByTestId('condominium-table')).toContainText(name);

    // Duplicate (same name + address, different case/spacing) is refused by the database.
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await page.locator('#condominium-name').fill(`  ${name.toUpperCase()} `);
    await page.locator('#condominium-address').fill('av. de teste, 10');
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByTestId('condominium-dialog')).toContainText(
      'Já existe um condomínio com este nome e endereço.',
    );
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Cancelar' }).click();

    // Edit keeps the same internal id.
    await page.getByRole('link', { name }).click();
    const id = page.url().split('/').pop()!;
    await page.getByRole('button', { name: 'Editar' }).click();
    await page.locator('#condominium-address').fill('Av. de Teste, 20');
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText('Av. de Teste, 20')).toBeVisible();
    expect(page.url()).toContain(id);

    // Deactivate with confirmation, then reactivate.
    await page.getByRole('button', { name: 'Desativar' }).click();
    await expect(page.getByTestId('confirm-dialog')).toContainText('Desativar condomínio?');
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Desativar' }).click();
    await expect(page.getByText('Condomínio desativado.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Novo ambiente' })).toBeDisabled();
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
  test('custom names, guidance, order, linked templates, deactivation, isolation', async ({
    page,
  }) => {
    const { svc, condo } = await svcSetup('Ambientes');
    const token = await adminToken(page);
    // A template to link (created through the admin RPC with the admin's own JWT).
    const tplRes = await rpcAs(token, 'admin_create_template', {
      p_name: `Template Ambientes ${RUN}`,
      p_description: null,
      p_definition: {
        schema_version: 1,
        title: 'Fale com a equipe',
        observation_label: 'Observação',
        confirmation_message: 'Obrigado!',
      },
    });
    expect(tplRes.status).toBe(200);
    const templateName = `Template Ambientes ${RUN}`;

    await page.goto(`/admin/condominiums/${condo.id}`);
    for (const [name, location] of [
      ['Garagem G1', 'Subsolo 1'],
      ['Salão de festas', 'Térreo'],
      ['Academia', ''],
    ]) {
      await page.getByRole('button', { name: 'Novo ambiente' }).click();
      await page.locator('#environment-name').fill(name!);
      await page.locator('#environment-location').fill(location!);
      if (name === 'Garagem G1') {
        await page
          .locator('#environment-guidance')
          .fill('Informe a vaga ou a coluna mais próxima.');
        await page.getByTestId('environment-dialog').getByText(templateName).click();
      }
      await page.getByTestId('environment-dialog').getByRole('button', { name: 'Salvar' }).click();
      await expect(page.getByTestId('environment-dialog')).toHaveCount(0);
    }
    const items = page.getByTestId('environment-item');
    await expect(items).toHaveCount(3);
    await expect(items.first()).toContainText(templateName);

    // Duplicate name in the same condominium is refused.
    await page.getByRole('button', { name: 'Novo ambiente' }).click();
    await page.locator('#environment-name').fill('garagem g1 ');
    await page.getByTestId('environment-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByTestId('environment-dialog')).toContainText(
      'Já existe um ambiente com este nome neste condomínio.',
    );
    await page.getByTestId('environment-dialog').getByRole('button', { name: 'Cancelar' }).click();

    // Manual order: move "Academia" to the top.
    await page.getByRole('button', { name: 'Mover Academia para cima' }).click();
    await page.getByRole('button', { name: 'Mover Academia para cima' }).click();
    await expect(items.first()).toContainText('Academia');
    const { data: ordered } = await svc
      .from('environments')
      .select('name')
      .eq('condominium_id', condo.id)
      .order('sort_order');
    expect(ordered!.map((e) => e.name)).toEqual(['Academia', 'Garagem G1', 'Salão de festas']);

    // Deactivate one environment (kept, marked inactive).
    await items
      .filter({ hasText: 'Salão de festas' })
      .getByRole('button', { name: 'Desativar' })
      .click();
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Desativar' }).click();
    await expect(items.filter({ hasText: 'Salão de festas' })).toContainText('Inativo');

    // Isolation: a supervisor of another condominium sees none of these environments.
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'supervisor');
    const sup = (await storedSession(page)).access_token;
    const envs = await restAs(sup, `environments?condominium_id=eq.${condo.id}&select=id`);
    expect(await envs.json()).toEqual([]);
    const insert = await restAs(sup, 'environments', {
      method: 'POST',
      body: JSON.stringify({ condominium_id: condo.id, name: 'Rogue' }),
    });
    expect(insert.status).toBe(403);
    // ...while a general coordinator sees them (scope 'all' includes new condominiums).
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'generalCoordinator');
    const gc = (await storedSession(page)).access_token;
    const gcEnvs = await restAs(gc, `environments?condominium_id=eq.${condo.id}&select=name`);
    expect((await gcEnvs.json()).length).toBe(3);
  });
});

// ----------------------------------------------------------------------------------------- staff
test.describe('staff administration', () => {
  test('invitation email → the person sets their own password → signs in with the assigned scope', async ({
    page,
  }) => {
    const { condo } = await svcSetup('Convite');
    const email = `convite.${RUN.toLowerCase()}@zap.test`;
    await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

    await loginAndWait(page, 'admin');
    await page.getByRole('navigation').getByRole('link', { name: 'Equipe' }).click();
    await page.getByRole('link', { name: 'Convidar pessoa' }).click();
    await page.locator('#staff-name').fill(`Ivo Convidado ${RUN}`);
    await page.locator('#staff-email').fill(email);
    // Supervisor without condominiums is refused before anything is sent.
    await page.getByRole('button', { name: 'Enviar convite' }).click();
    await expect(
      page.getByText(
        'Encarregados e coordenadores com atribuição precisam de pelo menos um condomínio.',
      ),
    ).toBeVisible();
    await page.getByTestId('condominium-choices').getByText(condo.name).click();
    await page.getByRole('button', { name: 'Enviar convite' }).click();
    await expect(page.getByText(`Convite enviado para ${email}.`)).toBeVisible();
    await expect(page.getByTestId('invitation-status')).toContainText('aguardando');

    // Duplicate e-mail is refused.
    await page.goto('/admin/team/new');
    await page.locator('#staff-name').fill('Duplicado');
    await page.locator('#staff-email').fill(email.toUpperCase());
    await page.getByTestId('condominium-choices').getByText(condo.name).click();
    await page.getByRole('button', { name: 'Enviar convite' }).click();
    await expect(page.getByText('Já existe uma conta com este e-mail.')).toBeVisible();

    // The invitation link opens "Create your password" (no password was ever set by an admin).
    const html = await latestMailTo(email);
    const link = /href="([^"]*token_hash=[^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&');
    expect(link).toContain('/reset-password?token_hash=');
    expect(link).toContain('type=invite');
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await page.goto(link!);
    await expect(page.getByRole('heading', { name: 'Criar sua senha' })).toBeVisible();
    const password = 'Invited-Passw0rd';
    await page.locator('#new-password').fill(password);
    await page.locator('#confirm-password').fill(password);
    await page.getByRole('button', { name: 'Criar senha e ativar conta' }).click();
    await expect(page).toHaveURL('/login');
    await expect(page.getByText('Senha criada.')).toBeVisible();

    await page.locator('#email').fill(email);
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
      await expect(supPage.getByRole('alert')).toContainText('bloqueada');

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
      await expect(page.getByRole('alert')).toContainText('bloqueada');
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

// ------------------------------------------------------------------------- templates and QR Codes
test.describe('templates and QR Codes', () => {
  test('fixed categories cannot be configured', async ({ page }) => {
    const token = await adminToken(page);
    const cats = await rpcAs(token, 'manifestation_categories', {});
    expect((await cats.json()).map((c: { label: string }) => c.label)).toEqual([
      'SOLICITAR REFORÇO NA LIMPEZA',
      'SOLICITAR ATENÇÃO NA ZELADORIA',
      'SUGERIR UMA MELHORIA',
      'REGISTRAR UM ELOGIO',
    ]);
    const withCategories = await rpcAs(token, 'admin_create_template', {
      p_name: `Template categorias ${RUN}`,
      p_description: null,
      p_definition: {
        schema_version: 1,
        title: 'T',
        observation_label: 'O',
        confirmation_message: 'C',
        categories: ['NOVA CATEGORIA'],
      },
    });
    expect(withCategories.status).toBe(400);
    expect((await withCategories.json()).message).toContain(
      'Categories and fixed form fields cannot be configured',
    );

    await page.goto('/admin/templates/new');
    const fixed = page.getByTestId('fixed-categories');
    await expect(fixed.locator('li')).toHaveCount(4);
    await expect(fixed.locator('input, textarea, button')).toHaveCount(0);
  });

  test('template versioning, explicit apply decision, QR identity, download and share', async ({
    page,
  }) => {
    const { svc, condo } = await svcSetup('QR');
    const templateName = `Template Áreas comuns ${RUN}`;
    await loginAndWait(page, 'admin');

    // Template v1 through the editor.
    await page.goto('/admin/templates');
    await page.getByRole('link', { name: 'Novo template' }).first().click();
    await page.getByRole('button', { name: 'Criar template' }).click();
    await expect(page.getByText('Preencha este campo.').first()).toBeVisible();
    await page.locator('#template-name').fill(templateName);
    await page.locator('#template-title').fill('Fale com a equipe de limpeza e zeladoria');
    await page
      .locator('#template-contextual_guidance')
      .fill('Ex.: lixeira cheia, lâmpada queimada.');
    await page.locator('#template-observation_label').fill('Observação');
    await page.locator('#template-confirmation_message').fill('Obrigado! A equipe foi avisada.');
    await page.getByRole('button', { name: 'Criar template' }).click();
    await expect(page.getByText('Template criado (v1).')).toBeVisible();
    const templateId = page.url().split('/').pop()!;

    // Environment linked to the template, then a QR Code from the condominium page.
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page.getByRole('button', { name: 'Novo ambiente' }).click();
    await page.locator('#environment-name').fill('Hall de entrada');
    await page.getByTestId('environment-dialog').getByText(templateName).click();
    await page.getByTestId('environment-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByTestId('environment-item')).toHaveCount(1);
    await page.getByRole('tab', { name: 'QR Codes' }).click();
    await page.getByRole('button', { name: 'Gerar QR Code' }).click();
    await page.locator('#qr-environment').selectOption({ label: 'Hall de entrada' });
    await page.locator('#qr-template').selectOption({ label: templateName });
    await page.locator('#qr-label').fill('Porta principal');
    await page.getByRole('button', { name: 'Gerar', exact: true }).click();
    await expect(page.getByText('QR Code gerado.')).toBeVisible();
    const qrId = page.url().split('/').pop()!;
    const token = (await page.getByTestId('qr-token').textContent())!.trim();
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const url = `http://127.0.0.1:3000/q/${token}`;
    await expect(page.getByTestId('qr-url')).toHaveText(url);
    await expect(page.getByTestId('qr-version')).toHaveText('v1');
    await expect(page.getByTestId('qr-label')).toContainText('TESTE');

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

    // Second QR Code in the same environment (allowed), so the decision covers 2 codes.
    const { data: env } = await svc
      .from('environments')
      .select('id')
      .eq('condominium_id', condo.id)
      .single();
    const adminToken2 = (await storedSession(page)).access_token;
    const second = await restAs(adminToken2, 'qr_codes', {
      method: 'POST',
      body: JSON.stringify({
        environment_id: env!.id,
        template_id: templateId,
        label: 'Porta lateral',
      }),
    });
    expect(second.status).toBe(201);
    const secondRow = (await second.json())[0];

    // New version → explicit decision required (no default) → "only new QR Codes".
    await page.goto(`/admin/templates/${templateId}`);
    await page.locator('#template-intro').fill('Use este canal para falar com a equipe.');
    await page.getByRole('button', { name: 'Salvar nova versão' }).click();
    const decision = page.getByTestId('confirm-dialog');
    await expect(decision).toContainText('2 QR Code(s) usam este template');
    await expect(decision.getByRole('button', { name: 'Salvar nova versão' })).toBeDisabled();
    await decision.getByText('Aplicar somente a novos QR Codes').click();
    await decision.getByRole('button', { name: 'Salvar nova versão' }).click();
    await expect(page.getByText('Versão v2 salva. Os QR Codes existentes continuam')).toBeVisible();
    await expect(page.getByTestId('current-version')).toHaveText('v2');

    let { data: codes } = await svc
      .from('qr_codes')
      .select(
        'id, public_token, environment_id, template_version_id, qr_template_versions!qr_codes_template_version_fkey(version_number)',
      )
      .eq('template_id', templateId)
      .order('created_at');
    expect(
      codes!.map(
        (c) => (c.qr_template_versions as unknown as { version_number: number }).version_number,
      ),
    ).toEqual([1, 1]);

    // Without a decision the database refuses the version (no silent change).
    const silent = await rpcAs(adminToken2, 'admin_save_template_version', {
      p_template_id: templateId,
      p_definition: {
        schema_version: 1,
        title: 'X',
        observation_label: 'O',
        confirmation_message: 'C',
      },
      p_apply_mode: null,
    });
    expect(silent.status).toBe(400);

    // v3 → "apply to all linked QR Codes".
    await page
      .locator('#template-instructions')
      .fill('Escolha uma categoria e, se quiser, descreva.');
    await page.getByRole('button', { name: 'Salvar nova versão' }).click();
    await decision.getByText('Aplicar a todos os QR Codes vinculados').click();
    await decision.getByRole('button', { name: 'Salvar nova versão' }).click();
    await expect(page.getByText('Versão v3 salva e aplicada a 2 QR Code(s).')).toBeVisible();
    const history = page.getByTestId('version-history').locator(':scope > li');
    await expect(history).toHaveCount(3);
    await expect(page.getByTestId('apply-mode')).toHaveText([
      'Aplicada a 2 QR Code(s) existentes',
      'Somente para novos QR Codes',
      'Versão inicial',
    ]);

    ({ data: codes } = await svc
      .from('qr_codes')
      .select(
        'id, public_token, environment_id, template_version_id, qr_template_versions!qr_codes_template_version_fkey(version_number)',
      )
      .eq('template_id', templateId)
      .order('created_at'));
    expect(
      codes!.map(
        (c) => (c.qr_template_versions as unknown as { version_number: number }).version_number,
      ),
    ).toEqual([3, 3]);

    // Renaming the environment and editing the template never change the QR identity.
    await svc.from('environments').update({ name: 'Hall social' }).eq('id', env!.id);
    expect(codes![0]!.public_token).toBe(token);
    expect(codes![1]!.public_token).toBe(secondRow.public_token);
    await page.goto(`/admin/qr-codes/${qrId}`);
    await expect(page.getByTestId('qr-token')).toHaveText(token);
    await expect(page.getByTestId('qr-url')).toHaveText(url);
    await expect(page.getByTestId('qr-version')).toHaveText('v3');
    // Re-download: same identifier, same decoded URL.
    const [again] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Baixar PNG' }).click(),
    ]);
    expect(decodePng(await readFile((await again.path())!))).toBe(url);

    // Identity is immutable even for an administrator calling the API directly.
    const moveEnv = await restAs(adminToken2, `qr_codes?id=eq.${qrId}`, {
      method: 'PATCH',
      body: JSON.stringify({ public_token: 'AAAAAAAAAAAAAAAAAAAAAA' }),
    });
    expect([400, 401, 403]).toContain(moveEnv.status);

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

    // QR Codes and templates are not readable by staff or anonymous visitors.
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'generalCoordinator');
    const gc = (await storedSession(page)).access_token;
    expect(await (await restAs(gc, 'qr_codes?select=id')).json()).toEqual([]);
    expect(await (await restAs(gc, 'qr_templates?select=id')).json()).toEqual([]);
    const { url: api, publishable } = assertLocalEnv();
    const anon = await fetch(`${api}/rest/v1/qr_codes?select=public_token`, {
      headers: { apikey: publishable!, Authorization: `Bearer ${publishable}` },
    });
    expect(anon.ok ? await anon.json() : []).toEqual([]);

    // Audit: version decisions and QR changes are recorded with before/after data.
    const adminId = await profileId(user('admin').email);
    const { data: audit } = await svc
      .from('audit_log')
      .select('table_name, action, actor_id')
      .in('table_name', ['qr_template_versions', 'qr_codes'])
      .eq('actor_id', adminId)
      .gte('occurred_at', new Date(Date.now() - 10 * 60_000).toISOString());
    expect(
      audit!.filter((a) => a.table_name === 'qr_template_versions' && a.action === 'insert').length,
    ).toBeGreaterThanOrEqual(3);
    expect(audit!.some((a) => a.table_name === 'qr_codes' && a.action === 'update')).toBe(true);
  });

  test('a QR Code can only use a template linked to its environment', async ({ page }) => {
    const { svc, condo } = await svcSetup('Vinculo');
    const token = await adminToken(page);
    const res = await rpcAs(token, 'admin_create_template', {
      p_name: `Template não vinculado ${RUN}`,
      p_description: null,
      p_definition: {
        schema_version: 1,
        title: 'T',
        observation_label: 'O',
        confirmation_message: 'C',
      },
    });
    const templateId = (await res.json()) as string;
    const envRes = await restAs(token, 'environments', {
      method: 'POST',
      body: JSON.stringify({ condominium_id: condo.id, name: 'Piscina' }),
    });
    const env = (await envRes.json())[0];
    const qr = await restAs(token, 'qr_codes', {
      method: 'POST',
      body: JSON.stringify({ environment_id: env.id, template_id: templateId }),
    });
    expect(qr.status).toBe(409); // foreign key to the template ↔ environment link
    const { count } = await svc
      .from('qr_codes')
      .select('*', { count: 'exact', head: true })
      .eq('environment_id', env.id);
    expect(count).toBe(0);
  });
});
