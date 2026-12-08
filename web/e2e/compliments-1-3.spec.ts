import { expect, test, type Page } from '@playwright/test';
import { serviceClient } from './helpers';
import {
  accessToken,
  condominiumWithQr,
  createStaff,
  loginAs,
  rpcAs,
  submitManifestation,
  type Staff,
} from './phase05helpers';
import { restAs } from './helpers';

// Elogios (docs/BUSINESS_RULES.md BR-107): compliments are their own read-only section for ADM,
// coordinators and encarregados; no workflow; not in Ocorrências; counted on the dashboard.
// Only disposable data created by this file is used.

test.describe.configure({ mode: 'serial' });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let w: {
  a: Awaited<ReturnType<typeof condominiumWithQr>>;
  b: Awaited<ReturnType<typeof condominiumWithQr>>;
  admin: Staff;
  coord: Staff;
  supA: Staff;
  supB: Staff;
  cA1: Awaited<ReturnType<typeof submitManifestation>>;
  cA2: Awaited<ReturnType<typeof submitManifestation>>;
  cB1: Awaited<ReturnType<typeof submitManifestation>>;
  regA: Awaited<ReturnType<typeof submitManifestation>>;
};

test.beforeAll(async () => {
  const a = await condominiumWithQr('Elogios A');
  const b = await condominiumWithQr('Elogios B');
  w = {
    a,
    b,
    admin: await createStaff('elog-adm', 'admin', 'all', []),
    coord: await createStaff('elog-coord', 'coordinator', 'all', []),
    supA: await createStaff('elog-supa', 'supervisor', 'assigned', [a.condo.id]),
    supB: await createStaff('elog-supb', 'supervisor', 'assigned', [b.condo.id]),
    cA1: await submitManifestation(a.token, {
      category: 'compliment',
      observation: 'Equipe muito atenciosa na portaria.',
      files: [{ kind: 'photo', mime: 'image/png', name: 'elogio.png', bytes: PNG }],
    }),
    cA2: await submitManifestation(a.token, { category: 'compliment', observation: null }),
    cB1: await submitManifestation(b.token, {
      category: 'compliment',
      observation: 'Obrigado pela limpeza.',
    }),
    regA: await submitManifestation(a.token, {
      category: 'cleaning_reinforcement',
      observation: 'Piso sujo (teste).',
    }),
  };
});

async function signOut(page: Page) {
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
}

async function navLabels(page: Page) {
  return (await page.locator('#sidebar a').allInnerTexts()).map((s) => s.trim());
}

async function openFolder(page: Page, name: string) {
  const folder = page.locator(`[data-testid="cmp-folder"][data-condominium="${name}"]`);
  await expect(folder).toHaveAttribute('data-open', 'false');
  await folder.getByTestId('cmp-folder-toggle').click();
  await expect(folder).toHaveAttribute('data-open', 'true');
  return folder;
}

test('backend: a compliment is a manifestation only, no occurrence, no duplication', async () => {
  const svc = serviceClient();
  for (const c of [w.cA1, w.cA2, w.cB1]) expect(c.occurrenceId).toBe('');
  expect(w.regA.occurrenceId).not.toBe('');
  const { count: occ } = await svc
    .from('occurrences')
    .select('id', { count: 'exact', head: true })
    .eq('category', 'compliment');
  expect(occ).toBe(0);
  // Every compliment manifestation (including any older one) appears exactly once in the view.
  const { count: manif } = await svc
    .from('manifestations')
    .select('id', { count: 'exact', head: true })
    .eq('category', 'compliment');
  const { data: view } = await svc.from('compliments').select('id');
  expect(view!.length).toBe(manif);
  expect(new Set(view!.map((r) => r.id as string)).size).toBe(view!.length);
  // No notification is created for compliments (no acknowledgment requirement).
  const { count: notes } = await svc
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('condominium_id', w.a.condo.id);
  const { count: regNotes } = await svc
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('occurrence_id', w.regA.occurrenceId);
  expect(notes).toBe(regNotes);
});

