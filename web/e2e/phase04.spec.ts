import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  assertLocalEnv,
  loginAndWait,
  profileId,
  resetPublicFormLimits,
  restAs,
  serviceClient,
  storedSession,
  user,
} from './helpers';

/**
 * Phase 04 validation against the real local Supabase stack (database, Auth, Storage, Edge
 * Functions, Mailpit):
 *  - building-structure editor (wizard and "Estrutura" tab; mouse, touch, keyboard);
 *  - TODOS for encarregados and coordinators (includes condominiums created later);
 *  - the anonymous public QR form at /q/<token> and its security (server-side resolution,
 *    attachment content checks, private storage, idempotency, rate limits, RLS).
 * Records created here carry a per-run suffix and are clearly test data.
 */

const RUN = Date.now().toString(36).slice(-5).toUpperCase();
const MAILPIT = 'http://127.0.0.1:54324';
const ASSETS = path.resolve(process.cwd(), 'e2e', 'assets');
const PROTOCOL = /^ZP-\d{4}-[2-9A-HJ-NP-Z]{6}$/;

test.afterAll(async () => {
  await serviceClient()
    .from('condominiums')
    .update({ is_active: false, archived_at: new Date().toISOString() })
    .like('name', `Condomínio Teste % ${RUN}`)
    .eq('is_active', true);
  resetPublicFormLimits();
});

test.beforeEach(() => resetPublicFormLimits());

