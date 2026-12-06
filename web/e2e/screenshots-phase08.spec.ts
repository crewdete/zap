import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { profileId, serviceClient, user } from './helpers';
import {
  accessToken,
  condominiumWithQr,
  createStaff,
  loginAs,
  rpcAs,
  submitManifestation,
  type Staff,
} from './phase05helpers';
import { E2E_PASSWORD } from './fixtures.mjs';

/**
 * Real screenshots for the Phase 08 review (corrected structure, level → environment hierarchy,
 * original vs current occurrence location), captured from the running app against the LOCAL
 * Supabase stack. TEST DATA only ("Condomínio Teste …", "(teste)" staff, @zap.test e-mails).
 * Structure changes go through the real admin RPC or the real editor; nothing is composed.
 * Opt-in:  CAPTURE_SCREENSHOTS=1 npx playwright test e2e/screenshots-phase08.spec.ts
 */
test.skip(!process.env.CAPTURE_SCREENSHOTS, 'set CAPTURE_SCREENSHOTS=1 to capture');
test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);

const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-08');
mkdirSync(OUT, { recursive: true });

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

type Level = { id: string; kind: string; name: string | null; number: number | null };

const svc = () => serviceClient();

async function levels(condoId: string): Promise<Level[]> {
  const { data, error } = await svc()
    .from('condominium_level_labels')
    .select('id, kind, name, number')
    .eq('condominium_id', condoId);
  if (error) throw error;
  return data as Level[];
}

async function saveStructure(condoId: string, payload: unknown[]) {
  const { data } = await svc()
    .from('condominiums')
    .select('structure_version')
    .eq('id', condoId)
    .single();
  const res = await rpcAs(
    await accessToken(user('admin').email),
    'admin_save_condominium_structure',
    {
      p_condominium_id: condoId,
      p_levels: payload,
      p_expected_version: data!.structure_version,
    },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function child(condoId: string, level: Level, name: string, sortOrder: number) {
  const adminId = await profileId(user('admin').email);
  const { data, error } = await svc()
    .from('environments')
    .insert({
      condominium_id: condoId,
      level_id: level.id,
      name,
      sort_order: sortOrder,
      created_by: adminId,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

async function staff(
  key: string,
  displayName: string,
  role: 'coordinator' | 'supervisor',
  scope: 'all' | 'assigned',
  condos: string[],
): Promise<Staff> {
  const s = await createStaff(key, role, scope, condos);
  await svc().from('profiles').update({ full_name: displayName }).eq('id', s.id);
  return { ...s, name: displayName };
}

async function open(browser: Browser, mobile: boolean, who: Staff | 'admin') {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    deviceScaleFactor: 2,
    ...(mobile ? MOBILE : DESKTOP),
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'default' });
  });
  if (who === 'admin') {
    await page.goto('/login');
    await page.locator('#email').fill(user('admin').email);
    await page.locator('#password').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByTestId('role-badge')).toBeVisible();
  } else {
    await loginAs(page, who);
  }
  const later = page.getByTestId('push-prompt-later');
  if (await later.count()) await later.click();
  return page;
}

async function shot(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  const file = path.join(OUT, `${name}.png`);
  if (!fullPage) {
    await page.waitForTimeout(200);
    await page.screenshot({ path: file, animations: 'disabled' });
    return;
  }
  const original = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: original.width, height: Math.max(height, original.height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: file, animations: 'disabled' });
  await page.setViewportSize(original);
}

async function shotOf(el: Locator, name: string) {
  await el.scrollIntoViewIfNeeded();
  await el.page().waitForTimeout(150);
  await el.screenshot({ path: path.join(OUT, `${name}.png`), animations: 'disabled' });
}

const item = (scope: Page | Locator, label: string) =>
  scope.locator(`[data-testid="structure-item"][data-label="${label}"]`);

async function openStructure(page: Page, condoId: string) {
  await page.goto(`/admin/condominiums/${condoId}`);
  await page.getByRole('tab', { name: 'Estrutura' }).click();
  const panel = page.getByTestId('structure-panel');
  await expect(panel.getByTestId('structure-child').first()).toBeVisible();
  return panel;
}

