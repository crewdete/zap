import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { assertLocalEnv, loginAndWait, serviceClient, user } from './helpers';
import {
  accessToken,
  condominiumWithQr,
  createStaff,
  loginAs,
  rpcAs,
  submitManifestation,
  type Staff,
} from './phase05helpers';

/**
 * Phase 08 (LOCAL stack only): corrected building structure (garages below TÉRREO, floors
 * above, independent leisure areas), the structural level → environment hierarchy, and the
 * single current location shown for every role (the original snapshot stays in the database).
 * Every run creates its own data.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

type Level = {
  id: string;
  kind: 'ground' | 'floor' | 'garage' | 'leisure';
  name: string | null;
  position: number | null;
  number: number | null;
  sort_order: number | null;
};

const svc = () => serviceClient();

async function levels(condominiumId: string): Promise<Level[]> {
  const { data, error } = await svc()
    .from('condominium_level_labels')
    .select('id, kind, name, position, number, sort_order')
    .eq('condominium_id', condominiumId);
  if (error) throw error;
  return data as Level[];
}

async function version(condominiumId: string): Promise<number> {
  const { data } = await svc()
    .from('condominiums')
    .select('structure_version')
    .eq('id', condominiumId)
    .single();
  return data!.structure_version as number;
}

/** Saves a structure as the administrator (payload: vertical top → bottom, then leisure). */
async function saveStructure(condominiumId: string, payload: unknown[]) {
  const token = await accessToken(user('admin').email);
  const res = await rpcAs(token, 'admin_save_condominium_structure', {
    p_condominium_id: condominiumId,
    p_levels: payload,
    p_expected_version: await version(condominiumId),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

/** 2 garages, 3 floors and two named leisure areas around the existing TÉRREO. */
async function buildTower(condominiumId: string) {
  const ground = (await levels(condominiumId)).find((l) => l.kind === 'ground')!;
  await saveStructure(condominiumId, [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: ground.id, kind: 'ground' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'leisure', name: 'ÁREA DE LAZER — COBERTURA' },
    { id: null, kind: 'leisure', name: 'ÁREA DE LAZER — EXTERNA' },
  ]);
  return levels(condominiumId);
}

const item = (scope: Page | Locator, label: string) =>
  scope.locator(`[data-testid="structure-item"][data-label="${label}"]`);

// Children the ADM created (each level's automatic default environment, BR-98, left out).
const childNames = (scope: Locator) =>
  scope
    .locator('[data-testid="structure-child"][data-default="false"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-name')));
const allChildNames = (scope: Locator) =>
  scope
    .getByTestId('structure-child')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-name')));

async function cardLabels(scope: Locator) {
  return scope
    .getByTestId('structure-card')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-label')));
}

async function addChild(page: Page, panel: Locator, parent: string, name: string, saved = true) {
  await item(panel, parent).getByTestId('structure-add-child').first().click();
  const dialog = page.getByTestId('new-environment-dialog');
  // The parent is fixed: shown in the title, no parent selector.
  await expect(dialog.getByRole('heading')).toHaveText(`Novo ambiente — ${parent}`);
  await expect(dialog.locator('select')).toHaveCount(0);
  await dialog.locator('#environment-name').fill(name);
  await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
  if (saved) {
    await expect(dialog).toHaveCount(0);
    await expect(
      item(panel, parent).locator(`[data-testid="structure-child"][data-name="${name}"]`),
    ).toHaveCount(1);
  }
  return dialog;
}

async function newPage(browser: Browser, mobile = false): Promise<Page> {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    deviceScaleFactor: 1,
    ...(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 900 } }),
  });
  return context.newPage();
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

