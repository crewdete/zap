import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginAndWait, profileId, resetPublicFormLimits, serviceClient, user } from './helpers';

/**
 * Real screenshots for the Phase 04 visual review, captured from the running app against the
 * local Supabase stack (no mocks, no recreated images). Data is TEST DATA ("Condomínio Teste …",
 * @zap.test e-mails, QR label "TESTE"). Opt-in:
 *   CAPTURE_SCREENSHOTS=1 npx playwright test e2e/screenshots-phase04.spec.ts
 */
// Historical: these images document the Phase 04 editor (garages could sit above TÉRREO).
// Phase 08 replaced that model; current captures live in screenshots-phase08.spec.ts and the
// Phase 04 images are kept as they were taken.
test.skip(true, 'superseded by e2e/screenshots-phase08.spec.ts (Phase 08 structure model)');

const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-04');
const ASSETS = path.resolve(process.cwd(), 'e2e', 'assets');
const RUN = Date.now().toString(36).slice(-4).toUpperCase();
mkdirSync(OUT, { recursive: true });

async function shot(target: Page | Locator, name: string, fullPage = false) {
  const page = 'page' in target ? target.page() : target;
  await page.evaluate(() => document.fonts.ready);
  if ('page' in target) {
    await target.screenshot({ path: path.join(OUT, `${name}.png`), animations: 'disabled' });
  } else {
    await target.screenshot({
      path: path.join(OUT, `${name}.png`),
      fullPage,
      animations: 'disabled',
    });
  }
}

const card = (scope: Locator, label: string) =>
  scope.locator(`[data-testid="structure-card"][data-label="${label}"]`);

/** Starts a mouse drag and leaves it in progress (for the interaction-state screenshots). */
async function startDrag(page: Page, from: Locator, target: Locator, where: 'above' | 'below') {
  const g = (await from.getByTestId('structure-grip').boundingBox())!;
  const c = (await from.boundingBox())!;
  const t = (await target.boundingBox())!;
  const x = g.x + g.width / 2;
  const y = g.y + g.height / 2;
  const endY =
    t.y + t.height / 2 + (where === 'above' ? -0.2 : 0.2) * t.height + (y - (c.y + c.height / 2));
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x, y + ((endY - y) * i) / 10);
}

async function publicQr(suffix: string) {
  const svc = serviceClient();
  const adminId = await profileId(user('admin').email);
  const { data: condo } = await svc
    .from('condominiums')
    .insert({
      name: `Condomínio Teste Jardim Botânico ${suffix} ${RUN}`,
      address: 'Rua das Palmeiras, 120',
      created_by: adminId,
    })
    .select('id')
    .single();
  const { data: garage } = await svc
    .from('condominium_levels')
    .insert({ condominium_id: condo!.id, kind: 'garage', position: -1 })
    .select('id')
    .single();
  const { data: env } = await svc
    .from('environments')
    .insert({
      condominium_id: condo!.id,
      name: 'Garagem — bloco A',
      resident_guidance: 'Informe o número da vaga ou a coluna mais próxima (ex.: coluna A12).',
      level_id: garage!.id,
      created_by: adminId,
    })
    .select('id')
    .single();
  const { data: qr } = await svc
    .from('qr_codes')
    .insert({ environment_id: env!.id, label: 'TESTE', created_by: adminId })
    .select('public_token')
    .single();
  return qr!.public_token as string;
}

test.describe('structure editor and staff (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });

  test('structure editor states', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/condominiums');
    const dialog = page.getByTestId('condominium-dialog');
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await page.locator('#condominium-name').fill(`Condomínio Teste Vista Mar ${RUN}`);
    await page.locator('#condominium-address').fill('Av. Atlântica, 500');
    await shot(dialog, '01-condominium-wizard-step1');
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    const editor = dialog.getByTestId('structure-editor');
    await shot(dialog, '02-structure-initial-terreo');

    for (let i = 0; i < 4; i++) await editor.getByTestId('add-floor').click();
    await shot(dialog, '03-structure-multiple-floors');

    await editor.getByTestId('add-garage').click();
    await editor.getByTestId('add-garage').click();
    await shot(dialog, '04-structure-garages-below');
    await startDrag(page, card(editor, 'GARAGEM -1'), card(editor, 'TÉRREO'), 'above');
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'true');
    await shot(dialog, '05-structure-drag-valid-indicator');
    await page.mouse.up();
    await shot(dialog, '06-structure-garages-above-and-below');
    await startDrag(page, card(editor, 'GARAGEM 1'), card(editor, '3º ANDAR'), 'above');
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'false');
    await shot(dialog, '07-structure-drag-invalid-garage-above-floor');
    await page.mouse.up();
    // Reordered garages: move the remaining lower garage up next to the other one.
    await editor.getByRole('button', { name: 'Mover GARAGEM -1 para cima' }).click();
    await shot(dialog, '08-structure-garages-reordered');
    await editor.getByTestId('add-leisure').click();
    await card(editor, 'ÁREA DE LAZER').getByTestId('leisure-name').fill('PISCINA E ACADEMIA');
    await editor.getByTestId('add-leisure').click();
    await startDrag(page, card(editor, 'ÁREA DE LAZER'), card(editor, '2º ANDAR'), 'below');
    await page.mouse.up();
    await shot(dialog, '09-structure-leisure-cards');
    await startDrag(page, card(editor, '1º ANDAR'), card(editor, '3º ANDAR'), 'above');
    await shot(dialog, '10-structure-floor-dragging');
    await page.mouse.up();
    await shot(dialog, '11-structure-floors-reordered');
    await dialog.getByRole('button', { name: 'Cadastrar condomínio' }).click();
    await expect(page.getByText('cadastrado.')).toBeVisible();

    // The "Estrutura" tab of the new condominium, with an unsaved change.
    await page.getByRole('link', { name: `Condomínio Teste Vista Mar ${RUN}` }).click();
    await page.getByRole('tab', { name: 'Estrutura' }).click();
    const panel = page.getByTestId('structure-panel');
    await expect(panel.getByTestId('structure-card').first()).toBeVisible();
    await panel.getByTestId('add-floor').click();
    await shot(page, '12-structure-tab-unsaved');
  });

  test('staff creation, individual selection and TODOS', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/team/new');
    await page.locator('#staff-name').fill('Rita Exemplo (teste)');
    await page.locator('#staff-email').fill(`rita.${RUN.toLowerCase()}@zap.test`);
    await shot(page, '13-staff-creation');
    const choices = page.getByTestId('condominium-choices');
    await choices.locator('label').first().click();
    await choices.locator('label').nth(1).click();
    await page.getByTestId('condominium-choices').scrollIntoViewIfNeeded();
    await shot(page, '14-staff-individual-selection');
    await page.getByTestId('scope-all').click();
    await shot(page, '15-staff-todos');
  });
});