async function press(page: Page, panel: Locator, label: string, key: 'ArrowUp' | 'ArrowDown') {
  await item(panel, label).getByTestId('structure-grip').first().focus();
  await page.keyboard.press(key);
}

async function save(page: Page, panel: Locator) {
  await page.getByTestId('structure-save').click();
  await expect(panel.getByText('Estrutura salva.')).toBeVisible();
  await expect(page.getByTestId('structure-savebar')).toHaveCount(0);
}

let tower = '';
let local: Awaited<ReturnType<typeof condominiumWithQr>>;
let general: Staff;
let restricted: Staff;
let enc: Staff;
let movedId = '';

test('seed test data', async () => {
  // A tower: 3 garages, TÉRREO, 6 floors and three independent leisure areas.
  const t = await condominiumWithQr('Torre Horizonte', 'Portaria');
  tower = t.condo.id;
  const ground = (await levels(tower)).find((l) => l.kind === 'ground')!;
  await saveStructure(tower, [
    ...Array.from({ length: 6 }, () => ({ id: null, kind: 'floor' })),
    { id: ground.id, kind: 'ground' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'leisure', name: 'ÁREA DE LAZER — COBERTURA' },
    { id: null, kind: 'leisure', name: 'ÁREA DE LAZER — EXTERNA' },
    { id: null, kind: 'leisure', name: 'ÁREA DE LAZER — CLUBE' },
  ]);
  const lv = await levels(tower);
  const at = (kind: string, ref?: number | string) =>
    lv.find((l) => l.kind === kind && (ref === undefined || l.number === ref || l.name === ref))!;
  let i = 1;
  for (const n of ['Hall social', 'Elevador social', 'Salão de festas']) {
    await child(tower, at('ground'), n, i++);
  }
  await child(tower, at('floor', 1), 'Hall', i++);
  await child(tower, at('floor', 2), 'Hall', i++);
  await child(tower, at('floor', 3), 'Depósito', i++);
  await child(tower, at('garage', -1), 'Circulação', i++);
  await child(tower, at('garage', -3), 'Vagas de visitantes', i++);
  await child(tower, at('leisure', 'ÁREA DE LAZER — COBERTURA'), 'Piscina', i++);
  await child(tower, at('leisure', 'ÁREA DE LAZER — COBERTURA'), 'Academia', i++);
  await child(tower, at('leisure', 'ÁREA DE LAZER — EXTERNA'), 'Playground', i++);
  await child(tower, at('leisure', 'ÁREA DE LAZER — EXTERNA'), 'Churrasqueira', i);

  // An occurrence whose level was renumbered after the submission.
  local = await condominiumWithQr('Residencial Bela Vista', 'Hall social');
  const g = (await levels(local.condo.id)).find((l) => l.kind === 'ground')!;
  await saveStructure(local.condo.id, [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: g.id, kind: 'ground' },
  ]);
  const floors = (await levels(local.condo.id)).filter((l) => l.kind === 'floor');
  const f1 = floors.find((l) => l.number === 1)!;
  const f2 = floors.find((l) => l.number === 2)!;
  await svc().from('environments').update({ level_id: f2.id }).eq('id', local.envId);
  general = await staff('p8sgeral', 'Marina Costa (teste)', 'coordinator', 'all', []);
  restricted = await staff('p8srestrito', 'Paulo Souza (teste)', 'coordinator', 'assigned', [
    local.condo.id,
  ]);
  enc = await staff('p8senc', 'Rafael Lima (teste)', 'supervisor', 'assigned', [local.condo.id]);
  movedId = (
    await submitManifestation(local.token, {
      category: 'caretaking_attention',
      observation: 'Lâmpada queimada no hall do andar. (texto de teste)',
    })
  ).occurrenceId;
  await submitManifestation(local.token, {
    category: 'cleaning_reinforcement',
    observation: 'Piso molhado perto do elevador. (texto de teste)',
  });
  // The administrator swaps the two floors: same level and environment, new number.
  await saveStructure(local.condo.id, [
    { id: f1.id, kind: 'floor' },
    { id: f2.id, kind: 'floor' },
    { id: g.id, kind: 'ground' },
  ]);
  await submitManifestation(local.token, {
    category: 'improvement_suggestion',
    observation: 'Sugiro um capacho na entrada. (texto de teste)',
  });
});

