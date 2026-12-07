import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginAndWait, serviceClient, user } from './helpers';
import { accessToken, condominiumWithQr, rpcAs } from './phase05helpers';

/**
 * Condominium editor reorganisation (LOCAL stack only; every run creates its own data):
 * sections dragged above/below TÉRREO (persisted), gap-free numbering after repeated reorders,
 * environments created from their parent level (optionally with a QR Code, atomically), the
 * QR Codes list grouped by parent level, and batch QR generation without duplicates.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const svc = () => serviceClient();
const OWN_SECTION =
  'Um nível só muda de lugar dentro da própria seção. Para levar a seção inteira para cima ou para baixo do TÉRREO, arraste-a pela alça do título.';

async function version(condominiumId: string) {
  const { data } = await svc()
    .from('condominiums')
    .select('structure_version, structure_layout')
    .eq('id', condominiumId)
    .single();
  return data as { structure_version: number; structure_layout: string[] };
}

/** 2 garages, 3 floors, one leisure area around TÉRREO (server-side setup). */
async function tower(suffix: string) {
  const q = await condominiumWithQr(suffix);
  const { data: ground } = await svc()
    .from('condominium_levels')
    .select('id')
    .eq('condominium_id', q.condo.id)
    .eq('kind', 'ground')
    .single();
  const res = await rpcAs(
    await accessToken(user('admin').email),
    'admin_save_condominium_structure',
    {
      p_condominium_id: q.condo.id,
      p_levels: [
        { id: null, kind: 'floor' },
        { id: null, kind: 'floor' },
        { id: null, kind: 'floor' },
        { id: ground!.id, kind: 'ground' },
        { id: null, kind: 'garage' },
        { id: null, kind: 'garage' },
        { id: null, kind: 'leisure', name: 'PISCINA' },
      ],
      p_expected_version: 1,
    },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return q;
}

const item = (scope: Page | Locator, label: string) =>
  scope.locator(`[data-testid="structure-item"][data-label="${label}"]`);
const section = (scope: Page | Locator, id: string) => scope.getByTestId(`structure-section-${id}`);
const cardLabels = (scope: Locator) =>
  scope
    .getByTestId('structure-card')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-label')));
const levelIds = (scope: Locator) =>
  scope
    .getByTestId('structure-item')
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-label') + '=' + e.getAttribute('data-level-id')),
    );
const blocks = (scope: Locator) =>
  scope
    .locator('.structure__blocks > li[data-testid^="structure-section-"]')
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-testid')!.replace('structure-section-', '')),
    );

/** Drags a whole section by its header grip so it lands above/below `target`. */
async function dragSection(page: Page, from: Locator, target: Locator, where: 'above' | 'below') {
  const grip = from.getByTestId('section-grip');
  const g = (await grip.boundingBox())!;
  const c = (await from.boundingBox())!;
  const t = (await target.boundingBox())!;
  const startX = g.x + g.width / 2;
  const startY = g.y + g.height / 2;
  const offset = startY - (c.y + c.height / 2);
  const targetCentre = where === 'above' ? t.y - 2 : t.y + t.height + 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  const endY = targetCentre + offset;
  for (let i = 1; i <= 12; i++) await page.mouse.move(startX, startY + ((endY - startY) * i) / 12);
  await expect(page.getByTestId('section-indicator')).toHaveCount(1);
  await page.mouse.up();
}