test.describe('structure editor (mobile, touch)', () => {
  test.use({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  test('touch drag in progress', async ({ page, context }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/condominiums');
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    const dialog = page.getByTestId('condominium-dialog');
    await page.locator('#condominium-name').fill(`Condomínio Teste Mobile ${RUN}`);
    await page.locator('#condominium-address').fill('Rua Curta, 9');
    await dialog.getByRole('button', { name: 'Continuar' }).click();
    const editor = dialog.getByTestId('structure-editor');
    await editor.getByTestId('add-floor').click();
    await editor.getByTestId('add-floor').click();
    await editor.getByTestId('add-garage').click();
    await editor.getByTestId('add-leisure').click();
    await shot(page, '16-structure-mobile');
    const grip = card(editor, 'GARAGEM -1').getByTestId('structure-grip');
    const g = (await grip.boundingBox())!;
    const t = (await card(editor, 'TÉRREO').boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const x = g.x + g.width / 2;
    const y0 = g.y + g.height / 2;
    const y1 = t.y + t.height * 0.2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 10 }],
      });
    }
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'true');
    await shot(page, '17-structure-mobile-touch-dragging');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await shot(page, '18-structure-mobile-after-drop');
  });
});

test.describe('resident form', () => {
  test.beforeEach(() => resetPublicFormLimits());

  test('mobile states', async ({ browser }) => {
    const token = await publicQr('M');
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.goto(`/q/${token}`);
    await expect(page.getByTestId('public-form')).toBeVisible();
    await shot(page, '19-form-mobile-initial');
    await page.getByTestId('pf-submit').click();
    await page.getByTestId('pf-categories').scrollIntoViewIfNeeded();
    await shot(page, '21-form-mobile-category-required');
    await page.getByText('SOLICITAR REFORÇO NA LIMPEZA').click();
    await shot(page, '22-form-mobile-category-selected');
    await page
      .getByTestId('pf-observation')
      .fill('Óleo derramado perto da vaga 34, ao lado da coluna A12.');
    await page.getByTestId('pf-observation').scrollIntoViewIfNeeded();
    await shot(page, '23-form-mobile-observation');
    await page.getByTestId('pf-attachments').scrollIntoViewIfNeeded();
    await shot(page, '24-form-mobile-attachment-controls');
    await page.getByTestId('pf-photo-input').setInputFiles(path.join(ASSETS, 'photo.jpg'));
    await page.getByTestId('pf-video-input').setInputFiles(path.join(ASSETS, 'clip.mp4'));
    await expect(page.getByTestId('pf-file').nth(1)).toHaveAttribute('data-status', 'done', {
      timeout: 20_000,
    });
    await page.getByTestId('pf-attachments').scrollIntoViewIfNeeded();
    await shot(page, '25-form-mobile-attachments-uploaded');
    await page.getByTestId('pf-submit').click();
    await expect(page.getByTestId('pf-protocol')).toBeVisible();
    await shot(page, '26-form-mobile-confirmation-protocol');
    await page.goto('/q/AAAAAAAAAAAAAAAAAAAAAA');
    await expect(page.getByTestId('pf-unavailable')).toBeVisible();
    await shot(page, '27-form-mobile-unavailable');
    await context.close();
  });

  test('desktop', async ({ browser }) => {
    const token = await publicQr('D');
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      viewport: { width: 1440, height: 1000 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.goto(`/q/${token}`);
    await expect(page.getByTestId('public-form')).toBeVisible();
    await page.getByText('SUGERIR UMA MELHORIA').click();
    await shot(page, '28-form-desktop');
    await page.getByTestId('pf-language').selectOption('en');
    await shot(page, '29-form-desktop-english');
    await context.close();
  });
});