// ------------------------------------------------------------------------------------ helpers
async function newCondominium(suffix: string) {
  const svc = serviceClient();
  const adminId = await profileId(user('admin').email);
  const { data: condo, error } = await svc
    .from('condominiums')
    .insert({
      name: `Condomínio Teste ${suffix} ${RUN}`,
      address: 'Rua P4, 1',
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
  return {
    svc,
    adminId,
    condo: condo as { id: string; name: string },
    groundId: ground!.id as string,
  };
}

/** Condominium + environment (on TÉRREO) + active QR Code, created server-side (test setup). */
async function publicQr(suffix: string, environment = 'Hall de entrada') {
  const { svc, adminId, condo, groundId } = await newCondominium(suffix);
  const { data: env, error: e1 } = await svc
    .from('environments')
    .insert({
      condominium_id: condo.id,
      name: environment,
      resident_guidance: 'Informe se é perto da portaria ou dos elevadores.',
      level_id: groundId,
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
    svc,
    condo,
    groundId,
    envId: env.id as string,
    qrId: qr.id as string,
    token: qr.public_token as string,
  };
}

function fnUrl() {
  return `${assertLocalEnv().url}/functions/v1/public-form`;
}

function anonHeaders(extra: Record<string, string> = {}) {
  const key = assertLocalEnv().publishable!;
  return { apikey: key, 'Content-Type': 'application/json', ...extra };
}

async function fnPost(body: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(fnUrl(), {
    method: 'POST',
    headers: anonHeaders(extra),
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => null)) as Record<string, unknown>,
  };
}

async function fnResolve(token: string) {
  const res = await fetch(`${fnUrl()}?token=${encodeURIComponent(token)}`, {
    headers: anonHeaders(),
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => null)) as Record<string, unknown>,
  };
}

/** Upload slot + PUT of the bytes to the signed URL (what the browser does). */
async function upload(
  token: string,
  kind: 'photo' | 'video',
  mime: string,
  name: string,
  bytes: Buffer,
) {
  const slot = await fnPost({ action: 'upload', token, kind, mime, size: bytes.length, name });
  expect(slot.status, JSON.stringify(slot.body)).toBe(200);
  const put = await fetch(`${assertLocalEnv().url}${slot.body.upload_url as string}`, {
    method: 'PUT',
    headers: { apikey: assertLocalEnv().publishable!, 'Content-Type': mime, 'x-upsert': 'false' },
    body: new Uint8Array(bytes),
  });
  return {
    id: slot.body.upload_id as string,
    url: slot.body.upload_url as string,
    put: put.status,
  };
}

function submitBody(token: string, extra: Record<string, unknown> = {}) {
  return {
    action: 'submit',
    token,
    category: 'improvement_suggestion',
    observation: 'Teste automatizado (Phase 04).',
    submission_key: crypto.randomUUID(),
    attachments: [],
    ...extra,
  };
}

/** Error responses carry only a stable code (and the attachment id), never internals. */
function expectSafeError(body: Record<string, unknown>, code: string) {
  expect(body.error).toBe(code);
  expect(Object.keys(body).every((k) => ['error', 'upload_id'].includes(k))).toBe(true);
  expect(JSON.stringify(body)).not.toMatch(/sql|postgres|stack|relation|violat|exception/i);
}

const cards = (scope: Page | Locator) => scope.getByTestId('structure-card');

async function cardLabels(scope: Page | Locator) {
  return cards(scope).evaluateAll((els) => els.map((e) => e.getAttribute('data-label')));
}

function card(scope: Page | Locator, label: string) {
  return scope.locator(`[data-testid="structure-card"][data-label="${label}"]`);
}

/** Mouse drag of a card by its grip so its centre ends just above/below the target's centre. */
async function mouseDrag(page: Page, from: Locator, target: Locator, where: 'above' | 'below') {
  const grip = from.getByTestId('structure-grip');
  const g = (await grip.boundingBox())!;
  const c = (await from.boundingBox())!;
  const t = (await target.boundingBox())!;
  const startX = g.x + g.width / 2;
  const startY = g.y + g.height / 2;
  // Pointer offset from the dragged card's centre stays constant during the drag.
  const offset = startY - (c.y + c.height / 2);
  const targetCentre = t.y + t.height / 2 + (where === 'above' ? -t.height * 0.2 : t.height * 0.2);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  const endY = targetCentre + offset;
  for (let i = 1; i <= 10; i++) await page.mouse.move(startX, startY + ((endY - startY) * i) / 10);
  return {
    drop: () => page.mouse.up(),
  };
}

// --------------------------------------------------------------------------- structure editor
test.describe('building structure editor', () => {
  test('creation wizard: add, drag with the mouse, refuse invalid drops, keep the structure', async ({
    page,
  }) => {
    const name = `Condomínio Teste Estrutura ${RUN}`;
    // Tall enough that no drag below reaches the viewport edge (which auto-scrolls the page).
    await page.setViewportSize({ width: 1280, height: 1200 });
    await loginAndWait(page, 'admin');
    await page.goto('/admin/condominiums');
    const dialog = page.getByTestId('condominium-dialog');
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await page.locator('#condominium-name').fill(name);
    await page.locator('#condominium-address').fill('Rua da Estrutura, 4');
    await dialog.getByRole('button', { name: 'Continuar' }).click();

    // Starts with exactly one TÉRREO: locked, without grip or remove button.
    const editor = dialog.getByTestId('structure-editor');
    expect(await cardLabels(editor)).toEqual(['TÉRREO']);
    const ground = card(editor, 'TÉRREO');
    await expect(ground.getByTestId('structure-grip')).toHaveCount(0);
    await expect(ground.getByTestId('structure-remove')).toHaveCount(0);

    await editor.getByTestId('add-floor').click();
    await editor.getByTestId('add-floor').click();
    await editor.getByTestId('add-floor').click();
    await editor.getByTestId('add-garage').click();
    await editor.getByTestId('add-garage').click();
    await editor.getByTestId('add-leisure').click();
    expect(await cardLabels(editor)).toEqual([
      'ÁREA DE LAZER',
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
    ]);
    await card(editor, 'ÁREA DE LAZER').getByTestId('leisure-name').fill('PISCINA');

    // Drag GARAGEM -1 above TÉRREO (allowed): it becomes GARAGEM 1 and the rest renumber.
    let d = await mouseDrag(page, card(editor, 'GARAGEM -1'), card(editor, 'TÉRREO'), 'above');
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'true');
    await d.drop();
    expect(await cardLabels(editor)).toEqual([
      'PISCINA',
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'GARAGEM 1',
      'TÉRREO',
      'GARAGEM -1',
    ]);

    // Drag GARAGEM 1 above a floor (invalid): indicator marked invalid, drop refused.
    d = await mouseDrag(page, card(editor, 'GARAGEM 1'), card(editor, '2º ANDAR'), 'above');
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'false');
    await expect(editor.getByTestId('structure-problem')).toHaveText(
      'Uma garagem não pode ficar acima de um andar.',
    );
    await d.drop();
    await expect(editor.getByTestId('structure-problem')).toHaveText(
      'Uma garagem não pode ficar acima de um andar.',
    );
    expect(await cardLabels(editor)).toContain('GARAGEM 1');
    expect((await cardLabels(editor)).indexOf('GARAGEM 1')).toBe(4);

    // A floor below TÉRREO is refused too.
    d = await mouseDrag(page, card(editor, '1º ANDAR'), card(editor, 'GARAGEM -1'), 'below');
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'false');
    await d.drop();
    await expect(editor.getByTestId('structure-problem')).toHaveText(
      'Andares ficam sempre acima do TÉRREO.',
    );

    // The leisure area may go anywhere (here: between the floors).
    d = await mouseDrag(page, card(editor, 'PISCINA'), card(editor, '1º ANDAR'), 'above');
    await d.drop();
    expect(await cardLabels(editor)).toEqual([
      '3º ANDAR',
      '2º ANDAR',
      'PISCINA',
      '1º ANDAR',
      'GARAGEM 1',
      'TÉRREO',
      'GARAGEM -1',
    ]);

    // Going back to edit the basic information keeps the structure.
    await dialog.getByRole('button', { name: 'Voltar' }).click();
    await page.locator('#condominium-address').fill('Rua da Estrutura, 40');
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    expect(await cardLabels(editor)).toEqual([
      '3º ANDAR',
      '2º ANDAR',
      'PISCINA',
      '1º ANDAR',
      'GARAGEM 1',
      'TÉRREO',
      'GARAGEM -1',
    ]);
    await dialog.getByRole('button', { name: 'Cadastrar condomínio' }).click();
    await expect(page.getByText(`Condomínio ${name} cadastrado.`)).toBeVisible();

    // Persisted exactly, numbered from the position.
    const svc = serviceClient();
    const { data: condo } = await svc
      .from('condominiums')
      .select('id, address')
      .eq('name', name)
      .single();
    expect(condo!.address).toBe('Rua da Estrutura, 40');
    const { data: levels } = await svc
      .from('condominium_level_labels')
      .select('kind, name, number')
      .eq('condominium_id', condo!.id)
      .order('position', { ascending: false });
    expect(levels).toEqual([
      { kind: 'floor', name: null, number: 3 },
      { kind: 'floor', name: null, number: 2 },
      { kind: 'leisure', name: 'PISCINA', number: null },
      { kind: 'floor', name: null, number: 1 },
      { kind: 'garage', name: null, number: 1 },
      { kind: 'ground', name: null, number: null },
      { kind: 'garage', name: null, number: -1 },
    ]);

    // The structure tab shows the same structure; editing name/address does not touch it.
    await page.getByRole('link', { name }).click();
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    await expect(cards(page.getByTestId('structure-panel'))).toHaveCount(7);
    await page.getByRole('button', { name: 'Editar' }).click();
    await page.locator('#condominium-name').fill(`${name} B`);
    await page.getByTestId('condominium-dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByTestId('condominium-dialog')).toHaveCount(0);
    const { count } = await svc
      .from('condominium_levels')
      .select('*', { count: 'exact', head: true })
      .eq('condominium_id', condo!.id)
      .is('archived_at', null);
    expect(count).toBe(7);
    await svc.from('condominiums').update({ name }).eq('id', condo!.id);
  });

  test('structure tab: keyboard and arrows, draft survives tabs, save, level in use, server rules', async ({
    page,
  }) => {
    const { svc, condo, groundId, adminId } = await newCondominium('Aba Estrutura');
    await loginAndWait(page, 'admin');
    const admin = (await storedSession(page)).access_token;
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    const panel = page.getByTestId('structure-panel');
    await panel.getByTestId('add-floor').click();
    await panel.getByTestId('add-floor').click();
    await panel.getByTestId('add-garage').click();
    await panel.getByTestId('add-leisure').click();
    await expect(page.getByTestId('structure-savebar')).toBeVisible();

    // Keyboard on the grip: ↓ moves the leisure area to the nearest allowed position.
    await card(panel, 'ÁREA DE LAZER').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowDown');
    expect(await cardLabels(panel)).toEqual([
      '2º ANDAR',
      'ÁREA DE LAZER',
      '1º ANDAR',
      'TÉRREO',
      'GARAGEM -1',
    ]);
    // Arrow button: the garage can move up only to just above TÉRREO (never above a floor).
    await panel.getByRole('button', { name: 'Mover GARAGEM -1 para cima' }).click();
    expect(await cardLabels(panel)).toEqual([
      '2º ANDAR',
      'ÁREA DE LAZER',
      '1º ANDAR',
      'GARAGEM 1',
      'TÉRREO',
    ]);
    await expect(panel.getByRole('button', { name: 'Mover GARAGEM 1 para cima' })).toBeDisabled();

    // The unsaved draft survives switching tabs.
    await page.getByRole('tab', { name: 'Ambientes' }).click();
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    await expect(cards(panel)).toHaveCount(5);
    expect(await cardLabels(panel)).toEqual([
      '2º ANDAR',
      'ÁREA DE LAZER',
      '1º ANDAR',
      'GARAGEM 1',
      'TÉRREO',
    ]);
    await page.getByTestId('structure-save').click();
    await expect(panel.getByText('Estrutura salva.')).toBeVisible();
    await expect(page.getByTestId('structure-savebar')).toHaveCount(0);

    // An environment on GARAGEM 1: that level cannot be removed (UI and database).
    const { data: garage } = await svc
      .from('condominium_level_labels')
      .select('id')
      .eq('condominium_id', condo.id)
      .eq('kind', 'garage')
      .single();
    await svc.from('environments').insert({
      condominium_id: condo.id,
      name: 'Garagem coberta',
      level_id: garage!.id,
      created_by: adminId,
    });
    await page.reload();
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    await expect(card(panel, 'GARAGEM 1').getByTestId('structure-remove')).toBeDisabled();
    await expect(card(panel, 'GARAGEM 1')).toContainText('1 ambiente(s)');
    await expect(card(panel, '2º ANDAR').getByTestId('structure-remove')).toBeEnabled();

    const { data: saved } = await svc
      .from('condominium_level_labels')
      .select('id, kind, name')
      .eq('condominium_id', condo.id)
      .order('position', { ascending: false });
    const ids = saved!.map((l) => ({
      id: l.id,
      kind: l.kind,
      ...(l.name ? { name: l.name } : {}),
    }));
    const call = (levels: unknown) =>
      restAs(admin, 'rpc/admin_save_condominium_structure', {
        method: 'POST',
        body: JSON.stringify({ p_condominium_id: condo.id, p_levels: levels }),
      });
    const without = await call(ids.filter((l) => l.id !== garage!.id));
    expect(without.status).toBe(409);
    // Every placement rule is re-checked by the database.
    expect((await call([...ids, { id: null, kind: 'ground' }])).status).toBe(400);
    expect((await call([...ids, { id: null, kind: 'floor' }])).status).toBe(400);
    expect((await call([{ id: null, kind: 'garage' }, ...ids])).status).toBe(400);
    // Nothing changed.
    const { count } = await svc
      .from('condominium_levels')
      .select('*', { count: 'exact', head: true })
      .eq('condominium_id', condo.id)
      .is('archived_at', null);
    expect(count).toBe(5);
    expect(saved!.find((l) => l.kind === 'ground')!.id).toBe(groundId);

    // Only administrators can change the structure.
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'generalCoordinator');
    const gc = (await storedSession(page)).access_token;
    const denied = await restAs(gc, 'rpc/admin_save_condominium_structure', {
      method: 'POST',
      body: JSON.stringify({ p_condominium_id: condo.id, p_levels: ids }),
    });
    expect([401, 403]).toContain(denied.status);
    const ins = await restAs(gc, 'condominium_levels', {
      method: 'POST',
      body: JSON.stringify({ condominium_id: condo.id, kind: 'floor', position: 9 }),
    });
    expect([401, 403]).toContain(ins.status);
  });

  test('touch drag on a phone-sized screen', async ({ browser }) => {
    const { condo } = await newCondominium('Toque');
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await loginAndWait(page, 'admin');
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    const panel = page.getByTestId('structure-panel');
    await panel.getByTestId('add-floor').click();
    await panel.getByTestId('add-garage').click();
    await panel.getByTestId('add-leisure').click();
    expect(await cardLabels(panel)).toEqual(['ÁREA DE LAZER', '1º ANDAR', 'TÉRREO', 'GARAGEM -1']);

    // Real touch events (CDP): drag the leisure area to the bottom of the building.
    const grip = card(panel, 'ÁREA DE LAZER').getByTestId('structure-grip');
    await grip.scrollIntoViewIfNeeded();
    const g = (await grip.boundingBox())!;
    const target = (await card(panel, 'GARAGEM -1').boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const x = g.x + g.width / 2;
    const y0 = g.y + g.height / 2;
    const y1 = target.y + target.height * 0.9;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 12 }],
      });
    }
    await expect(panel.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'true');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    expect(await cardLabels(panel)).toEqual(['1º ANDAR', 'TÉRREO', 'GARAGEM -1', 'ÁREA DE LAZER']);
    await page.getByTestId('structure-save').click();
    await expect(panel.getByText('Estrutura salva.')).toBeVisible();
    await context.close();
  });
});

