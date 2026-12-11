import { expect, test, type Browser } from '@playwright/test';
import { assertLocalEnv, serviceClient } from './helpers';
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
 * 1.6.0 — Condominium Master QR Code (BR-114). LOCAL stack only; every run creates its own data.
 *  1. a new condominium gets exactly one Master QR Code (no environment, structure unchanged);
 *  2. "Abrir QR Code" next to Editar opens it in the existing QR Code detail view;
 *  3. QR Codes › condominium: the Master QR Code is the first folder, named after the
 *     condominium; never in the building structure;
 *  4. the public form shows only the condominium's name, asks for no environment, and the
 *     submission belongs to the condominium (environment NULL); environment QR Codes unchanged;
 *  5. Encarregado permissions, notifications and dashboard handle it;
 *  6. no existing QR Code changes.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const svc = () => serviceClient();
let admin: Staff;
let supA: Staff;
let supB: Staff;
let condo: { id: string; name: string };
let master: { id: string; public_token: string };
let other: Awaited<ReturnType<typeof condominiumWithQr>>;
let before: Record<string, unknown>[];

async function newPage(browser: Browser) {
  const context = await browser.newContext({ locale: 'pt-BR', deviceScaleFactor: 1 });
  return context.newPage();
}

async function qrSnapshot() {
  const { data, error } = await svc()
    .from('qr_codes')
    .select('id, public_token, condominium_id, environment_id, scope, is_active, created_at')
    .eq('scope', 'environment')
    .order('id');
  if (error) throw error;
  return data as Record<string, unknown>[];
}

async function resolve(token: string) {
  const res = await fetch(
    `${assertLocalEnv().url}/functions/v1/public-form?token=${encodeURIComponent(token)}`,
    { headers: { apikey: assertLocalEnv().publishable! } },
  );
  const body = (await res.json()) as { form?: Record<string, unknown> };
  return { status: res.status, body: body.form ?? {} };
}