test('structure and hierarchy', async ({ browser }) => {
  const page = await open(browser, false, 'admin');
  let panel = await openStructure(page, tower);
  await shot(page, '01-structure-garages-ground-floors-leisure', true);
  await shotOf(item(panel, 'TÉRREO'), '02-parent-with-several-children');
  await shotOf(item(panel, '5º ANDAR'), '03-level-without-children');

  await page.getByRole('tab', { name: 'Ambientes' }).click();
  await expect(page.getByTestId('environment-group').first()).toBeVisible();
  await shot(page, '04-same-child-name-under-two-parents', true);

  // Floors: the 3º ANDAR (with "Depósito") moved to the bottom → it becomes the 1º ANDAR.
  panel = await openStructure(page, tower);
  await press(page, panel, '3º ANDAR', 'ArrowUp');
  await press(page, panel, '2º ANDAR', 'ArrowUp');
  await save(page, panel);
  await expect(item(panel, '1º ANDAR').getByTestId('structure-child')).toHaveText(/Depósito/);
  await shotOf(panel.getByTestId('structure-section-floors'), '05-floors-reordered');

  // Garages: GARAGEM -3 (with "Vagas de visitantes") moved up → it becomes GARAGEM -1.
  await press(page, panel, 'GARAGEM -3', 'ArrowDown');
  await press(page, panel, 'GARAGEM -2', 'ArrowDown');
  await save(page, panel);
  await expect(item(panel, 'GARAGEM -1').getByTestId('structure-child')).toHaveText(
    /Vagas de visitantes/,
  );
  await shotOf(panel.getByTestId('structure-section-garages'), '06-garages-reordered');

  // Leisure areas: CLUBE moved first; their children follow, floor/garage numbers unchanged.
  await press(page, panel, 'ÁREA DE LAZER — CLUBE', 'ArrowUp');
  await press(page, panel, 'ÁREA DE LAZER — CLUBE', 'ArrowUp');
  await save(page, panel);
  await shotOf(
    panel.getByTestId('structure-section-leisure'),
    '07-leisure-areas-reordered-children-kept',
  );
  await page.context().close();
});

test('original and current location', async ({ browser }) => {
  const e = await open(browser, false, enc);
  await e.goto(`/app/occurrences/${movedId}`);
  await expect(e.getByTestId('occ-location-original')).toBeVisible();
  await shotOf(e.getByTestId('occ-primary'), '08-occurrence-original-vs-current-location');

  const admin = await open(browser, false, 'admin');
  await admin.goto(`/admin/occurrences/${movedId}`);
  await expect(admin.getByTestId('occ-location-original')).toBeVisible();
  await shot(admin, '09-location-adm', true);

  const coord = await open(browser, false, restricted);
  await coord.goto(`/app/occurrences/${movedId}`);
  await expect(coord.getByTestId('occ-location-original')).toBeVisible();
  await shot(coord, '10-location-coordinator', true);

  await shot(e, '11-location-encarregado', true);
  await e.goto(`/app/occurrences/c/${local.condo.id}`);
  await expect(e.getByTestId('occ-place-original').first()).toBeVisible();
  await shot(e, '11b-location-encarregado-cards', true);
  await e.getByTestId('notification-bell').click();
  await expect(e.getByTestId('notification-original').first()).toBeVisible();
  await shot(e, '11c-location-encarregado-notifications');

  const dash = await open(browser, false, general);
  await dash.goto(`/app/dashboard?c=${local.condo.id}`);
  await expect(dash.getByTestId('dash-env-row').first()).toBeVisible();
  await shotOf(dash.getByTestId('dash-environments'), '11d-dashboard-environment-labels');
  for (const p of [e, admin, coord, dash]) await p.context().close();
});

test('mobile', async ({ browser }) => {
  const admin = await open(browser, true, 'admin');
  await openStructure(admin, tower);
  await shot(admin, '12a-mobile-structure', true);
  const e = await open(browser, true, enc);
  await e.goto(`/app/occurrences/${movedId}`);
  await expect(e.getByTestId('occ-location-original')).toBeVisible();
  await shot(e, '12b-mobile-occurrence-location', true);
  for (const p of [admin, e]) await p.context().close();
});