async function openStructure(page: Page, condominiumId: string) {
  await page.goto(`/admin/condominiums/${condominiumId}`);
  // The Structure tab is the default one; the separate Ambientes tab no longer exists.
  await expect(page.getByRole('tab', { name: 'Estrutura' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tab', { name: 'Ambientes' })).toHaveCount(0);
  const panel = page.getByTestId('structure-panel');
  await expect(panel.getByTestId('structure-card').first()).toBeVisible();
  return panel;
}

async function save(page: Page, panel: Locator) {
  await page.getByTestId('structure-save').click();
  await expect(panel.getByText('Estrutura salva.')).toBeVisible();
  await expect(page.getByTestId('structure-savebar')).toHaveCount(0);
}

test.describe('structure: sections around TÉRREO', () => {
  test('drag whole sections above/below TÉRREO; numbers stay sequential; order persists after reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 1500 });
    const { condo } = await tower('UX Secoes');
    await loginAndWait(page, 'admin');
    const panel = await openStructure(page, condo.id);
    const editor = panel.getByTestId('structure-editor');
    const standard = [
      'GARAGEM -2',
      'GARAGEM -1',
      'TÉRREO',
      '1º ANDAR',
      '2º ANDAR',
      '3º ANDAR',
      'PISCINA',
    ];
    await expect.poll(() => cardLabels(editor)).toEqual(standard);
    await expect(section(editor, 'garages').getByTestId('section-count')).toHaveText('2');
    await expect(section(editor, 'floors').getByTestId('section-count')).toHaveText('3');
    const idsBefore = new Map(
      (await levelIds(editor)).map((x) => x.split('=') as [string, string]),
    );

    // TÉRREO is fixed: no grip on its block or card, no remove.
    await expect(section(editor, 'ground').getByTestId('section-grip')).toHaveCount(0);
    await expect(item(editor, 'TÉRREO').getByTestId('structure-grip')).toHaveCount(0);
    await expect(item(editor, 'TÉRREO').getByTestId('structure-remove')).toHaveCount(0);

    // Drag ANDARES above TÉRREO (and above GARAGENS): listed 3º, 2º, 1º; no number changes.
    await dragSection(page, section(editor, 'floors'), section(editor, 'garages'), 'above');
    await expect.poll(() => blocks(editor)).toEqual(['floors', 'garages', 'ground', 'leisure']);
    expect(await cardLabels(editor)).toEqual([
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'GARAGEM -2',
      'GARAGEM -1',
      'TÉRREO',
      'PISCINA',
    ]);
    // Drag GARAGENS below TÉRREO (below the leisure areas): listed -1, -2.
    await dragSection(page, section(editor, 'garages'), section(editor, 'leisure'), 'below');
    await expect.poll(() => blocks(editor)).toEqual(['floors', 'ground', 'leisure', 'garages']);
    // Leisure above everything, with the arrows.
    await section(editor, 'leisure').getByTestId('section-up').click();
    await section(editor, 'leisure').getByTestId('section-up').click();
    await expect.poll(() => blocks(editor)).toEqual(['leisure', 'floors', 'ground', 'garages']);
    await expect(section(editor, 'leisure').getByTestId('section-up')).toBeDisabled();
    const moved = [
      'PISCINA',
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
    ];
    expect(await cardLabels(editor)).toEqual(moved);
    // Moving sections never renumbered a level: every label still names the same level.
    for (const [label, id] of (await levelIds(editor)).map((x) => x.split('=')))
      expect(idsBefore.get(label!), label).toBe(id);
    // A card still cannot leave its own section.
    await item(editor, '1º ANDAR').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowDown');
    await expect(editor.getByTestId('structure-problem')).toHaveText(OWN_SECTION);

    await save(page, panel);
    expect((await version(condo.id)).structure_layout).toEqual([
      'leisure',
      'floor',
      'ground',
      'garage',
    ]);
    await page.reload();
    await expect.poll(() => cardLabels(panel.getByTestId('structure-editor'))).toEqual(moved);

    // Repeated reorders: numbers stay 1..n / -1..-n without gaps or duplicates; persisted.
    const ed = panel.getByTestId('structure-editor');
    await item(ed, '3º ANDAR').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowDown'); // 3º ↔ 2º
    await item(ed, 'GARAGEM -2').getByTestId('structure-grip').focus();
    await page.keyboard.press('ArrowUp'); // -2 ↔ -1
    await section(ed, 'floors').getByTestId('section-grip').focus();
    await page.keyboard.press('ArrowDown'); // floors below TÉRREO
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => blocks(ed)).toEqual(['leisure', 'ground', 'garages', 'floors']);
    const labels = await cardLabels(ed);
    expect(labels).toEqual([
      'PISCINA',
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
      '1º ANDAR',
      '2º ANDAR',
      '3º ANDAR',
    ]);
    await save(page, panel);
    await page.reload();
    await expect.poll(() => cardLabels(panel.getByTestId('structure-editor'))).toEqual(labels);
    const { data: db } = await svc()
      .from('condominium_level_labels')
      .select('kind, number')
      .eq('condominium_id', condo.id);
    const nums = (kind: string) =>
      db!
        .filter((l) => l.kind === kind)
        .map((l) => l.number as number)
        .sort((a, b) => a - b);
    expect(nums('floor')).toEqual([1, 2, 3]);
    expect(nums('garage')).toEqual([-2, -1]);
    // The environment and QR Code of the fixture are still on TÉRREO.
    await expect(item(panel, 'TÉRREO').getByTestId('structure-child')).toHaveAttribute(
      'data-name',
      'Hall de entrada',
    );
  });
});

test.describe('environments from their parent level', () => {
  test('create with and without QR Code; shown at once; failures create nothing', async ({
    page,
  }) => {
    const { condo } = await tower('UX Ambientes');
    await loginAndWait(page, 'admin');
    const panel = await openStructure(page, condo.id);
    const dialog = page.getByTestId('new-environment-dialog');
    const qrCount = async () =>
      (
        await svc()
          .from('qr_codes')
          .select('*', { count: 'exact', head: true })
          .eq('condominium_id', condo.id)
      ).count;
    expect(await qrCount()).toBe(1);

    // Without QR (the default): only the environment.
    await item(panel, '2º ANDAR').getByTestId('structure-add-child').click();
    await expect(dialog.getByRole('heading')).toHaveText('Novo ambiente — 2º ANDAR');
    await expect(dialog.locator('select')).toHaveCount(0);
    await expect(dialog.getByRole('radio', { name: 'Não' })).toBeChecked();
    await dialog.locator('#environment-name').fill('Hall');
    await dialog.locator('#environment-location').fill('Ao lado do elevador');
    await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
    await expect(dialog).toHaveCount(0);
    const hall = item(panel, '2º ANDAR').getByTestId('structure-child');
    await expect(hall).toHaveAttribute('data-name', 'Hall');
    await expect(hall).toContainText('Ao lado do elevador');
    await expect(hall).toContainText('0 QR Code(s)');
    expect(await qrCount()).toBe(1);

    // With QR: environment and permanent QR Code together.
    await item(panel, 'GARAGEM -1').getByTestId('structure-add-child').click();
    await dialog.locator('#environment-name').fill('Portão');
    await dialog.getByRole('radio', { name: 'Sim' }).check();
    await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(panel.getByTestId('structure-notice')).toHaveText(
      'Ambiente Portão criado com o QR Code.',
    );
    const portao = item(panel, 'GARAGEM -1').getByTestId('structure-child');
    await expect(portao).toHaveAttribute('data-name', 'Portão');
    await expect(portao).toContainText('1 QR Code(s)');
    expect(await qrCount()).toBe(2);
    const { data: codes } = await svc()
      .from('qr_codes')
      .select('public_token, condominium_id, environment_id, environments(name)')
      .eq('condominium_id', condo.id);
    const created = codes!.find(
      (c) => (c.environments as unknown as { name: string }).name === 'Portão',
    )!;
    expect(created.public_token).toMatch(/^[A-Za-z0-9_-]{22}$/);

    // Duplicate name with "Sim": refused, and neither an environment nor a QR Code appears.
    await item(panel, 'GARAGEM -1').getByTestId('structure-add-child').click();
    await dialog.locator('#environment-name').fill(' portão ');
    await dialog.getByRole('radio', { name: 'Sim' }).check();
    await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
    await expect(dialog).toContainText('Já existe um ambiente ativo com este nome neste nível.');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    expect(await qrCount()).toBe(2);
    await expect(item(panel, 'GARAGEM -1').getByTestId('structure-child')).toHaveCount(1);

    // The QR Code link from the notice opens the new code.
    await item(panel, 'PISCINA').getByTestId('structure-add-child').click();
    await dialog.locator('#environment-name').fill('Deck');
    await dialog.getByRole('radio', { name: 'Sim' }).check();
    await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
    await panel.getByTestId('structure-open-qr').click();
    await expect(page.getByTestId('qr-token')).toHaveText(/^[A-Za-z0-9_-]{22}$/);
    await expect(page.getByText('PISCINA → Deck').first()).toBeVisible();
  });
});

test.describe('QR Codes grouped by parent level; batch generation', () => {
  test('groups, counts, collapse, search, filters; batch with select all / clear; no duplicates', async ({
    page,
  }) => {
    const { condo } = await tower('UX Lote');
    const token = await accessToken(user('admin').email);
    const { data: lv } = await svc()
      .from('condominium_level_labels')
      .select('id, kind, number')
      .eq('condominium_id', condo.id);
    const level = (kind: string, n: number | null) =>
      lv!.find((l) => l.kind === kind && l.number === n)!.id as string;
    for (const [lid, name] of [
      [level('floor', 1), 'Hall'],
      [level('floor', 2), 'Hall'],
      [level('floor', 2), 'Depósito'],
      [level('garage', -1), 'Rampa'],
    ] as const) {
      const r = await rpcAs(token, 'admin_create_environment', { p_level_id: lid, p_name: name });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    await loginAndWait(page, 'admin');
    await page.goto(`/admin/condominiums/${condo.id}`);
    await page.getByRole('tab', { name: 'QR Codes' }).click();

    // Batch: environments by level; the one with an active QR Code is marked and locked.
    await page.getByTestId('qr-batch-open').click();
    const dialog = page.getByTestId('qr-batch-dialog');
    const items = dialog.getByTestId('qr-batch-item');
    await expect(items).toHaveCount(5);
    await expect(
      dialog.locator('[data-testid="qr-batch-item"][data-place="TÉRREO → Hall de entrada"]'),
    ).toContainText('já tem QR Code ativo');
    await expect(
      dialog.locator('[data-place="TÉRREO → Hall de entrada"] input[type="checkbox"]'),
    ).toBeDisabled();
    await expect(dialog.locator('fieldset legend')).toHaveText([
      'GARAGEM -1',
      'TÉRREO',
      '1º ANDAR',
      '2º ANDAR',
    ]);
    await dialog.getByTestId('qr-batch-select-all').click();
    await expect(dialog.getByTestId('qr-batch-count')).toHaveText('4 selecionado(s)');
    await dialog.getByTestId('qr-batch-clear').click();
    await expect(dialog.getByTestId('qr-batch-count')).toHaveText('0 selecionado(s)');
    await expect(dialog.getByTestId('qr-batch-generate')).toBeDisabled();
    await dialog.locator('[data-place="1º ANDAR → Hall"] input').check();
    await dialog.locator('[data-place="2º ANDAR → Hall"] input').check();
    await dialog.locator('[data-place="GARAGEM -1 → Rampa"] input').check();

    // Meanwhile another administrator generates a code for "GARAGEM -1 → Rampa".
    const { data: rampa } = await svc()
      .from('environments')
      .select('id')
      .eq('condominium_id', condo.id)
      .eq('name', 'Rampa')
      .single();
    const other = await rpcAs(token, 'admin_generate_qr_codes', {
      p_environment_ids: [rampa!.id],
    });
    expect(other.status).toBe(200);

    await dialog.getByTestId('qr-batch-generate').click();
    await expect(dialog.getByTestId('qr-batch-summary')).toHaveText(
      '2 gerado(s) · 1 já existente(s) · 0 com falha',
    );
    await expect(
      dialog.locator('[data-testid="qr-batch-result"][data-place="GARAGEM -1 → Rampa"]'),
    ).toHaveAttribute('data-status', 'existing');
    await expect(
      dialog.locator('[data-testid="qr-batch-result"][data-status="created"]'),
    ).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).last().click();

    // Exactly one active QR Code per environment (no duplicates).
    const { data: codes } = await svc()
      .from('qr_codes')
      .select('environment_id')
      .eq('condominium_id', condo.id)
      .eq('is_active', true);
    const perEnv = new Map<string, number>();
    for (const c of codes!) perEnv.set(c.environment_id, (perEnv.get(c.environment_id) ?? 0) + 1);
    expect([...perEnv.values()]).toEqual([1, 1, 1, 1]);

    // Grouped list: one group per real parent, in structure order, with counts.
    const groups = page.getByTestId('qr-group');
    await expect(groups).toHaveCount(4);
    await expect(groups.getByTestId('qr-group-toggle')).toContainText([
      'GARAGEM -1',
      'TÉRREO',
      '1º ANDAR',
      '2º ANDAR',
    ]);
    await expect(page.locator('[data-group="1º ANDAR"]').getByTestId('qr-group-count')).toHaveText(
      '1 QR Code(s)',
    );
    expect(await page.locator('tr[data-token]').count()).toBe(4);
    // Collapse / expand.
    const terreo = page.locator('[data-group="TÉRREO"]');
    await terreo.getByTestId('qr-group-toggle').click();
    await expect(terreo).toHaveAttribute('data-open', 'false');
    await expect(terreo.locator('tr[data-token]')).toHaveCount(0);
    await expect(terreo.getByTestId('qr-group-toggle')).toHaveAttribute('aria-expanded', 'false');
    await terreo.getByTestId('qr-group-toggle').click();
    await expect(terreo.locator('tr[data-token]')).toHaveCount(1);
    await page.getByTestId('qr-toggle-all').click();
    await expect(page.locator('tr[data-token]')).toHaveCount(0);
    await page.getByTestId('qr-toggle-all').click();
    await expect(page.locator('tr[data-token]')).toHaveCount(4);
    // Search and status filter still work inside the groups.
    await page.getByRole('searchbox').fill('hall');
    await expect(groups).toHaveCount(3);
    await page.getByRole('searchbox').fill('Rampa');
    await expect(groups).toHaveCount(1);
    await expect(groups.getByTestId('qr-group-count')).toHaveText('1 QR Code(s)');
    await page.getByRole('searchbox').fill('');
    await page.getByLabel('Filtrar por situação').selectOption('inactive');
    await expect(page.getByText('Nenhum resultado para os filtros selecionados.')).toBeVisible();
    await page.getByLabel('Filtrar por situação').selectOption('all');
    await expect(page.locator('tr[data-token]')).toHaveCount(4);

    // A new batch only offers the environment still without an active QR Code.
    await page.getByTestId('qr-batch-open').click();
    await dialog.getByTestId('qr-batch-select-all').click();
    await expect(dialog.getByTestId('qr-batch-count')).toHaveText('1 selecionado(s)');
    await expect(dialog.locator('[data-place="2º ANDAR → Depósito"] input')).toBeChecked();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
  });
});