test('ADM: menu order, folders, cards, detail with attachment, no controls', async ({ page }) => {
  await loginAs(page, w.admin);
  const labels = await navLabels(page);
  const i = labels.indexOf('Ocorrências');
  expect(labels.slice(i, i + 3)).toEqual(['Ocorrências', 'Elogios', 'Painel de supervisão']);

  await page.locator('#sidebar a', { hasText: 'Elogios' }).click();
  await expect(page).toHaveURL(/\/admin\/compliments$/);
  const folderA = await openFolder(page, w.a.condo.name);
  await expect(folderA.getByTestId('cmp-folder-count')).toHaveText('2 elogio(s)');
  const cards = folderA.getByTestId('cmp-card');
  await expect(cards).toHaveCount(2);
  const card = folderA.locator(`[data-protocol="${w.cA1.protocol}"]`);
  await expect(card.getByTestId('cmp-card-date')).not.toBeEmpty();
  await expect(card.getByTestId('cmp-card-condo')).toHaveText(w.a.condo.name);
  await expect(card.getByTestId('occ-place-current')).toContainText('Hall de entrada');
  await expect(card.getByTestId('cmp-card-text')).toHaveText('Equipe muito atenciosa na portaria.');
  await expect(card.getByTestId('cmp-card-attachments')).toHaveText('1');
  // Closing the folder hides its cards.
  await folderA.getByTestId('cmp-folder-toggle').click();
  await expect(folderA.getByTestId('cmp-card')).toHaveCount(0);
  await folderA.getByTestId('cmp-folder-toggle').click();

  await card.click();
  await expect(page).toHaveURL(new RegExp(`/admin/compliments/${w.cA1.manifestationId}$`));
  const detail = page.getByTestId('cmp-detail');
  await expect(detail.getByTestId('cmp-text')).toHaveText('Equipe muito atenciosa na portaria.');
  await expect(detail.getByTestId('cmp-condo')).toHaveText(w.a.condo.name);
  await expect(detail.getByTestId('cmp-protocol')).toHaveText(w.cA1.protocol);
  await expect(detail.getByTestId('cmp-date')).not.toBeEmpty();
  await expect(detail.getByTestId('occ-location-single')).toContainText('Hall de entrada');
  // No status, assignment, execution, completion or any action.
  for (const id of [
    'occ-status',
    'occ-actions',
    'occ-flow-supervisor',
    'occ-flow-coordinator',
    'occ-assignee',
    'occ-history',
  ])
    await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.locator('[data-testid^="occ-action-"]')).toHaveCount(0);
  await expect(detail.locator('button:not([data-testid="media-open"])')).toHaveCount(0);
  for (const label of [
    'NOTIFICADO',
    'CIENTE',
    'ASSUMIDO',
    'EXECUÇÃO',
    'CONCLUÍDO',
    'MONITORAMENTO',
  ])
    await expect(detail).not.toContainText(label);
  // Resident attachment through a short-lived signed URL.
  await detail.getByTestId('cmp-resident-media').getByTestId('media-open').click();
  await expect(page.getByTestId('media-image')).toBeVisible();
  expect(await page.getByTestId('media-image').getAttribute('src')).toContain(
    '/storage/v1/object/sign/manifestation-attachments/',
  );
});

test('compliments are not in Ocorrências; regular occurrences unchanged', async ({ page }) => {
  await loginAs(page, w.admin);
  await page.goto(`/admin/occurrences/c/${w.a.condo.id}`);
  await page.getByTestId('occ-filter-all').click();
  const list = page.getByTestId('occ-list');
  await expect(list.getByTestId('occ-card')).toHaveCount(1);
  await expect(list.locator(`[data-protocol="${w.regA.protocol}"]`)).toBeVisible();
  for (const c of [w.cA1, w.cA2])
    await expect(page.locator(`[data-protocol="${c.protocol}"]`)).toHaveCount(0);
  // Open-occurrence counter of the condominium card ignores compliments.
  await page.goto('/admin/occurrences');
  const condoCard = page.getByTestId('occ-condo-card').filter({ hasText: w.a.condo.name });
  await expect(condoCard.getByTestId('occ-condo-open')).toContainText('1');
  // The ordinary workflow is intact.
  await page.goto(`/admin/occurrences/${w.regA.occurrenceId}`);
  await expect(page.getByTestId('occ-flow-supervisor')).toContainText('EXECUÇÃO');
  await expect(page.getByTestId('occ-flow-coordinator')).toContainText('MONITORAMENTO');
  await expect(page.getByTestId('occ-action-force_complete')).toBeVisible();
});