// ----------------------------------------------------------------- structure + hierarchy
test.describe('structure and hierarchy', () => {
  test('sections in order; optional children created by the ADM only; same name under two parents', async ({
    page,
  }) => {
    const { condo } = await condominiumWithQr('P8 Torre');
    await buildTower(condo.id);
    // Each level has its automatic default environment (BR-98); besides those, the fixture's
    // QR environment is the only child so far (on TÉRREO).
    const envCount = async (isDefault = false) =>
      (
        await svc()
          .from('environments')
          .select('*', { count: 'exact', head: true })
          .eq('condominium_id', condo.id)
          .eq('is_active', true)
          .eq('is_default', isDefault)
      ).count;
    expect(await envCount()).toBe(1);
    expect(await envCount(true)).toBe(8);

    await loginAndWait(page, 'admin');
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    const panel = page.getByTestId('structure-panel');
    await expect
      .poll(() => cardLabels(panel))
      .toEqual([
        '3º ANDAR',
        '2º ANDAR',
        '1º ANDAR',
        'TÉRREO',
        'GARAGEM -1',
        'GARAGEM -2',
        'ÁREA DE LAZER — COBERTURA',
        'ÁREA DE LAZER — EXTERNA',
      ]);
    // Every saved level offers an optional child; none has one yet except TÉRREO.
    await expect(panel.getByTestId('structure-add-child')).toHaveCount(8);
    await expect.poll(() => childNames(item(panel, 'TÉRREO'))).toEqual(['Hall de entrada']);
    await expect(item(panel, '3º ANDAR').locator('[data-default="false"]')).toHaveCount(0);

    // Same name under two parents is allowed.
    let dialog = await addChild(page, panel, '1º ANDAR', 'Hall');
    await expect(dialog).toHaveCount(0);
    dialog = await addChild(page, panel, '2º ANDAR', 'Hall');
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => childNames(item(panel, '1º ANDAR'))).toEqual(['Hall']);
    await expect.poll(() => childNames(item(panel, '2º ANDAR'))).toEqual(['Hall']);
    // A duplicate under the same parent (case and spaces ignored) is refused.
    dialog = await addChild(page, panel, '1º ANDAR', '  hall ', false);
    await expect(dialog.getByRole('alert')).toHaveText(
      'Já existe um ambiente ativo com este nome neste nível.',
    );
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await addChild(page, panel, 'ÁREA DE LAZER — COBERTURA', 'Piscina');
    await addChild(page, panel, 'GARAGEM -2', 'Circulação');
    expect(await envCount()).toBe(5);
    await expect(item(panel, '3º ANDAR').locator('[data-default="false"]')).toHaveCount(0);

    // Environments live in the Structure tab: there is no separate "Ambientes" tab.
    await expect(page.getByRole('tab', { name: 'Ambientes' })).toHaveCount(0);
    await expect(page.getByRole('tab')).toHaveText(['Estrutura', 'Equipe', 'QR Codes']);
    await expect.poll(() => childNames(item(panel, 'GARAGEM -2'))).toEqual(['Circulação']);
    await expect
      .poll(() => childNames(item(panel, 'ÁREA DE LAZER — COBERTURA')))
      .toEqual(['Piscina']);
    // A parentless environment cannot be created, not even through the API.
    const admin = await accessToken(user('admin').email);
    const { url, publishable } = assertLocalEnv();
    const orphan = await fetch(`${url}/rest/v1/environments`, {
      method: 'POST',
      headers: {
        apikey: publishable!,
        Authorization: `Bearer ${admin}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ condominium_id: condo.id, name: 'Órfão' }),
    });
    expect(orphan.status).toBe(400);
    expect(((await orphan.json()) as { code: string }).code).toBe('23502');
  });

  test('reordering floors, garages and leisure areas keeps every child attached to its level', async ({
    page,
  }) => {
    const { condo } = await condominiumWithQr('P8 Reordenar');
    const lv = await buildTower(condo.id);
    const adminId = (await svc().from('profiles').select('id').eq('email', user('admin').email))
      .data![0]!.id as string;
    const by = (kind: Level['kind'], key: 'number' | 'name', v: number | string) =>
      lv.find((l) => l.kind === kind && l[key] === v)!;
    const attach = async (level: Level, name: string) => {
      const { error } = await svc()
        .from('environments')
        .insert({ condominium_id: condo.id, level_id: level.id, name, created_by: adminId });
      if (error) throw error;
    };
    await attach(by('floor', 'number', 3), 'Depósito');
    await attach(by('garage', 'number', -2), 'Vagas visitantes');
    await attach(by('leisure', 'name', 'ÁREA DE LAZER — EXTERNA'), 'Churrasqueira');

    await loginAndWait(page, 'admin');
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    const panel = page.getByTestId('structure-panel');
    // Floors (top of the screen first): 3º ANDAR down twice → becomes 1º ANDAR, next to
    // TÉRREO (it keeps its child).
    await item(panel, '3º ANDAR').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowDown');
    await item(panel, '2º ANDAR').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowDown');
    // Garages: GARAGEM -2 up → becomes GARAGEM -1.
    await item(panel, 'GARAGEM -2').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowUp');
    // Leisure: EXTERNA up → first leisure area; numbers do not change.
    await item(panel, 'ÁREA DE LAZER — EXTERNA').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowUp');
    await page.getByTestId('structure-save').click();
    await expect(panel.getByText('Estrutura salva.')).toBeVisible();

    await expect
      .poll(() => cardLabels(panel))
      .toEqual([
        '3º ANDAR',
        '2º ANDAR',
        '1º ANDAR',
        'TÉRREO',
        'GARAGEM -1',
        'GARAGEM -2',
        'ÁREA DE LAZER — EXTERNA',
        'ÁREA DE LAZER — COBERTURA',
      ]);
    await expect.poll(() => childNames(item(panel, '1º ANDAR'))).toEqual(['Depósito']);
    // The moved floor's default environment follows its new number (BR-99).
    await expect
      .poll(() => allChildNames(item(panel, '1º ANDAR')))
      .toEqual(['Depósito', 'Andar 1']);
    await expect.poll(() => allChildNames(item(panel, '3º ANDAR'))).toEqual(['Andar 3']);
    await expect.poll(() => childNames(item(panel, 'GARAGEM -1'))).toEqual(['Vagas visitantes']);
    await expect
      .poll(() => childNames(item(panel, 'ÁREA DE LAZER — EXTERNA')))
      .toEqual(['Churrasqueira']);

    // The database agrees: same level ids, new numbers; leisure order changed alone.
    const after = await levels(condo.id);
    const n = (id: string) => after.find((l) => l.id === id)!;
    expect(n(by('floor', 'number', 3).id).number).toBe(1);
    expect(n(by('garage', 'number', -2).id).number).toBe(-1);
    expect(n(by('leisure', 'name', 'ÁREA DE LAZER — EXTERNA').id).sort_order).toBeLessThan(
      n(by('leisure', 'name', 'ÁREA DE LAZER — COBERTURA').id).sort_order!,
    );
    expect(after.filter((l) => l.kind === 'garage').every((l) => (l.position ?? 0) < 0)).toBe(true);
    expect(after.filter((l) => l.kind === 'leisure').every((l) => l.number === null)).toBe(true);
  });

  test('only the ADM edits the structure and its children (server-side)', async () => {
    const { condo } = await condominiumWithQr('P8 Permissoes');
    const lv = await levels(condo.id);
    const coord = await createStaff('p8coord', 'coordinator', 'all', []);
    const sup = await createStaff('p8sup', 'supervisor', 'assigned', [condo.id]);
    for (const staff of [coord, sup]) {
      const token = await accessToken(staff.email);
      const save = await rpcAs(token, 'admin_save_condominium_structure', {
        p_condominium_id: condo.id,
        p_levels: lv.map((l) => ({ id: l.id, kind: l.kind })),
        p_expected_version: await version(condo.id),
      });
      expect(save.body?.code, staff.email).toBe('42501');
      const { url, publishable } = assertLocalEnv();
      const child = await fetch(`${url}/rest/v1/environments`, {
        method: 'POST',
        headers: {
          apikey: publishable!,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ condominium_id: condo.id, level_id: lv[0]!.id, name: 'Intruso' }),
      });
      expect([401, 403], staff.email).toContain(child.status);
    }
  });
});

// --------------------------------------------------------- original vs current location
interface World {
  q: Awaited<ReturnType<typeof condominiumWithQr>>;
  general: Staff;
  restricted: Staff;
  sup: Staff;
  moved: { id: string; protocol: string };
  fresh: { id: string; protocol: string };
}
let world: World;

const ORIGINAL = '2º ANDAR → Hall social';
const CURRENT = '1º ANDAR → Hall social';

test.describe('occurrence location (one visible location; original kept in the database)', () => {
  test.beforeAll(async () => {
    const q = await condominiumWithQr('P8 Local', 'Hall social');
    const ground = (await levels(q.condo.id)).find((l) => l.kind === 'ground')!;
    await saveStructure(q.condo.id, [
      { id: null, kind: 'floor' },
      { id: null, kind: 'floor' },
      { id: ground.id, kind: 'ground' },
    ]);
    const floors = (await levels(q.condo.id)).filter((l) => l.kind === 'floor');
    const f1 = floors.find((l) => l.number === 1)!;
    const f2 = floors.find((l) => l.number === 2)!;
    // The environment moves to 2º ANDAR before any submission.
    await svc().from('environments').update({ level_id: f2.id }).eq('id', q.envId);

    const general = await createStaff('p8geral', 'coordinator', 'all', []);
    const restricted = await createStaff('p8restrito', 'coordinator', 'assigned', [q.condo.id]);
    const sup = await createStaff('p8enc', 'supervisor', 'assigned', [q.condo.id]);
    const moved = await submitManifestation(q.token, { observation: 'Teste — local mudou.' });

    // The floors are swapped afterwards: the same level (and environment) is now 1º ANDAR.
    await saveStructure(q.condo.id, [
      { id: f1.id, kind: 'floor' },
      { id: f2.id, kind: 'floor' },
      { id: ground.id, kind: 'ground' },
    ]);
    const fresh = await submitManifestation(q.token, { observation: 'Teste — local atual.' });
    world = {
      q,
      general,
      restricted,
      sup,
      moved: { id: moved.occurrenceId, protocol: moved.protocol },
      fresh: { id: fresh.occurrenceId, protocol: fresh.protocol },
    };
  });

  const roles: { name: string; area: 'admin' | 'app'; staff: () => Staff | 'admin' }[] = [
    { name: 'ADM', area: 'admin', staff: () => 'admin' },
    { name: 'coordenador TODOS', area: 'app', staff: () => world.general },
    { name: 'coordenador restrito', area: 'app', staff: () => world.restricted },
    { name: 'encarregado', area: 'app', staff: () => world.sup },
  ];

  test('the original location snapshot is preserved in the database (not displayed)', async () => {
    const { data, error } = await svc()
      .from('occurrence_locations')
      .select(
        'original_level_kind, original_level_number, current_level_number, original_environment_name, location_changed',
      )
      .eq('occurrence_id', world.moved.id)
      .single();
    if (error) throw error;
    expect(data).toEqual({
      original_level_kind: 'floor',
      original_level_number: 2,
      current_level_number: 1,
      original_environment_name: 'Hall social',
      location_changed: true,
    });
  });

  for (const role of roles) {
    test(`${role.name}: detail, card and notification show one location (the current one)`, async ({
      browser,
    }) => {
      const page = await newPage(browser);
      const who = role.staff();
      if (who === 'admin') await loginAndWait(page, 'admin');
      else await loginAs(page, who);

      // Detail: a single LOCAL row with the current location; no original, no warning banner.
      for (const id of [world.moved.id, world.fresh.id]) {
        await page.goto(`/${role.area}/occurrences/${id}`);
        await expect(page.getByTestId('occ-location-single')).toContainText('LOCAL');
        await expect(page.getByTestId('occ-location-single')).toContainText(CURRENT);
        await expect(page.getByTestId('occ-place')).toContainText(CURRENT);
        await expect(page.getByTestId('occ-detail')).not.toContainText(ORIGINAL);
        await expect(page.getByTestId('occ-detail')).not.toContainText('LOCAL ORIGINAL');
        await expect(page.getByTestId('occ-detail')).not.toContainText('LOCAL ATUAL');
        await expect(page.getByTestId('occ-detail')).not.toContainText(
          'A estrutura do condomínio mudou',
        );
      }

      // Cards: only the current location.
      await page.goto(`/${role.area}/occurrences/c/${world.q.condo.id}`);
      for (const protocol of [world.moved.protocol, world.fresh.protocol]) {
        const card = page.locator(`[data-testid="occ-card"][data-protocol="${protocol}"]`);
        await expect(card.getByTestId('occ-card-place')).toHaveText(CURRENT);
        await expect(card).not.toContainText(ORIGINAL);
        await expect(card).not.toContainText('Local alterado');
      }

      // Notifications (the ADM is not a recipient of new-occurrence notifications).
      if (who !== 'admin') {
        await page.getByTestId('notification-bell').click();
        const note = page
          .getByTestId('notification-item')
          .filter({ hasText: world.moved.protocol })
          .first();
        await expect(note.getByTestId('notification-meta')).toContainText(CURRENT);
        await expect(note).not.toContainText(ORIGINAL);
        await expect(note).not.toContainText('Original:');
      }
    });
  }

  test('dashboard rows and filter use the current PARENT → CHILD label', async ({ browser }) => {
    for (const who of ['admin', 'general'] as const) {
      const page = await newPage(browser);
      if (who === 'admin') await loginAndWait(page, 'admin');
      else await loginAs(page, world.general);
      await page.goto(`/${who === 'admin' ? 'admin' : 'app'}/dashboard?c=${world.q.condo.id}`);
      await expect(page.getByTestId('dashboard')).toBeVisible();
      await expect(page.locator('#dash-environment option', { hasText: CURRENT })).toHaveCount(1);
      const row = page.getByTestId('dash-env-row').filter({ hasText: CURRENT });
      await expect(row).toHaveCount(1);
      await expect(page.getByTestId('dash-env-table')).not.toContainText(ORIGINAL);
    }
  });

  test('mobile: occurrence locations and the structure with children fit the screen', async ({
    browser,
  }) => {
    const page = await newPage(browser, true);
    await loginAs(page, world.sup);
    await page.goto(`/app/occurrences/${world.moved.id}`);
    await expect(page.getByTestId('occ-location-single')).toContainText(CURRENT);
    await expect(page.getByTestId('occ-detail')).not.toContainText(ORIGINAL);
    await noHorizontalScroll(page);

    const admin = await newPage(browser, true);
    await loginAndWait(admin, 'admin');
    await admin.goto(`/admin/condominiums/${world.q.condo.id}`);
    await admin.getByRole('tab', { name: 'Estrutura' }).click();
    const panel = admin.getByTestId('structure-panel');
    await expect.poll(() => childNames(item(panel, '1º ANDAR'))).toEqual(['Hall social']);
    await expect(item(panel, '2º ANDAR').locator('[data-default="false"]')).toHaveCount(0);
    await noHorizontalScroll(admin);
  });
});