// ----------------------------------------------------------------------------- staff TODOS
test.describe('staff assignment: TODOS', () => {
  test('an encarregado invited with TODOS also sees condominiums created later', async ({
    page,
  }) => {
    const { condo: first } = await newCondominium('Todos A');
    const email = `todos.${RUN.toLowerCase()}@zap.test`;
    await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });

    await loginAndWait(page, 'admin');
    await page.goto('/admin/team/new');
    await page.locator('#staff-name').fill(`Tina Todos ${RUN}`);
    await page.locator('#staff-email').fill(email);
    await page.getByRole('radio', { name: /Encarregado/ }).check();
    // Individual selection first, then TODOS: individual choices are locked (no mixed state).
    const choices = page.getByTestId('condominium-choices');
    await choices.getByText(first.name).click();
    await expect(choices.getByRole('checkbox', { name: first.name })).toBeChecked();
    await page.getByTestId('scope-all').click();
    await expect(choices).toHaveAttribute('data-all', 'true');
    await expect(choices.getByRole('checkbox', { name: first.name })).toBeDisabled();
    await expect(page.getByTestId('scope-note')).toBeVisible();
    await page.getByRole('button', { name: 'Enviar convite' }).click();
    await expect(page.getByText(`Convite enviado para ${email}.`)).toBeVisible();

    const svc = serviceClient();
    const id = await profileId(email);
    const { data: profile } = await svc
      .from('profiles')
      .select('role, condominium_scope')
      .eq('id', id)
      .single();
    expect(profile).toEqual({ role: 'supervisor', condominium_scope: 'all' });
    const { count: assignments } = await svc
      .from('user_condominiums')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', id);
    expect(assignments).toBe(0);

    // A contradictory state (TODOS + individual rows) is refused by the database.
    const { error: mixed } = await svc
      .from('user_condominiums')
      .insert({ user_id: id, condominium_id: first.id });
    expect(mixed?.code).toBe('23514');

    // The person creates a password from the invitation and signs in.
    const list = (await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    ).json()) as { messages: { ID: string }[] };
    const html = (
      (await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0]!.ID}`)).json()) as {
        HTML: string;
      }
    ).HTML;
    const link = /href="([^"]*token_hash=[^"]+)"/.exec(html)![1]!.replace(/&amp;/g, '&');
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await page.goto(link);
    await page.locator('#new-password').fill('Todos-Passw0rd');
    await page.locator('#confirm-password').fill('Todos-Passw0rd');
    await page.getByRole('button', { name: 'Criar senha e ativar conta' }).click();
    await expect(page).toHaveURL('/login');

    // A condominium created AFTER the invitation is included automatically.
    const { condo: later } = await newCondominium('Todos B');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill('Todos-Passw0rd');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page).toHaveURL('/app');
    await expect(page.getByTestId('condominium-list')).toContainText(later.name);
    await expect(page.getByTestId('condominium-list')).toContainText(first.name);
    const tok = (await storedSession(page)).access_token;
    expect(
      (await (await restAs(tok, `condominiums?id=eq.${later.id}&select=id`)).json()).length,
    ).toBe(1);

    // Switching to individual selection keeps exactly the chosen condominiums.
    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'admin');
    await page.goto(`/admin/team/${id}`);
    await expect(page.getByTestId('effective-permissions')).toContainText('Encarregado com TODOS');
    await page.getByTestId('scope-all').click();
    await page.getByTestId('condominium-choices').getByText(later.name).click();
    await page.getByRole('button', { name: 'Salvar acesso' }).click();
    await expect(page.getByText('Acesso atualizado.')).toBeVisible();
    const { data: rows } = await svc
      .from('user_condominiums')
      .select('condominium_id')
      .eq('user_id', id);
    expect(rows).toEqual([{ condominium_id: later.id }]);
    expect(await (await restAs(tok, `condominiums?id=eq.${first.id}&select=id`)).json()).toEqual(
      [],
    );
  });
});

// ------------------------------------------------------------------------- public QR form
test.describe('public QR form', () => {
  test('mobile: identifies the place, requires a category, uploads photo and video, gives a protocol', async ({
    browser,
  }) => {
    const { svc, condo, envId, qrId, groundId, token } = await publicQr('Formulario');
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(`/q/${token}`);

    // No login, no identification fields; the place comes from the server.
    await expect(page.getByTestId('public-form')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Sugestões, elogios e solicitações' }),
    ).toBeVisible();
    await expect(page.getByTestId('pf-place')).toContainText(condo.name);
    await expect(page.getByTestId('pf-place')).toContainText('Hall de entrada');
    await expect(page.getByTestId('pf-place')).toContainText('TÉRREO');
    // Phase 06 (owner decision 2.2): one orange informational box encouraging anonymous
    // reports, without promising that no technical data is processed.
    await expect(page.getByTestId('pf-anonymous')).toHaveCount(1);
    await expect(page.getByTestId('pf-anonymous')).toContainText('Você não precisa se identificar');
    await expect(page.getByTestId('pf-anonymous')).toContainText(
      'Não pedimos nome, telefone nem número do apartamento.',
    );
    // Phase 05: no contextual tips, even when the environment has stored guidance text.
    await expect(page.getByTestId('pf-guidance')).toHaveCount(0);
    await expect(page.getByText('Informe se é perto da portaria ou dos elevadores.')).toHaveCount(
      0,
    );
    await expect(page.getByTestId('pf-observation')).not.toHaveAttribute('placeholder', /.+/);
    await expect(page.locator('input[type=email], input[type=tel], input[name*=name]')).toHaveCount(
      0,
    );
    await expect(page.getByTestId('pf-category')).toHaveCount(4);
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('auth'))),
    ).toEqual([]);

    // Category is required.
    await page.getByTestId('pf-submit').click();
    await expect(page.getByTestId('pf-categories')).toContainText('Escolha uma opção.');

    await page.getByText('SOLICITAR ATENÇÃO NA ZELADORIA').click();
    await page.getByTestId('pf-observation').fill('Lâmpada queimada perto do elevador (teste).');
    await expect(page.getByTestId('pf-attachments')).toContainText('Anexos são opcionais');

    // A file type that is not accepted is refused in the browser.
    await page.getByTestId('pf-photo-input').setInputFiles({
      name: 'documento.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 teste'),
    });
    await expect(page.getByTestId('pf-pick-problem')).toContainText('Formato não aceito');
    // A video longer than the configured limit is refused in the browser.
    await page.getByTestId('pf-video-input').setInputFiles(path.join(ASSETS, 'long.webm'));
    await expect(page.getByTestId('pf-pick-problem')).toContainText(
      'O vídeo passa de 120 segundos.',
    );

    // A real photo and a real video upload to private storage.
    await page.getByTestId('pf-photo-input').setInputFiles(path.join(ASSETS, 'photo.jpg'));
    await page.getByTestId('pf-video-input').setInputFiles(path.join(ASSETS, 'clip.mp4'));
    const files = page.getByTestId('pf-file');
    await expect(files).toHaveCount(2);
    await expect(files.nth(0)).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
    await expect(files.nth(1)).toHaveAttribute('data-status', 'done', { timeout: 20_000 });

    await page.getByTestId('pf-submit').click();
    await expect(page.getByTestId('pf-success')).toBeVisible();
    const protocol = (await page.getByTestId('pf-protocol').textContent())!.trim();
    expect(protocol).toMatch(PROTOCOL);

    // Stored with the places resolved from the QR Code, the snapshot and both attachments.
    const { data: m } = await svc
      .from('manifestations')
      .select(
        'id, condominium_id, environment_id, qr_code_id, level_id, environment_name, level_kind, category, observation, submitted_at',
      )
      .eq('protocol', protocol)
      .single();
    expect(m).toMatchObject({
      condominium_id: condo.id,
      environment_id: envId,
      qr_code_id: qrId,
      level_id: groundId,
      environment_name: 'Hall de entrada',
      level_kind: 'ground',
      category: 'caretaking_attention',
      observation: 'Lâmpada queimada perto do elevador (teste).',
    });
    expect(Math.abs(Date.parse(m!.submitted_at) - Date.now())).toBeLessThan(5 * 60_000);
    const { data: atts } = await svc
      .from('manifestation_attachments')
      .select('kind, mime_type, size_bytes, storage_path')
      .eq('manifestation_id', m!.id)
      .order('kind');
    expect(atts!.map((a) => [a.kind, a.mime_type])).toEqual([
      ['photo', 'image/jpeg'],
      ['video', 'video/mp4'],
    ]);
    expect(atts![0]!.size_bytes).toBe((await readFile(path.join(ASSETS, 'photo.jpg'))).length);

    // The files are private: no public URL and no anonymous download.
    const { url, publishable } = assertLocalEnv();
    for (const a of atts!) {
      const pub = await fetch(
        `${url}/storage/v1/object/public/manifestation-attachments/${a.storage_path}`,
      );
      expect(pub.status).toBeGreaterThanOrEqual(400);
      const anon = await fetch(
        `${url}/storage/v1/object/authenticated/manifestation-attachments/${a.storage_path}`,
        { headers: { apikey: publishable!, Authorization: `Bearer ${publishable}` } },
      );
      expect(anon.status).toBeGreaterThanOrEqual(400);
      const { data: blob } = await svc.storage
        .from('manifestation-attachments')
        .download(a.storage_path);
      expect(blob!.size).toBe(a.size_bytes);
    }

    // "Send another" starts a new, empty form.
    await page.getByRole('button', { name: 'Enviar outra mensagem' }).click();
    await expect(page.getByTestId('public-form')).toBeVisible();
    await expect(page.getByTestId('pf-observation')).toHaveValue('');
    await context.close();
  });

  test('a fake photo is refused at submission; the form stays usable without it', async ({
    page,
  }) => {
    const { svc, token } = await publicQr('Arquivo falso');
    await page.goto(`/q/${token}`);
    await page.getByText('SUGERIR UMA MELHORIA').click();
    await page.getByTestId('pf-photo-input').setInputFiles({
      name: 'foto.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('<html><script>alert(1)</script></html>'),
    });
    const file = page.getByTestId('pf-file');
    await expect(file).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
    await page.getByTestId('pf-submit').click();
    await expect(file).toHaveAttribute('data-status', 'error');
    await expect(file).toContainText('não parece ser uma foto ou um vídeo válido');
    await expect(page.getByTestId('pf-success')).toHaveCount(0);
    await page.getByTestId('pf-remove').click();
    await page.getByTestId('pf-submit').click();
    await expect(page.getByTestId('pf-success')).toBeVisible();
    const protocol = (await page.getByTestId('pf-protocol').textContent())!.trim();
    const { data: m } = await svc
      .from('manifestations')
      .select('id')
      .eq('protocol', protocol)
      .single();
    const { count } = await svc
      .from('manifestation_attachments')
      .select('*', { count: 'exact', head: true })
      .eq('manifestation_id', m!.id);
    expect(count).toBe(0);
  });

  test('invalid, unknown and inactive QR Codes show an unavailable page', async ({ page }) => {
    const { svc, qrId, envId, token } = await publicQr('Inativo');
    for (const bad of ['abc', 'A'.repeat(22), "AbCdEfGhIjKlMnOpQr'-12"]) {
      await page.goto(`/q/${encodeURIComponent(bad)}`);
      await expect(page.getByTestId('pf-unavailable')).toBeVisible();
      await expect(page.getByTestId('public-form')).toHaveCount(0);
    }
    expectSafeError((await fnResolve('A'.repeat(22))).body, 'unavailable');
    expectSafeError((await fnResolve("x' or 1=1 --")).body, 'unavailable');

    // Environment deactivated → unavailable; reactivated → available again (no expiration).
    const { error: offErr } = await svc
      .from('environments')
      .update({ is_active: false, archived_at: new Date().toISOString() })
      .eq('id', envId);
    expect(offErr).toBeNull();
    expect((await fnResolve(token)).status).toBe(404);
    await svc.from('environments').update({ is_active: true, archived_at: null }).eq('id', envId);
    expect((await fnResolve(token)).status).toBe(200);

    // QR Code deactivated → unavailable, and submissions are refused.
    await svc
      .from('qr_codes')
      .update({
        is_active: false,
        deactivated_at: new Date().toISOString(),
        deactivation_reason: 'teste',
      })
      .eq('id', qrId);
    await page.goto(`/q/${token}`);
    await expect(page.getByTestId('pf-unavailable')).toContainText('Formulário indisponível');
    const sub = await fnPost(submitBody(token));
    expect(sub.status).toBe(404);
    expectSafeError(sub.body, 'unavailable');
  });

  test('server-side security: resolution, idempotency, validation, content checks, rate limits', async () => {
    const a = await publicQr('Seguranca A');
    const b = await publicQr('Seguranca B', 'Academia');

    // The resolve payload exposes only what the resident needs (no ids).
    const resolved = await fnResolve(a.token);
    expect(resolved.status).toBe(200);
    const form = resolved.body.form as Record<string, unknown>;
    expect(Object.keys(form).sort()).toEqual(
      ['categories', 'condominium', 'environment', 'level', 'limits'].sort(),
    );
    expect(JSON.stringify(form)).not.toContain(a.condo.id);
    expect(form.limits).toEqual({
      max_photos: 5,
      max_photo_bytes: 10485760,
      max_videos: 1,
      max_video_bytes: 104857600,
      max_video_seconds: 120,
      max_observation_chars: 2000,
    });

    // Ids sent by the browser are ignored: the QR Code decides the condominium/environment.
    const key = crypto.randomUUID();
    const first = await fnPost(
      submitBody(a.token, {
        submission_key: key,
        condominium_id: b.condo.id,
        environment_id: b.envId,
        qr_code_id: b.qrId,
      }),
    );
    expect(first.status).toBe(200);
    expect(first.body.protocol).toMatch(PROTOCOL);
    expect(first.body.duplicate).toBe(false);
    const { data: row } = await a.svc
      .from('manifestations')
      .select('condominium_id, environment_id, qr_code_id')
      .eq('protocol', first.body.protocol as string)
      .single();
    expect(row).toEqual({
      condominium_id: a.condo.id,
      environment_id: a.envId,
      qr_code_id: a.qrId,
    });

    // Retrying the same form instance returns the same protocol, without a new row.
    const retry = await fnPost(submitBody(a.token, { submission_key: key }));
    expect(retry.body).toEqual({ protocol: first.body.protocol, duplicate: true });
    const { count: same } = await a.svc
      .from('manifestations')
      .select('*', { count: 'exact', head: true })
      .eq('submission_key', key);
    expect(same).toBe(1);
    // ...but the same key on another QR Code is not a way to read someone's receipt.
    const cross = await fnPost(submitBody(b.token, { submission_key: key }));
    expect(cross.status).toBe(409);
    expectSafeError(cross.body, 'conflict');

    // Different submissions get different protocols.
    const second = await fnPost(submitBody(a.token, { category: 'compliment', observation: null }));
    expect(second.status).toBe(200);
    expect(second.body.protocol).not.toBe(first.body.protocol);

    // Validation, with safe error bodies.
    expectSafeError((await fnPost(submitBody(a.token, { category: 'OUTRA' }))).body, 'invalid');
    expectSafeError((await fnPost(submitBody(a.token, { category: undefined }))).body, 'malformed');
    expectSafeError((await fnPost(submitBody(a.token, { submission_key: 'x' }))).body, 'malformed');
    expectSafeError(
      (await fnPost(submitBody(a.token, { observation: 'x'.repeat(2001) }))).body,
      'invalid',
    );
    expectSafeError((await fnPost('{not json')).body, 'malformed');
    expectSafeError((await fnPost('[]')).body, 'malformed');
    expectSafeError((await fnPost({ action: 'other', token: a.token })).body, 'malformed');
    const huge = await fnPost(submitBody(a.token, { observation: 'x'.repeat(20_000) }));
    expect(huge.status).toBe(413);
    expectSafeError(huge.body, 'payload_too_large');
    const get = await fetch(fnUrl(), { method: 'PUT', headers: anonHeaders(), body: '{}' });
    expect(get.status).toBe(405);

    // (Every submit attempt counts towards the per-sender limit; start this part afresh.)
    resetPublicFormLimits();

    // Uploads: type, extension and size are validated before a slot is issued.
    const slot = (body: Record<string, unknown>) =>
      fnPost({
        action: 'upload',
        token: a.token,
        kind: 'photo',
        mime: 'image/jpeg',
        size: 1000,
        name: 'a.jpg',
        ...body,
      });
    expectSafeError((await slot({ mime: 'image/svg+xml', name: 'a.svg' })).body, 'invalid');
    expectSafeError((await slot({ mime: 'application/pdf', name: 'a.pdf' })).body, 'invalid');
    expectSafeError((await slot({ name: 'a.exe' })).body, 'invalid');
    expectSafeError((await slot({ kind: 'video' })).body, 'invalid');
    expectSafeError((await slot({ size: 10 * 1024 * 1024 + 1 })).body, 'invalid');
    expectSafeError(
      (await slot({ kind: 'video', mime: 'video/mp4', name: 'v.mp4', size: 100 * 1024 * 1024 + 1 }))
        .body,
      'invalid',
    );
    expectSafeError((await slot({ size: -1 })).body, 'invalid');

    // Real content is checked: HTML declared as a JPEG is refused and its file deleted.
    const fake = await upload(
      a.token,
      'photo',
      'image/jpeg',
      'x.jpg',
      Buffer.from('<html>no</html>'),
    );
    expect(fake.put).toBe(200);
    const refused = await fnPost(submitBody(a.token, { attachments: [fake.id] }));
    expect(refused.status).toBe(422);
    expect(refused.body).toEqual({ error: 'attachment_invalid', upload_id: fake.id });

    // A signed upload URL cannot overwrite an uploaded file.
    const photo = await readFile(path.join(ASSETS, 'photo.jpg'));
    const real = await upload(a.token, 'photo', 'image/jpeg', 'foto.jpg', photo);
    expect(real.put).toBe(200);
    const overwrite = await fetch(`${assertLocalEnv().url}${real.url}`, {
      method: 'PUT',
      headers: {
        apikey: assertLocalEnv().publishable!,
        'Content-Type': 'image/jpeg',
        'x-upsert': 'true',
      },
      body: new Uint8Array(Buffer.from('<html>replaced</html>')),
    });
    expect(overwrite.status).toBeGreaterThanOrEqual(400);

    // An upload from another QR Code cannot be attached; a missing file is reported.
    const other = await upload(b.token, 'photo', 'image/jpeg', 'b.jpg', photo);
    expectSafeError(
      (await fnPost(submitBody(a.token, { attachments: [other.id] }))).body,
      'attachment_invalid',
    );
    const slotOnly = await slot({ size: photo.length });
    expect(
      (await fnPost(submitBody(a.token, { attachments: [slotOnly.body.upload_id] }))).body,
    ).toEqual({ error: 'attachment_missing', upload_id: slotOnly.body.upload_id });

    // A valid attachment is accepted once, and cannot be reused by another submission.
    const ok = await fnPost(submitBody(a.token, { attachments: [real.id] }));
    expect(ok.status).toBe(200);
    expectSafeError(
      (await fnPost(submitBody(a.token, { attachments: [real.id] }))).body,
      'attachment_invalid',
    );

    // Nobody reads manifestations through the API except staff with access to the condominium.
    const { url, publishable } = assertLocalEnv();
    const anonRead = await fetch(`${url}/rest/v1/manifestations?select=protocol`, {
      headers: { apikey: publishable!, Authorization: `Bearer ${publishable}` },
    });
    expect(anonRead.ok ? await anonRead.json() : []).toEqual([]);
    const anonInsert = await fetch(`${url}/rest/v1/manifestations`, {
      method: 'POST',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${publishable}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ protocol: 'ZP-2612-AAAAAA', condominium_id: a.condo.id }),
    });
    expect([401, 403]).toContain(anonInsert.status);
    const anonRpc = await fetch(`${url}/rest/v1/rpc/public_form_resolve`, {
      method: 'POST',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${publishable}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_token: a.token }),
    });
    expect([401, 403, 404]).toContain(anonRpc.status);
    const anonList = await fetch(`${url}/storage/v1/object/list/manifestation-attachments`, {
      method: 'POST',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${publishable}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prefix: '' }),
    });
    expect(anonList.ok ? await anonList.json() : []).toEqual([]);

    // Rate limit per sender: after the limit, further submissions are refused (429), and a
    // forged X-Forwarded-For header does not bypass it.
    resetPublicFormLimits();
    for (let i = 0; i < 5; i++) expect((await fnPost(submitBody(a.token))).status).toBe(200);
    const limited = await fnPost(submitBody(a.token));
    expect(limited.status).toBe(429);
    expectSafeError(limited.body, 'rate_limited');
    const forged = await fnPost(submitBody(a.token), { 'X-Forwarded-For': '203.0.113.7' });
    expect(forged.status).toBe(429);
    resetPublicFormLimits();
  });

  test('staff read access to manifestations follows condominium access (RLS)', async ({ page }) => {
    const a = await publicQr('Leitura');
    const sent = await fnPost(submitBody(a.token, { category: 'cleaning_reinforcement' }));
    expect(sent.status).toBe(200);
    const filter = `manifestations?protocol=eq.${sent.body.protocol as string}&select=protocol`;

    await loginAndWait(page, 'supervisor'); // assigned to other condominiums only
    let tok = (await storedSession(page)).access_token;
    expect(await (await restAs(tok, filter)).json()).toEqual([]);
    const upd = await restAs(tok, filter, {
      method: 'PATCH',
      body: JSON.stringify({ observation: 'x' }),
    });
    expect(upd.ok ? await upd.json() : []).toEqual([]);

    await page.evaluate(() => localStorage.removeItem('zpc.auth'));
    await loginAndWait(page, 'generalCoordinator'); // TODOS
    tok = (await storedSession(page)).access_token;
    expect(await (await restAs(tok, filter)).json()).toEqual([{ protocol: sent.body.protocol }]);
    // Immutable even for staff who can read it.
    const edit = await restAs(tok, filter, {
      method: 'PATCH',
      body: JSON.stringify({ observation: 'x' }),
    });
    expect([401, 403]).toContain(edit.status);
    const del = await restAs(tok, filter, { method: 'DELETE' });
    expect([401, 403]).toContain(del.status);
  });

  test('language switch: pt-BR (default), English and Spanish', async ({ page }) => {
    const { token } = await publicQr('Idiomas');
    await page.goto(`/q/${token}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Sugestões, elogios e solicitações',
    );
    await page.getByTestId('pf-language').selectOption('en');
    await expect(page.getByTestId('pf-submit')).toHaveText('Send');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByTestId('pf-language').selectOption('es');
    await expect(page.getByTestId('pf-submit')).toHaveText('Enviar');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    // The fixed categories keep their official (Portuguese) labels in every language.
    await expect(page.getByTestId('pf-category')).toHaveCount(4);
  });
});