test('coordinator and encarregados: read-only, scoped to their condominiums', async ({ page }) => {
  // Coordinator with every condominium.
  await loginAs(page, w.coord);
  let labels = await navLabels(page);
  let i = labels.indexOf('Ocorrências');
  expect(labels.slice(i, i + 3)).toEqual(['Ocorrências', 'Elogios', 'Painel de supervisão']);
  await page.goto('/app/compliments');
  await expect(
    page.locator(`[data-testid="cmp-folder"][data-condominium="${w.a.condo.name}"]`),
  ).toBeVisible();
  await expect(
    page.locator(`[data-testid="cmp-folder"][data-condominium="${w.b.condo.name}"]`),
  ).toBeVisible();
  await page.goto(`/app/compliments/${w.cB1.manifestationId}`);
  await expect(page.getByTestId('cmp-text')).toHaveText('Obrigado pela limpeza.');
  await expect(page.locator('[data-testid^="occ-action-"]')).toHaveCount(0);
  await signOut(page);

  // Encarregado of A: only A.
  await loginAs(page, w.supA);
  labels = await navLabels(page);
  i = labels.indexOf('Ocorrências');
  expect(labels[i + 1]).toBe('Elogios');
  await page.locator('#sidebar a', { hasText: 'Elogios' }).click();
  await expect(page).toHaveURL(/\/app\/compliments$/);
  await expect(page.getByTestId('cmp-folder')).toHaveCount(1);
  const folder = await openFolder(page, w.a.condo.name);
  await expect(folder.getByTestId('cmp-card')).toHaveCount(2);
  await folder.locator(`[data-protocol="${w.cA2.protocol}"]`).click();
  await expect(page.getByTestId('cmp-text')).toHaveClass(/occ-observation--empty/);
  await expect(page.locator('[data-testid^="occ-action-"]')).toHaveCount(0);
  // Another condominium's compliment is not reachable.
  await page.goto(`/app/compliments/${w.cB1.manifestationId}`);
  await expect(page.getByTestId('cmp-text')).toHaveCount(0);
  await expect(page.getByText('Elogio não encontrado.')).toBeVisible();
  await signOut(page);

  // Encarregado of B: only B.
  await loginAs(page, w.supB);
  await page.goto('/app/compliments');
  await expect(page.getByTestId('cmp-folder')).toHaveCount(1);
  await expect(page.getByTestId('cmp-folder')).toHaveAttribute('data-condominium', w.b.condo.name);
});

test('API: read-only for every role and no workflow on compliments', async () => {
  for (const s of [w.admin, w.coord, w.supA]) {
    const token = await accessToken(s.email);
    const read = await restAs(token, `compliments?id=eq.${w.cA1.manifestationId}&select=id`);
    expect(read.status).toBe(200);
    expect(((await read.json()) as unknown[]).length).toBe(1);
    const del = await restAs(token, `compliments?id=eq.${w.cA1.manifestationId}`, {
      method: 'DELETE',
    });
    expect(del.status).toBeGreaterThanOrEqual(400);
    const edit = await restAs(token, `manifestations?id=eq.${w.cA1.manifestationId}`, {
      method: 'PATCH',
      body: JSON.stringify({ observation: 'x' }),
    });
    expect(edit.status).toBeGreaterThanOrEqual(400);
  }
  const supB = await accessToken(w.supB.email);
  const hidden = await restAs(supB, `compliments?id=eq.${w.cA1.manifestationId}&select=id`);
  expect(await hidden.json()).toEqual([]);
  // The encarregado CIENTE step is gone for every occurrence.
  const supA = await accessToken(w.supA.email);
  const ack = await rpcAs(supA, 'occurrence_acknowledge', { p_occurrence_id: w.regA.occurrenceId });
  expect(ack.status).toBeGreaterThanOrEqual(400);
  const { data } = await serviceClient()
    .from('manifestations')
    .select('observation')
    .eq('id', w.cA1.manifestationId)
    .single();
  expect(data!.observation).toBe('Equipe muito atenciosa na portaria.');
});

test('dashboard: compliment totals are counted', async ({ page }) => {
  const token = await accessToken(w.admin.email);
  const now = Date.now();
  const args = {
    p_from: new Date(now - 3_600_000).toISOString(),
    p_to: new Date(now + 3_600_000).toISOString(),
    p_condominium_id: w.a.condo.id,
    p_time_zone: 'America/Sao_Paulo',
  };
  const res = await rpcAs(token, 'dashboard_summary', args);
  expect(res.status).toBe(200);
  const body = res.body as {
    totals: Record<string, number>;
    by_category: { category: string; total: number }[];
    by_environment: { compliment: number }[];
  };
  expect(body.totals.manifestations).toBe(3);
  expect(body.totals.open).toBe(1);
  expect(body.by_category.find((c) => c.category === 'compliment')!.total).toBe(2);
  expect(body.by_environment.reduce((n, e) => n + e.compliment, 0)).toBe(2);
  const only = await rpcAs(token, 'dashboard_summary', { ...args, p_category: 'compliment' });
  expect((only.body as { totals: { manifestations: number } }).totals.manifestations).toBe(2);

  await loginAs(page, w.admin);
  await page.goto(`/admin/dashboard?c=${w.a.condo.id}`);
  await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('3');
  await page.getByTestId('dash-category').selectOption('compliment');
  await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('2');
});