test.beforeAll(async () => {
  before = await qrSnapshot();
  admin = await createStaff('r16-adm', 'admin', 'all', []);
  // An existing condominium with an environment QR Code (created before the new one).
  other = await condominiumWithQr('r16-outro');
  const name = `Mallorca ${Date.now().toString(36)}`;
  const res = await rpcAs(await accessToken(admin.email), 'admin_create_condominium', {
    p_name: name,
    p_address: 'Rua das Ilhas, 10',
    p_levels: [{ kind: 'floor' }, { kind: 'floor' }, { kind: 'ground' }, { kind: 'garage' }],
    p_layout: ['floor', 'ground', 'garage', 'leisure'],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  condo = { id: res.body as unknown as string, name };
  supA = await createStaff('r16-supa', 'supervisor', 'assigned', [condo.id]);
  supB = await createStaff('r16-supb', 'supervisor', 'assigned', [other.condo.id]);
});

test('1. a new condominium has exactly one Master QR Code, without an environment', async () => {
  const { data: qrs } = await svc()
    .from('qr_codes')
    .select('id, public_token, environment_id, scope, is_active, label')
    .eq('condominium_id', condo.id);
  const masters = qrs!.filter((q) => q.scope === 'condominium');
  expect(masters).toHaveLength(1);
  master = masters[0] as { id: string; public_token: string };
  expect(masters[0]!.environment_id).toBeNull();
  expect(masters[0]!.is_active).toBe(true);
  expect(masters[0]!.public_token).toMatch(/^[A-Za-z0-9_-]{22}$/);
  // Defaults unchanged: one environment + QR Code per level; no environment for the Master.
  const env = qrs!.filter((q) => q.scope === 'environment');
  expect(env).toHaveLength(4);
  expect(env.every((q) => q.environment_id)).toBe(true);
  const { count } = await svc()
    .from('environments')
    .select('id', { count: 'exact', head: true })
    .eq('condominium_id', condo.id);
  expect(count).toBe(4);
  // The other condominium has its own, different Master QR Code.
  const { data: m2 } = await svc()
    .from('qr_codes')
    .select('id, public_token')
    .eq('condominium_id', other.condo.id)
    .eq('scope', 'condominium');
  expect(m2).toHaveLength(1);
  expect(m2![0]!.public_token).not.toBe(master.public_token);
});

test('2. "Abrir QR Code" next to Editar opens the Master QR Code detail', async ({ browser }) => {
  const page = await newPage(browser);
  await loginAs(page, admin);
  await page.goto(`/admin/condominiums/${condo.id}`);
  const open = page.getByTestId('open-master-qr');
  await expect(open).toHaveText('Abrir QR Code');
  // Immediately next to Editar in the header actions.
  const actions = await open
    .locator('xpath=..')
    .evaluate((el) => [...el.children].map((c) => c.textContent?.trim()));
  expect(actions.indexOf('Abrir QR Code')).toBe(actions.indexOf('Editar') + 1);
  await open.click();
  await expect(page).toHaveURL(new RegExp(`/admin/qr-codes/${master.id}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(condo.name);
  await expect(page.getByTestId('qr-master-subtitle')).toHaveText('QR Code do condomínio');
  await expect(page.getByTestId('qr-label').locator('svg')).toBeVisible();
  await expect(page.getByTestId('qr-url')).toHaveText(new RegExp(`/q/${master.public_token}$`));
  await expect(page.getByTestId('qr-token')).toHaveText(master.public_token);
  await expect(page.getByTestId('qr-open-form')).toHaveText('Abrir formulário');
  await expect(page.getByTestId('qr-association')).toContainText('Condomínio (sem ambiente)');
  await expect(page.getByRole('button', { name: 'Baixar PNG' })).toBeVisible();
  await expect(page.getByText('Ativo', { exact: true }).first()).toBeVisible();
});

test('3. QR Codes › condominium: the Master QR Code is the first folder; not in the structure', async ({
  browser,
}) => {
  const page = await newPage(browser);
  await loginAs(page, admin);
  await page.goto(`/admin/qr-codes/c/${condo.id}`);
  const groups = page.getByTestId('qr-group');
  await expect(groups).toHaveCount(5);
  const first = groups.first();
  await expect(first).toHaveAttribute('data-master', 'true');
  await expect(first).toHaveAttribute('data-group', condo.name);
  await expect(first.getByTestId('qr-group-count')).toHaveText('1 QR Code(s)');
  await first.getByTestId('qr-group-toggle').click();
  const row = first.locator(`tr[data-token="${master.public_token}"]`);
  await expect(row.getByRole('link').first()).toHaveText(condo.name);
  await expect(row).toContainText('QR Code do condomínio');
  // Environment folders follow, unchanged (levels in structure order).
  const titles = await groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-group')));
  expect(titles.slice(1)).toEqual(['2º ANDAR', '1º ANDAR', 'TÉRREO', 'GARAGEM -1']);
  await row.getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/admin/qr-codes/${master.id}$`));

  // The building structure does not show it.
  await page.goto(`/admin/condominiums/${condo.id}`);
  const editor = page.getByTestId('structure-panel').getByTestId('structure-editor');
  await expect(editor.getByTestId('structure-card')).toHaveCount(4);
  await expect(editor).not.toContainText('QR Code do condomínio');
});

test('4. public form: condominium name only, no environment; submission without environment', async ({
  browser,
}) => {
  const page = await newPage(browser);
  await page.goto(`/q/${master.public_token}`);
  await expect(page.getByTestId('public-form')).toBeVisible();
  const place = page.getByTestId('pf-place');
  await expect(place).toHaveAttribute('data-scope', 'condominium');
  await expect(place).toHaveText(condo.name);
  await expect(place).not.toContainText('TÉRREO');
  // No environment, floor or block selection: the only select is the language.
  await expect(page.locator('select')).toHaveCount(1);
  await expect(page.getByTestId('pf-category')).toHaveCount(4);
  await page.getByText('SOLICITAR ATENÇÃO NA ZELADORIA').click();
  await page.getByTestId('pf-observation').fill('Portão da garagem travado (teste 1.6).');
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('pf-success')).toBeVisible();
  const protocol = (await page.getByTestId('pf-protocol').textContent())!.trim();
  const { data: m } = await svc()
    .from('manifestations')
    .select('condominium_id, environment_id, environment_name, level_id, qr_code_id')
    .eq('protocol', protocol)
    .single();
  expect(m).toEqual({
    condominium_id: condo.id,
    environment_id: null,
    environment_name: null,
    level_id: null,
    qr_code_id: master.id,
  });
  const { data: o } = await svc()
    .from('occurrences')
    .select('condominium_id, environment_id')
    .eq('protocol', protocol)
    .single();
  expect(o).toEqual({ condominium_id: condo.id, environment_id: null });

  // An environment QR Code still shows its environment and level.
  await page.goto(`/q/${other.token}`);
  await expect(page.getByTestId('pf-place')).toContainText(other.condo.name);
  await expect(page.getByTestId('pf-place')).toContainText('Hall de entrada');
  await expect(page.getByTestId('pf-place')).toContainText('TÉRREO');
  const r = await resolve(other.token);
  expect(r.status).toBe(200);
  expect(r.body.scope).toBe('environment');
  expect(r.body.environment).toBe('Hall de entrada');
  const rm = await resolve(master.public_token);
  expect(rm.body).toMatchObject({ condominium: condo.name, environment: condo.name, level: null });
  expect(rm.body.scope).toBe('condominium');
});

test('5. Encarregado, notifications and dashboard handle condominium-level submissions', async ({
  browser,
}) => {
  const sent = await submitManifestation(master.public_token, {
    observation: 'Lixo acumulado na entrada (teste 1.6).',
  });
  // Notification to the Encarregado of this condominium only.
  const { data: notes } = await svc()
    .from('notifications')
    .select('recipient_id')
    .eq('occurrence_id', sent.occurrenceId);
  const recipients = notes!.map((n) => n.recipient_id);
  expect(recipients).toContain(supA.id);
  expect(recipients).not.toContain(supB.id);

  const page = await newPage(browser);
  await loginAs(page, supA);
  await page.goto(`/app/occurrences/${sent.occurrenceId}`);
  await expect(page.getByTestId('occ-location-single')).toContainText(condo.name);
  await expect(page.getByTestId('occ-detail')).not.toContainText('nível removido');
  await page.goto(`/app/occurrences/c/${condo.id}`);
  const card = page.locator(`[data-testid="occ-card"][data-protocol="${sent.protocol}"]`);
  await expect(card.getByTestId('occ-card-place')).toHaveText(condo.name);
  // The Encarregado can act on it as on any occurrence.
  const assume = await rpcAs(await accessToken(supA.email), 'occurrence_assume', {
    p_occurrence_id: sent.occurrenceId,
  });
  expect([200, 204], JSON.stringify(assume.body)).toContain(assume.status);
  const { data: occ } = await svc()
    .from('occurrences')
    .select('assigned_to')
    .eq('id', sent.occurrenceId)
    .single();
  expect(occ!.assigned_to).toBe(supA.id);

  // An Encarregado of another condominium cannot see or act on it.
  const denied = await rpcAs(await accessToken(supB.email), 'occurrence_assume', {
    p_occurrence_id: sent.occurrenceId,
  });
  expect(denied.status).toBeGreaterThanOrEqual(400);
  const pageB = await newPage(browser);
  await loginAs(pageB, supB);
  await pageB.goto(`/app/occurrences/${sent.occurrenceId}`);
  await expect(pageB.getByTestId('occ-detail')).toHaveCount(0);

  // Dashboard: one row for the condominium as a whole.
  const adm = await newPage(browser);
  await loginAs(adm, admin);
  await adm.goto(`/admin/dashboard?c=${condo.id}`);
  const row = adm.locator('[data-testid="dash-env-row"][data-condominium-level="true"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Geral do condomínio');
  await expect(row).toContainText(condo.name);
});

test('6. no existing QR Code changed (id, token, condominium, environment, state)', async () => {
  const after = await qrSnapshot();
  const byId = new Map(after.map((q) => [q.id, q]));
  for (const q of before) expect(byId.get(q.id)).toEqual(q);
  // The pre-existing fixture QR Code still resolves to its environment.
  const r = await resolve(other.token);
  expect(r.body.environment).toBe('Hall de entrada');
});
